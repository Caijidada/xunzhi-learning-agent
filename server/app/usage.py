"""Per HTTP request ledger. No prompt, response text or credentials are persisted."""
import asyncio
import json
import time
from contextvars import ContextVar
from pydantic import BaseModel, Field, ConfigDict
from .domain import AppError

run_identity = ContextVar('usage_run', default=('connection-test','test'))

class Budget(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    max_requests: int = Field(default=120, ge=1, le=1000)
    input_per_million: float | None = Field(default=None, ge=0)
    output_per_million: float | None = Field(default=None, ge=0)

class UsageLedger:
    def __init__(self, store):
        self.store=store
        with store.connection() as db:
            db.execute('CREATE TABLE IF NOT EXISTS http_usage(id INTEGER PRIMARY KEY, job_id TEXT, role TEXT, model TEXT, status TEXT, duration_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER, estimated_cost REAL)')
            db.execute('CREATE TABLE IF NOT EXISTS usage_settings(id INTEGER PRIMARY KEY, data TEXT NOT NULL)')

    def budget(self):
        with self.store.connection() as db:
            row=db.execute('SELECT data FROM usage_settings WHERE id=1').fetchone()
        return Budget.model_validate_json(row[0]) if row else Budget()

    def save(self, budget):
        with self.store.connection() as db:
            db.execute('INSERT OR REPLACE INTO usage_settings VALUES(1,?)',(budget.model_dump_json(),))
        return budget.model_dump()

    async def request(self, client, url, payload, headers):
        job_id,role=run_identity.get(); budget=self.budget()
        with self.store.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            count=db.execute('SELECT COUNT(*) FROM http_usage WHERE job_id=?',(job_id,)).fetchone()[0]
            if count>=budget.max_requests:
                raise AppError('本任务已达到模型请求上限，可在设置中调整后继续','TASK_BUDGET_EXCEEDED',409)
            row_id=db.execute('INSERT INTO http_usage(job_id,role,model,status) VALUES(?,?,?,?)',(job_id,role,payload['model'],'running')).lastrowid
        started=time.monotonic();status='failed';input_tokens=output_tokens=cost=None
        try:
            response=await client.post(url,json=payload,headers=headers)
            status='http_error' if response.is_error else 'received'
            try:
                usage=response.json().get('usage',{})
                a,b=usage.get('prompt_tokens',usage.get('input_tokens')),usage.get('completion_tokens',usage.get('output_tokens'))
                if type(a) is int and a>=0: input_tokens=a
                if type(b) is int and b>=0: output_tokens=b
                if input_tokens is not None and output_tokens is not None and budget.input_per_million is not None and budget.output_per_million is not None:
                    cost=(input_tokens*budget.input_per_million+output_tokens*budget.output_per_million)/1_000_000
            except (ValueError,AttributeError,TypeError): pass
            return response
        except asyncio.CancelledError:
            status='cancelled';raise
        finally:
            with self.store.connection() as db:
                db.execute('UPDATE http_usage SET status=?,duration_ms=?,input_tokens=?,output_tokens=?,estimated_cost=? WHERE id=?',(status,round((time.monotonic()-started)*1000),input_tokens,output_tokens,cost,row_id))

    def report(self):
        with self.store.connection() as db:
            rows=[dict(r) for r in db.execute('SELECT * FROM http_usage ORDER BY id DESC LIMIT 200')]
        return {'requests':rows,'budget':self.budget().model_dump()}
