from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from server.app.config import Settings
from server.app.main import create_app
from server.app.usage import run_identity


class Fake:
    def __init__(self):
        self.calls = []
        self.responses = []

    async def generate(self, task, context, schema):
        self.calls.append((run_identity.get(), context))
        return self.responses.pop(0), {}


@pytest.fixture
def api(tmp_path):
    gateway = Fake()
    with TestClient(create_app(Settings(tmp_path), gateway)) as client:
        yield client, gateway


def test_rewrite_uses_only_question_and_rejects_untrusted_terms(api):
    client, gateway = api
    run = uuid4()
    data = {"run": str(run), "question": "同时最多能跑几个请求？"}
    good = {"terms": ["semaphore", "max_workers"], "anchors": []}
    gateway.responses = [good, {**good, "terms": ["../../.env"]}, {**good, "terms": ["cat /tmp/a"]}]
    url = "/api/projects/rewrite"
    assert client.post(url, json=data).json() == good
    assert gateway.calls == [(("project_" + run.hex, "tutor"), {"question": data["question"]})]
    assert client.post(url, json={**data, "question": "password='should_not_leak'"}).status_code == 400
    assert client.post(url, json={**data, "sources": []}).status_code == 422
    assert len(gateway.calls) == 1
    for _ in range(2):
        assert client.post(url, json=data).status_code == 502


STEP = "/api/projects/research"


def payload():
    return {"run": str(uuid4()), "mode": "ask", "question": "谁调用了写入方法？",
            "sources": [{"id": "s1", "path": "ui.ts", "start": 1, "end": 1, "text": "send()"}],
            "round": 1, "trail": [], "focus_id": "s1"}


def decision(ref="s1"):
    return {"action": "answer", "blocks": [{"title": "发送", "body": "这里调用了 send。", "source_ids": [ref]}]}


def audit(verdict="supported", quote="send()"):
    return {"claims": [{"index": 0, "verdict": verdict, "source_id": "s1", "quote": quote}]}


def test_lookup_and_support_audit_share_request_budget_and_preserve_focus(api):
    client, fake = api
    data = payload()
    fake.responses = [{"action": "definition", "query": "send"}, decision(), audit()]
    assert client.post(STEP, json=data).json()["action"] == "definition"
    data["sources"].append({"id": "s2", "path": "impl.ts", "text": "function send() {}", "start": 8, "end": 8})
    data.update(round=2, trail=[{"action": "definition", "query": "send", "added": 1}])
    answer = client.post(STEP, json=data).json()
    assert answer["claims"][0]["quote"] == "send()"
    assert {t[0] for t in fake.calls} == {("project_" + data["run"].replace("-", ""), "tutor")}
    assert [s["id"] for s in fake.calls[-1][1]["sources"]] == ["s1"]
    fake.responses = [decision("s2"), decision("s9")]
    for _ in range(2):
        assert client.post(STEP, json=data).status_code == 502


@pytest.mark.parametrize("verdict,quote", [("unsupported", None), ("partial", "send()"), ("supported", "send(1)")])
def test_unsupported_or_fabricated_claim_is_not_displayed(api, verdict, quote):
    client, fake = api
    fake.responses = [decision(), audit(verdict, quote)]
    response = client.post(STEP, json=payload()).json()
    assert response["action"] == "insufficient" and not response["blocks"] and not response["claims"]


def test_loop_limits_and_malicious_requests(api):
    client, fake = api
    data = payload()
    data["sources"][0]["text"] = "password='sensitive_value'"
    assert client.post(STEP, json=data).status_code == 400
    data = payload()
    assert client.post(STEP, json={**data, "round": 6}).status_code == 422
    assert client.post(STEP, json={**data, "round": 3}).status_code == 422
    assert not fake.calls
    fake.responses = [{"action": "callers", "query": "../../env"}, {"action": "run", "query": "send"},
                      {"action": "callers", "query": "send"}, {"action": "search", "query": "find"}]
    for _ in range(2):
        assert client.post(STEP, json=data).status_code == 502
    data.update(round=2, trail=[{"action": "callers", "query": "send", "added": 0}])
    assert client.post(STEP, json=data).json()["action"] == "insufficient"
    data.update(round=5, trail=[{"action": "search", "query": "query" + str(i), "added": 0} for i in range(4)])
    assert client.post(STEP, json=data).json()["action"] == "insufficient"


def test_never_forward_code_to_a_different_model_mid_search(tmp_path):
    settings = Settings(tmp_path, api_key="synthetic")
    with TestClient(create_app(settings)) as client:
        expected = {"base_url": "https://previous.invalid", "model": "previous"}
        resp = client.post(STEP, json={**payload(), "expected": expected})
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "MODEL_CHANGED"
        assert not client.get("/api/usage-ledger").json()["requests"]
