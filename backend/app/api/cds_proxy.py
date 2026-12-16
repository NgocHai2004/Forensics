"""Reverse proxy /api/cds/forensic/* -> CDS_URL/api/cds/forensic/* with automatic CDS session."""
import json
import re
import threading
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from fastapi import APIRouter, Request, Response
from fastapi.responses import StreamingResponse

from ..core.config import CDS_PASS, CDS_URL, CDS_USER

router = APIRouter()

_lock = threading.Lock()
_cookie = ""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)

_HOP_BY_HOP = frozenset({
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailers", "transfer-encoding", "upgrade", "content-length",
})


def _cds_login() -> str:
    global _cookie
    if not CDS_URL or not CDS_USER or not CDS_PASS:
        raise RuntimeError("CDS_URL/CDS_USER/CDS_PASS chưa được cấu hình")
    req = urllib.request.Request(
        CDS_URL.rstrip("/") + "/api/auth/login",
        method="POST",
        headers={"Content-Type": "application/json"},
        data=json.dumps({"username": CDS_USER, "password": CDS_PASS}).encode("utf-8"),
    )
    with _OPENER.open(req, timeout=30) as resp:
        raw = " ".join(resp.headers.get_all("Set-Cookie") or [])
        m = re.search(r"cds_session=[^;]+", raw)
        if not m:
            raise RuntimeError("CDS không trả cookie đăng nhập")
        _cookie = m.group(0)
        return _cookie


def _get_cookie(force: bool = False) -> str:
    global _cookie
    with _lock:
        if force or not _cookie:
            return _cds_login()
        return _cookie


def _open_cds(method: str, target_url: str, body: bytes | None, fwd_headers: dict[str, str], cookie: str):
    headers = dict(fwd_headers)
    headers["Cookie"] = cookie
    req = urllib.request.Request(target_url, data=body if body else None, method=method, headers=headers)
    return _OPENER.open(req, timeout=300)


@router.api_route("/api/cds/forensic", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
@router.api_route("/api/cds/forensic/{subpath:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
async def proxy_cds_forensic(request: Request, subpath: str = ""):
    if not CDS_URL:
        return Response(content=b'{"error":"CDS_URL not configured"}', status_code=503, media_type="application/json")

    base = CDS_URL.rstrip("/")
    path_part = f"/api/cds/forensic/{subpath}" if subpath else "/api/cds/forensic"
    qs = urlsplit(str(request.url)).query
    target_url = f"{base}{path_part}" + (f"?{qs}" if qs else "")

    body = await request.body()
    fwd_headers: dict[str, str] = {}
    for h in ("content-type", "accept", "range", "if-none-match", "if-modified-since"):
        v = request.headers.get(h)
        if v:
            fwd_headers[h] = v

    cookie = _get_cookie(False)
    resp = None
    try:
        try:
            resp = _open_cds(request.method, target_url, body, fwd_headers, cookie)
        except urllib.error.HTTPError as e:
            if e.code in (307, 401):
                cookie = _get_cookie(True)
                resp = _open_cds(request.method, target_url, body, fwd_headers, cookie)
            else:
                err_body = e.read()
                err_headers = {
                    k: v for k, v in e.headers.items()
                    if k.lower() not in _HOP_BY_HOP and k.lower() != "set-cookie"
                }
                return Response(content=err_body, status_code=e.code, headers=err_headers)
    except urllib.error.HTTPError as e:
        err_body = e.read()
        err_headers = {
            k: v for k, v in e.headers.items()
            if k.lower() not in _HOP_BY_HOP and k.lower() != "set-cookie"
        }
        return Response(content=err_body, status_code=e.code, headers=err_headers)
    except Exception as e:
        return Response(
            content=json.dumps({"error": str(e)}).encode("utf-8"),
            status_code=502,
            media_type="application/json",
        )

    out_headers = {}
    for k, v in resp.headers.items():
        kl = k.lower()
        if kl not in _HOP_BY_HOP and kl != "set-cookie":
            out_headers[k] = v
    cl = resp.headers.get("Content-Length")
    if cl:
        out_headers["Content-Length"] = cl

    def _iter():
        try:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                yield chunk
        finally:
            resp.close()

    return StreamingResponse(_iter(), status_code=resp.status, headers=out_headers)
