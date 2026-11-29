"""User management and login endpoints."""
import os

import psycopg
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from data_pipeline.etl import indexer

from ..core.db import get_conn
from ..core.security import USERNAME_RE, pw_hash, verify_password

router = APIRouter()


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
def login(req: UserReq):
    with get_conn() as c:
        if not c.execute("SELECT 1 FROM users LIMIT 1").fetchone():
            return {"username": req.username.strip(), "open": True}
        u = req.username.strip().lower()
        row = c.execute("SELECT username, pw_hash FROM users WHERE username=%s", (u,)).fetchone()
    if not row or not verify_password(req.password, row["pw_hash"]):
        raise HTTPException(401, "sai tên đăng nhập hoặc mật khẩu")
    return {"username": u, "open": False}
