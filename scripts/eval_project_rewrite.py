"""Opt-in retrieval evaluation. Exactly one provider attempt per distinct benchmark question."""
import asyncio
import hashlib
import json
import sys
from uuid import uuid4

from server.app.config import ROOT, Settings
from server.app.domain import AppError
from server.app.model_settings import ModelSettings
from server.app.project_research import RewriteRequest, rewrite
from server.app.store import Store
from server.app.usage import UsageLedger


class Once(UsageLedger):
    sent = False

    async def request(self, *args, **kwargs):
        if self.sent:
            raise AppError("评测不重试", "EVAL_ONE_ATTEMPT")
        self.sent = True
        response = await super().request(*args, **kwargs)
        if response.status_code == 429:
            raise AppError("模型限流，停止评测", "MODEL_RATE_LIMIT", 503)
        return response


async def main(split):
    rows = json.load(sys.stdin)
    if split not in {"dev", "sealed"} or len(rows) != (50 if split == "dev" else 20):
        raise SystemExit("Expected a complete benchmark split")
    settings = Settings.load()
    registry = ModelSettings(settings)
    if not registry.resolve("tutor").configured:
        raise SystemExit("请先配置答疑模型")
    store = Store(settings.data_dir)
    folder = ROOT / "artifacts" / "retrieval-results"
    dest = folder / f"{split}-rewrites.json"
    saved = json.loads(dest.read_text()) if dest.exists() else {}
    limit = asyncio.Semaphore(3)

    def save():
        temp = dest.with_suffix(".tmp")
        temp.write_text(json.dumps(saved, ensure_ascii=False, indent=2))
        temp.replace(dest)

    async def one(row):
        key, query = row["id"], row["query"]
        digest = hashlib.sha256(query.encode()).hexdigest()
        async with limit:
            if key in saved:
                if saved[key]["digest"] != digest:
                    raise SystemExit("Question changed. Refusing to reuse a different query.")
                return
            run = uuid4()
            # Reserve before the HTTP request, even across restarts. No credentials or source text.
            saved[key] = {"digest": digest, "terms": [], "anchors": [], "error": "interrupted"}
            save()
            ledger = Once(store)
            try:
                value = await rewrite(RewriteRequest(run=run, question=query), registry, ledger)
                saved[key] = {"digest": digest, **value.model_dump()}
            except AppError as exc:
                saved[key]["error"] = exc.code
            with store.connection() as db:
                usage = db.execute("SELECT model, status, input_tokens, output_tokens, duration_ms, estimated_cost "
                                   "FROM http_usage WHERE job_id=?", ("project_" + run.hex,)).fetchone()
                saved[key]["metrics"] = dict(usage) if usage else None
            save()
            print(key, saved[key].get("error", "ok"), flush=True)
            if saved[key].get("error") in ("MODEL_AUTH", "MODEL_RATE_LIMIT"):
                raise SystemExit("Provider access failed. Stopped early.")

    # Test the first connection before spending the rest of the budget.
    await one(rows[0])
    if saved[rows[0]["id"]].get("error") in ("MODEL_UNAVAILABLE", "EVAL_ONE_ATTEMPT") and not (saved[rows[0]["id"]].get("metrics") or {}).get("input_tokens"):
        raise SystemExit("Provider unavailable. No further requests sent.")
    await asyncio.gather(*(one(row) for row in rows[1:]))


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
