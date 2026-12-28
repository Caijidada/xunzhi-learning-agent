import asyncio

import httpx
import pytest

from scripts.eval_project_rewrite import Once
from server.app.domain import AppError
from server.app.store import Store


@pytest.mark.parametrize("status", [200, 429])
def test_only_one_provider_attempt_per_benchmark_question(tmp_path, status):
    async def run():
        ledger = Once(Store(tmp_path))
        transport = httpx.MockTransport(lambda _: httpx.Response(status))
        async with httpx.AsyncClient(transport=transport) as client:
            args = (client, "https://mock.invalid", {"model": "mock"}, {})
            if status == 429:
                with pytest.raises(AppError) as error:
                    await ledger.request(*args)
                assert error.value.code == "MODEL_RATE_LIMIT"
            else:
                await ledger.request(*args)
            with pytest.raises(AppError) as error:
                await ledger.request(*args)
            assert error.value.code == "EVAL_ONE_ATTEMPT"
            assert len(ledger.report()["requests"]) == 1

    asyncio.run(run())
