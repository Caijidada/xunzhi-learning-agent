from fastapi.testclient import TestClient

from server.app.config import Settings
from server.app.main import create_app


def test_allow_only_local_hostnames_on_reads_and_writes(tmp_path):
    with TestClient(create_app(Settings(tmp_path))) as client:
        for host in ["127.0.0.1:5173", "localhost:8000", "LOCALHOST", "[::1]", "[::1]:8000"]:
            assert client.get("/api/health", headers={"Host": host}).status_code == 200
        for host in ["other.invalid", "localhost.other.invalid:8000", "testserver", "0.0.0.0", "[::2]"]:
            headers = {"Host": host}
            assert client.get("/api/courses/course_demo", headers=headers).status_code == 400
            assert client.put("/api/usage-budget", headers=headers, json={"max_requests": 1}).status_code == 400
        assert client.get("/api/usage-ledger").json()["budget"]["max_requests"] == 120


def test_nonlocal_base_url_is_not_trusted_even_with_local_origin(tmp_path):
    with TestClient(create_app(Settings(tmp_path)), base_url="http://testserver") as client:
        response = client.get("/api/courses/course_demo", headers={"Origin": "http://localhost:5173"})
        assert response.status_code == 400
        assert "course_demo" not in response.text
