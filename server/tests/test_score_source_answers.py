"""Synthetic fixtures exercise the scorer, not the quality of a live model."""
import json
import subprocess
import sys
from pathlib import Path

import pytest

from scripts.score_source_answers import score


def sample(identifier="q1"):
    return {
        "id": identifier, "question": "最多同时处理几个任务？", "answer": "最多两个。",
        "human": "correct", "sources": [{"id": "s1", "text": "Semaphore(2)"}],
        "claims": [{"id": "c1", "text": "最多两个。", "source_ids": ["s1"], "human": "supported"}],
    }


def test_same_keywords_do_not_override_human_judgment_and_partial_is_its_own_bin():
    a, b, c = sample(), sample("q2"), sample("q3")
    b.update(answer="至少两个。", human="wrong", model="correct")
    b["claims"][0].update(text=b["answer"], human="unsupported", model="supported")
    c.update(answer="最多两个。可能按优先级排队。", human="partial", model="partial")
    c["claims"].append({"id": "c2", "text": "按优先级排队。", "source_ids": ["s1"],
                        "human": "partial", "model": "partial"})
    result = score([a, b, c])
    assert result["answers"]["accuracy"] == 1 / 3
    assert result["claims"]["support_rate"] == 2 / 4
    assert result["claims"]["counts"] == {"supported": 2, "partial": 1, "unsupported": 1}
    for summary in result.values():
        assert summary["agreement"] == {"compared": 2, "agreed": 1, "rate": 0.5}


@pytest.mark.parametrize("key", ["human", "claims", "sources", "claims.human", "claims.source_ids"])
def test_incomplete_annotations_fail(key):
    row = sample()
    target = row["claims"][0] if "." in key else row
    target.pop(key.split(".")[-1])
    with pytest.raises(ValueError):
        score([row])


def test_duplicate_ids_and_invalid_labels_fail():
    row = sample()
    for invalid in ([], [row, row], [dict(row, claims=row["claims"] * 2)], [dict(row, sources=row["sources"] * 2)],
                    [dict(row, claims=[])], [dict(row, model="maybe")], [dict(row, human="")]):
        with pytest.raises(ValueError):
            score(invalid)


@pytest.mark.parametrize("ids", [[], ["missing"]])
def test_uncited_claims_count_as_unsupported(ids):
    row = sample()
    row["claims"][0]["source_ids"] = ids
    with pytest.raises(ValueError):
        score([row])
    row["claims"][0]["human"] = "unsupported"
    result = score([row])
    assert result["claims"]["support_rate"] == 0
    assert result["answers"]["agreement"]["rate"] is None


@pytest.mark.parametrize("ids", [["s1", "s1"], ["s1", "unknown"]])
def test_duplicate_or_unknown_citations_never_pass_as_fully_supported(ids):
    row = sample()
    row["claims"][0]["source_ids"] = ids
    with pytest.raises(ValueError):
        score([row])


def test_cli_outputs_only_summary_and_refuses_duplicate_json_keys(tmp_path):
    path = tmp_path / "annotations.json"
    script = Path(__file__).resolve().parents[2] / "scripts" / "score_source_answers.py"
    args = [sys.executable, str(script), str(path)]
    path.write_text(json.dumps([sample()]), encoding="utf-8")
    result = subprocess.run(args, check=True, capture_output=True, text=True)
    assert json.loads(result.stdout) == score([sample()])
    assert "Semaphore" not in result.stdout
    path.write_text('[{"human":"correct","human":"wrong"}]', encoding="utf-8")
    result = subprocess.run(args, capture_output=True, text=True)
    assert result.returncode and "重复字段" in result.stderr
