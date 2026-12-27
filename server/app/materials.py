"""Text extraction and grounded retrieval; reuse pypdf, jieba and rank-bm25."""
import re
from bisect import bisect_right
from functools import lru_cache
from pathlib import Path
import jieba
from pypdf import PdfReader
from rank_bm25 import BM25L
from .domain import AppError

jieba.setLogLevel(40)


def split_page_text(text, target=1000):
    """Keep line boundaries and all characters; long individual lines remain bounded."""
    chunks=[];current=''
    for line in text.splitlines(keepends=True):
        if current and len(current)+len(line)>target:
            chunks.append(current);current=''
        while len(line)>target:
            chunks.append(line[:target]);line=line[target:]
        current+=line
    if current:chunks.append(current)
    return chunks


def parse_pdf(path: Path, document_id: str):
    try:
        reader = PdfReader(path)
        if reader.is_encrypted and not reader.decrypt(""):
            raise AppError("这份 PDF 需要密码，请先解锁后上传", "PDF_ENCRYPTED")
        if len(reader.pages) > 600:
            raise AppError("首版支持最多 600 页的 PDF，请拆分后导入", "PDF_TOO_LARGE")
        outline = []

        def walk(items, depth=0):
            for item in items:
                if isinstance(item, list):
                    walk(item, depth + 1)
                else:
                    try:
                        page = reader.get_destination_page_number(item)
                        if page is not None and 0 <= page < len(reader.pages):
                            outline.append({"title": str(item.title).strip(), "page": page, "depth": depth})
                    except (ValueError, TypeError, KeyError, AttributeError):
                        continue

        walk(reader.outline)
        outline.sort(key=lambda x: x["page"])
        chunks, missing, warnings = [], [], []
        starts = [h["page"] for h in outline]
        for i, page in enumerate(reader.pages):
            try:
                text = page.extract_text() or ""
            except Exception:
                text = ""
                warnings.append(f"文件第 {i + 1} 页提取失败")
            text = text.replace("\x00", "").strip()
            if len(text) < 30:
                missing.append(i + 1)
                continue
            index = bisect_right(starts, i) - 1
            title = outline[index]["title"] if index >= 0 else f"第 {i + 1} 页"
            # Keep each chunk within a physical page: exact page citations remain stable.
            for j, snippet in enumerate(split_page_text(text)):
                if snippet.strip():
                    chunks.append({"id": f"{document_id}_p{i}_c{j}", "page": i, "title": title, "text": snippet})
        if not chunks:
            raise AppError("未提取到可读文本。这可能是扫描版 PDF，首版尚未接入 OCR。", "NO_TEXT")
        title = str(reader.metadata.title or path.stem) if reader.metadata else path.stem
        return {"title": title, "pages": len(reader.pages), "outline": outline, "missing_pages": missing, "warnings": warnings}, chunks
    except AppError:
        raise
    except Exception as exc:
        raise AppError("无法解析这份 PDF，请检查文件是否完整", "PDF_INVALID") from exc


def build_units(document, chunks, course_id):
    headings = [h for h in document["outline"] if h["depth"] <= 1]
    if not headings:
        # A navigable fallback, labelled as page groups rather than fabricated chapter titles.
        headings = [{"title": f"第 {p + 1}–{min(p + 4, document['pages'])} 页", "page": p, "depth": 0} for p in range(0, document["pages"], 4)]
    units, chapter, chapter_title = [], 0, "开始学习"
    for i, heading in enumerate(headings):
        if heading["depth"] == 0:
            chapter += 1
            chapter_title = heading["title"]
        start = heading["page"]
        end = headings[i + 1]["page"] if i + 1 < len(headings) else document["pages"]
        if end == start and heading["depth"] == 0:
            continue
        source_ids = [c["id"] for c in chunks if start <= c["page"] < max(start + 1, end)]
        if not source_ids:
            continue
        units.append({"id": f"{course_id}_u{len(units)}", "title": heading["title"], "chapter": max(chapter, 1),
                      "chapter_title": chapter_title, "source_ids": source_ids, "page_start": start + 1,
                      "page_end": max(start + 1, end), "minutes": 10})
    return units


def tokenize(text):
    return [t.lower() for t in jieba.lcut(text) if re.search(r"[\w\u4e00-\u9fff]", t)]


# Prompt scaffolding is not evidence. Keep meaningful single-token queries
# (e.g. "栈", "C", "Agent") and never turn a course preference into a hit.
_MIN_COVERAGE = 0.4
_FILLER = frozenset("""
    是 什么 为什么 怎么 如何 怎样 怎么样 哪个 哪些 哪里 为何 哪 么 呢 吗 嘛 啊 吧 呀 的 地 得 了 和 与 或
    这 这个 那 那个 这段 这里 那里 这些 那些 它 它们 他 她 我 你 我们 请 请问 帮 给 一下 一个 一种 有 在
    可以 能 不能 需要 还 又 再 还是 是不是 有什么 有没有 会 不 就 也 都 用 一次 做 要 对 于 但 如果
    解释 解释一下 介绍 说明 讲 讲讲 说 说说 告诉 想 知道 理解 意思 作用 内容 问题
    a an the what why how do does is are can for to and of in this that please explain
""".split())
_FOLLOW_UP = frozenset("""
    本 本节 章节 节 重点 回顾 总结 复习 上面 刚才 上 一步 这部分 部分 段 代码 句 句话 点 之前 刚刚
    懂 不懂 明白 没有 不太 没 太 真 具体 简单 更 清楚 简单点 通俗 通俗易懂 些 抽象 看懂
    例子 举例 举个 举 举例说明 类比 比喻 个 贴近 日常生活 方式 换 换个 再换 角度 说说看 详细 展开
    继续 演示 动画 图 用图 若 关系 变化 适合 放到 区 否则 选择 讲法 出 一道 题 练习 区别 之间
    再来一个 怎么回事 但是 重新 换种 具体一点 还要 详细点 讲解 一遍 没懂
    again example more
""".split())


@lru_cache(maxsize=3)
def _book_index(texts):
    # Immutable content keys also invalidate on re-import and backup restore.
    # No source IDs, user questions or responses are stored in the index.
    # BM25L uses positive IDF even for a book consisting of just one chunk.
    return BM25L([tokenize(text) or [""] for text in texts])


def retrieve(chunks, query, preferred_ids=(), limit=6):
    if not chunks or limit <= 0:
        return []
    terms = list(dict.fromkeys(t for t in tokenize(query) if t not in _FILLER))
    if not terms:
        return []
    index = _book_index(tuple(c["text"] for c in chunks))
    known = [term for term in terms if term in index.idf]
    if len(known) / len(terms) < _MIN_COVERAGE:
        return []
    scores = index.get_scores(known)
    preferred = set(preferred_ids)
    # A relative score alone always returns something. Require at least 40%
    # lexical coverage before considering a small current-unit ranking boost.
    candidates = []
    for i, score in enumerate(scores):
        if score <= 0:
            continue
        coverage = sum(t in index.doc_freqs[i] for t in known) / len(terms)
        if coverage >= _MIN_COVERAGE:
            candidates.append((i, score * coverage * (1.2 if chunks[i]["id"] in preferred else 1)))
    if not candidates:
        return []
    candidates.sort(key=lambda item: item[1], reverse=True)
    best = candidates[0][0]
    # Preserve each original source and page. Never bridge a skipped scan or
    # a new titled chapter, and never add neighbours to an empty search.
    neighbours = []
    for i in (best + 1, best - 1):
        if not 0 <= i < len(chunks):
            continue
        current, other = chunks[best], chunks[i]
        if "page" not in current or "page" not in other:
            continue
        if abs(other["page"] - current["page"]) > 1:
            continue
        if current.get("title") != other.get("title") and not all(
            c.get("title") == f"第 {c['page'] + 1} 页" for c in (current, other)
        ):
            continue
        neighbours.append(i)
    # Reserve at most two slots for context, leaving at least half for hits.
    ranked = [i for i, _ in candidates]
    keep = max(1, limit - min(len(neighbours), limit // 2))
    order = dict.fromkeys(ranked[:keep] + neighbours + ranked[keep:])
    return [chunks[i] for i in list(order)[:limit]]


def tutor_sources(chunks, message, selected_text, unit_ids, block_ids, last_ids, limit=6):
    """Use explicit anchors only for a selection or a context-dependent request."""
    words = set(tokenize(message))
    selection = selected_text.strip()
    if not selection and not (words and words <= _FILLER | _FOLLOW_UP):
        return retrieve(chunks, message, unit_ids, limit)

    by_id = {c["id"]: c for c in chunks}
    if selection:
        # A selected explanation may be paraphrased or generated code.
        # Its block's verified source IDs survive a lexical miss.
        matches = retrieve(chunks, selection, unit_ids, limit)
        anchors = [*block_ids, *(c["id"] for c in matches)]
    else:
        anchors = [*last_ids, *block_ids]
    ids = dict.fromkeys([*anchors, *unit_ids])
    return [by_id[i] for i in ids if i in by_id][:limit]
