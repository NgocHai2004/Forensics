"""PostgreSQL + pgvector connection pool and unified schema."""
import os
import threading
from contextlib import contextmanager

import psycopg
from pgvector.psycopg import register_vector
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import DATABASE_URL

_pool_lock = threading.RLock()
_pool: ConnectionPool | None = None
_schema_ready = False

SCHEMA = """
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE OR REPLACE FUNCTION mf_unaccent(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT unaccent('unaccent', COALESCE($1, ''));
$$;

CREATE TABLE IF NOT EXISTS cases (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subjects (
  id SERIAL PRIMARY KEY,
  case_name TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'suspect',
  note TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (case_name, name)
);

CREATE TABLE IF NOT EXISTS devices (
  id SERIAL PRIMARY KEY,
  case_name TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'phone',
  serial TEXT,
  note TEXT,
  subject_id INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE (case_name, name)
);

ALTER TABLE cases ADD COLUMN IF NOT EXISTS code TEXT;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS cds_id TEXT;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS cds_id TEXT;
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS cds_id TEXT;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS subject_id INTEGER;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS officer TEXT;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS place TEXT;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS seized_on TEXT;
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS id_no TEXT;
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS dob TEXT;
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS phone TEXT;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  pw_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id SERIAL PRIMARY KEY,
  case_name TEXT NOT NULL,
  device TEXT NOT NULL,
  operator TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  files INTEGER NOT NULL DEFAULT 0,
  bytes BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  error TEXT,
  backup_password TEXT,
  backup_encryption TEXT
);

CREATE TABLE IF NOT EXISTS packages (
  id SERIAL PRIMARY KEY,
  case_name TEXT NOT NULL,
  source TEXT NOT NULL,
  name TEXT NOT NULL,
  size BIGINT NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running',
  error TEXT,
  log TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  created_at TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS index_runs (
  id SERIAL PRIMARY KEY,
  folder TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  message TEXT
);

CREATE TABLE IF NOT EXISTS syncs (
  id SERIAL PRIMARY KEY,
  case_name TEXT NOT NULL,
  device TEXT NOT NULL,
  package_id INTEGER,
  package_name TEXT,
  sha256 TEXT NOT NULL DEFAULT '',
  size BIGINT NOT NULL DEFAULT 0,
  file_ids JSONB,
  file_count INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  cds_folder TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS cds_docs (
  id SERIAL PRIMARY KEY,
  path TEXT UNIQUE NOT NULL,
  case_name TEXT,
  device TEXT,
  sha256 TEXT,
  cds_doc_id TEXT,
  cds_folder TEXT,
  sent_at TEXT
);

CREATE TABLE IF NOT EXISTS files (
  id SERIAL PRIMARY KEY,
  path TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  ext TEXT NOT NULL,
  kind TEXT NOT NULL,
  size BIGINT NOT NULL DEFAULT 0,
  mtime TEXT NOT NULL,
  sha256 TEXT NOT NULL DEFAULT '',
  taken_at TEXT,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  width INTEGER,
  height INTEGER,
  caption TEXT,
  ocr_text TEXT,
  tags TEXT,
  text_content TEXT,
  thumb TEXT,
  indexed_at TEXT NOT NULL,
  error TEXT,
  collection TEXT,
  device TEXT,
  ai_pending INTEGER
);

CREATE TABLE IF NOT EXISTS review_notes (
 file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
 digest TEXT NOT NULL, starred BOOLEAN NOT NULL, note TEXT NOT NULL, tag TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review_events (
 id BIGSERIAL PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
 at TIMESTAMPTZ NOT NULL DEFAULT now(), actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS review_history ON review_events(case_id,id);
CREATE TABLE IF NOT EXISTS review_sources (
 id SERIAL PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
 device TEXT NOT NULL, origin TEXT NOT NULL, root TEXT UNIQUE NOT NULL,
 actor TEXT NOT NULL, started TIMESTAMPTZ DEFAULT now(), state TEXT NOT NULL,
 sha256 TEXT, md5 TEXT, detail TEXT, method TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS review_sources_case ON review_sources(case_id);


CREATE INDEX IF NOT EXISTS files_collection_device_idx ON files(collection, device);
CREATE INDEX IF NOT EXISTS files_sha256_idx ON files(sha256);
CREATE INDEX IF NOT EXISTS files_ai_pending_idx ON files(collection, device) WHERE ai_pending = 1;
CREATE INDEX IF NOT EXISTS files_fts_idx ON files USING GIN (
  to_tsvector('simple', mf_unaccent(
    COALESCE(name, '') || ' ' || COALESCE(caption, '') || ' ' ||
    COALESCE(ocr_text, '') || ' ' || COALESCE(tags, '') || ' ' ||
    COALESCE(text_content, '')
  ))
);

CREATE TABLE IF NOT EXISTS chunks (
  id SERIAL PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  loc TEXT,
  source TEXT NOT NULL,
  text TEXT NOT NULL,
  embedding vector
);

CREATE INDEX IF NOT EXISTS chunks_file_idx ON chunks(file_id);
CREATE INDEX IF NOT EXISTS chunks_fts_idx ON chunks USING GIN (
  to_tsvector('simple', mf_unaccent(text))
);
"""


def _configure_conn(conn: psycopg.Connection) -> None:
    try:
        register_vector(conn)
    except psycopg.Error:
        # Before CREATE EXTENSION vector runs on first boot, vector type may not exist yet.
        pass


def _get_pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                _pool = ConnectionPool(
                    DATABASE_URL,
                    min_size=1,
                    max_size=16,
                    kwargs={"row_factory": dict_row},
                    configure=_configure_conn,
                    open=True,
                )
    return _pool


def init_schema() -> None:
    global _schema_ready
    if _schema_ready:
        return
    with _pool_lock:
        if _schema_ready:
            return
        pool = _get_pool()
        with pool.connection() as conn:
            conn.execute(SCHEMA)
            conn.commit()
            register_vector(conn)
        _schema_ready = True


@contextmanager
def get_conn():
    """Borrow a pooled PostgreSQL connection with automatic commit/rollback."""
    init_schema()
    pool = _get_pool()
    with pool.connection() as conn:
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise


def close_pool() -> None:
    global _pool, _schema_ready
    with _pool_lock:
        if _pool is not None:
            _pool.close()
            _pool = None
        _schema_ready = False
