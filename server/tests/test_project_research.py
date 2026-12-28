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
