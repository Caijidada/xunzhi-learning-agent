"""Interview questions do not contain answer fields. Reviews check selection and provenance."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from server.app import project_interview
from server.app.config import Settings
from server.app.main import create_app
from server.app.provider import ModelGateway
from server.app.usage import run_identity

URL = "/api/projects/interview"
QUESTION = {"question": "传入未知编号时，borrow_book 函数如何处理库存？", "source_ids": ["s2"]}
REVIEW = {
    "accuracy": 40, "evidence": 20, "reasoning": 15, "feedback": "返回值正确，补充提前返回的条件会更清楚。",
    "points": ["库存不足时会提前返回。", "后面的扣减分支不会执行。"],
    "source_ids": ["s2", "s1"], "follow_up": "如何测试 borrow_book 的库存边界？",
}


def sample(mode="question"):
    result = {
        "mode": mode, "difficulty": "advanced", "focus_id": "s2",
        "sources": [
            {"path": "web/client.ts", "start": 1, "end": 1, "text": "borrow(999)", "id": "s1"},
            {"path": "service.py", "start": 5, "end": 6, "text": "if count < 1:\n    return '售罄'", "id": "s2"},
        ],
    }
    if mode == "review":
        result.update(question=QUESTION["question"], answer="返回售罄，库存不变。")
    return result


class Fake:
    def __init__(self):
        self.calls = []
        self.reply = None

    async def generate(self, task, context, schema):
        self.calls.append((run_identity.get(), context, schema))
        return self.reply or (QUESTION if context["mode"] == "question" else REVIEW), {}


@pytest.fixture
def fake(tmp_path):
    gateway = Fake()
    with TestClient(create_app(Settings(tmp_path), gateway)) as client:
        yield client, gateway


def test_ask_then_review_sends_only_current_round_and_uses_tutor(fake):
    client, gateway = fake
    assert client.post(URL, json=sample()).json() == QUESTION
    assert client.post(URL, json=sample("review")).json() == {**REVIEW, "score": 75}
    first, second = gateway.calls
    assert first[0][1] == second[0][1] == "tutor"
    assert first[0][0] != second[0][0]
    assert first[1] == sample() and second[1] == sample("review")
    assert first[2].__name__ == "InterviewQuestion" and second[2].__name__ == "InterviewAssessment"
    assert "score" not in second[2].model_fields
    assert set(first[2].model_fields) == {"question", "source_ids"}


def test_rejects_invalid_request_without_echoing_code(fake):
    client, gateway = fake
    src = sample()["sources"][0]
    for update in [
        {"mode": "review"}, {"answer": "不应发送"}, {"difficulty": "other"}, {"question": "旧题"},
        {"mode": "review", "question": "题目", "answer": " "}, {"focus_id": "s9"},
        {"sources": [src, src], "focus_id": None}, {"sources": []},
        {"sources": [{**src, "path": "../a", "id": "s2"}]}, {"sources": [{**src, "end": 9, "id": "s2"}]},
        {"sources": [{**src, "id": f"s{i}", "text": "x"*4000} for i in range(1, 8)]},
        {"sources": [{**src, "path": "a/.env", "id": "s2"}]},
    ]:
        response = client.post(URL, json={**sample(), **update})
        assert response.status_code == 422 and response.json()["error"]["code"] == "PROJECT_INPUT_INVALID"
        assert "borrow(999)" not in response.text and "售罄" not in response.text
    assert not gateway.calls


def test_rejects_secrets_everywhere_before_calling_provider(fake):
    client, gateway = fake
    token = "access_token = 'this-is-test-data'"
    for field in ("question", "answer", "text"):
        body = sample("review")
        if field == "text":
            body["sources"][0][field] = token
        else:
            body[field] = token
        response = client.post(URL, json=body)
        assert response.status_code == 400 and response.json()["error"]["code"] == "PROJECT_SENSITIVE"
        assert "this-is-test-data" not in response.text
    assert not gateway.calls


@pytest.mark.parametrize("mode,reply", [
    ("question", {**QUESTION, "answer": "不要提前给出答案"}),
    ("question", {**QUESTION, "source_ids": ["s1"]}),
    ("review", {**REVIEW, "source_ids": ["s2", "s9"]}),
    ("review", {**REVIEW, "source_ids": ["s1"]}),
    ("review", {**REVIEW, "score": True}),
    ("review", {**REVIEW, "score": 101}),
    ("review", {**REVIEW, "score": 75}),
    ("review", {**REVIEW, "accuracy": True}),
    ("review", {**REVIEW, "accuracy": 51}),
    ("review", {**REVIEW, "evidence": 31}),
    ("review", {**REVIEW, "reasoning": 21}),
    ("review", {**REVIEW, "reasoning": -1}),
    ("review", {k: v for k, v in REVIEW.items() if k != "evidence"}),
    ("review", {**REVIEW, "points": ["", "第二项"]}),
    ("review", {**REVIEW, "follow_up": QUESTION["question"]}),
])
def test_rejects_invalid_score_source_or_leaked_answer(fake, mode, reply):
    client, gateway = fake
    gateway.reply = reply
    response = client.post(URL, json=sample(mode))
    assert response.status_code == 502 and response.json()["error"]["code"] == "OUTPUT_INVALID"
    assert "售罄" not in response.text


@pytest.mark.parametrize("accuracy,evidence,reasoning,total", [(0, 0, 0, 0), (50, 30, 20, 100), (27, 13, 1, 41)])
def test_review_total_is_computed_from_bounded_subscores(fake, accuracy, evidence, reasoning, total):
    client, gateway = fake
    gateway.reply = {**REVIEW, "accuracy": accuracy, "evidence": evidence, "reasoning": reasoning}
    assert client.post(URL, json=sample("review")).json() == {**gateway.reply, "score": total}


def test_interview_records_only_usage(tmp_path, monkeypatch):
    def handle(req):
        body = json.loads(req.content)
        assert body["model"] == "test-interviewer"
        content = json.dumps(REVIEW)
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    def use_mock(settings, ledger):
        return ModelGateway(settings, transport=httpx.MockTransport(handle), ledger=ledger)

    monkeypatch.setattr(project_interview, "ModelGateway", use_mock)
    app = create_app(Settings(tmp_path))
    with TestClient(app) as client:
        config = {"model": "test-interviewer", "api_key": "test-only", "protocol": "chat_completions",
                  "base_url": "https://test.invalid/v1"}
        assert client.put("/api/model-settings/tutor", json=config).is_success
        response = client.post(URL, json=sample("review"))
        assert response.json() == {**REVIEW, "score": 75}
        rows = client.get("/api/usage-ledger").json()["requests"]
        assert len(rows) == 1 and rows[0]["role"] == "tutor"
        with app.state.store.connection() as db:
            dump = "\n".join(db.iterdump())
        for value in ("borrow(999)", QUESTION["question"], sample("review")["answer"], REVIEW["feedback"]):
            assert value not in dump
