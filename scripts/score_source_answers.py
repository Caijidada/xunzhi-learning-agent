"""离线统计人工核对过的回答。运行 python scripts/score_source_answers.py annotations.json

输入为 JSON 数组，每题记录 id、question、answer、human、sources 和 claims。
sources 逐条包含 id 和 text。将回答拆成可核对的单条结论，claims 逐条包含
id、text、source_ids 和 human。无引用的结论也要标注，source_ids 设为空数组。
回答用 correct / partial / wrong。结论按所引原文能证明的程度标为
supported / partial / unsupported。两处都可附同枚举的 model，供计算一致率。
仅第一档计入正确率或支持率。脚本不联网、不推断标签，输出不含原文。
"""
import argparse
import json
from collections import Counter
from pathlib import Path


def _rows(rows, name, *fields, allow_empty=False):
    if not isinstance(rows, list) or (not rows and not allow_empty):
        raise ValueError(f"{name} 必须是数组，题目和结论不能为空")
    seen = set()
    for i, row in enumerate(rows):
        for key in ("id", *fields):
            if not isinstance(row, dict) or not isinstance(row.get(key), str) or not row[key].strip():
                raise ValueError(f"{name}[{i}].{key} 缺失或为空")
        if row["id"] != row["id"].strip() or row["id"] in seen:
            raise ValueError(f"{name}[{i}].id 重复或带首尾空格")
        seen.add(row["id"])
        yield row


def _summary(rows, labels, metric):
    counts = Counter()
    compared = agreed = 0
    for i, row in enumerate(rows):
        if row.get("human") not in labels or ("model" in row and row["model"] not in labels):
            raise ValueError(f"{metric}[{i}] 缺失人工标注或标签无效，允许 {', '.join(labels)}")
        counts[row["human"]] += 1
        if "model" in row:
            compared += 1
            agreed += row["model"] == row["human"]
    return {
        "total": len(rows), "counts": {label: counts[label] for label in labels},
        metric: counts[labels[0]] / len(rows),
        "agreement": {"compared": compared, "agreed": agreed, "rate": agreed / compared if compared else None},
    }


def score(samples):
    answers = list(_rows(samples, "answers", "question", "answer"))
    claims = []
    for i, row in enumerate(answers):
        sources = {s["id"] for s in _rows(row.get("sources"), f"answers[{i}].sources", "text", allow_empty=True)}
        name = f"answers[{i}].claims"
        for j, claim in enumerate(_rows(row.get("claims"), name, "text")):
            ids = claim.get("source_ids")
            if (not isinstance(ids, list) or not all(isinstance(s, str) and s.strip() for s in ids)
                    or len(ids) != len(set(ids))):
                raise ValueError(f"{name}[{j}].source_ids 需要无重复的引用 ID 数组")
            if not sources.intersection(ids) and claim.get("human") != "unsupported":
                raise ValueError(f"{name}[{j}] 无有效引用，只能标为 unsupported")
            if not sources.issuperset(ids) and claim.get("human") == "supported":
                raise ValueError(f"{name}[{j}] 含未知引用，不能标为 supported")
            claims.append(claim)
    return {
        "answers": _summary(answers, ("correct", "partial", "wrong"), "accuracy"),
        "claims": _summary(claims, ("supported", "partial", "unsupported"), "support_rate"),
    }


def _unique_keys(pairs):
    obj = dict(pairs)
    if len(pairs) != len(obj):
        raise ValueError("JSON 含有重复字段")
    return obj


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("annotations", type=Path)
    args = parser.parse_args()
    try:
        rows = json.loads(args.annotations.read_text(encoding="utf-8"), object_pairs_hook=_unique_keys)
        print(json.dumps(score(rows), ensure_ascii=False, indent=2))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
