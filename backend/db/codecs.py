"""Typed JSON blob codecs and sanitization helpers for GameSession."""

from __future__ import annotations

from typing import cast

from pydantic import TypeAdapter

from backend.db.tables import GameSession
from backend.schemas.common import (
    BuzzStatus,
    DisplayFont,
    DisplayTheme,
    EventOutcome,
    FinalScoreStatus,
    FinalStepName,
    PhaseName,
    QuestionMode,
    ViewName,
)
from backend.schemas.state import ActiveClueState, UndoSnapshot

_UNDO_LIST_ADAPTER: TypeAdapter[list[UndoSnapshot]] = TypeAdapter(list[UndoSnapshot])
_BOOL_MAP_ADAPTER: TypeAdapter[dict[str, bool]] = TypeAdapter(dict[str, bool])
_INT_MAP_ADAPTER: TypeAdapter[dict[str, int]] = TypeAdapter(dict[str, int])
_STR_MAP_ADAPTER: TypeAdapter[dict[str, str]] = TypeAdapter(dict[str, str])
_FINAL_SCORED_ADAPTER: TypeAdapter[dict[str, FinalScoreStatus]] = TypeAdapter(
    dict[str, FinalScoreStatus]
)

_VALID_VIEWS: frozenset[str] = frozenset(
    {"title", "lobby", "round", "round_transition", "final", "game_over"}
)
_VALID_PHASES: frozenset[str] = frozenset(
    {"buzzer", "daily_double_wager", "final_wager", "final_clue", "final_answer"}
)
_VALID_FINAL_STEPS: frozenset[str] = frozenset({"category", "clue", "answer"})
_VALID_BUZZ_STATUSES: frozenset[str] = frozenset({"active", "waiting", "wrong"})
_VALID_EVENT_OUTCOMES: frozenset[str] = frozenset(
    {"correct", "wrong", "revealed", "no_winner", "adjust", "info"}
)
_VALID_DISPLAY_FONTS: frozenset[str] = frozenset(
    {"festive", "classic", "broadcast", "modern", "cozy", "retro"}
)
VALID_DISPLAY_THEMES: tuple[DisplayTheme, ...] = ("christmas", "jeopardy")
_VALID_DISPLAY_THEMES: frozenset[str] = frozenset(VALID_DISPLAY_THEMES)


def sanitize_str(val: object, max_len: int = 48, fallback: str = "") -> str:
    if not isinstance(val, str):
        return fallback
    trimmed = val.strip()[:max_len]
    return trimmed if trimmed else fallback


def as_view(val: str) -> ViewName:
    return cast(ViewName, val if val in _VALID_VIEWS else "title")


def as_phase(val: str) -> PhaseName:
    return cast(PhaseName, val if val in _VALID_PHASES else "buzzer")


def as_final_step(val: str) -> FinalStepName:
    return cast(FinalStepName, val if val in _VALID_FINAL_STEPS else "category")


def as_buzz_status(val: str) -> BuzzStatus:
    return cast(BuzzStatus, val if val in _VALID_BUZZ_STATUSES else "waiting")


def as_display_font(val: str | None) -> DisplayFont:
    if isinstance(val, str) and val in _VALID_DISPLAY_FONTS:
        return cast(DisplayFont, val)
    return "festive"


def as_display_theme(val: str | None) -> DisplayTheme:
    if isinstance(val, str) and val in _VALID_DISPLAY_THEMES:
        return cast(DisplayTheme, val)
    return "christmas"


def as_event_outcome(val: str | None) -> EventOutcome | None:
    if val is None or val not in _VALID_EVENT_OUTCOMES:
        return None
    return cast(EventOutcome, val)


def as_question_mode(val: str | None) -> QuestionMode:
    if val == "word_by_word":
        return "word_by_word"
    return "standard"


def clamp_word_reveal_ms(val: int) -> int:
    return max(100, min(600, val))


def clamp_ai_answer_window_seconds(val: int) -> int:
    return max(3, min(15, val))


def sanitize_ai_model(val: str | None, fallback: str) -> str:
    if not isinstance(val, str):
        return fallback
    trimmed = val.strip()[:120]
    return trimmed if trimmed else fallback


def load_active_clue(sess: GameSession) -> ActiveClueState | None:
    if not sess.active_clue_json:
        return None
    return ActiveClueState.model_validate_json(sess.active_clue_json)


def save_active_clue(sess: GameSession, clue: ActiveClueState | None) -> None:
    sess.active_clue_json = clue.model_dump_json() if clue is not None else None


def load_played_clues(sess: GameSession) -> dict[str, bool]:
    return _BOOL_MAP_ADAPTER.validate_json(sess.played_clues_json or "{}")


def load_final_wagers(sess: GameSession) -> dict[str, int]:
    return _INT_MAP_ADAPTER.validate_json(sess.final_wagers_json or "{}")


def load_final_answers(sess: GameSession) -> dict[str, str]:
    return _STR_MAP_ADAPTER.validate_json(sess.final_answers_json or "{}")


def load_final_scored(sess: GameSession) -> dict[str, FinalScoreStatus]:
    return _FINAL_SCORED_ADAPTER.validate_json(sess.final_scored_json or "{}")


def load_undo_stack(sess: GameSession) -> list[UndoSnapshot]:
    return _UNDO_LIST_ADAPTER.validate_json(sess.undo_stack_json or "[]")


def save_undo_stack(sess: GameSession, stack: list[UndoSnapshot]) -> None:
    sess.undo_stack_json = _UNDO_LIST_ADAPTER.dump_json(stack[-25:]).decode("utf-8")
