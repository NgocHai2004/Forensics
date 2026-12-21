"""User management and login endpoints."""
import hashlib
import os

import psycopg
from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel

from data_pipeline.etl import indexer

from ..core.db import get_conn
from ..core.security import USERNAME_RE, pw_hash, verify_password

router = APIRouter()

COOKIE = "mf_session"
TOKEN = "mf_token"


def set_auth(res: Response, who: str) -> None:
    res.set_cookie(COOKIE, who, max_age=30 * 86400, httponly=True, samesite="lax")
    res.set_cookie(TOKEN, hashlib.md5((who + os.environ.get("MF_TOKEN_SALT", "mf")).encode()).hexdigest(),
                   max_age=30 * 86400, httponly=True, samesite="lax")


class UserReq(BaseModel):
    username: str
    password: str


@router.get("/api/users")
def list_users():
    with get_conn() as c:
        return [dict(r) for r in c.execute("SELECT username, created_at FROM users ORDER BY created_at ASC").fetchall()]


@router.post("/api/users")
def create_user(req: UserReq):
    u = req.username.strip().lower()
    if not USERNAME_RE.fullmatch(u):
        raise HTTPException(400, "tên đăng nhập 3-32 ký tự: chữ không dấu, số, dấu . _ -")
    if not 8 <= len(req.password) <= 128:
        raise HTTPException(400, "mật khẩu 8-128 ký tự")
    created = indexer.now()
    try:
        with get_conn() as c:
            c.execute(
                "INSERT INTO users(username, pw_hash, created_at) VALUES (%s, %s, %s)",
                (u, pw_hash(req.password, os.urandom(16)), created),
            )
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "tên đăng nhập đã tồn tại")
    return {"username": u, "created_at": created}


@router.post("/api/login")
def login(req: UserReq, response: Response):
    with get_conn() as c:
        name = req.username.strip()
        # chưa có user: 1 người dùng duy nhất -> tự đăng nhập, ghi ai vào người đó
        if not c.execute("SELECT username FROM users ORDER BY id LIMIT 1").fetchone():
            c.execute(
                "INSERT INTO users(username, pw_hash, created_at) VALUES (%s, %s, %s) ON CONFLICT (username) DO NOTHING",
                (name.lower() or "admin", pw_hash(req.password, os.urandom(16)), indexer.now()),
            )
            set_auth(response, name.lower() or "admin")
            return {"username": name or "admin", "open": True}
        u = req.username.strip().lower()
        row = c.execute("SELECT username, pw_hash FROM users WHERE username=%s", (u,)).fetchone()
    if not row or not verify_password(req.password, row["pw_hash"]):
        raise HTTPException(401, "sai tên đăng nhập hoặc mật khẩu")
    set_auth(response, u)
    return {"username": u, "open": False}
