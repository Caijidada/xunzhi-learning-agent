"""A reviewer must enumerate the actual objectives required at this depth."""
import asyncio

import pytest

from server.app import teaching_workflow
from server.app.config import Settings
from server.app.domain import AppError
from server.app.lessons import build_lesson
from server.app.service import LearningService
from server.app.store import Store


class Reviewer:
    def __init__(self):
        self.reviews = []
        self.repairs = []
        self.confirm_details = False

    async def generate(self, instruction, context, schema):
        if schema.__name__ == 'KnowledgePlan':
            return {"objectives": [
                {"concept": "调用", "goal": "描述工具调用", "source_ids": ["s1"]},
                {"concept": "回退", "goal": "解释失败后如何回退", "source_ids": ["s1"], "essential": False},
            ]}, {}
        if schema.__name__ == 'SourceRequest':
            return {"action": "finish"}, {}
        if schema.__name__ == 'Audit':
            self.reviews.append(context['knowledge_plan'])
            covered = ["调用", "回退"] if self.confirm_details and len(self.reviews) > 1 else [" 调用 ", "无关目标"]
            return {"passed": True, "issues": [], "covered_concepts": covered}, {}
        assert schema.__name__ == 'Lesson'
        if 'issues' in context:
            self.repairs.append(context['issues'])
        return {"title": "一次调用", "summary": "调用工具", "blocks": [
            {"type": "text", "body": "失败后执行回退" if self.repairs else "调用工具", "source_ids": ["s1"]},
        ]}, {}


@pytest.fixture
def task(tmp_path):
    store = Store(tmp_path)
    store.add_chunks("doc", [{"id": "s1", "title": "工具", "page": 0, "text": "调用工具，失败后回退"}])
    gateway = Reviewer()
    service = LearningService(Settings(tmp_path, api_key="test"), store, gateway)
    job = store.new_job("test-lesson", "prepare", {})["id"]

    def run(depth):
        return asyncio.run(build_lesson(service, job, {"document_id": "doc"},
                                        {"source_ids": ["s1"], "title": "工具"}, depth))
    return run, gateway, store, job


def test_only_required_objectives_are_checked_in_quick_mode(task):
    run, gateway, _, _ = task
    assert run("quick")["audits"][0]["passed"]
    assert [[o["concept"] for o in batch] for batch in gateway.reviews] == [["调用"]]
    assert gateway.repairs == []


def test_missing_objective_requests_targeted_repair(task):
    run, gateway, _, _ = task
    gateway.confirm_details = True
    lesson = run("full")
    assert len(gateway.repairs) == 1 and "回退" in gateway.repairs[0][0]
    assert len(gateway.reviews) == 2
    assert lesson["audits"][0]["covered_concepts"] == ["调用", "回退"]
    assert "回退" in lesson["blocks"][0]["body"]


def test_unverified_objective_blocks_checkpoint_and_is_not_cached(task):
    run, gateway, store, job = task
    with pytest.raises(AppError) as failure:
        run("full")
    assert failure.value.code == "QUALITY_REVIEW_FAILED"
    assert store.generation(job)["next"] == 0
    gateway.confirm_details = True
    assert run("full")["audits"][0]["passed"]
    assert len(gateway.reviews) == 3


def test_compatible_saved_version_is_migrated_and_incompatible_version_stops(task, monkeypatch):
    run, gateway, store, job = task
    version_key = job + ":workflow-version"
    store.save_generation(version_key, {"version": "29022fb7530c2d58d7f217bf0e85eddb319e278392ce2be481a0b74d7a654cb3"})
    run("quick")
    assert store.generation(version_key) == {"version": teaching_workflow.WORKFLOW_VERSION}
    monkeypatch.setattr(teaching_workflow, "WORKFLOW_VERSION", "incompatible-version")
    with pytest.raises(AppError) as failure:
        run("quick")
    assert failure.value.code == "WORKFLOW_VERSION_CHANGED"
    assert len(gateway.reviews) == 1
