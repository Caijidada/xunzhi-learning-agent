import asyncio

import pytest

from server.app.config import Settings
from server.app.demo import DEMO_ID, DOC_ID, seed_demo
from server.app.materials import _book_index, retrieve, tutor_sources
from server.app.service import LearningService
from server.app.source_tools import SourceRequest, SourceTools
from server.app.store import Store


def chunk(page, text, title="学习记忆"):
    return {"id": f"c{page}", "page": page, "title": title, "text": text}


def test_non_matching_preferred_unit_is_not_a_hit():
    book = [chunk(0, "用户可以用工具查找信息。"), chunk(1, "模型使用上下文。")]
    for question in ("今天北京天气怎么样？", "支付宝验签是怎么做的？", "工具 quantum banana", "什么？", "..."):
        assert retrieve(book, question, ["c0", "c1"]) == []
    assert retrieve(book, "模型", ["c0"], limit=1) == [book[1]]
    assert retrieve(book, "模型", limit=0) == []


def test_cross_page_context_keeps_physical_citations_and_respects_gaps_and_headings():
    book = [chunk(0, "使用过程中的"), chunk(1, "短期记忆需要"), chunk(2, "随着对话不断更新。")]
    hits = retrieve(book, "短期记忆是什么？", limit=3)
    assert hits[0] == book[1]
    assert {c["id"]: c["page"] for c in hits} == {"c0": 0, "c1": 1, "c2": 2}
    assert len(retrieve(book, "短期记忆", limit=2)) == 2
    book = [chunk(0, "前一章", "准备工作"), chunk(1, "短期记忆"), chunk(3, "扫描件后面的内容")]
    assert retrieve(book, "短期记忆") == [book[1]]
    no_toc = [chunk(1, "短期记忆", "第 2 页"), chunk(2, "接上页的解释", "第 3 页")]
    assert retrieve(no_toc, "短期记忆") == no_toc


def test_index_is_shared_across_queries_but_invalidated_by_edited_book():
    _book_index.cache_clear()
    book = [chunk(0, "Agent 上下文")]
    assert retrieve(book, "Agent") == book
    same_text = [dict(book[0], id="other-book")]
    assert retrieve(same_text, "上下文") == same_text
    assert _book_index.cache_info().hits == 1
    book[0]["text"] = "改版后介绍工具"
    assert retrieve(book, "上下文") == []
    assert retrieve(book, "工具") == book
    assert _book_index.cache_info().misses == 2


@pytest.mark.parametrize("message", [
    "这里我还是不太明白，可以换一种方式讲讲吗？",
    "能给我一个贴近日常生活的例子吗？",
    "请帮我理解这段内容。若关系或变化适合演示，请放到演示区；否则选择更清楚的讲法。",
    "为什么？",
])
def test_contextual_followup_uses_previous_citations_and_selection_wins(message):
    book = [chunk(0, "上下文"), chunk(1, "生成讲义"), chunk(2, "调用模型")]
    context = (["c0"], ["c1"], ["absent", "c2"])
    assert tutor_sources(book, message, "", *context)[0] == book[2]
    assert tutor_sources(book, message, "原文未出现的类比", *context)[0] == book[1]
    assert tutor_sources(book, "这里讲到了支付宝验签吗？", "", *context) == []


@pytest.mark.parametrize("configured", [True, False])
def test_no_hit_turn_is_recorded_without_model_call_or_made_up_sources(tmp_path, configured):
    class ForbiddenGateway:
        async def generate(self, *_):
            pytest.fail("a negative search must not consume a model request")

    store = Store(tmp_path)
    seed_demo(store)
    query = "今天北京天气怎么样？"
    assert SourceTools(store, DOC_ID).execute(SourceRequest(action="search", query=query)) == []
    service = LearningService(Settings(tmp_path, api_key="stub" if configured else ""), store, ForbiddenGateway())
    request = {"message": query, "unit_id": "demo_unit_1", "request_id": "missing-evidence"}

    async def submit():
        job = service.submit("missing-evidence", "tutor", {"course_id": DEMO_ID, "request": request})
        await service.tasks[job["id"]]
        return store.job(job["id"])

    job = asyncio.run(submit())
    assert job["status"] == "completed"
    assert job["result"]["metrics"] == {}
    response = job["result"]["response"]
    assert response["action"] == "clarify"
    assert "未找到" in response["reason"]
    assert response["blocks"][0]["source_ids"] == []
    assert store.turns(DEMO_ID)[0]["data"]["response"] == response
    assert store.progress(DEMO_ID)["version"] == 0
