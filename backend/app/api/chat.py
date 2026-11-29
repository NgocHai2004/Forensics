"""RAG chat / question-answering endpoint."""
import re
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from data_pipeline.etl import indexer
from data_pipeline.rag import llm, retrieval

from ..core.db import get_conn
from .deps import with_urls

router = APIRouter()

OVERVIEW = re.compile(
    r"bao nhiêu|mấy (file|ảnh|video|tài liệu|tệp)|tóm tắt|tổng quan|liệt kê|danh sách|thống kê|đếm|tất cả",
    re.I,
)


class Msg(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class AskReq(BaseModel):
    question: str
    history: list[Msg] = []
    collection: str | None = None
    extra: list[str] = []


@router.post("/api/ask")
def ask(req: AskReq):
    cols = list(dict.fromkeys(c for c in [req.collection, *req.extra[:10]] if c)) or None
    where = "WHERE collection = ANY(%s)" if cols else ""
    with get_conn() as c:
        counts = {
            r["kind"]: r["n"]
            for r in c.execute(f"SELECT kind, COUNT(*) AS n FROM files {where} GROUP BY kind", (cols,) if cols else ()).fetchall()
        }
        if cols and not counts:
            raise HTTPException(400, "vụ án chưa có tài liệu")
        chunks = retrieval.search(c, req.question, cols)
        catalog = (
            [f for col in cols for f in indexer.list_files(c, None, None, 1, 150, col)["items"]][:150]
            if cols else indexer.list_files(c, None, None, 1, 150)["items"]
        ) if not chunks or OVERVIEW.search(req.question) else []
    try:
        answer, sent = llm.answer(req.question, chunks, [m.model_dump() for m in req.history[-6:]], catalog, counts)
    except llm.LLMError as e:
        raise HTTPException(502, str(e))
    sources = []
    cited = retrieval.cite(answer, sent, [f["id"] for f in catalog])
    if cited:
        with get_conn() as c:
            for i, loc in cited.items():
                f = indexer.get_file(c, i)
                if f:
                    f = with_urls(f)
                    sources.append({**{k: f.get(k) for k in ("id", "name", "kind", "thumb_url", "file_url", "caption")}, "loc": loc})
    return {"answer": answer, "sources": sources}
