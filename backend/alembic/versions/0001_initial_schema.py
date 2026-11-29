"""Initial PostgreSQL + pgvector schema."""
from alembic import op

from app.core.db import SCHEMA

revision = "0001_initial_schema"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(SCHEMA)


def downgrade() -> None:
    for table in ("chunks", "files", "cds_docs", "syncs", "index_runs", "audit_log", "packages", "sessions", "users", "devices", "cases"):
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")
