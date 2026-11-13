import asyncio
import httpx
import pytest
from server.app.usage import UsageLedger, Budget, run_identity
from server.app.store import Store
from server.app.domain import AppError


def test_request_budget_and_unknown_usage(tmp_path):
    ledger=UsageLedger(Store(tmp_path));ledger.save(Budget(max_requests=1))
    async def run():
        token=run_identity.set(('job','tutor'))
        try:
            async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req:httpx.Response(429,json={}))) as client:
                await ledger.request(client,'https://example.com',{'model':'test'},{})
                with pytest.raises(AppError) as exc:
                    await ledger.request(client,'https://example.com',{'model':'test'},{})
                assert exc.value.code=='TASK_BUDGET_EXCEEDED'
        finally:run_identity.reset(token)
    asyncio.run(run())
    rows=ledger.report()['requests']
    assert len(rows)==1 and rows[0]['status']=='http_error'
    assert rows[0]['input_tokens'] is None and rows[0]['estimated_cost'] is None


def test_usage_cost_keeps_original_rate(tmp_path):
    ledger=UsageLedger(Store(tmp_path));ledger.save(Budget(input_per_million=2,output_per_million=4))
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req:httpx.Response(200,json={'usage':{'prompt_tokens':100,'completion_tokens':200}}))) as client:
            await ledger.request(client,'https://example.com',{'model':'test'},{})
    asyncio.run(run())
    ledger.save(Budget(input_per_million=10,output_per_million=20))
    assert ledger.report()['requests'][0]['estimated_cost']==pytest.approx(.001)


def test_cancellation_is_recorded_without_inventing_usage(tmp_path):
    ledger=UsageLedger(Store(tmp_path))
    async def run():
        reached=asyncio.Event()
        async def respond(request):
            reached.set();await asyncio.Event().wait()
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            task=asyncio.create_task(ledger.request(client,'https://example.com',{'model':'test'},{}))
            await reached.wait();task.cancel()
            with pytest.raises(asyncio.CancelledError):await task
    asyncio.run(run())
    row=ledger.report()['requests'][0]
    assert row['status']=='cancelled' and row['input_tokens'] is None
