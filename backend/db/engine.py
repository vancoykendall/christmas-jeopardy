"""SQLite engine factory (with WAL + busy_timeout) and Alembic migration runner."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from alembic import command
from alembic.config import Config as AlembicConfig
from sqlalchemy import Engine, event, inspect
from sqlmodel import Session, create_engine

from backend.config import AppSettings
from backend.db.repositories import ensure_session, sync_games_from_disk

INITIAL_REVISION = "0001_initial"


def create_db_engine(db_path: Path) -> Engine:
    """Create a SQLite SQLAlchemy engine configured with WAL mode and busy_timeout."""
    engine = create_engine(
        f"sqlite:///{db_path}",
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection: Any, _connection_record: Any) -> None:
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA busy_timeout=5000;")
        finally:
            cursor.close()

    return engine


def run_migrations(engine: Engine, settings: AppSettings) -> None:
    """Apply pending Alembic migrations to head (stamping legacy pre-Alembic DBs safely)."""
    cfg = AlembicConfig(str(settings.alembic_ini_path))
    cfg.attributes["configure_logger"] = False
    cfg.set_main_option("script_location", str(settings.alembic_dir))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{settings.db_path}")

    existing_tables = set(inspect(engine).get_table_names())
    if existing_tables and "alembic_version" not in existing_tables and "gamedeck" in existing_tables:
        command.stamp(cfg, INITIAL_REVISION)

    command.upgrade(cfg, "head")


def init_db(engine: Engine, settings: AppSettings) -> None:
    """Run Alembic migrations, seed decks from disk, and ensure GameSession row 1 exists."""
    settings.db_path.parent.mkdir(parents=True, exist_ok=True)
    run_migrations(engine, settings)
    settings.games_dir.mkdir(parents=True, exist_ok=True)
    with Session(engine) as db:
        sync_games_from_disk(db, settings.games_dir)
        ensure_session(db)
