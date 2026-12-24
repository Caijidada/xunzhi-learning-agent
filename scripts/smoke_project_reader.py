"""Opt-in provider check. Only the fixed synthetic example below is sent to the configured models."""
import asyncio
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server.app.config import Settings
from server.app.domain import AppError
from server.app.model_settings import ModelSettings
from server.app.project_assist import ProjectRequest, assist
from server.app.store import Store
from server.app.usage import UsageLedger

SOURCES = [
    {"id": "s1", "path": "server/service.py", "start": 5, "end": 6,
     "text": '    if available < 1:\n        return "暂无库存"'},
    {"id": "s2", "path": "server/service.py", "start": 1, "end": 8,
     "text": '''inventory = {1: 2}

def borrow_book(book_id: int):
    available = inventory.get(book_id, 0)
    if available < 1:
        return "暂无库存"
    inventory[book_id] = available - 1
    return "借阅成功"'''},
    {"id": "s3", "path": "server/main.py", "start": 1, "end": 8,
     "text": '''from fastapi import FastAPI
from .service import borrow_book

app = FastAPI()

@app.post("/books/{book_id}/borrow")
def borrow(book_id: int):
    return {"message": borrow_book(book_id)}'''},
]


async def main():
    registry = ModelSettings(Settings.load())
    with tempfile.TemporaryDirectory() as folder:
        ledger = UsageLedger(Store(Path(folder)))
        for mode in ("overview", "ask"):
            question = "如果借的是编号 999 的书，为什么不会扣减库存？" if mode == "ask" else ""
            request = ProjectRequest(mode=mode, question=question, sources=SOURCES,
                                     focus_id="s1" if question else None)
            reply = await assist(request, registry, ledger)
            print(mode, len(reply.blocks), "blocks")
            for block in reply.blocks:
                print(block.title, block.source_ids, block.body)
        print(len(ledger.report()["requests"]), "HTTP requests")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except AppError as exc:
        raise SystemExit(exc.message) from None
