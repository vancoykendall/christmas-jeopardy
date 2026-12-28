"""
SQLModel ORM table definitions for Christmas Jeopardy.

Exact class and column names are preserved for 100% compatibility with existing
jeopardy.db files and Alembic migrations 0001..0007.
"""

from __future__ import annotations

import time
from datetime import datetime, timezone

from sqlmodel import Field, SQLModel

from backend.config import (
    DEFAULT_CARD_PICK_MODEL,
    DEFAULT_JUDGE_MODEL,
    DEFAULT_STT_MODEL,
)
from backend.schemas.deck_migration import CURRENT_SCHEMA_VERSION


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
    display_font: str = "festive"
    display_theme: str = "christmas"
    buzz_delay_seconds: int = 0
    show_buzz_countdown: bool = True
    question_mode: str = "word_by_word"
    word_reveal_ms: int = 220
    ai_host_enabled: bool = False
    ai_tts_mode: str = "edge"
    ai_stt_model: str = DEFAULT_STT_MODEL
    ai_card_pick_model: str = DEFAULT_CARD_PICK_MODEL
    ai_judge_model: str = DEFAULT_JUDGE_MODEL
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
