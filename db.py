"""
SQLite + SQLModel persistence layer — single source of truth for:
  - GameDeck: saved game library (with schema versioning & auto-migration)
  - GameSession: active game view, round, played tiles, open clue, Final Jeopardy, undo stack
  - GameEvent: persistent append-only event log with pre-action snapshots for undo & rollback
  - Player: joined phone & local players with scores
  - BuzzEntry: ordered unique buzzer presses for the current clue
"""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from pathlib import Path

from alembic import command
from alembic.config import Config as AlembicConfig
from sqlalchemy import inspect
from sqlmodel import Field, Session, SQLModel, create_engine, select

from models import DeckSummary, GameData
from schema import CURRENT_SCHEMA_VERSION, migrate_and_validate_game

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "jeopardy.db"
GAMES_DIR = BASE_DIR / "games"

engine = create_engine(
    f"sqlite:///{DB_PATH}",
    connect_args={"check_same_thread": False},
)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class GameDeck(SQLModel, table=True):
    id: str = Field(primary_key=True)
    filename: str
    title: str
    title_accent: str = "Jeopardy"
    subtitle: str = ""
    schema_version: int = CURRENT_SCHEMA_VERSION
    original_schema_version: int = CURRENT_SCHEMA_VERSION
    rounds_count: int = 0
    clues_count: int = 0
    has_final: bool = False
    data_json: str
    warnings_json: str = "[]"
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class GameSession(SQLModel, table=True):
    id: int = Field(default=1, primary_key=True)
    game_id: str = "sample-dummy-game"
    view: str = "lobby"
    active_round_idx: int = 0
    active_player_id: str | None = None
    armed: bool = False
    round_seq: int = 1
    phase: str = "buzzer"
    snow_enabled: bool = True
    sound_enabled: bool = True
    buzz_delay_seconds: int = 0
    show_buzz_countdown: bool = True
    question_mode: str = "standard"
    word_reveal_ms: int = 220
    ai_host_enabled: bool = False
    ai_tts_mode: str = "edge"
    ai_stt_model: str = "google:gemini-3.5-flash-lite"
    ai_card_pick_model: str = "google-decisions:gemini-decision-2"
    ai_judge_model: str = "google:gemini-3.5-flash-lite"
    ai_answer_window_seconds: int = 5
    played_clues_json: str = "{}"
    active_clue_json: str | None = None
    final_step: str = "category"
    final_wagers_json: str = "{}"
    final_answers_json: str = "{}"
    final_scored_json: str = "{}"
    undo_stack_json: str = "[]"
    updated_at: datetime = Field(default_factory=utcnow)


class Player(SQLModel, table=True):
    id: str = Field(primary_key=True)
    name: str
    avatar: str = "🎅"
    score: int = 0
    from_phone: bool = True
    joined_at: datetime = Field(default_factory=utcnow)


class BuzzEntry(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    player_id: str = Field(index=True, unique=True)
    name: str
    avatar: str = "🎅"
    timestamp_ms: int = Field(default_factory=lambda: int(time.time() * 1000))
    delta_ms: int = 0
    status: str = "waiting"


class GameEvent(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    created_at_ms: int = Field(default_factory=lambda: int(time.time() * 1000))
    event_type: str
    summary: str
    card_label: str | None = None
    player_id: str | None = None
    player_name: str | None = None
    player_avatar: str | None = None
    score_delta: int | None = None
    outcome: str | None = None
    is_clue_result: bool = False
    snapshot_before_json: str


ALEMBIC_INI_PATH = BASE_DIR / "alembic.ini"
INITIAL_REVISION = "0001_initial"


def run_migrations() -> None:
    """Apply pending Alembic migrations to head (stamping legacy pre-Alembic DBs safely)."""
    cfg = AlembicConfig(str(ALEMBIC_INI_PATH))
    cfg.set_main_option("script_location", str(BASE_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{DB_PATH}")

    existing_tables = set(inspect(engine).get_table_names())
    if existing_tables and "alembic_version" not in existing_tables and "gamedeck" in existing_tables:
        command.stamp(cfg, INITIAL_REVISION)

    command.upgrade(cfg, "head")


def init_db() -> None:
    run_migrations()
    GAMES_DIR.mkdir(exist_ok=True)
    with Session(engine) as db:
        sync_games_from_disk(db)
        ensure_session(db)


def upsert_game_deck(
    db: Session,
    game_id: str,
    filename: str,
    raw_data: object,
    write_disk: bool = True,
) -> tuple[GameDeck, GameData, list[str]]:
    norm, warnings, orig_ver = migrate_and_validate_game(raw_data)
    clues_count = sum(len(cat["clues"]) for r in norm["rounds"] for cat in r["categories"])
    now = utcnow()

    deck = db.get(GameDeck, game_id)
    if deck is None:
        deck = GameDeck(
            id=game_id,
            filename=filename,
            title=norm["title"],
            title_accent=norm["titleAccent"],
            subtitle=norm.get("subtitle", ""),
            schema_version=norm["schemaVersion"],
            original_schema_version=orig_ver,
            rounds_count=len(norm["rounds"]),
            clues_count=clues_count,
            has_final=bool(norm.get("finalJeopardy")),
            data_json=json.dumps(norm, ensure_ascii=False),
            warnings_json=json.dumps(warnings, ensure_ascii=False),
            created_at=now,
            updated_at=now,
        )
        db.add(deck)
    else:
        deck.filename = filename
        deck.title = norm["title"]
        deck.title_accent = norm["titleAccent"]
        deck.subtitle = norm.get("subtitle", "")
        deck.schema_version = norm["schemaVersion"]
        deck.original_schema_version = orig_ver
        deck.rounds_count = len(norm["rounds"])
        deck.clues_count = clues_count
        deck.has_final = bool(norm.get("finalJeopardy"))
        deck.data_json = json.dumps(norm, ensure_ascii=False)
        deck.warnings_json = json.dumps(warnings, ensure_ascii=False)
        deck.updated_at = now

    if write_disk:
        GAMES_DIR.mkdir(exist_ok=True)
        (GAMES_DIR / filename).write_text(
            json.dumps(norm, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

    db.commit()
    db.refresh(deck)
    return deck, norm, warnings


def sync_games_from_disk(db: Session) -> None:
    """Seeds any .json files in games/ into SQLite so disk & DB stay in sync."""
    if not GAMES_DIR.is_dir():
        return
    for path in sorted(GAMES_DIR.glob("*.json"), key=lambda p: p.name.lower()):
        game_id = path.stem
        if db.get(GameDeck, game_id) is not None:
            continue
        try:
            raw: object = json.loads(path.read_text(encoding="utf-8"))
            upsert_game_deck(db, game_id, path.name, raw, write_disk=False)
        except Exception:
            continue


def ensure_session(db: Session) -> GameSession:
    sess = db.get(GameSession, 1)
    if sess is None:
        default_id = "sample-dummy-game"
        if db.get(GameDeck, default_id) is None:
            first_deck = db.exec(select(GameDeck)).first()
            default_id = first_deck.id if first_deck else ""
        sess = GameSession(id=1, game_id=default_id)
        db.add(sess)
        db.commit()
        db.refresh(sess)
    return sess


def deck_summary(deck: GameDeck) -> DeckSummary:
    raw_warnings: object = json.loads(deck.warnings_json or "[]")
    warnings = [str(w) for w in raw_warnings] if isinstance(raw_warnings, list) else []
    return DeckSummary(
        id=deck.id,
        filename=deck.filename,
        title=f"{deck.title} {deck.title_accent}".strip(),
        subtitle=deck.subtitle,
        rounds=deck.rounds_count,
        clues=deck.clues_count,
        hasFinal=deck.has_final,
        schemaVersion=deck.schema_version,
        originalSchemaVersion=deck.original_schema_version,
        migrated=deck.original_schema_version != CURRENT_SCHEMA_VERSION or len(warnings) > 0,
        warnings=warnings,
        valid=True,
    )
