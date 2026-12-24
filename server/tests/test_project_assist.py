"""Project snippets are ephemeral. Only request accounting belongs in the database."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from server.app import project_assist
from server.app.config import Settings
from server.app.main import create_app
from server.app.provider import ModelGateway
from server.app.usage import run_identity


URL = "/api/projects/assist"


def request_body():
    return {
        "mode": "ask",
        "question": "点发送后，后端做了什么？",
        "sources": [
            {"id": "s1", "path": "web/api.ts", "start": 8, "end": 8, "text": "send('/save')"},
            {"id": "s2", "path": "server/main.py", "start": 42, "end": 43,
             "text": "def save():\n    write_record()"},
        ],
        "focus_id": "s2",
        "history": [{"question": "这是界面吗？", "answer": "第一个文件负责发请求。"}],
    }


def reply(*citations):
    return {"blocks": [{"title": "保存记录", "body": "收到请求后调用写入函数。", "source_ids": list(citations)}]}


class FakeGateway:
    def __init__(self):
        self.calls = []
        self.answer = reply("s2", "s1")

    async def generate(self, task, context, schema):
        self.calls.append((run_identity.get(), context))
        return self.answer, {}


@pytest.fixture
def fake(tmp_path):
    gateway = FakeGateway()
    with TestClient(create_app(Settings(tmp_path), gateway)) as client:
        yield client, gateway


def test_focus_history_and_cross_file_links_are_preserved(fake):
    client, gateway = fake
    payload = request_body()
    response = client.post(URL, json=payload)
    assert response.status_code == 200
    assert response.json() == reply("s2", "s1")
    identity, context = gateway.calls[0]
    assert identity[1] == "tutor" and context == payload


def test_role_routing_real_protocol_and_no_source_storage(tmp_path, monkeypatch):
    requests = []

    def handle(req):
        data = json.loads(req.content)
        requests.append((req.url.path, data["model"]))
        text = json.dumps(reply("s2"))
        if req.url.path == "/v1/messages":
            return httpx.Response(200, json={"content": [{"type": "text", "text": text}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

    def use_mock(settings, ledger):
        return ModelGateway(settings, transport=httpx.MockTransport(handle), ledger=ledger)

    monkeypatch.setattr(project_assist, "ModelGateway", use_mock)
    app = create_app(Settings(tmp_path))
    with TestClient(app) as client:
        for role, protocol in (("tutor", "chat_completions"), ("planner", "anthropic")):
            config = {"base_url": "https://test.invalid/v1", "model": f"custom-{role}",
                      "protocol": protocol, "api_key": "test-credential"}
            assert client.put(f"/api/model-settings/{role}", json=config).is_success
        payload = request_body()
        assert client.post(URL, json=payload).json() == reply("s2")
        assert client.post(URL, json={**payload, "mode": "overview", "question": ""}).is_success
        assert requests == [("/v1/chat/completions", "custom-tutor"), ("/v1/messages", "custom-planner")]
        ledger = client.get("/api/usage-ledger").json()["requests"]
        assert [row["role"] for row in ledger] == ["planner", "tutor"]
        assert ledger[0]["job_id"] != ledger[1]["job_id"]
        with app.state.store.connection() as db:
            dump = "\n".join(db.iterdump())
        for marker in ("write_record", "web/api.ts", payload["question"], "test-credential"):
            assert marker not in dump


@pytest.mark.parametrize("path", [
    "/etc/passwd", "C:/folder/app.java", r"src\main.py", "../x", "src/.env.local",
    ".git/config", "src/keys/token.json", "src/client-secret.yml", "id_rsa", "db/test.sqlite3",
])
def test_reject_unsafe_paths_without_echoing_source(fake, path):
    client, gateway = fake
    payload = request_body()
    payload["sources"][0]["path"] = path
    response = client.post(URL, json=payload)
    assert response.status_code == 422 and response.json()["error"]["code"] == "PROJECT_INPUT_INVALID"
    assert "write_record" not in response.text and "/save" not in response.text
    assert not gateway.calls


def test_check_secrets_in_questions_history_and_sources(fake):
    client, gateway = fake
    for secret in ("api_key = 'do-not-ever-send'", "-----BEGIN OPENSSH PRIVATE KEY-----",
                   "ghp_123456789012345678901234", "sk-abcde1234567890123",
                   "mongodb://user:pw@remote/db", "Authorization: Bearer 12345678901234567890"):
        payload = request_body()
        payload["sources"][0]["text"] = secret
        for body in (payload, {**request_body(), "question": secret},
                     {**request_body(), "history": [{"question": "看这里", "answer": secret}]}):
            response = client.post(URL, json=body)
            assert response.status_code == 400 and response.json()["error"]["code"] == "PROJECT_SENSITIVE"
            assert secret not in response.text
    assert not gateway.calls


def test_reject_inconsistent_or_excessive_context_before_call(fake):
    client, gateway = fake
    payload = request_body()
    source = payload["sources"][0]
    maximum = [{**source, "id": f"s{i}", "text": "a" * 4000} for i in range(1, 7)]
    for update in (
        {"sources": []}, {"sources": [source, source]}, {"focus_id": "s3"}, {"question": "  "},
        {"sources": [{**source, "start": 0}]}, {"sources": [{**source, "text": "a\nb"}]},
        {"sources": [{**source, "text": "a" * 4001}]}, {"history": payload["history"] * 5},
        {"sources": maximum + [{**source, "id": "s7"}]},
        {"sources": [{**source, "id": f"s{i}"} for i in range(1, 14)]},
    ):
        response = client.post(URL, json={**payload, "focus_id": None, **update})
        assert response.status_code == 422 and "/save" not in response.text
    assert not gateway.calls
    assert client.post(URL, json={**payload, "sources": maximum}).is_success


@pytest.mark.parametrize("result", [
    reply("s1"), reply("s2", "s3"), reply(), {"blocks": []},
    {"blocks": reply("s2")["blocks"] + reply("unknown")["blocks"]},
])
def test_rejects_misleading_answers_including_wrong_selection(fake, result):
    client, gateway = fake
    gateway.answer = result
    response = client.post(URL, json=request_body())
    assert response.status_code == 502 and response.json()["error"]["code"] == "OUTPUT_INVALID"


def test_no_config_is_specific_to_selected_role(tmp_path, monkeypatch):
    monkeypatch.delenv("LLM_TUTOR_API_KEY", raising=False)
    with TestClient(create_app(Settings(tmp_path))) as client:
        response = client.post(URL, json=request_body())
        assert response.status_code == 503 and response.json()["error"]["code"] == "MODEL_NOT_CONFIGURED"
        assert "辅导答疑" in response.text
        assert client.get("/api/usage-ledger").json()["requests"] == []


def test_provider_error_does_not_echo_code_or_remote_message(tmp_path):
    def fail(req):
        return httpx.Response(403, text="private-model-message " + req.content.decode())

    settings = Settings(tmp_path, "test-key")
    gateway = ModelGateway(settings, transport=httpx.MockTransport(fail))
    with TestClient(create_app(settings, gateway)) as client:
        response = client.post(URL, json=request_body())
        assert response.status_code == 503 and response.json()["error"]["code"] == "MODEL_AUTH"
        assert "private-model-message" not in response.text and "write_record" not in response.text
