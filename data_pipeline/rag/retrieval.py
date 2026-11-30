"""Truy hồi theo đoạn: PostgreSQL FTS + pgvector cosine embedding (Ollama bge-m3), gộp RRF."""
import json
import logging
import math
import os
import re
import urllib.request

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://host.docker.internal:11434")
EMBED_MODEL = os.environ.get("EMBED_MODEL", "bge-m3")
log = logging.getLogger(__name__)

JOIN = "FROM chunks c JOIN files f ON f.id = c.file_id"
COLS = (
    "c.id AS chunk_id, c.file_id, c.loc, c.source, c.text, "
    "f.name, f.kind, f.collection, f.taken_at, f.mtime, f.lat, f.lon"
)
# qwen viết "#12", "(#12)", "[#12@00:02:10]", "#12 @ trang 3"; loc chỉ nhận các dạng trong contract
CITE = re.compile(
    r"#(\d{1,18})(?:\s*@\s*(\d{1,2}:\d{2}(?::\d{2})?|(?:trang|slide) \d+|[^\]\)\n|@]+? dòng \d+))?",
    re.I,
)


def _vec_literal(vec: list[float]) -> str:
    return "[" + ",".join(f"{x:.7g}" for x in vec) + "]"


def embed(texts: list[str]) -> list[list[float]]:
    """-> list vector float đã chuẩn hóa L2. Lỗi mạng/Ollama -> raise."""
    req = urllib.request.Request(
        f"{OLLAMA_URL}/api/embed",
        json.dumps({"model": EMBED_MODEL, "input": texts}).encode(),
        {"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=300) as r:
        vecs = json.load(r)["embeddings"]
    out = []
    for v in vecs:
        n = math.sqrt(sum(x * x for x in v)) or 1.0
        out.append([x / n for x in v])
    return out


def embed_pending(conn, batch: int = 32) -> int:
    done = 0
    while True:
        rows = conn.execute(
            "SELECT id, text FROM chunks WHERE embedding IS NULL LIMIT %s",
            (batch,),
        ).fetchall()
        if not rows:
            break
        try:
            vecs = embed([r["text"] or " " for r in rows])
        except Exception as e:  # Ollama tắt / thiếu model: lần scan sau embed tiếp
            log.warning("embed lỗi sau %d chunk: %s", done, e)
            return done
        with conn.cursor() as cur:
            cur.executemany(
                "UPDATE chunks SET embedding = %s::vector WHERE id = %s",
                [(_vec_literal(v), r["id"]) for v, r in zip(vecs, rows)],
            )
        conn.commit()
        done += len(rows)
    return done


def search(conn, question: str, collection, k: int = 30) -> list[dict]:
    """Hybrid search: PostgreSQL full-text (unaccent) + pgvector cosine distance, merged by RRF."""
    cols = [collection] if isinstance(collection, str) else collection
    if cols is not None and len(cols) == 0:
        return []
    where = "AND f.collection = ANY(%s)" if cols is not None else ""
    args = [list(cols)] if cols is not None else []
    ranks: list[list[int]] = []

    words = [w for w in re.findall(r"\w+", question.lower()) if len(w) > 1][:30]
    if words:
        query_expr = " | ".join(words)
        fts_rows = conn.execute(
            f"""
            SELECT c.id,
                   ts_rank_cd(to_tsvector('simple', mf_unaccent(c.text)),
                              to_tsquery('simple', mf_unaccent(%s))) AS rank
            {JOIN}
            WHERE to_tsvector('simple', mf_unaccent(c.text)) @@ to_tsquery('simple', mf_unaccent(%s))
              {where}
            ORDER BY rank DESC
            LIMIT 200
            """,
            [query_expr, query_expr, *args],
        ).fetchall()
        ranks.append([r["id"] for r in fts_rows])

    try:
        qvec = _vec_literal(embed([question])[0])
    except Exception as e:  # không có vector thì vẫn còn FTS
        log.warning("embed câu hỏi lỗi: %s", e)
    else:
        vec_rows = conn.execute(
            f"""
            SELECT c.id
            {JOIN}
            WHERE c.embedding IS NOT NULL {where}
            ORDER BY c.embedding <=> %s::vector
            LIMIT 200
            """,
            [*args, qvec],
        ).fetchall()
        ranks.append([r["id"] for r in vec_rows])

    score: dict[int, float] = {}
    for ids in ranks:
        for rank, cid in enumerate(ids):
            score[cid] = score.get(cid, 0.0) + 1.0 / (60 + rank + 1)
    top = sorted(score, key=score.get, reverse=True)[:k]
    if not top:
        return []

    rows = conn.execute(f"SELECT {COLS} {JOIN} WHERE c.id = ANY(%s)", (top,)).fetchall()
    by_id = {r["chunk_id"]: dict(r) for r in rows}
    return [by_id[i] for i in top if i in by_id]


def cite(answer: str, chunks: list[dict], file_ids=()) -> dict[int, str | None]:
    """{file_id: loc} theo thứ tự trích lần đầu; chỉ nhận id có trong chunks/danh mục đã gửi (chống bịa id)."""
    best: dict[int, str | None] = {}
    locs: set[tuple[int, str | None]] = set()
    for c in chunks:
        best.setdefault(c["file_id"], c["loc"])
        locs.add((c["file_id"], c["loc"]))
    for i in file_ids:
        best.setdefault(i, None)
    out: dict[int, str | None] = {}
    for m in CITE.finditer(answer):
        i = int(m[1])
        loc = m[2] if (i, m[2]) in locs else None
        if i in best and not out.get(i):
            out[i] = loc
    return {i: loc or best[i] for i, loc in out.items()}
