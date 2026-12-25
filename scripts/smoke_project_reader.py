"""Opt-in provider check. Only the fixed synthetic example below is sent to the configured models."""
import asyncio
import argparse
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server.app.config import Settings
from server.app.domain import AppError
from server.app.model_settings import ModelSettings
from server.app.project_assist import ProjectRequest, assist
from server.app.project_interview import InterviewRequest, interview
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


async def main(check_interview=False):
    registry = ModelSettings(Settings.load())
    with tempfile.TemporaryDirectory() as folder:
        ledger = UsageLedger(Store(Path(folder)))
        if check_interview:
            common = dict(sources=SOURCES, focus_id="s1", difficulty="advanced")
            task = await interview(InterviewRequest(mode="question", **common), registry, ledger)
            print("question", task.source_ids, task.question)
            result = await interview(InterviewRequest(
                mode="review", **common, question=task.question,
                answer="编号 999 不存在时读取到 0，提前返回暂无库存。库存为 1 时借阅成功，余量变为 0。"
            ), registry, ledger)
            print("review", result.source_ids, result.score, result.feedback)
            print("follow-up", result.follow_up)
            print(len(ledger.report()["requests"]), "HTTP requests")
            return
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
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--interview", action="store_true", help="Check question and review instead of guidance and Q&A")
    try:
        asyncio.run(main(parser.parse_args().interview))
    except AppError as exc:
        raise SystemExit(exc.message) from None
