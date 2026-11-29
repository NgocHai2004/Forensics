"""Alembic environment for PostgreSQL + pgvector migrations."""
import os
from logging.config import fileConfig

from alembic import context
import psycopg

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql://mf:mf_forensic@localhost:5432/mf",
)


def run_migrations_online() -> None:
    with psycopg.connect(DATABASE_URL) as conn:
        yield_ctx = context.configure(connection=conn)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    context.configure(url=DATABASE_URL, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    run_migrations_online()
