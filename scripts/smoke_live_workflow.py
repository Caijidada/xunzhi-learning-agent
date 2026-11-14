"""Opt-in paid-provider smoke test with synthetic material and isolated local storage."""
import asyncio
import json
import tempfile
import sys
from pathlib import Path
from dataclasses import replace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from server.app.config import Settings
from server.app.model_settings import ModelSettings
from server.app.store import Store
from server.app.demo import seed_demo
from server.app.service import LearningService

async def main():
    settings=ModelSettings(Settings.load()).resolve('lesson')
    if not settings.configured: raise SystemExit('请先配置讲义模型')
    with tempfile.TemporaryDirectory() as directory:
        service=LearningService(replace(settings,data_dir=Path(directory)),Store(Path(directory)))
        seed_demo(service.store)
        job=service.submit('live-smoke','regenerate',{'course_id':'course_demo','unit_id':'demo_unit_1','expected_revision':0,'depth':'quick','fresh':True})
        try:
            await asyncio.wait_for(asyncio.gather(*list(service.tasks.values())),timeout=240)
            result=service.store.job(job['id'])
            lesson=service.store.lesson('demo_unit_1')
            report={'status':result['status'],'error':result.get('error'),'model':settings.model,'objectives':len(lesson.get('knowledge_plan',[])),'audits':len(lesson.get('audits',[])),'teaching_blocks':sum(b['type']!='source' for b in lesson['blocks']),'requests':service.ledger.report()['requests'],'scope':'synthetic demo; single configured provider; no human teaching-quality validation'}
            print(json.dumps(report,ensure_ascii=False,indent=2))
            if result['status']!='completed':raise SystemExit(1)
        finally:await service.close()

if __name__=='__main__':asyncio.run(main())
