"""Transport retries, output repair and budgeting share one bounded request loop."""
import asyncio
import json
from unittest.mock import AsyncMock

import httpx
import pytest
from pydantic import BaseModel

from server.app import provider
from server.app.config import Settings
from server.app.domain import AppError
from server.app.store import Store
from server.app.usage import Budget, UsageLedger


class Probe(BaseModel):
    ok: bool


def reply(text='{"ok":true}'):
    return httpx.Response(200, json={
        "choices": [{"message": {"content": text}}],
        "usage": {"total_tokens": 12},
    })


@pytest.fixture
def scenario(tmp_path, monkeypatch):
    sleep = AsyncMock()
    monkeypatch.setattr(provider.asyncio, "sleep", sleep)
    ledger = UsageLedger(Store(tmp_path))
    calls = []

    def run(*sequence):
        def respond(request):
            calls.append(json.loads(request.content))
            response = sequence[len(calls) - 1]
            if isinstance(response, Exception):
                raise response
            return response

        gateway = provider.ModelGateway(Settings(tmp_path, api_key="test"), httpx.MockTransport(respond), ledger)
        return asyncio.run(gateway.generate("test", {}, Probe))

    return run, sleep, ledger, calls


def test_timeout_and_rate_limit_backoff_are_accounted_for(scenario):
    run, sleep, ledger, calls = scenario
    value, metrics = run(httpx.ReadTimeout("internal"), httpx.Response(429, headers={"Retry-After": "3"}), reply())
    assert value == {"ok": True}
    assert metrics["calls"] == len(calls) == 3
    assert [c.args[0] for c in sleep.await_args_list] == [0.5, 3]
    assert all(c["messages"] == calls[0]["messages"] for c in calls)
    assert [item["status"] for item in ledger.report()["requests"]] == ["received", "http_error", "failed"]


@pytest.mark.parametrize("status,code", [(401, "MODEL_AUTH"), (403, "MODEL_AUTH"),
                                           (400, "MODEL_UNAVAILABLE"), (429, "MODEL_RATE_LIMIT")])
def test_rejected_requests_or_long_retry_after_stop_immediately(scenario, status, code):
    run, sleep, _, calls = scenario
    with pytest.raises(AppError) as failure:
        run(httpx.Response(status, headers={"Retry-After": "90"}, text="private error"))
    assert failure.value.code == code and "private error" not in failure.value.message
    assert len(calls) == 1
    sleep.assert_not_awaited()


def test_server_errors_are_bounded(scenario):
    run, sleep, _, calls = scenario
    with pytest.raises(AppError) as failure:
        run(httpx.Response(502), httpx.Response(503), httpx.Response(500))
    assert failure.value.code == "MODEL_UNAVAILABLE" and len(calls) == 3
    assert [c.args[0] for c in sleep.await_args_list] == [0.5, 1]


def test_budget_limits_retries(scenario):
    run, _, ledger, calls = scenario
    ledger.save(Budget(max_requests=1))
    with pytest.raises(AppError) as failure:
        run(httpx.Response(503))
    assert failure.value.code == "TASK_BUDGET_EXCEEDED"
    assert len(ledger.report()["requests"]) == len(calls) == 1


def test_repair_retains_draft_and_error_but_does_not_reset_transport_limit(scenario):
    run, _, _, calls = scenario
    draft = '{"ok":'
    value, metrics = run(httpx.Response(503, text="do not repeat"), reply(draft), reply())
    assert value["ok"] and metrics["calls"] == 3 and metrics["usage"]["total_tokens"] == 24
    messages = calls[2]["messages"]
    assert messages[-2] == {"role": "assistant", "content": draft}
    assert "不是完整有效的 JSON" in messages[-1]["content"]
    assert "do not repeat" not in json.dumps(messages)


def test_invalid_output_gets_only_one_repair_and_is_not_exposed(scenario):
    run, _, _, calls = scenario
    draft = "private output" + " " * 30_000
    with pytest.raises(AppError) as failure:
        run(reply(draft), reply(draft))
    assert failure.value.code == "OUTPUT_INVALID"
    assert "private output" not in failure.value.message and len(calls) == 2
    assert len(calls[1]["messages"][-2]["content"]) == provider.MAX_REPAIR_CHARS


def test_no_fourth_call_for_repair_after_two_timeouts(scenario):
    run, _, _, calls = scenario
    with pytest.raises(AppError) as failure:
        run(httpx.ReadTimeout("timeout"), httpx.ReadTimeout("timeout"), reply("{"))
    assert failure.value.code == "OUTPUT_INVALID" and len(calls) == 3
    assert "自动修正" not in failure.value.message
