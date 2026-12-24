"""FastAPI application entrypoint: lifespan, routers, and SPA fallback."""
import json
import os
from pathlib import Path
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse

from data_pipeline.etl import indexer

from .api import review, auth, cases, cds_proxy, chat, devices, files, graph, signals, sim_queue, system
from .core.config import DIST
from .core.db import close_pool, get_conn, init_schema
from .services import acquisition, cds_sync


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    Path(os.environ.get('TMPDIR', '/tmp')).mkdir(parents=True, exist_ok=True)
    init_schema()
    with get_conn() as c:
        c.execute("UPDATE review_sources SET state='error',detail='Bị gián đoạn khi khởi động lại' WHERE state='running'")
        c.execute(
            "UPDATE index_runs SET status='error', message='bị ngắt', finished_at=%s WHERE status='running'",
            (indexer.now(),),
        )
    acquisition.ai_wake.set()
    threading.Thread(target=acquisition.ai_loop, daemon=True, name="ai-loop").start()
    threading.Thread(target=cds_sync.sync_loop, daemon=True, name="cds-sync").start()
    yield
    close_pool()


app = FastAPI(title="Mobile Forensic API", lifespan=_lifespan)


class ClientGuard:
    """Chặn /api/* khi chưa đăng nhập (cookie mf_session hoặc Bearer); /file, /thumb mở cho ảnh."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        tok = False
        for k, v in scope.get("headers", []):
            if k == b"cookie" and b"mf_session=" in v:
                tok = True
            if k == b"authorization" and len(v) > 7:
                tok = True
        path = scope.get("path", "")
        if scope["type"] != "http" or tok or not path.startswith("/api/") or path in ("/api/login", "/api/users", "/api/stats") or path.startswith("/api/tiles/"):
            await self.app(scope, receive, send)
            return
        body = json.dumps({"detail": "hết phiên đăng nhập, đăng nhập lại"}, ensure_ascii=False).encode("utf-8")
        await send({"type": "http.response.start", "status": 401,
                    "headers": [(b"content-type", b"application/json; charset=utf-8"),
                                (b"content-length", b"%d" % len(body))]})
        await send({"type": "http.response.body", "body": body})


app.add_middleware(ClientGuard)


@app.get("/")
def home():
    return FileResponse(DIST / "index.html") if (DIST / "index.html").is_file() else {"service": "mobile-forensic"}


for _router in (review.router, cases.router, devices.router, files.router, chat.router, graph.router, signals.router, sim_queue.router, auth.router, system.router, cds_proxy.router):
    app.include_router(_router)


@app.get("/{path:path}")
def spa(path: str):
    if not (DIST / "index.html").is_file() or path.startswith(("api/", "file/", "thumb/", "assets/")):
        raise HTTPException(404)
    f = (DIST / path).resolve()
    if f.is_file() and f.is_relative_to(DIST.resolve()):
        return FileResponse(f)
    return FileResponse(DIST / "index.html")
