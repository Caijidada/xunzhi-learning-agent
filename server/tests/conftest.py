"""Use the real local Host policy for in-process API tests."""
import pytest
from fastapi.testclient import TestClient


@pytest.fixture(autouse=True)
def local_test_client(monkeypatch):
    # Keep explicit base URLs intact, including the negative Host tests.
    original = TestClient.__init__

    def init(self, app, base_url="http://127.0.0.1", *args, **kwargs):
        original(self, app, base_url, *args, **kwargs)

    monkeypatch.setattr(TestClient, "__init__", init)
