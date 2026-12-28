from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
import hashlib
import json
import time
from fastapi import FastAPI, UploadFile, File, Query, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, FileResponse, PlainTextResponse
from .data_management import export_course, backup, delete_course, restore
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from .config import Settings, ROOT
from .model_routing import role_settings
from .model_settings import ModelSettings, ModelConfig, ROLES
from .provider import ModelGateway
from .project_research import RewriteRequest, SearchTerms, rewrite, ResearchRequest, ResearchResult, research
from .project_assist import ProjectRequest, ProjectAnswer, assist
from .project_interview import InterviewRequest, InterviewQuestion, InterviewReview, interview
from .usage import Budget, run_identity
from .learning_evidence import concept_evidence
from .diagnostics import diagnostic_report
from .source_cleanup import inspect_sources, cleanup_sources
from .course_preferences import CoursePreferences, save_preferences
from .portable_backup import create_archive, import_archive
import tempfile
import uuid
from urllib.parse import urlsplit
from pydantic import BaseModel
from .store import Store, uid
from .service import LearningService
from .demo import seed_demo
from .curriculum import route_units
from .domain import AppError, TurnRequest, ProgressRequest, EventRequest, RegenerateRequest, ReviewRequest


def create_app(settings=None, gateway=None):
    settings = settings or Settings.load()
    store = Store(settings.data_dir)
    service = LearningService(settings, store, gateway)

    @asynccontextmanager
    async def lifespan(app):
        store.interrupt_running()
        with store.connection() as db:
            db.execute("UPDATE http_usage SET status='interrupted' WHERE status='running'")
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='agent_calls'").fetchone():
                db.execute("UPDATE agent_calls SET status='interrupted' WHERE status='running'")
        seed_demo(store)
        yield
        await service.close()

    app = FastAPI(title="循知 Learning API", version="0.1.0", lifespan=lifespan)
    app.state.store, app.state.service = store, service

    @app.middleware('http')
    async def local_origin(request, call_next):
        origin=request.headers.get('origin')
        if origin and request.method not in {'GET','HEAD','OPTIONS'}:
            parsed=urlsplit(origin)
            if parsed.hostname not in {'localhost','127.0.0.1','::1'}:
                return JSONResponse(status_code=403,content={'error':{'code':'ORIGIN_DENIED','message':'本机服务不接受外部网页发起的写入请求'}})
        return await call_next(request)

    # Validate the Host on reads too, before checking the Origin of writes.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "[::1]"], www_redirect=False)

    @app.exception_handler(AppError)
    async def handle_error(request, exc):
        return JSONResponse(status_code=exc.status, content={"error": {"code": exc.code, "message": exc.message}})

    registry = ModelSettings(settings)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        # FastAPI's default error detail includes rejected inputs, potentially whole files.
        if request.url.path.startswith("/api/projects/"):
            return JSONResponse(status_code=422, content={"error": {
                "code": "PROJECT_INPUT_INVALID", "message": "请检查项目片段的路径、行号、长度和选区。"
            }})
        return await request_validation_exception_handler(request, exc)

    @app.post("/api/projects/assist", response_model=ProjectAnswer)
    async def project_assist(req: ProjectRequest):
        return await assist(req, registry, service.ledger, gateway)

    @app.post("/api/projects/rewrite", response_model=SearchTerms)
    async def project_rewrite(req: RewriteRequest):
        return await rewrite(req, registry, service.ledger, gateway)

    @app.post("/api/projects/research", response_model=ResearchResult)
    async def project_research(req: ResearchRequest):
        return await research(req, registry, service.ledger, gateway)

    @app.post("/api/projects/interview", response_model=InterviewQuestion | InterviewReview)
    async def project_interview(req: InterviewRequest):
        return await interview(req, registry, service.ledger, gateway)

    @app.get('/api/model-settings')
    def model_settings():
        return registry.public()

    @app.put('/api/model-settings/{role}')
    def save_model_settings(role: str, config: ModelConfig):
        return registry.save(role, config)

    @app.post('/api/model-settings/{role}/test')
    async def test_model_settings(role: str):
        if role not in ROLES: raise AppError('未知任务角色')
        class Probe(BaseModel):
            ok: bool
        token=run_identity.set((str(uuid.uuid4()),role))
        try:
            value, metrics = await ModelGateway(registry.resolve(role),ledger=service.ledger).generate('连接测试：返回 {"ok":true}', {}, Probe)
        finally:
            run_identity.reset(token)
        return {'ok': value['ok'], 'metrics': metrics}

    @app.get("/api/health")
    def health():
        return {"ok": True, "api_revision": "learning-workflows-v5", "model_configured": any(registry.resolve(r).configured for r in ROLES), "model": registry.resolve("lesson").model,
                "provider": "Claude" if registry.resolve("tutor").protocol=="anthropic" else "DeepSeek" if "deepseek" in registry.resolve("tutor").base_url else "兼容接口"}

    @app.put('/api/courses/{course_id}/preferences')
    def course_preferences(course_id: str, config: CoursePreferences):
        return save_preferences(store,course_id,config)

    @app.get('/api/courses/{course_id}/evidence')
    def learning_evidence(course_id: str):
        return {'concepts':concept_evidence(store,course_id)}

    @app.get('/api/courses/{course_id}/export')
    def export_learning(course_id: str):
        return PlainTextResponse(export_course(store,course_id), headers={'Content-Disposition':'attachment; filename="learning.md"'})

    @app.delete('/api/courses/{course_id}')
    def remove_learning(course_id: str):
        return delete_course(store,course_id)

    @app.post('/api/data/archive')
    def archive_learning():
        path=create_archive(store,settings.data_dir)
        return FileResponse(path,media_type='application/zip',filename=path.name)

    @app.post('/api/data/archive/import')
    async def import_learning_archive(file: UploadFile = File(...)):
        with tempfile.TemporaryFile() as temp:
            size=0
            while chunk := await file.read(1024*1024):
                size+=len(chunk)
                if size>512*1024*1024: raise AppError('资料包最大支持 512 MB')
                temp.write(chunk)
            temp.seek(0)
            return import_archive(store,settings.data_dir,temp)

    @app.post('/api/data/backup')
    def backup_learning():
        return {'filename':backup(store,settings.data_dir/'backups'), 'scope':'学习数据库；不含模型密钥与原 PDF 文件'}

    @app.get('/api/data/backups')
    def list_backups():
        return {'backups':[p.name for p in sorted((settings.data_dir/'backups').glob('study-*.sqlite3'),reverse=True)]}

    @app.post('/api/data/restore/{filename}')
    def restore_learning(filename: str):
        return restore(store,settings.data_dir/'backups',filename)

    @app.get('/api/data/source-storage')
    def source_storage():
        return inspect_sources(store,settings.data_dir)[1]

    @app.post('/api/data/source-storage/cleanup')
    def clean_source_storage():
        return cleanup_sources(store,settings.data_dir)

    @app.get('/api/diagnostics')
    def diagnostics():
        return diagnostic_report(store)

    @app.get('/api/usage-ledger')
    def usage_ledger():
        return service.ledger.report()

    @app.put('/api/usage-budget')
    def usage_budget(config: Budget):
        return service.ledger.save(config)

    @app.get('/api/data/usage')
    def model_usage():
        with store.connection() as db:
            exists=db.execute("SELECT 1 FROM sqlite_master WHERE name='agent_calls'").fetchone()
            rows=[dict(r) for r in db.execute('SELECT * FROM agent_calls ORDER BY id DESC LIMIT 200')] if exists else []
        for row in rows:
            row['metrics']=json.loads(row['metrics'] or '{}')
        return {'calls':rows,'cost_note':'未配置供应商价格，金额未知；失败请求也可能已产生费用'}

    @app.get("/api/courses")
    def courses():
        return [{**c, "units_count": len(store.units(c["id"])), "progress": store.progress(c["id"])} for c in store.all("courses")]

    @app.get("/api/courses/{course_id}")
    def course(course_id: str):
        return service.course(course_id)

    @app.get("/api/courses/{course_id}/units/{unit_id}")
    def lesson(course_id: str, unit_id: str):
        unit = store.unit(course_id, unit_id)
        unit = route_units(store.get('courses', course_id), [unit])[0]
        data = store.lesson(unit_id)
        if data:
            data = {k: v for k, v in data.items() if k != "pending_blocks"}
        return {"unit": unit, "lesson": data, "turns": store.turns(course_id, unit_id)}

    @app.post("/api/courses/{course_id}/units/{unit_id}/prepare", status_code=202)
    async def prepare(course_id: str, unit_id: str, depth: Literal['quick','full'] = 'full'):
        store.unit(course_id, unit_id)
        mode = settings.model if settings.configured else "extractive"
        return service.submit(f"prepare:{course_id}:{unit_id}:{mode}:{depth}", "prepare", {"course_id": course_id, "unit_id": unit_id, "depth": depth})

    @app.post("/api/courses/{course_id}/tutor-turns", status_code=202)
    async def tutor(course_id: str, req: TurnRequest):
        store.unit(course_id, req.unit_id)
        return service.submit(f"turn:{course_id}:{req.request_id}", "tutor", {"course_id": course_id, "request": req.model_dump()})

    @app.post('/api/courses/{course_id}/units/{unit_id}/regenerate', status_code=202)
    async def regenerate(course_id: str, unit_id: str, req: RegenerateRequest):
        store.unit(course_id, unit_id)
        if not registry.resolve('lesson').configured:
            raise AppError('请先配置模型', 'MODEL_NOT_CONFIGURED', 503)
        return service.submit(f'regenerate:{course_id}:{unit_id}:{req.request_id}', 'regenerate',
                              {'course_id': course_id, 'unit_id': unit_id, 'expected_revision': req.expected_revision, 'depth': req.depth, 'fresh':req.fresh})

    @app.post('/api/courses/{course_id}/units/{unit_id}/activate')
    def activate(course_id: str, unit_id: str, depth: Literal['full','quick'], revision: int = Query(ge=0)):
        return {"lesson": store.activate_depth(course_id, unit_id, depth, revision)}

    @app.get('/api/courses/{course_id}/units/{unit_id}/versions')
    def versions(course_id: str, unit_id: str):
        store.unit(course_id, unit_id)
        return store.lesson_versions(unit_id)

    @app.post('/api/courses/{course_id}/curriculum', status_code=202)
    async def curriculum(course_id: str):
        store.get('courses', course_id)
        if not registry.resolve('planner').configured:
            raise AppError('请先配置模型，再结合原文优化学习路径', 'MODEL_NOT_CONFIGURED', 503)
        return service.submit(f'curriculum:{course_id}:v1', 'curriculum', {'course_id': course_id})

    @app.patch("/api/courses/{course_id}/progress")
    def progress(course_id: str, req: ProgressRequest):
        return store.move(course_id, req)

    @app.get("/api/courses/{course_id}/resume")
    def resume(course_id: str):
        return {"progress": store.progress(course_id), "events": store.events(course_id)}

    @app.get("/api/courses/{course_id}/session-plan")
    def plan(course_id: str, minutes: int = Query(default=15, ge=5, le=90)):
        return service.plan(course_id, minutes)

    @app.put("/api/courses/{course_id}/learning-events/{event_id}/review")
    def review_event(course_id: str, event_id: str, req: ReviewRequest):
        store.save_review(course_id, event_id, req)
        return {"review_status": req.status, "review_note": req.note}

    @app.get("/api/courses/{course_id}/tutor-turns/{turn_id}")
    def read_turn(course_id: str, turn_id: str):
        return store.turn(course_id, turn_id)

    @app.post("/api/courses/{course_id}/learning-events")
    def event(course_id: str, req: EventRequest):
        data = {"text": req.text, "used_hint": req.used_hint}
        if req.kind == "correction" and not req.target_id:
            raise AppError("更正需要指定原记录")
        if req.kind == "practice":
            lesson = store.lesson(req.unit_id)
            if lesson and lesson.get('revision', 0) != req.lesson_revision:
                raise AppError('练习内容已更新，请刷新后再回答', 'VERSION_CONFLICT', 409)
            if not lesson or req.block_index is None or req.block_index >= len(lesson["blocks"]):
                raise AppError("练习不存在")
            block = lesson["blocks"][req.block_index]
            if block["type"] != "quiz" or req.choice is None or not 0 <= req.choice < len(block["options"]):
                raise AppError("练习提交无效")
            data.update({"lesson_revision": req.lesson_revision, "correct": req.choice == block["answer"], "choice": req.choice, "block_index": req.block_index,
                         "chosen_answer": block["options"][req.choice], "text": block["body"]})
        event_id = store.add_event(course_id, req.unit_id, req.kind, data, f"{course_id}:{req.request_id}", req.target_id)
        awarded=False
        if req.kind=='practice' and data['correct']:
            identity=hashlib.sha256(json.dumps([block['body'],block['options']],ensure_ascii=False).encode()).hexdigest()
            awarded=store.award(f'quiz:{course_id}:{req.unit_id}:{identity}',course_id)
        return {"id": event_id, "data": data, "xp_awarded": 1 if awarded else 0}

    @app.post("/api/documents", status_code=202)
    async def upload(file: UploadFile = File(...)):
        document_id, course_id = uid("doc"), uid("course")
        directory = settings.data_dir / "documents"
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"{document_id}.pdf"
        size, digest = 0, hashlib.sha256()
        try:
            with path.open("wb") as output:
                while chunk := await file.read(1024 * 1024):
                    if size == 0 and not chunk.startswith(b"%PDF-"):
                        raise AppError("请上传有效的 PDF 文件", "PDF_INVALID")
                    size += len(chunk)
                    if size > 50 * 1024 * 1024:
                        raise AppError("文件不能超过 50 MB", "PDF_TOO_LARGE", 413)
                    digest.update(chunk)
                    output.write(chunk)
            if size == 0:
                raise AppError("文件为空", "PDF_INVALID")
        except Exception:
            path.unlink(missing_ok=True)
            raise
        finally:
            await file.close()
        store.put("documents", document_id, {"id": document_id, "title": Path(file.filename or "学习材料.pdf").stem,
            "filename": Path(file.filename or "学习材料.pdf").name, "path": str(path), "hash": digest.hexdigest(),
            "status": "processing", "created": time.time(), "demo": False})
        return service.submit(f"import:{document_id}", "import", {"document_id": document_id, "course_id": course_id})

    @app.get("/api/documents/{document_id}/chunks/{chunk_id}")
    def source(document_id: str, chunk_id: str):
        return store.chunk(chunk_id, document_id)

    @app.get("/api/documents/{document_id}/file")
    def source_file(document_id: str):
        doc = store.get("documents", document_id)
        if not doc.get("path"):
            raise AppError("内置示例没有 PDF 文件", "NOT_FOUND", 404)
        return FileResponse(doc["path"], media_type="application/pdf", content_disposition_type="inline", filename=doc["filename"])

    @app.get('/api/jobs/{job_id}/stages')
    def job_stages(job_id: str):
        store.job(job_id)
        with store.connection() as db:
            exists=db.execute("SELECT 1 FROM sqlite_master WHERE name='agent_calls'").fetchone()
            stages=[dict(row) for row in db.execute('SELECT id,role,model,status,duration_ms FROM agent_calls WHERE job_id=? ORDER BY id',(job_id,))] if exists else []
        return {'stages':stages}

    @app.get("/api/jobs/{job_id}")
    def job(job_id: str):
        return service.public_job(store.job(job_id))

    @app.post("/api/jobs/{job_id}/retry", status_code=202)
    async def retry(job_id: str):
        return service.retry(job_id)

    @app.post("/api/jobs/{job_id}/cancel")
    async def cancel(job_id: str):
        await service.cancel(job_id)
        return service.public_job(store.job(job_id))

    dist = ROOT / "web" / "dist"
    if dist.exists():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    return app


app = create_app()
