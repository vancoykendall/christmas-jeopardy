#!/usr/bin/env python3
"""
Christmas Jeopardy Local Wi-Fi Server (FastAPI + SQLModel + SQLite + Vite React SPA).
SQLite is the single source of truth for game decks, session state, players, scores,
buzzer queue, Daily Double wagers, and Final Jeopardy wagers & answers.
Binds ONLY to the local Wi-Fi IPv4 interface (plus 127.0.0.1 for local Mac access).
"""

from __future__ import annotations

import argparse
import asyncio
from functools import partial
import json
import logging
import os
import re
import select as _select
import shutil
import socket
import subprocess
import sys
import threading
import time
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import IO, Literal, cast

import uvicorn
import qrcode
import qrcode.constants
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import TypeAdapter
from sqlmodel import Session, col, delete, select
from starlette.types import ASGIApp, Receive, Scope, Send

import ai_host

from db import (
    BASE_DIR,
    GAMES_DIR,
    BuzzEntry,
    GameDeck,
    GameEvent,
    GameSession,
    Player,
    deck_summary,
    engine,
    ensure_session,
    init_db,
    sync_games_from_disk,
    upsert_game_deck,
    utcnow,
)
from models import (
    ActiveClueState,
    AddLocalPlayerRequest,
    AiHostState,
    AiTtsMode,
    AiVerdict,
    BuzzRequest,
    BuzzResponse,
    BuzzSnapshotItem,
    BuzzStatus,
    CloseClueRequest,
    ClueAttempt,
    DailyDoubleConfirmRequest,
    DailyDoublePlayerRequest,
    DailyDoubleSummary,
    DeleteGameResponse,
    EventOutcome,
    EventSnapshotState,
    FinalAiVerdict,
    FinalAnswerResponse,
    FinalJeopardyData,
    FinalScoreRequest,
    FinalScoreStatus,
    FinalStateOut,
    FinalStepName,
    GameData,
    GameEventOut,
    GameListResponse,
    GamePayload,
    GameSnapshot,
    ImagePosition,
    JoinRequest,
    JudgeRequest,
    LastClueOutcome,
    LastClueResult,
    LoadGameResponse,
    MicStatusRequest,
    MicStatusState,
    AiMicOverrideRequest,
    NetworkInfo,
    OpenClueRequest,
    PhaseName,
    PlayerAnswerRequest,
    PlayerIdRequest,
    PlayerOut,
    PlayerWagerRequest,
    PublicCategoryData,
    PublicClueData,
    PublicGameData,
    PublicRoundData,
    QrMatrixResponse,
    QuestionMode,
    QueueItem,
    RollbackEventRequest,
    SaveGameRequest,
    SaveGameResponse,
    SchemaResponse,
    SettingsRequest,
    StateResponse,
    ToggleLockRequest,
    ToggleLockResponse,
    TogglePlayedRequest,
    TtsDoneRequest,
    UndoSnapshot,
    UpdatePlayerRequest,
    ViewName,
    ViewRequest,
    VoicePickResponse,
    WagerResponse,
    WordTiming,
)
from schema import CURRENT_SCHEMA_VERSION, JSON_SCHEMA

class _RedactSecretsFilter(logging.Filter):
    """Ensure API keys or ?key= query params are never printed in HTTP/app logs."""

    _KEY_PARAM_RE = re.compile(r"([?&]key=)[^&\s\"']+", re.IGNORECASE)

    def filter(self, record: logging.LogRecord) -> bool:
        api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        msg = record.getMessage()
        redacted = self._KEY_PARAM_RE.sub(r"\1REDACTED", msg)
        if api_key and api_key.strip():
            redacted = redacted.replace(api_key.strip(), "REDACTED")
        if redacted != msg:
            record.msg = redacted
            record.args = ()
        return True


def _configure_logging() -> logging.Logger:
    root = logging.getLogger()
    if not root.handlers:
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
            datefmt="%H:%M:%S",
        )
    redact_filter = _RedactSecretsFilter()
    for handler in root.handlers:
        handler.addFilter(redact_filter)
    for name in ("httpx", "httpx2", "google_genai", "google_genai.models", "uvicorn.access", "jeopardy", "jeopardy.ai"):
        logging.getLogger(name).setLevel(logging.INFO)
    return logging.getLogger("jeopardy")


logger = _configure_logging()


PORT = int(os.environ.get("PORT", "3030"))
PUBLIC_DIR = BASE_DIR / "public"
GAME_IMAGES_DIR = PUBLIC_DIR / "game-images"
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"

_UNDO_LIST_ADAPTER: TypeAdapter[list[UndoSnapshot]] = TypeAdapter(list[UndoSnapshot])
_BOOL_MAP_ADAPTER: TypeAdapter[dict[str, bool]] = TypeAdapter(dict[str, bool])
_INT_MAP_ADAPTER: TypeAdapter[dict[str, int]] = TypeAdapter(dict[str, int])
_STR_MAP_ADAPTER: TypeAdapter[dict[str, str]] = TypeAdapter(dict[str, str])
_FINAL_SCORED_ADAPTER: TypeAdapter[dict[str, FinalScoreStatus]] = TypeAdapter(dict[str, FinalScoreStatus])

_VALID_VIEWS: frozenset[str] = frozenset({"title", "lobby", "round", "round_transition", "final", "game_over"})
_VALID_PHASES: frozenset[str] = frozenset({"buzzer", "daily_double_wager", "final_wager", "final_clue", "final_answer"})
_VALID_FINAL_STEPS: frozenset[str] = frozenset({"category", "clue", "answer"})
_VALID_BUZZ_STATUSES: frozenset[str] = frozenset({"active", "waiting", "wrong"})
_VALID_EVENT_OUTCOMES: frozenset[str] = frozenset(
    {"correct", "wrong", "revealed", "no_winner", "adjust", "info"}
)
_VALID_QUESTION_MODES: frozenset[str] = frozenset({"standard", "word_by_word"})
_HOST_EVENTS_LIMIT = 100


def is_private_ipv4(ip: str | None) -> bool:
    if not ip:
        return False
    clean = ip.replace("::ffff:", "")
    if clean in ("127.0.0.1", "::1"):
        return True
    if clean.startswith("192.168.") or clean.startswith("10."):
        return True
    m = re.match(r"^172\.(\d+)\.", clean)
    if m:
        return 16 <= int(m.group(1)) <= 31
    return False


def detect_wifi_ipv4() -> tuple[str, str]:
    for iface in ("en0", "en1"):
        try:
            out = subprocess.check_output(
                ["ipconfig", "getifaddr", iface],
                text=True,
                stderr=subprocess.DEVNULL,
            ).strip()
            if out and is_private_ipv4(out):
                return iface, out
        except Exception:
            pass
    try:
        out = subprocess.check_output(["ifconfig", "en0"], text=True, stderr=subprocess.DEVNULL)
        m = re.search(r"\binet (\d+\.\d+\.\d+\.\d+)\b", out)
        if m and is_private_ipv4(m.group(1)):
            return "en0", m.group(1)
    except Exception:
        pass
    for probe_ip in ("1.1.1.1", "192.168.1.1", "10.0.0.1"):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                s.connect((probe_ip, 80))
                ip = str(s.getsockname()[0])
            finally:
                s.close()
            if is_private_ipv4(ip):
                return "wifi", ip
        except Exception:
            pass
    return "loopback", "127.0.0.1"


WIFI_IFACE, WIFI_IP = detect_wifi_ipv4()
_INITIAL_PUBLIC_BASE = os.environ.get("PUBLIC_URL", "").strip().rstrip("/")
_TUNNEL_ACTIVE = bool(_INITIAL_PUBLIC_BASE)
BOARD_URL = f"{_INITIAL_PUBLIC_BASE}/" if _INITIAL_PUBLIC_BASE else f"http://{WIFI_IP}:{PORT}/"
HOST_URL = f"{_INITIAL_PUBLIC_BASE}/host" if _INITIAL_PUBLIC_BASE else f"http://{WIFI_IP}:{PORT}/host"
BUZZER_URL = f"{_INITIAL_PUBLIC_BASE}/buzzer" if _INITIAL_PUBLIC_BASE else f"http://{WIFI_IP}:{PORT}/buzzer"


def _set_public_base_url(base_url: str) -> None:
    """Update the advertised Board/Host/Buzzer URLs (e.g. from a Cloudflare Quick Tunnel)."""
    global BOARD_URL, HOST_URL, BUZZER_URL, _TUNNEL_ACTIVE
    clean = base_url.strip().rstrip("/")
    if not clean:
        return
    _TUNNEL_ACTIVE = True
    BOARD_URL = f"{clean}/"
    HOST_URL = f"{clean}/host"
    BUZZER_URL = f"{clean}/buzzer"


def sanitize_str(val: object, max_len: int = 48, fallback: str = "") -> str:
    if not isinstance(val, str):
        return fallback
    trimmed = val.strip()[:max_len]
    return trimmed if trimmed else fallback


# ---- Typed Session Blob Helpers ----
def _as_view(val: str) -> ViewName:
    return cast(ViewName, val if val in _VALID_VIEWS else "title")


def _as_phase(val: str) -> PhaseName:
    return cast(PhaseName, val if val in _VALID_PHASES else "buzzer")


def _as_final_step(val: str) -> FinalStepName:
    return cast(FinalStepName, val if val in _VALID_FINAL_STEPS else "category")


def _as_buzz_status(val: str) -> BuzzStatus:
    return cast(BuzzStatus, val if val in _VALID_BUZZ_STATUSES else "waiting")


def _as_event_outcome(val: str | None) -> EventOutcome | None:
    if val is None or val not in _VALID_EVENT_OUTCOMES:
        return None
    return cast(EventOutcome, val)


def _as_question_mode(val: str | None) -> QuestionMode:
    if val == "word_by_word":
        return "word_by_word"
    return "standard"


def _clamp_word_reveal_ms(val: int) -> int:
    return max(100, min(600, val))


def _as_ai_tts_mode(val: str | None) -> AiTtsMode:
    if val == "browser":
        return "browser"
    return "edge"


def _clamp_ai_answer_window_seconds(val: int) -> int:
    return max(3, min(15, val))


def _sanitize_ai_model(val: str | None, fallback: str) -> str:
    if not isinstance(val, str):
        return fallback
    trimmed = val.strip()[:120]
    return trimmed if trimmed else fallback


_AI_MAX_AUDIO_BYTES = 5 * 1024 * 1024
_AI_AUTO_CLOSE_DELAY_S = 4.0
_AI_VERDICT_CLEAR_DELAY_S = 2.5
_AI_ROUND_TRANSITION_DELAY_S = 10.0
_AI_FINAL_CLUE_DELAY_S = 3.0
_AI_FINAL_RESULTS_DELAY_S = 10.0

_ai_reading_timeout_task: asyncio.Task[None] | None = None
_ai_window_timeout_task: asyncio.Task[None] | None = None
_ai_verdict_clear_task: asyncio.Task[None] | None = None
_ai_auto_close_task: asyncio.Task[None] | None = None
_ai_transition_task: asyncio.Task[None] | None = None
_ai_tts_prewarm_task: asyncio.Task[None] | None = None
_ai_transition_ends_at_ms: dict[int, int] = {}
_ai_board_state: AiHostState | None = None
_ai_final_state: AiHostState | None = None
_ai_final_word_reveal_start_at_ms: int | None = None
_ai_final_word_timings: list[WordTiming] | None = None
_ai_final_tts_duration_ms: int | None = None
_ai_final_results: dict[str, FinalAiVerdict] = {}
_ai_voice_pick_token: int | None = None
_ai_voice_pick_counter: int = 0
_player_mic_status: dict[str, tuple[bool, MicStatusState]] = {}
_player_sse_counts: dict[str, int] = {}
_ai_ignore_missing_mics: bool = False


def _get_player_mic_status(player_id: str) -> tuple[bool, MicStatusState]:
    return _player_mic_status.get(player_id, (False, "unknown"))


def _get_ai_mic_pause_state(db: Session, sess: GameSession) -> tuple[bool, list[str]]:
    if not sess.ai_host_enabled:
        return False, []
    players = list(db.exec(select(Player).order_by(col(Player.joined_at), col(Player.name))).all())
    missing_ids = [p.id for p in players if not _get_player_mic_status(p.id)[0]]
    is_active_view = sess.view in ("round", "round_transition", "final")
    is_paused = bool(
        is_active_view and len(players) > 0 and not _ai_ignore_missing_mics and len(missing_ids) > 0
    )
    return is_paused, missing_ids


def _is_ai_mic_paused(db: Session, sess: GameSession) -> bool:
    paused, _ = _get_ai_mic_pause_state(db, sess)
    return paused


_AI_MIC_PAUSED_MSG = "Game paused — waiting for all players to enable their microphone."


_ResumeTaskSpec = Callable[[], None]


async def _try_synthesize_edge_tts(clue_text: str) -> ai_host.EdgeTtsResult | None:
    """Synthesize clue audio via edge-tts, returning None on error so callers fall back cleanly."""
    try:
        return await ai_host.synthesize_edge_tts(clue_text)
    except Exception as exc:
        logger.warning("Edge TTS synthesis failed (%s); falling back to browser/word-reveal timing", exc)
        return None


def _final_reading_timeout_seconds(game_data: GameData | None) -> float:
    fj = game_data.get("finalJeopardy") if game_data is not None else None
    word_count = len(fj["clue"].split()) if fj and fj.get("clue") else 0
    return max(15.0, min(20.0, word_count * 0.65 + 5.0))


def _sync_ai_transition_for_mic_pause(
    db: Session,
    sess: GameSession,
    *,
    was_paused: bool,
    is_paused: bool,
) -> _ResumeTaskSpec | None:
    """Pause or prepare to resume auto-transition and active-clue AI timers when aiMicPaused changes."""
    global _ai_final_word_reveal_start_at_ms
    if is_paused:
        if sess.view in ("round_transition", "final"):
            _cancel_ai_transition_task()
        return None
    if was_paused and not is_paused and sess.ai_host_enabled:
        if sess.view == "round_transition" and _ai_transition_ends_at_ms.get(sess.round_seq) is None:
            _set_transition_deadline(sess.round_seq, _AI_ROUND_TRANSITION_DELAY_S)
            return partial(_schedule_round_transition, sess.round_seq, _AI_ROUND_TRANSITION_DELAY_S)
        if sess.view == "final" and sess.final_step == "category":
            players = list(db.exec(select(Player)).all())
            wagers = _load_final_wagers(sess)
            if (
                players
                and all(p.id in wagers for p in players)
                and _ai_transition_ends_at_ms.get(sess.round_seq) is None
            ):
                _set_transition_deadline(sess.round_seq, _AI_FINAL_CLUE_DELAY_S)
                return partial(_schedule_final_clue_transition, sess.round_seq, _AI_FINAL_CLUE_DELAY_S)
        if sess.view == "final" and sess.final_step == "clue":
            if (
                _ai_final_state is not None
                and _ai_final_state.status == "reading"
                and (_ai_reading_timeout_task is None or _ai_reading_timeout_task.done())
            ):
                if _ai_final_tts_duration_ms is not None and _ai_final_word_timings is not None:
                    now_ms = int(time.time() * 1000)
                    _ai_final_word_reveal_start_at_ms = now_ms + 150
                    delay_s = max(0.1, (_ai_final_word_reveal_start_at_ms + _ai_final_tts_duration_ms - now_ms) / 1000.0)
                    return partial(_schedule_ai_final_reading_timeout, sess.round_seq, delay_s)
                _, game_data = _load_active_deck(db, sess)
                return partial(
                    _schedule_ai_final_reading_timeout,
                    sess.round_seq,
                    _final_reading_timeout_seconds(game_data),
                )
        if sess.view == "final" and sess.final_step == "answer":
            if _ai_transition_ends_at_ms.get(sess.round_seq) is None:
                _set_transition_deadline(sess.round_seq, _AI_FINAL_RESULTS_DELAY_S)
                return partial(_schedule_final_results_transition, sess.round_seq, _AI_FINAL_RESULTS_DELAY_S)
        if sess.view == "round":
            active_clue = _load_active_clue(sess)
            if active_clue is not None:
                if active_clue.answerRevealed:
                    if _ai_auto_close_task is None or _ai_auto_close_task.done():
                        return partial(
                            _schedule_auto_close_clue,
                            sess.round_seq,
                            active_clue.key,
                            _AI_AUTO_CLOSE_DELAY_S,
                        )
                elif active_clue.aiState is not None:
                    answering_pid = active_clue.aiState.answeringPlayerId
                    if (
                        active_clue.aiState.status == "reading"
                        and (_ai_reading_timeout_task is None or _ai_reading_timeout_task.done())
                    ):
                        if active_clue.ttsDurationMs is not None and active_clue.wordTimings is not None:
                            now_ms = int(time.time() * 1000)
                            active_clue.wordRevealStartAtMs = now_ms + 150
                            _save_active_clue(sess, active_clue)
                            sess.updated_at = utcnow()
                            db.add(sess)
                            db.commit()
                            delay_s = max(
                                0.1,
                                (active_clue.wordRevealStartAtMs + active_clue.ttsDurationMs - now_ms) / 1000.0,
                            )
                            return partial(_schedule_ai_reading_timeout, sess.round_seq, delay_s)
                        word_count = len(active_clue.clue.split())
                        return partial(
                            _schedule_ai_reading_timeout,
                            sess.round_seq,
                            max(12.0, word_count * 0.65 + 4.0),
                        )
                    if (
                        active_clue.aiState.status == "listening"
                        and not active_clue.isDailyDouble
                        and answering_pid is not None
                        and (_ai_window_timeout_task is None or _ai_window_timeout_task.done())
                    ):
                        win_s = _clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                        ends_at_ms = int(time.time() * 1000) + win_s * 1000
                        active_clue.aiState = active_clue.aiState.model_copy(
                            update={"answerWindowEndsAtMs": ends_at_ms}
                        )
                        _save_active_clue(sess, active_clue)
                        sess.updated_at = utcnow()
                        db.add(sess)
                        db.commit()
                        return partial(
                            _schedule_ai_answer_timeout,
                            sess.round_seq,
                            answering_pid,
                            ends_at_ms,
                            win_s + 1.5,
                        )
                    if (
                        active_clue.aiState.status == "verdict"
                        and not active_clue.isDailyDouble
                        and active_clue.aiState.verdict == "incorrect"
                        and answering_pid is not None
                        and (_ai_verdict_clear_task is None or _ai_verdict_clear_task.done())
                    ):
                        return partial(
                            _schedule_ai_verdict_clear,
                            sess.round_seq,
                            active_clue.key,
                            answering_pid,
                            _AI_VERDICT_CLEAR_DELAY_S,
                        )
    return None


def _start_transition_task(spec: _ResumeTaskSpec | None) -> None:
    if spec is not None:
        spec()


def _cancel_ai_reading_task() -> None:
    global _ai_reading_timeout_task
    task = _ai_reading_timeout_task
    _ai_reading_timeout_task = None
    if task is not None and not task.done():
        task.cancel()


def _cancel_ai_window_task() -> None:
    global _ai_window_timeout_task
    task = _ai_window_timeout_task
    _ai_window_timeout_task = None
    if task is not None and not task.done():
        task.cancel()


def _cancel_ai_verdict_clear_task() -> None:
    global _ai_verdict_clear_task
    task = _ai_verdict_clear_task
    _ai_verdict_clear_task = None
    if task is not None and not task.done():
        task.cancel()


def _cancel_ai_auto_close_task() -> None:
    global _ai_auto_close_task
    task = _ai_auto_close_task
    _ai_auto_close_task = None
    if task is not None and not task.done():
        task.cancel()


def _cancel_ai_transition_task() -> None:
    global _ai_transition_task
    task = _ai_transition_task
    _ai_transition_task = None
    _ai_transition_ends_at_ms.clear()
    if task is not None and not task.done():
        task.cancel()


def _cancel_ai_tts_prewarm_task() -> None:
    global _ai_tts_prewarm_task
    task = _ai_tts_prewarm_task
    _ai_tts_prewarm_task = None
    if task is not None and not task.done():
        task.cancel()


def _schedule_round_tts_prewarm(
    game_data: GameData | None,
    round_idx: int | None,
    *,
    played: dict[str, bool] | None = None,
    include_final: bool = False,
) -> None:
    """Pre-synthesize unplayed clues in the active round (and/or Final Jeopardy) in the background."""
    global _ai_tts_prewarm_task
    _cancel_ai_tts_prewarm_task()
    if game_data is None:
        return

    texts: list[str] = []
    seen: set[str] = set()
    if round_idx is not None and 0 <= round_idx < len(game_data["rounds"]):
        rnd = game_data["rounds"][round_idx]
        for c_idx, cat in enumerate(rnd["categories"]):
            for q_idx, clue in enumerate(cat["clues"]):
                if played is not None and played.get(f"{round_idx}:{c_idx}:{q_idx}"):
                    continue
                clean = clue["clue"].strip()
                if clean and clean not in seen:
                    seen.add(clean)
                    texts.append(clean)
    if include_final:
        fj = game_data.get("finalJeopardy")
        if fj is not None:
            clean_fj = fj.get("clue", "").strip()
            if clean_fj and clean_fj not in seen:
                seen.add(clean_fj)
                texts.append(clean_fj)

    if not texts:
        return

    async def _prewarm() -> None:
        sem = asyncio.Semaphore(4)
        t0 = time.monotonic()
        warmed = 0
        failed = 0

        async def _warm_one(clue_text: str) -> None:
            nonlocal warmed, failed
            async with sem:
                try:
                    await ai_host.synthesize_edge_tts(clue_text)
                    warmed += 1
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    failed += 1
                    logger.debug("Edge TTS prewarm skipped clue (%s)", exc)

        try:
            await asyncio.gather(*(_warm_one(t) for t in texts))
        except asyncio.CancelledError:
            return
        logger.info(
            "Edge TTS prewarm complete in %.0fms -> total=%d warmed=%d failed=%d",
            (time.monotonic() - t0) * 1000,
            len(texts),
            warmed,
            failed,
        )

    _ai_tts_prewarm_task = asyncio.create_task(_prewarm())


def _cancel_all_ai_tasks() -> None:
    _cancel_ai_reading_task()
    _cancel_ai_window_task()
    _cancel_ai_verdict_clear_task()
    _cancel_ai_auto_close_task()
    _cancel_ai_transition_task()


def _reset_ai_runtime_state(*, clear_final_results: bool = False) -> None:
    global _ai_board_state, _ai_final_state, _ai_voice_pick_token
    global _ai_final_word_reveal_start_at_ms, _ai_final_word_timings, _ai_final_tts_duration_ms
    _ai_board_state = None
    _ai_final_state = None
    _ai_final_word_reveal_start_at_ms = None
    _ai_final_word_timings = None
    _ai_final_tts_duration_ms = None
    _ai_voice_pick_token = None
    if clear_final_results:
        _ai_final_results.clear()


def _sync_ai_final_results_after_restore(sess: GameSession) -> None:
    global _ai_final_state
    global _ai_final_word_reveal_start_at_ms, _ai_final_word_timings, _ai_final_tts_duration_ms
    if sess.view != "final" or sess.final_step != "answer":
        _ai_final_results.clear()
    else:
        scored = _load_final_scored(sess)
        for pid in list(_ai_final_results.keys()):
            if pid not in scored:
                _ai_final_results.pop(pid, None)
    _ai_final_state = None
    _ai_final_word_reveal_start_at_ms = None
    _ai_final_word_timings = None
    _ai_final_tts_duration_ms = None


def _schedule_ai_reading_timeout(expected_seq: int, delay_s: float) -> None:
    global _ai_reading_timeout_task
    _cancel_ai_reading_task()

    async def _timeout_unlock() -> None:
        try:
            await asyncio.sleep(delay_s)
        except asyncio.CancelledError:
            return
        with Session(engine) as bg_db:
            bg_sess = ensure_session(bg_db)
            if bg_sess.round_seq != expected_seq or not bg_sess.ai_host_enabled:
                return
            if _is_ai_mic_paused(bg_db, bg_sess):
                return
            bg_clue = _load_active_clue(bg_sess)
            if (
                bg_clue is None
                or bg_clue.answerRevealed
                or bg_clue.aiState is None
                or bg_clue.aiState.status != "reading"
            ):
                return
            if bg_clue.isDailyDouble:
                dd_pid = bg_clue.ddPlayerId
                dd_player = bg_db.get(Player, dd_pid) if dd_pid else None
                bg_sess.armed = False
                bg_clue.buzzUnlockAtMs = None
                bg_clue.wordRevealStartAtMs = None
                bg_clue.aiState = AiHostState(
                    status="dd_answering",
                    answeringPlayerId=dd_pid,
                    answeringPlayerName=dd_player.name if dd_player else None,
                    answeringPlayerAvatar=dd_player.avatar if dd_player else None,
                    answerWindowEndsAtMs=None,
                )
            else:
                bg_sess.armed = True
                bg_clue.buzzUnlockAtMs = None
                bg_clue.wordRevealStartAtMs = None
                bg_clue.aiState = AiHostState(status="idle")
            _save_active_clue(bg_sess, bg_clue)
            bg_sess.updated_at = utcnow()
            bg_db.add(bg_sess)
            bg_db.commit()
            broadcast_state(bg_db, "tts_done", {"timeout": True})

    _ai_reading_timeout_task = asyncio.create_task(_timeout_unlock())


def _schedule_ai_final_reading_timeout(expected_seq: int, delay_s: float) -> None:
    global _ai_reading_timeout_task
    _cancel_ai_reading_task()

    async def _timeout_final_reading() -> None:
        global _ai_final_state, _ai_final_word_reveal_start_at_ms
        try:
            await asyncio.sleep(delay_s)
        except asyncio.CancelledError:
            return
        with Session(engine) as bg_db:
            bg_sess = ensure_session(bg_db)
            if (
                bg_sess.round_seq != expected_seq
                or not bg_sess.ai_host_enabled
                or bg_sess.view != "final"
                or bg_sess.final_step != "clue"
            ):
                return
            if _is_ai_mic_paused(bg_db, bg_sess):
                return
            if _ai_final_state is None or _ai_final_state.status != "reading":
                return
            _ai_final_state = AiHostState(status="idle")
            _ai_final_word_reveal_start_at_ms = None
            broadcast_state(bg_db, "tts_done", {"timeout": True})

    _ai_reading_timeout_task = asyncio.create_task(_timeout_final_reading())


def _schedule_ai_verdict_clear(
    expected_seq: int,
    expected_key: str,
    expected_answering_pid: str,
    delay_s: float | None = None,
) -> None:
    global _ai_verdict_clear_task
    _cancel_ai_verdict_clear_task()
    effective_delay = _AI_VERDICT_CLEAR_DELAY_S if delay_s is None else delay_s

    async def _clear_verdict() -> None:
        try:
            await asyncio.sleep(effective_delay)
        except asyncio.CancelledError:
            return
        with Session(engine) as bg_db:
            bg_sess = ensure_session(bg_db)
            if bg_sess.round_seq != expected_seq or not bg_sess.ai_host_enabled:
                return
            if _is_ai_mic_paused(bg_db, bg_sess):
                return
            bg_clue = _load_active_clue(bg_sess)
            if (
                bg_clue is None
                or bg_clue.key != expected_key
                or bg_clue.isDailyDouble
                or bg_clue.answerRevealed
                or bg_clue.aiState is None
                or bg_clue.aiState.status != "verdict"
                or bg_clue.aiState.verdict != "incorrect"
                or bg_clue.aiState.answeringPlayerId != expected_answering_pid
            ):
                return
            bg_clue.aiState = AiHostState(status="idle")
            _save_active_clue(bg_sess, bg_clue)
            bg_sess.updated_at = utcnow()
            bg_db.add(bg_sess)
            bg_db.commit()
            broadcast_state(bg_db, "ai_verdict_clear")

    _ai_verdict_clear_task = asyncio.create_task(_clear_verdict())


def _schedule_auto_close_clue(expected_seq: int, expected_key: str, delay_s: float) -> None:
    global _ai_auto_close_task
    _cancel_ai_auto_close_task()

    async def _auto_close() -> None:
        try:
            await asyncio.sleep(delay_s)
        except asyncio.CancelledError:
            return
        transition_seq: int | None = None
        with Session(engine) as bg_db:
            bg_sess = ensure_session(bg_db)
            if bg_sess.round_seq != expected_seq or not bg_sess.ai_host_enabled:
                return
            if _is_ai_mic_paused(bg_db, bg_sess):
                return
            bg_clue = _load_active_clue(bg_sess)
            if bg_clue is None or bg_clue.key != expected_key or not bg_clue.answerRevealed:
                return
            entered_transition, transition_seq = _close_clue_in_session(bg_db, bg_sess, mark_played=True)
            bg_db.commit()
            if entered_transition and transition_seq is not None and not _is_ai_mic_paused(bg_db, bg_sess):
                _set_transition_deadline(transition_seq, _AI_ROUND_TRANSITION_DELAY_S)
            else:
                transition_seq = None
            broadcast_state(bg_db, "close_clue", {"markPlayed": True, "aiAutoClose": True})
        if transition_seq is not None:
            _schedule_round_transition(transition_seq, _AI_ROUND_TRANSITION_DELAY_S)

    _ai_auto_close_task = asyncio.create_task(_auto_close())


def _set_transition_deadline(expected_seq: int, delay_s: float) -> int:
    ends_at = int(time.time() * 1000) + max(0, round(delay_s * 1000))
    _ai_transition_ends_at_ms.clear()
    _ai_transition_ends_at_ms[expected_seq] = ends_at
    return ends_at


def _schedule_round_transition(expected_seq: int, delay_s: float) -> None:
    global _ai_transition_task
    if _ai_transition_task is not None and not _ai_transition_task.done():
        _ai_transition_task.cancel()
    if expected_seq not in _ai_transition_ends_at_ms:
        _set_transition_deadline(expected_seq, delay_s)

    async def _auto_next_round() -> None:
        try:
            await asyncio.sleep(delay_s)
        except asyncio.CancelledError:
            return
        with Session(engine) as bg_db:
            bg_sess = ensure_session(bg_db)
            if (
                bg_sess.round_seq != expected_seq
                or bg_sess.view != "round_transition"
                or not bg_sess.ai_host_enabled
            ):
                return
            if _is_ai_mic_paused(bg_db, bg_sess):
                _ai_transition_ends_at_ms.pop(expected_seq, None)
                broadcast_state(bg_db, "mic_paused")
                return
            _ai_transition_ends_at_ms.pop(expected_seq, None)
            _advance_to_next_round(bg_db, bg_sess)
            bg_db.commit()
            if bg_sess.ai_host_enabled and _as_ai_tts_mode(bg_sess.ai_tts_mode) == "edge":
                _, next_game_data = _load_active_deck(bg_db, bg_sess)
                if bg_sess.view == "round":
                    _schedule_round_tts_prewarm(
                        next_game_data,
                        bg_sess.active_round_idx,
                        played=_load_played_clues(bg_sess),
                    )
                elif bg_sess.view == "final":
                    _schedule_round_tts_prewarm(next_game_data, None, include_final=True)
                else:
                    _cancel_ai_tts_prewarm_task()
            broadcast_state(bg_db, "next_round", {"aiAutoTransition": True})

    _ai_transition_task = asyncio.create_task(_auto_next_round())


def _schedule_final_clue_transition(expected_seq: int, delay_s: float) -> None:
    global _ai_transition_task
    if _ai_transition_task is not None and not _ai_transition_task.done():
        _ai_transition_task.cancel()
    if expected_seq not in _ai_transition_ends_at_ms:
        _set_transition_deadline(expected_seq, delay_s)

    async def _auto_final_clue() -> None:
        global _ai_final_state
        global _ai_final_word_reveal_start_at_ms, _ai_final_word_timings, _ai_final_tts_duration_ms
        try:
            await asyncio.sleep(delay_s)
        except asyncio.CancelledError:
            return
        fj_clue_text: str | None = None
        need_edge = False
        with Session(engine) as pre_db:
            pre_sess = ensure_session(pre_db)
            if (
                pre_sess.round_seq != expected_seq
                or pre_sess.view != "final"
                or pre_sess.final_step != "category"
                or not pre_sess.ai_host_enabled
            ):
                return
            if _is_ai_mic_paused(pre_db, pre_sess):
                _ai_transition_ends_at_ms.pop(expected_seq, None)
                broadcast_state(pre_db, "mic_paused")
                return
            pre_players = list(pre_db.exec(select(Player)).all())
            pre_wagers = _load_final_wagers(pre_sess)
            if not pre_players or not all(p.id in pre_wagers for p in pre_players):
                _ai_transition_ends_at_ms.pop(expected_seq, None)
                return
            _, pre_game_data = _load_active_deck(pre_db, pre_sess)
            fj = pre_game_data.get("finalJeopardy") if pre_game_data is not None else None
            fj_clue_text = fj.get("clue", "").strip() if fj is not None else None
            need_edge = bool(fj_clue_text) and _as_ai_tts_mode(pre_sess.ai_tts_mode) == "edge"

        edge_tts_result = await _try_synthesize_edge_tts(fj_clue_text) if (need_edge and fj_clue_text) else None

        final_reading_args: tuple[int, float] | None = None
        with Session(engine) as bg_db:
            bg_sess = ensure_session(bg_db)
            if (
                bg_sess.round_seq != expected_seq
                or bg_sess.view != "final"
                or bg_sess.final_step != "category"
                or not bg_sess.ai_host_enabled
            ):
                return
            if _is_ai_mic_paused(bg_db, bg_sess):
                _ai_transition_ends_at_ms.pop(expected_seq, None)
                broadcast_state(bg_db, "mic_paused")
                return
            players = list(bg_db.exec(select(Player)).all())
            wagers = _load_final_wagers(bg_sess)
            if not players or not all(p.id in wagers for p in players):
                _ai_transition_ends_at_ms.pop(expected_seq, None)
                return
            _, game_data = _load_active_deck(bg_db, bg_sess)
            snap_before = _capture_event_snapshot(bg_db, bg_sess)
            _ai_transition_ends_at_ms.pop(expected_seq, None)
            bg_sess.final_step = "clue"
            bg_sess.round_seq += 1
            _recompute_phase(bg_sess)
            bg_sess.updated_at = utcnow()
            bg_db.add(bg_sess)
            _record_game_event(
                bg_db,
                event_type="final_step",
                summary="Showed Final Jeopardy clue",
                snapshot_before_json=snap_before,
            )
            now_ms = int(time.time() * 1000)
            _ai_final_state = AiHostState(status="reading")
            _ai_final_word_reveal_start_at_ms = now_ms + 150
            if edge_tts_result is not None and _as_ai_tts_mode(bg_sess.ai_tts_mode) == "edge":
                _ai_final_word_timings = edge_tts_result.word_timings
                _ai_final_tts_duration_ms = edge_tts_result.duration_ms
                reading_delay_s = max(
                    0.1,
                    (_ai_final_word_reveal_start_at_ms + edge_tts_result.duration_ms - now_ms) / 1000.0,
                )
            else:
                _ai_final_word_timings = None
                _ai_final_tts_duration_ms = None
                reading_delay_s = _final_reading_timeout_seconds(game_data)
            bg_db.commit()
            final_reading_args = (bg_sess.round_seq, reading_delay_s)
            broadcast_state(bg_db, "view", {"view": "final", "finalStep": "clue", "aiAutoTransition": True})
        if final_reading_args is not None:
            _schedule_ai_final_reading_timeout(*final_reading_args)

    _ai_transition_task = asyncio.create_task(_auto_final_clue())


def _schedule_final_results_transition(expected_seq: int, delay_s: float) -> None:
    global _ai_transition_task
    if _ai_transition_task is not None and not _ai_transition_task.done():
        _ai_transition_task.cancel()
    if expected_seq not in _ai_transition_ends_at_ms:
        _set_transition_deadline(expected_seq, delay_s)

    async def _auto_game_over() -> None:
        global _ai_final_state
        try:
            await asyncio.sleep(delay_s)
        except asyncio.CancelledError:
            return
        with Session(engine) as bg_db:
            bg_sess = ensure_session(bg_db)
            if (
                bg_sess.round_seq != expected_seq
                or bg_sess.view != "final"
                or bg_sess.final_step != "answer"
                or not bg_sess.ai_host_enabled
            ):
                return
            if _is_ai_mic_paused(bg_db, bg_sess):
                _ai_transition_ends_at_ms.pop(expected_seq, None)
                broadcast_state(bg_db, "mic_paused")
                return
            snap_before = _capture_event_snapshot(bg_db, bg_sess)
            _ai_transition_ends_at_ms.pop(expected_seq, None)
            bg_sess.view = "game_over"
            bg_sess.round_seq += 1
            _recompute_phase(bg_sess)
            bg_sess.updated_at = utcnow()
            bg_db.add(bg_sess)
            _record_game_event(
                bg_db,
                event_type="next_round",
                summary="Showed Final Results",
                snapshot_before_json=snap_before,
            )
            _ai_final_state = None
            bg_db.commit()
            broadcast_state(bg_db, "view", {"view": "game_over", "aiAutoTransition": True})

    _ai_transition_task = asyncio.create_task(_auto_game_over())


def _schedule_ai_answer_timeout(
    expected_seq: int,
    player_id: str,
    expected_ends_at_ms: int,
    delay_s: float,
) -> None:
    global _ai_window_timeout_task
    _cancel_ai_window_task()

    async def _timeout_miss() -> None:
        try:
            await asyncio.sleep(delay_s)
        except asyncio.CancelledError:
            return
        next_timeout_args: tuple[int, str, int, float] | None = None
        verdict_clear_args: tuple[int, str, str] | None = None
        with Session(engine) as bg_db:
            bg_sess = ensure_session(bg_db)
            if bg_sess.round_seq != expected_seq or not bg_sess.ai_host_enabled:
                return
            if _is_ai_mic_paused(bg_db, bg_sess):
                return
            bg_clue = _load_active_clue(bg_sess)
            if (
                bg_clue is None
                or bg_clue.isDailyDouble
                or bg_clue.answerRevealed
                or bg_clue.aiState is None
                or bg_clue.aiState.status != "listening"
                or bg_clue.aiState.answeringPlayerId != player_id
                or bg_clue.aiState.answerWindowEndsAtMs != expected_ends_at_ms
            ):
                return
            player = bg_db.get(Player, player_id)
            if player is None:
                return
            delta, next_buzz, next_ends_at_ms = _apply_clue_verdict(
                bg_db,
                bg_sess,
                bg_clue,
                player,
                correct=False,
                auto_advance_ai=True,
                ai_transcript="",
                ai_verdict="incorrect",
                ai_confidence=1.0,
                ai_reason="Time's up — no answer submitted.",
            )
            bg_db.commit()
            if next_buzz is not None and next_ends_at_ms is not None:
                win_s = _clamp_ai_answer_window_seconds(bg_sess.ai_answer_window_seconds)
                next_timeout_args = (bg_sess.round_seq, next_buzz.player_id, next_ends_at_ms, win_s + 1.5)
            elif not bg_clue.isDailyDouble and not bg_clue.answerRevealed:
                verdict_clear_args = (bg_sess.round_seq, bg_clue.key, player.id)
            broadcast_state(
                bg_db,
                "judge",
                {"playerId": player.id, "correct": False, "delta": delta, "aiTimeout": True},
            )
        if next_timeout_args is not None:
            _schedule_ai_answer_timeout(*next_timeout_args)
        elif verdict_clear_args is not None:
            _schedule_ai_verdict_clear(*verdict_clear_args)

    _ai_window_timeout_task = asyncio.create_task(_timeout_miss())


def _fmt_money(amount: int, currency: str = "$") -> str:
    if amount < 0:
        return f"−{currency}{abs(amount):,}"
    return f"{currency}{amount:,}"


def _fmt_delta(delta: int, currency: str = "$") -> str:
    if delta >= 0:
        return f"+{currency}{abs(delta):,}"
    return f"−{currency}{abs(delta):,}"


def _card_label(category: str, value: int, currency: str = "$") -> str:
    return f"{category} · {_fmt_money(value, currency)}"


def _round_label(game_data: GameData | None, idx: int) -> str:
    if game_data is not None and 0 <= idx < len(game_data["rounds"]):
        rnd = game_data["rounds"][idx]
        prefix = rnd.get("accentPrefix", "").strip()
        if prefix:
            return prefix
        name = rnd.get("name", "").strip()
        if name and name.lower() not in ("board", "the board"):
            return name
    if idx == 0:
        return "Jeopardy"
    if idx == 1:
        return "Double Jeopardy"
    return f"Round {idx + 1}"


def _capture_event_snapshot(db: Session, sess: GameSession) -> str:
    players = list(db.exec(select(Player)).all())
    buzzes = list(db.exec(select(BuzzEntry).order_by(col(BuzzEntry.id))).all())
    snap = EventSnapshotState(
        view=_as_view(sess.view),
        active_round_idx=sess.active_round_idx,
        active_player_id=sess.active_player_id,
        armed=sess.armed,
        round_seq=sess.round_seq,
        phase=_as_phase(sess.phase),
        played_clues_json=sess.played_clues_json,
        active_clue_json=sess.active_clue_json,
        final_step=_as_final_step(sess.final_step),
        final_wagers_json=sess.final_wagers_json,
        final_answers_json=sess.final_answers_json,
        final_scored_json=sess.final_scored_json,
        undo_stack_json=sess.undo_stack_json,
        scores={p.id: p.score for p in players},
        buzzes=[
            BuzzSnapshotItem(
                player_id=b.player_id,
                name=b.name,
                avatar=b.avatar,
                timestamp_ms=b.timestamp_ms,
                delta_ms=b.delta_ms,
                status=_as_buzz_status(b.status),
            )
            for b in buzzes
        ],
    )
    return snap.model_dump_json()


def _record_game_event(
    db: Session,
    *,
    event_type: str,
    summary: str,
    snapshot_before_json: str,
    card_label: str | None = None,
    player: Player | None = None,
    score_delta: int | None = None,
    outcome: EventOutcome = "info",
    is_clue_result: bool = False,
) -> GameEvent:
    ev = GameEvent(
        created_at_ms=int(time.time() * 1000),
        event_type=event_type,
        summary=summary,
        card_label=card_label,
        player_id=player.id if player is not None else None,
        player_name=player.name if player is not None else None,
        player_avatar=player.avatar if player is not None else None,
        score_delta=score_delta,
        outcome=outcome,
        is_clue_result=is_clue_result,
        snapshot_before_json=snapshot_before_json,
    )
    db.add(ev)
    return ev


def _restore_event_snapshot(db: Session, sess: GameSession, snapshot_json: str) -> None:
    global _ai_board_state, _ai_voice_pick_token
    _ai_board_state = None
    _ai_voice_pick_token = None
    snap = EventSnapshotState.model_validate_json(snapshot_json)
    sess.view = snap.view
    sess.active_round_idx = snap.active_round_idx
    sess.active_player_id = snap.active_player_id
    sess.armed = snap.armed
    sess.round_seq = max(sess.round_seq, snap.round_seq) + 1
    sess.phase = snap.phase
    sess.played_clues_json = snap.played_clues_json
    sess.active_clue_json = snap.active_clue_json
    sess.final_step = snap.final_step
    sess.final_wagers_json = snap.final_wagers_json
    sess.final_answers_json = snap.final_answers_json
    sess.final_scored_json = snap.final_scored_json
    sess.undo_stack_json = snap.undo_stack_json

    restored_clue = _load_active_clue(sess)
    if restored_clue is not None:
        changed_restored = False
        buzz_unlock_cleared = False
        ai_state_reset = False
        now_ms = int(time.time() * 1000)
        if restored_clue.buzzUnlockAtMs is not None and restored_clue.buzzUnlockAtMs <= now_ms:
            restored_clue.buzzUnlockAtMs = None
            restored_clue.wordRevealStartAtMs = None
            changed_restored = True
            buzz_unlock_cleared = True
        if restored_clue.aiState is not None and restored_clue.aiState.status in ("reading", "listening", "judging"):
            restored_clue.wordRevealStartAtMs = None
            restored_clue.buzzUnlockAtMs = None
            restored_clue.aiState = AiHostState(status="idle")
            changed_restored = True
            ai_state_reset = True

        if not restored_clue.answerRevealed:
            if restored_clue.isDailyDouble:
                if restored_clue.ddReady and sess.ai_host_enabled:
                    dd_pid = restored_clue.ddPlayerId
                    dd_player = db.get(Player, dd_pid) if dd_pid else None
                    if restored_clue.aiState is None or restored_clue.aiState.status != "dd_answering":
                        restored_clue.wordRevealStartAtMs = None
                        restored_clue.buzzUnlockAtMs = None
                        restored_clue.aiState = AiHostState(
                            status="dd_answering",
                            answeringPlayerId=dd_pid,
                            answeringPlayerName=dd_player.name if dd_player else None,
                            answeringPlayerAvatar=dd_player.avatar if dd_player else None,
                            answerWindowEndsAtMs=None,
                        )
                        changed_restored = True
            else:
                idle_without_countdown = (
                    restored_clue.aiState is not None
                    and restored_clue.aiState.status == "idle"
                    and restored_clue.buzzUnlockAtMs is None
                )
                if (ai_state_reset or buzz_unlock_cleared or idle_without_countdown) and not _is_ai_mic_paused(db, sess):
                    sess.armed = True

        if changed_restored:
            _save_active_clue(sess, restored_clue)

    for pid, old_score in snap.scores.items():
        p = db.get(Player, pid)
        if p is not None:
            p.score = old_score
            db.add(p)

    _clear_buzzes(db)
    db.flush()
    for b in snap.buzzes:
        db.add(
            BuzzEntry(
                player_id=b.player_id,
                name=b.name,
                avatar=b.avatar,
                timestamp_ms=b.timestamp_ms,
                delta_ms=b.delta_ms,
                status=b.status,
            )
        )

    _recompute_phase(sess)
    sess.updated_at = utcnow()
    db.add(sess)


def _clear_game_events(db: Session) -> None:
    db.exec(delete(GameEvent))


def _load_host_events(db: Session, limit: int = _HOST_EVENTS_LIMIT) -> list[GameEventOut]:
    rows = list(
        db.exec(
            select(GameEvent).order_by(col(GameEvent.id).desc()).limit(limit)
        ).all()
    )
    out: list[GameEventOut] = []
    for row in rows:
        if row.id is None:
            continue
        out.append(
            GameEventOut(
                id=row.id,
                createdAtMs=row.created_at_ms,
                eventType=row.event_type,
                summary=row.summary,
                cardLabel=row.card_label,
                playerId=row.player_id,
                playerName=row.player_name,
                playerAvatar=row.player_avatar,
                scoreDelta=row.score_delta,
                outcome=_as_event_outcome(row.outcome),
                isClueResult=row.is_clue_result,
            )
        )
    return out


def _load_last_clue_result(db: Session) -> LastClueResult | None:
    row = db.exec(
        select(GameEvent)
        .where(col(GameEvent.is_clue_result).is_(True))
        .order_by(col(GameEvent.id).desc())
        .limit(1)
    ).first()
    if row is None:
        return None
    is_correct = row.outcome == "correct"
    last_outcome: LastClueOutcome = "correct" if is_correct else "no_winner"
    return LastClueResult(
        cardLabel=row.card_label or row.summary,
        playerName=row.player_name if is_correct else None,
        playerAvatar=row.player_avatar if is_correct else None,
        outcome=last_outcome,
        scoreDelta=row.score_delta if is_correct else None,
    )


def _load_active_clue(sess: GameSession) -> ActiveClueState | None:
    if not sess.active_clue_json:
        return None
    return ActiveClueState.model_validate_json(sess.active_clue_json)


def _save_active_clue(sess: GameSession, clue: ActiveClueState | None) -> None:
    sess.active_clue_json = clue.model_dump_json() if clue is not None else None


def _load_played_clues(sess: GameSession) -> dict[str, bool]:
    return _BOOL_MAP_ADAPTER.validate_json(sess.played_clues_json or "{}")


def _load_final_wagers(sess: GameSession) -> dict[str, int]:
    return _INT_MAP_ADAPTER.validate_json(sess.final_wagers_json or "{}")


def _load_final_answers(sess: GameSession) -> dict[str, str]:
    return _STR_MAP_ADAPTER.validate_json(sess.final_answers_json or "{}")


def _load_final_scored(sess: GameSession) -> dict[str, FinalScoreStatus]:
    return _FINAL_SCORED_ADAPTER.validate_json(sess.final_scored_json or "{}")


def _load_undo_stack(sess: GameSession) -> list[UndoSnapshot]:
    return _UNDO_LIST_ADAPTER.validate_json(sess.undo_stack_json or "[]")


def _save_undo_stack(sess: GameSession, stack: list[UndoSnapshot]) -> None:
    sess.undo_stack_json = _UNDO_LIST_ADAPTER.dump_json(stack[-25:]).decode("utf-8")


# ---- SSE Subscribers (separate channels so public/phones NEVER receive hidden answers) ----
public_subscribers: set[asyncio.Queue[str]] = set()
host_subscribers: set[asyncio.Queue[str]] = set()


def _load_active_deck(db: Session, sess: GameSession) -> tuple[GameDeck | None, GameData | None]:
    deck = db.get(GameDeck, sess.game_id) if sess.game_id else None
    if deck is None:
        deck = db.exec(select(GameDeck)).first()
        if deck is not None:
            sess.game_id = deck.id
            db.add(sess)
            db.commit()
    if deck is None:
        return None, None
    return deck, cast(GameData, json.loads(deck.data_json))


def _ensure_active_player(sess: GameSession, players: list[Player]) -> None:
    ids = {p.id for p in players}
    if not players:
        sess.active_player_id = None
    elif sess.active_player_id not in ids:
        sess.active_player_id = players[0].id


def _round_max_tile(game_data: GameData | None, round_idx: int) -> int:
    rounds = game_data["rounds"] if game_data else []
    if 0 <= round_idx < len(rounds):
        vals = [
            int(q["value"])
            for c in rounds[round_idx]["categories"]
            for q in c["clues"]
            if int(q["value"]) > 0
        ]
        if vals:
            return max(vals)
    return 1000 if round_idx >= 1 else 500


def _is_round_complete(game_data: GameData, round_idx: int, played: dict[str, bool]) -> bool:
    rounds = game_data["rounds"]
    if not (0 <= round_idx < len(rounds)):
        return False
    total = 0
    done = 0
    for c_idx, cat in enumerate(rounds[round_idx]["categories"]):
        for q_idx in range(len(cat["clues"])):
            total += 1
            if played.get(f"{round_idx}:{c_idx}:{q_idx}"):
                done += 1
    return total > 0 and done >= total


def _strip_game_for_public(game_data: GameData, reveal_final: bool) -> PublicGameData:
    """Removes answers & dailyDouble flags from the public board payload."""
    pub_rounds: list[PublicRoundData] = []
    for r in game_data["rounds"]:
        pub_cats: list[PublicCategoryData] = []
        for cat in r["categories"]:
            pub_clues: list[PublicClueData] = [{"value": q["value"]} for q in cat["clues"]]
            pub_cats.append({"title": cat["title"], "clues": pub_clues})
        pub_rounds.append(
            {
                "id": r["id"],
                "accentPrefix": r["accentPrefix"],
                "name": r["name"],
                "categories": pub_cats,
            }
        )
    pub_fj: FinalJeopardyData | None = None
    fj = game_data.get("finalJeopardy")
    if fj is not None:
        pub_fj = {
            "category": fj["category"],
            "prompt": fj["prompt"],
            "clue": fj["clue"],
            "answer": fj["answer"] if reveal_final else "",
        }
    return {
        "schemaVersion": game_data["schemaVersion"],
        "title": game_data["title"],
        "titleAccent": game_data["titleAccent"],
        "subtitle": game_data["subtitle"],
        "currency": game_data["currency"],
        "timerSeconds": game_data["timerSeconds"],
        "rounds": pub_rounds,
        "finalJeopardy": pub_fj,
    }


def serialize_snapshot(db: Session, include_secrets: bool = False) -> GameSnapshot:
    sess = ensure_session(db)
    deck, game_data = _load_active_deck(db, sess)
    players = list(db.exec(select(Player).order_by(col(Player.joined_at), col(Player.name))).all())
    buzzes = list(db.exec(select(BuzzEntry).order_by(col(BuzzEntry.id))).all())

    played = _load_played_clues(sess)
    active_clue = _load_active_clue(sess)
    final_wagers = _load_final_wagers(sess)
    final_answers = _load_final_answers(sess)
    final_scored = _load_final_scored(sess)
    undo_stack = _load_undo_stack(sess)

    view = _as_view(sess.view)
    phase = _as_phase(sess.phase)
    final_step = _as_final_step(sess.final_step)
    reveal_final = view == "final" and final_step == "answer"

    out_clue: ActiveClueState | None = None
    hide_public_countdown = not sess.show_buzz_countdown
    if active_clue is not None:
        hide_public_countdown = hide_public_countdown or (active_clue.wordRevealStartAtMs is not None)
        out_clue = active_clue if include_secrets else active_clue.redacted_for_public()
        if not include_secrets and hide_public_countdown:
            out_clue = out_clue.model_copy(update={"buzzUnlockAtMs": None})

    max_wagers = {p.id: max(0, p.score) for p in players}

    dd_summary: DailyDoubleSummary | None = None
    if active_clue is not None and active_clue.isDailyDouble and not active_clue.ddReady:
        dd_pid = active_clue.ddPlayerId
        dd_player = next((p for p in players if p.id == dd_pid), None)
        dd_summary = DailyDoubleSummary(
            key=active_clue.key,
            playerId=dd_pid or "",
            playerName=f"{dd_player.avatar} {dd_player.name}".strip() if dd_player else "",
            category=active_clue.category,
            maxWager=active_clue.ddMaxWager,
            minWager=min(5, active_clue.ddMaxWager),
            wager=active_clue.ddWager,
            submitted=active_clue.ddSubmitted,
            introPlaying=active_clue.ddIntroPlaying,
        )

    out_game: GamePayload | None = None
    if game_data is not None:
        raw_out_game = game_data if include_secrets else _strip_game_for_public(game_data, reveal_final)
        out_game = GamePayload.model_validate(raw_out_game)

    fj_meta = game_data.get("finalJeopardy") if game_data is not None else None

    ai_mic_paused, ai_missing_mic_ids = _get_ai_mic_pause_state(db, sess)

    can_buzz = (
        sess.armed
        and not ai_mic_paused
        and phase == "buzzer"
        and view != "game_over"
        and active_clue is not None
        and not active_clue.isDailyDouble
        and not active_clue.answerRevealed
    )

    return GameSnapshot(
        gameId=deck.id if deck else "",
        game=out_game,
        view=view,
        activeRoundIdx=sess.active_round_idx,
        activePlayerId=sess.active_player_id,
        armed=can_buzz,
        roundSeq=sess.round_seq,
        phase=phase,
        snowEnabled=sess.snow_enabled,
        soundEnabled=sess.sound_enabled,
        buzzDelaySeconds=sess.buzz_delay_seconds,
        showBuzzCountdown=sess.show_buzz_countdown,
        questionMode=_as_question_mode(sess.question_mode),
        wordRevealMs=_clamp_word_reveal_ms(sess.word_reveal_ms),
        aiHostEnabled=sess.ai_host_enabled,
        aiTtsMode=_as_ai_tts_mode(sess.ai_tts_mode),
        aiSttModel=sess.ai_stt_model,
        aiJudgeModel=sess.ai_judge_model,
        aiAnswerWindowSeconds=_clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds),
        aiGeminiKeyConfigured=ai_host.get_ai_status()["geminiKeyConfigured"],
        aiMicPaused=ai_mic_paused,
        aiIgnoreMissingMics=_ai_ignore_missing_mics,
        aiMissingMicPlayerIds=ai_missing_mic_ids,
        aiState=(
            out_clue.aiState
            if out_clue is not None
            else (_ai_final_state if view == "final" else (_ai_board_state if view == "round" else None))
        ),
        transitionEndsAtMs=(
            None
            if ai_mic_paused
            else (
                _ai_transition_ends_at_ms.get(sess.round_seq)
                if view in ("round_transition", "final")
                else None
            )
        ),
        buzzUnlockAtMs=(
            active_clue.buzzUnlockAtMs
            if active_clue and not sess.armed and (include_secrets or not hide_public_countdown)
            else None
        ),
        playedClues=played,
        activeClue=out_clue,
        dailyDouble=dd_summary,
        queue=[
            QueueItem(
                order=idx + 1,
                playerId=b.player_id,
                name=b.name,
                avatar=b.avatar,
                timestamp=b.timestamp_ms,
                deltaMs=b.delta_ms,
                status=_as_buzz_status(b.status),
            )
            for idx, b in enumerate(buzzes)
        ],
        players=[
            PlayerOut(
                id=p.id,
                name=p.name,
                avatar=p.avatar,
                score=p.score,
                fromPhone=p.from_phone,
                online=(not p.from_phone) or (_player_sse_counts.get(p.id, 0) > 0),
                micReady=_get_player_mic_status(p.id)[0],
                micState=_get_player_mic_status(p.id)[1],
            )
            for p in players
        ],
        final=FinalStateOut(
            step=final_step,
            category=fj_meta["category"] if fj_meta else "",
            prompt=fj_meta["prompt"] if fj_meta else "",
            clue=(fj_meta["clue"] if fj_meta and (include_secrets or final_step in ("clue", "answer")) else ""),
            answer=(fj_meta["answer"] if fj_meta and (include_secrets or reveal_final) else ""),
            maxWagers=max_wagers,
            wagerSubmittedIds=list(final_wagers.keys()),
            answerSubmittedIds=list(final_answers.keys()),
            wagers=final_wagers if (include_secrets or reveal_final) else {},
            answers=final_answers if (include_secrets or reveal_final) else {},
            scored=final_scored,
            aiFinalResults=(
                dict(_ai_final_results)
                if _ai_final_results and (
                    (view == "final" and final_step == "answer")
                    or (view == "game_over" and final_step == "answer")
                    or include_secrets
                )
                else None
            ),
            wordRevealStartAtMs=(
                _ai_final_word_reveal_start_at_ms
                if view == "final" and final_step == "clue"
                else None
            ),
            wordTimings=(
                _ai_final_word_timings
                if view == "final" and final_step == "clue"
                else None
            ),
            ttsDurationMs=(
                _ai_final_tts_duration_ms
                if view == "final" and final_step == "clue"
                else None
            ),
        ),
        undoCount=len(undo_stack),
        lastUndoLabel=undo_stack[-1].label if undo_stack else "",
        hostEvents=_load_host_events(db) if include_secrets else [],
        lastClueResult=_load_last_clue_result(db),
        network=NetworkInfo(
            wifiIp=WIFI_IP,
            wifiIface=WIFI_IFACE,
            port=PORT,
            boardUrl=BOARD_URL,
            hostUrl=HOST_URL,
            buzzerUrl=BUZZER_URL,
        ),
    )


def _push_queues(queues: set[asyncio.Queue[str]], payload: str) -> None:
    dead: list[asyncio.Queue[str]] = []
    for q in list(queues):
        try:
            q.put_nowait(payload)
        except asyncio.QueueFull:
            dead.append(q)
    for q in dead:
        queues.discard(q)


def broadcast_state(
    db: Session,
    event_type: str = "state",
    extra: dict[str, object] | None = None,
) -> None:
    pub_snap = serialize_snapshot(db, include_secrets=False)
    host_snap = serialize_snapshot(db, include_secrets=True)
    pub_payload: dict[str, object] = {"type": event_type, "state": pub_snap.model_dump(exclude_none=False)}
    host_payload: dict[str, object] = {"type": event_type, "state": host_snap.model_dump(exclude_none=False)}
    if extra is not None:
        pub_payload["event"] = extra
        host_payload["event"] = extra
    _push_queues(public_subscribers, f"data: {json.dumps(pub_payload)}\n\n")
    _push_queues(host_subscribers, f"data: {json.dumps(host_payload)}\n\n")


def _clear_buzzes(db: Session) -> None:
    db.exec(delete(BuzzEntry))


def _promote_next_buzz(db: Session) -> BuzzEntry | None:
    buzzes = list(db.exec(select(BuzzEntry).order_by(col(BuzzEntry.id))).all())
    for b in buzzes:
        if b.status == "active":
            return b
    for b in buzzes:
        if b.status == "waiting":
            b.status = "active"
            db.add(b)
            return b
    return None


def _recompute_phase(sess: GameSession) -> None:
    active_clue = _load_active_clue(sess)
    if active_clue is not None:
        if active_clue.isDailyDouble and not active_clue.ddReady:
            sess.phase = "daily_double_wager"
            sess.armed = False
            return
        if active_clue.isDailyDouble and active_clue.ddReady:
            sess.phase = "buzzer"
            sess.armed = False
            return
        if active_clue.answerRevealed:
            sess.armed = False
        sess.phase = "buzzer"
        return
    # No clue card is open — buzzers must stay locked
    sess.armed = False
    if sess.view == "final":
        if sess.final_step == "category":
            sess.phase = "final_wager"
        elif sess.final_step == "clue":
            sess.phase = "final_clue"
        else:
            sess.phase = "final_answer"
        return
    sess.phase = "buzzer"


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
    _player_sse_counts.clear()
    _player_mic_status.clear()
    init_db()
    with Session(engine) as db:
        sess = ensure_session(db)
        if sess.view in ("title", "lobby"):
            db.exec(delete(BuzzEntry))
            db.exec(delete(Player))
            sess.active_player_id = None
            db.add(sess)
            db.commit()
    try:
        yield
    finally:
        _cancel_all_ai_tasks()
        _cancel_ai_tts_prewarm_task()
        _player_sse_counts.clear()
        _player_mic_status.clear()


class _LocalWifiGuardMiddleware:
    """Pure ASGI middleware so SSE StreamingResponse chunks are never buffered."""

    def __init__(self, asgi_app: ASGIApp) -> None:
        self.app = asgi_app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope.get("type") == "http" and not _TUNNEL_ACTIVE:
            client = scope.get("client")
            client_ip = (
                str(client[0])
                if isinstance(client, (tuple, list)) and len(client) >= 1 and client[0]
                else None
            )
            if not is_private_ipv4(client_ip):
                resp = JSONResponse({"detail": "Local Wi-Fi access only."}, status_code=403)
                await resp(scope, receive, send)
                return
        await self.app(scope, receive, send)


app = FastAPI(title="Christmas Jeopardy Local Server", lifespan=lifespan)
app.add_middleware(_LocalWifiGuardMiddleware)


# ---- SSE Streams ----
async def _sse_generator(
    request: Request,
    subscribers: set[asyncio.Queue[str]],
    include_secrets: bool,
    player_id: str | None = None,
) -> AsyncIterator[str]:
    client_q: asyncio.Queue[str] = asyncio.Queue(maxsize=64)
    tracked_pid: str | None = player_id or None
    counted = False
    try:
        if tracked_pid:
            prev_count = _player_sse_counts.get(tracked_pid, 0)
            _player_sse_counts[tracked_pid] = prev_count + 1
            counted = True
            if prev_count == 0:
                with Session(engine) as db:
                    if db.get(Player, tracked_pid) is not None:
                        broadcast_state(
                            db, "player_presence", {"playerId": tracked_pid, "online": True}
                        )
        subscribers.add(client_q)
        with Session(engine) as db:
            init_snap = serialize_snapshot(db, include_secrets=include_secrets)
        # 2KB comment preamble forces Cloudflare / reverse proxies to flush SSE immediately
        yield f": {' ' * 2048}\n\n"
        yield f"retry: 1500\ndata: {json.dumps({'type': 'init', 'state': init_snap.model_dump()})}\n\n"
        while True:
            if await request.is_disconnected():
                break
            try:
                chunk = await asyncio.wait_for(client_q.get(), timeout=5.0)
                yield chunk
            except asyncio.TimeoutError:
                yield "event: ping\ndata: {}\n\n"
    except asyncio.CancelledError:
        pass
    finally:
        subscribers.discard(client_q)
        if tracked_pid and counted:
            remaining = _player_sse_counts.get(tracked_pid, 0) - 1
            if remaining <= 0:
                _player_sse_counts.pop(tracked_pid, None)
                _player_mic_status.pop(tracked_pid, None)
                with Session(engine) as db:
                    sess = ensure_session(db)
                    if _is_ai_mic_paused(db, sess) and sess.view in ("round_transition", "final"):
                        _cancel_ai_transition_task()
                    if db.get(Player, tracked_pid) is not None:
                        broadcast_state(
                            db, "player_presence", {"playerId": tracked_pid, "online": False}
                        )
            else:
                _player_sse_counts[tracked_pid] = remaining


@app.get("/api/events")
async def api_public_events(request: Request, playerId: str | None = None) -> StreamingResponse:
    clean_pid = sanitize_str(playerId, 64) or None if playerId else None
    return StreamingResponse(
        _sse_generator(request, public_subscribers, include_secrets=False, player_id=clean_pid),
        media_type="text/event-stream; charset=utf-8",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


@app.get("/api/host/events")
async def api_host_events(request: Request) -> StreamingResponse:
    return StreamingResponse(
        _sse_generator(request, host_subscribers, include_secrets=True),
        media_type="text/event-stream; charset=utf-8",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


# ---- State Endpoints ----
@app.get("/api/state", response_model=GameSnapshot)
async def api_public_state() -> JSONResponse:
    with Session(engine) as db:
        snap = serialize_snapshot(db, include_secrets=False)
        return JSONResponse(snap.model_dump(), headers={"Cache-Control": "no-store"})


@app.get("/api/host/state", response_model=GameSnapshot)
async def api_host_state() -> JSONResponse:
    with Session(engine) as db:
        snap = serialize_snapshot(db, include_secrets=True)
        return JSONResponse(snap.model_dump(), headers={"Cache-Control": "no-store"})


# ---- Player Endpoints ----
@app.post("/api/player/join")
async def api_player_join(body: JoinRequest) -> StateResponse:
    pid = sanitize_str(body.playerId, 64)
    name = sanitize_str(body.name, 24)
    avatar = sanitize_str(body.avatar, 8, "🎅")
    if not pid or not name:
        raise HTTPException(status_code=400, detail="playerId and name are required")

    with Session(engine) as db:
        sess = ensure_session(db)
        player = db.get(Player, pid)
        if player is None:
            player = Player(id=pid, name=name, avatar=avatar, score=0, from_phone=True)
            db.add(player)
        else:
            player.name = name
            player.avatar = avatar
            player.from_phone = True
            db.add(player)

        buzz = db.exec(select(BuzzEntry).where(BuzzEntry.player_id == pid)).first()
        if buzz:
            buzz.name = name
            buzz.avatar = avatar
            db.add(buzz)

        db.commit()
        players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
        _ensure_active_player(sess, players)
        db.add(sess)
        db.commit()
        if _is_ai_mic_paused(db, sess) and sess.view in ("round_transition", "final"):
            _cancel_ai_transition_task()
        broadcast_state(db, "join", {"playerId": pid, "name": name, "avatar": avatar})
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=False))


@app.post("/api/player/mic-status")
async def api_player_mic_status(body: MicStatusRequest) -> StateResponse:
    pid = sanitize_str(body.playerId, 64)
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")

    transition_spec: _ResumeTaskSpec | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        new_status: tuple[bool, MicStatusState] = (body.micReady, body.micState)
        if _player_mic_status.get(pid) == new_status:
            return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=False))
        was_paused = _is_ai_mic_paused(db, sess)
        _player_mic_status[pid] = new_status
        is_paused = _is_ai_mic_paused(db, sess)
        transition_spec = _sync_ai_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        broadcast_state(
            db,
            "mic_status",
            {"playerId": pid, "micReady": body.micReady, "micState": body.micState},
        )
        out_state = serialize_snapshot(db, include_secrets=False)
    _start_transition_task(transition_spec)
    return StateResponse(ok=True, state=out_state)


@app.post("/api/host/ai/mic-override")
async def api_host_ai_mic_override(body: AiMicOverrideRequest) -> StateResponse:
    global _ai_ignore_missing_mics
    transition_spec: _ResumeTaskSpec | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        was_paused = _is_ai_mic_paused(db, sess)
        _ai_ignore_missing_mics = body.ignoreMissingMics
        is_paused = _is_ai_mic_paused(db, sess)
        transition_spec = _sync_ai_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        broadcast_state(
            db,
            "mic_override",
            {"ignoreMissingMics": body.ignoreMissingMics},
        )
        out_state = serialize_snapshot(db, include_secrets=True)
    _start_transition_task(transition_spec)
    return StateResponse(ok=True, state=out_state)


@app.post("/api/player/buzz")
async def api_player_buzz(body: BuzzRequest) -> BuzzResponse:
    pid = sanitize_str(body.playerId, 64)
    name = sanitize_str(body.name, 24, "Player")
    avatar = sanitize_str(body.avatar, 8, "🎅")
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")

    with Session(engine) as db:
        sess = ensure_session(db)
        player = db.get(Player, pid)
        if player is None:
            player = Player(id=pid, name=name, avatar=avatar, score=0, from_phone=True)
            db.add(player)
            db.commit()
            players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
            _ensure_active_player(sess, players)
            db.add(sess)
            db.commit()

        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if (
            sess.phase != "buzzer"
            or not sess.armed
            or active_clue is None
            or active_clue.isDailyDouble
            or active_clue.answerRevealed
        ):
            return BuzzResponse(ok=False, reason="locked", state=serialize_snapshot(db, include_secrets=False))

        buzzes = list(db.exec(select(BuzzEntry).order_by(col(BuzzEntry.id))).all())
        for idx, b in enumerate(buzzes):
            if b.player_id == pid:
                return BuzzResponse(
                    ok=False,
                    reason="already_buzzed",
                    order=idx + 1,
                    status=_as_buzz_status(b.status),
                    state=serialize_snapshot(db, include_secrets=False),
                )

        now_ms = int(time.time() * 1000)
        first_ts = buzzes[0].timestamp_ms if buzzes else now_ms
        has_active = any(b.status == "active" for b in buzzes)
        status: BuzzStatus = "waiting" if has_active else "active"
        entry = BuzzEntry(
            player_id=pid,
            name=player.name,
            avatar=player.avatar,
            timestamp_ms=now_ms,
            delta_ms=now_ms - first_ts,
            status=status,
        )
        db.add(entry)
        ai_timeout_args: tuple[int, str, int, float] | None = None
        if sess.ai_host_enabled and status == "active":
            _cancel_ai_verdict_clear_task()
            sess.armed = False
            win_s = _clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
            ends_at_ms = now_ms + win_s * 1000
            active_clue.aiState = AiHostState(
                status="listening",
                answeringPlayerId=player.id,
                answeringPlayerName=player.name,
                answeringPlayerAvatar=player.avatar,
                answerWindowEndsAtMs=ends_at_ms,
            )
            _save_active_clue(sess, active_clue)
            sess.updated_at = utcnow()
            db.add(sess)
            ai_timeout_args = (sess.round_seq, player.id, ends_at_ms, win_s + 1.5)
        db.commit()
        if ai_timeout_args is not None:
            _schedule_ai_answer_timeout(*ai_timeout_args)
        order = len(buzzes) + 1
        broadcast_state(
            db,
            "buzz",
            {"playerId": pid, "name": player.name, "avatar": player.avatar, "order": order, "status": status},
        )
        return BuzzResponse(
            ok=True,
            order=order,
            status=status,
            state=serialize_snapshot(db, include_secrets=False),
        )


@app.post("/api/player/voice-pick")
async def api_player_voice_pick(
    playerId: str = Form(...),
    audio: UploadFile | None = File(None),
    textPick: str | None = Form(None),
) -> VoicePickResponse:
    global _ai_board_state, _ai_voice_pick_token, _ai_voice_pick_counter
    pid = sanitize_str(playerId, 64)
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")

    audio_bytes = b""
    media_type = "audio/webm"
    if audio is not None:
        raw_audio = await audio.read(_AI_MAX_AUDIO_BYTES + 1)
        if len(raw_audio) > _AI_MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="Audio clip exceeds 5 MB limit")
        audio_bytes = raw_audio
        if audio.content_type:
            media_type = audio.content_type.split(";", 1)[0].strip() or "audio/webm"
    clean_text = sanitize_str(textPick, 200) if textPick is not None else ""

    pick_token = 0
    with Session(engine) as db:
        sess = ensure_session(db)
        if not sess.ai_host_enabled:
            return VoicePickResponse(
                ok=False,
                status="error",
                reason="AI Host Mode is not enabled.",
            )
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)
        if sess.view != "round" or _load_active_clue(sess) is not None:
            return VoicePickResponse(
                ok=False,
                status="error",
                reason="Cannot pick a clue right now.",
            )
        if sess.active_player_id is not None and pid != sess.active_player_id:
            return VoicePickResponse(
                ok=False,
                status="error",
                reason="It is not your turn to pick a clue.",
            )
        _, game_data = _load_active_deck(db, sess)
        if game_data is None or not (0 <= sess.active_round_idx < len(game_data["rounds"])):
            return VoicePickResponse(
                ok=False,
                status="error",
                reason="No active round board is loaded.",
            )
        if _ai_voice_pick_token is not None:
            raise HTTPException(status_code=409, detail="A card pick is already in progress.")

        round_idx = sess.active_round_idx
        rnd = game_data["rounds"][round_idx]
        played = _load_played_clues(sess)
        currency = game_data.get("currency", "$")
        categories = [
            ai_host.BoardCategoryOption(
                catIdx=c_idx,
                title=cat["title"],
                clues=[
                    ai_host.BoardClueOption(
                        clueIdx=q_idx,
                        value=clue["value"],
                        played=bool(played.get(f"{round_idx}:{c_idx}:{q_idx}")),
                    )
                    for q_idx, clue in enumerate(cat["clues"])
                ],
            )
            for c_idx, cat in enumerate(rnd["categories"])
        ]
        expected_seq = sess.round_seq
        stt_model = sess.ai_stt_model
        judge_model = sess.ai_judge_model
        tts_mode = _as_ai_tts_mode(sess.ai_tts_mode)
        clue_lookup: dict[tuple[int, int], tuple[str, bool, bool]] = {
            (c_idx, q_idx): (
                clue["clue"],
                bool(clue.get("dailyDouble")),
                bool(played.get(f"{round_idx}:{c_idx}:{q_idx}")),
            )
            for c_idx, cat in enumerate(rnd["categories"])
            for q_idx, clue in enumerate(cat["clues"])
        }
        picker = db.get(Player, pid)
        _ai_voice_pick_counter += 1
        pick_token = _ai_voice_pick_counter
        _ai_voice_pick_token = pick_token
        _ai_board_state = AiHostState(
            status="picking",
            answeringPlayerId=pid,
            answeringPlayerName=picker.name if picker else None,
            answeringPlayerAvatar=picker.avatar if picker else None,
        )
        broadcast_state(db, "ai_picking", {"playerId": pid})

    transcript = ""
    unintelligible = False
    decision: ai_host.CardPickDecision | None = None
    edge_tts_result: ai_host.EdgeTtsResult | None = None
    err_msg: str | None = None
    try:
        if audio_bytes:
            stt_res = await ai_host.transcribe_audio(audio_bytes, media_type, model=stt_model)
        else:
            stt_res = ai_host.TranscriptionResult(
                transcript=clean_text,
                intelligible=bool(clean_text),
            )
        transcript = stt_res.transcript.strip()
        if not stt_res.intelligible or not transcript:
            unintelligible = True
        else:
            decision = await ai_host.pick_board_card(
                categories=categories,
                transcript=transcript,
                currency=currency,
                model=judge_model,
            )
            if (
                decision.status == "valid"
                and tts_mode == "edge"
                and decision.catIdx is not None
                and decision.clueIdx is not None
            ):
                clue_meta = clue_lookup.get((decision.catIdx, decision.clueIdx))
                if clue_meta is not None:
                    clue_text_pick, is_dd_pick, was_played_pick = clue_meta
                    if not (is_dd_pick and not was_played_pick) and not was_played_pick:
                        edge_tts_result = await _try_synthesize_edge_tts(clue_text_pick)
    except Exception as exc:
        err_msg = f"AI card picking failed: {type(exc).__name__}"
    finally:
        if _ai_voice_pick_token == pick_token:
            _ai_voice_pick_token = None
            if _ai_board_state is not None and _ai_board_state.status == "picking":
                _ai_board_state = None

    if err_msg is not None:
        with Session(engine) as e_db:
            broadcast_state(e_db, "ai_error", {"playerId": pid, "error": err_msg})
        return VoicePickResponse(
            ok=False,
            status="error",
            transcript=transcript,
            reason=err_msg,
        )

    if unintelligible or decision is None:
        with Session(engine) as u_db:
            broadcast_state(
                u_db,
                "ai_pick_rejected",
                {"status": "not_found", "transcript": transcript},
            )
        return VoicePickResponse(
            ok=False,
            status="not_found",
            transcript=transcript,
            reason="No clear card pick was heard — please try again.",
        )

    post_open_task: tuple[int, bool, float, float] | None = None
    response: VoicePickResponse
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            broadcast_state(db, "state")
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)
        if (
            not sess.ai_host_enabled
            or sess.view != "round"
            or _load_active_clue(sess) is not None
            or sess.round_seq != expected_seq
            or sess.active_round_idx != round_idx
            or (sess.active_player_id is not None and pid != sess.active_player_id)
        ):
            broadcast_state(db, "state")
            return VoicePickResponse(
                ok=False,
                status="error",
                transcript=transcript,
                reason="Board state changed before your pick completed.",
            )
        _, game_data = _load_active_deck(db, sess)
        if game_data is None or not (0 <= round_idx < len(game_data["rounds"])):
            broadcast_state(db, "state")
            return VoicePickResponse(
                ok=False,
                status="error",
                transcript=transcript,
                reason="No active round board is loaded.",
            )

        rnd = game_data["rounds"][round_idx]
        played = _load_played_clues(sess)
        currency = game_data.get("currency", "$")
        card_label: str | None = None
        if decision.catIdx is not None and decision.clueIdx is not None:
            if 0 <= decision.catIdx < len(rnd["categories"]) and 0 <= decision.clueIdx < len(
                rnd["categories"][decision.catIdx]["clues"]
            ):
                cat = rnd["categories"][decision.catIdx]
                clue = cat["clues"][decision.clueIdx]
                card_label = _card_label(cat["title"], clue["value"], currency)

        if decision.status == "valid":
            cat_idx = decision.catIdx
            clue_idx = decision.clueIdx
            if (
                cat_idx is None
                or clue_idx is None
                or not (0 <= cat_idx < len(rnd["categories"]))
                or not (0 <= clue_idx < len(rnd["categories"][cat_idx]["clues"]))
            ):
                broadcast_state(db, "ai_pick_rejected", {"status": "not_found", "transcript": transcript})
                return VoicePickResponse(
                    ok=False,
                    status="not_found",
                    transcript=transcript,
                    reason="I couldn't find that card on the board — please try again.",
                )

            key = f"{round_idx}:{cat_idx}:{clue_idx}"
            if played.get(key):
                label = card_label or f"({cat_idx}, {clue_idx})"
                broadcast_state(
                    db,
                    "ai_pick_rejected",
                    {"status": "already_played", "transcript": transcript, "cardLabel": label},
                )
                return VoicePickResponse(
                    ok=False,
                    status="already_played",
                    transcript=transcript,
                    reason=f"{label} has already been played — please choose another card.",
                    cardLabel=label,
                )

            current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s = _open_clue_in_session(
                db,
                sess,
                game_data,
                round_idx,
                cat_idx,
                clue_idx,
                edge_tts_result=edge_tts_result,
            )
            db.commit()
            post_open_task = (current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s)
            broadcast_state(
                db,
                "open_clue",
                {"key": key, "isDailyDouble": is_dd, "aiVoicePick": True, "transcript": transcript},
            )
            response = VoicePickResponse(
                ok=True,
                status="valid",
                transcript=transcript,
                reason=decision.reason,
                cardLabel=card_label,
            )
        else:
            broadcast_state(
                db,
                "ai_pick_rejected",
                {"status": decision.status, "transcript": transcript, "reason": decision.reason},
            )
            response = VoicePickResponse(
                ok=False,
                status=decision.status,
                transcript=transcript,
                reason=decision.reason,
                cardLabel=card_label,
            )

    if post_open_task is not None:
        _schedule_post_open_clue_tasks(*post_open_task)
    return response


@app.post("/api/player/voice-answer")
async def api_player_voice_answer(
    playerId: str = Form(...),
    audio: UploadFile | None = File(None),
    textAnswer: str | None = Form(None),
) -> StateResponse:
    pid = sanitize_str(playerId, 64)
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")

    audio_bytes = b""
    media_type = "audio/webm"
    if audio is not None:
        raw_audio = await audio.read(_AI_MAX_AUDIO_BYTES + 1)
        if len(raw_audio) > _AI_MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="Audio clip exceeds 5 MB limit")
        audio_bytes = raw_audio
        if audio.content_type:
            media_type = audio.content_type.split(";", 1)[0].strip() or "audio/webm"
    clean_text = sanitize_str(textAnswer, 200) if textAnswer is not None else ""

    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        is_regular_listening = (
            active_clue is not None
            and not active_clue.isDailyDouble
            and not active_clue.answerRevealed
            and active_clue.aiState is not None
            and active_clue.aiState.status == "listening"
        )
        is_dd_answering = (
            active_clue is not None
            and active_clue.isDailyDouble
            and not active_clue.answerRevealed
            and active_clue.aiState is not None
            and active_clue.aiState.status == "dd_answering"
        )
        if active_clue is None or not (is_regular_listening or is_dd_answering):
            return StateResponse(
                ok=False,
                reason="not_listening",
                state=serialize_snapshot(db, include_secrets=False),
            )
        assert active_clue.aiState is not None
        expected_pid = active_clue.ddPlayerId if is_dd_answering else active_clue.aiState.answeringPlayerId
        if active_clue.aiState.answeringPlayerId != pid or (expected_pid is not None and expected_pid != pid):
            return StateResponse(
                ok=False,
                reason="not_active_player",
                state=serialize_snapshot(db, include_secrets=False),
            )

        _cancel_ai_window_task()
        player = db.get(Player, pid)
        if player is None:
            raise HTTPException(status_code=404, detail="Player not found")

        expected_seq = sess.round_seq
        expected_is_dd = active_clue.isDailyDouble
        clue_text = active_clue.clue
        expected_answer = active_clue.answer or ""
        category = active_clue.category
        stt_model = sess.ai_stt_model
        judge_model = sess.ai_judge_model

        active_clue.aiState = active_clue.aiState.model_copy(
            update={
                "status": "judging",
                "answerWindowEndsAtMs": None,
                "error": None,
            }
        )
        _save_active_clue(sess, active_clue)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        broadcast_state(db, "ai_judging", {"playerId": pid})

    try:
        if audio_bytes:
            stt_res = await ai_host.transcribe_audio(audio_bytes, media_type, model=stt_model)
        else:
            stt_res = ai_host.TranscriptionResult(
                transcript=clean_text,
                intelligible=bool(clean_text),
            )

        # Push transcript update immediately while judging runs
        if stt_res.transcript:
            with Session(engine) as t_db:
                t_sess = ensure_session(t_db)
                t_clue = _load_active_clue(t_sess)
                if (
                    t_sess.round_seq == expected_seq
                    and t_clue is not None
                    and t_clue.aiState is not None
                    and t_clue.aiState.status == "judging"
                    and t_clue.aiState.answeringPlayerId == pid
                ):
                    t_clue.aiState = t_clue.aiState.model_copy(
                        update={"transcript": stt_res.transcript}
                    )
                    _save_active_clue(t_sess, t_clue)
                    t_sess.updated_at = utcnow()
                    t_db.add(t_sess)
                    t_db.commit()
                    broadcast_state(
                        t_db,
                        "ai_transcript",
                        {"playerId": pid, "transcript": stt_res.transcript},
                    )

        if not stt_res.intelligible or not stt_res.transcript.strip():
            decision = ai_host.JudgeDecision(
                verdict="incorrect",
                confidence=1.0,
                reason="No clear answer was heard.",
            )
        else:
            decision = await ai_host.judge_answer(
                clue=clue_text,
                expected_answer=expected_answer,
                category=category,
                transcript=stt_res.transcript,
                model=judge_model,
            )
    except Exception as exc:
        err_msg = f"AI judging failed: {type(exc).__name__}"
        with Session(engine) as e_db:
            e_sess = ensure_session(e_db)
            e_clue = _load_active_clue(e_sess)
            if (
                e_sess.round_seq == expected_seq
                and e_clue is not None
                and e_clue.aiState is not None
                and e_clue.aiState.status == "judging"
                and e_clue.aiState.answeringPlayerId == pid
            ):
                e_clue.aiState = e_clue.aiState.model_copy(
                    update={"status": "idle", "error": err_msg}
                )
                _save_active_clue(e_sess, e_clue)
                e_sess.updated_at = utcnow()
                e_db.add(e_sess)
                e_db.commit()
                broadcast_state(e_db, "ai_error", {"playerId": pid, "error": err_msg})
        raise HTTPException(status_code=503, detail=err_msg) from None

    next_timeout_args: tuple[int, str, int, float] | None = None
    auto_close_args: tuple[int, str, float] | None = None
    verdict_clear_args: tuple[int, str, str] | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        active_clue = _load_active_clue(sess)
        if (
            sess.round_seq != expected_seq
            or not sess.ai_host_enabled
            or active_clue is None
            or active_clue.isDailyDouble != expected_is_dd
            or active_clue.answerRevealed
            or active_clue.aiState is None
            or active_clue.aiState.status != "judging"
            or active_clue.aiState.answeringPlayerId != pid
        ):
            return StateResponse(
                ok=False,
                reason="superseded",
                state=serialize_snapshot(db, include_secrets=False),
            )
        player = db.get(Player, pid)
        if player is None:
            raise HTTPException(status_code=404, detail="Player not found")

        is_correct = decision.verdict == "correct"
        delta, next_buzz, next_ends_at_ms = _apply_clue_verdict(
            db,
            sess,
            active_clue,
            player,
            correct=is_correct,
            auto_advance_ai=True,
            ai_transcript=stt_res.transcript,
            ai_verdict=decision.verdict,
            ai_confidence=decision.confidence,
            ai_reason=decision.reason,
        )
        is_paused = _is_ai_mic_paused(db, sess)
        if is_paused and next_buzz is not None and active_clue.aiState is not None:
            active_clue.aiState = active_clue.aiState.model_copy(
                update={"answerWindowEndsAtMs": None}
            )
            _save_active_clue(sess, active_clue)
            db.add(sess)
        db.commit()
        if not is_paused:
            if next_buzz is not None and next_ends_at_ms is not None:
                win_s = _clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                next_timeout_args = (sess.round_seq, next_buzz.player_id, next_ends_at_ms, win_s + 1.5)
            elif sess.ai_host_enabled and active_clue.answerRevealed:
                auto_close_args = (sess.round_seq, active_clue.key, _AI_AUTO_CLOSE_DELAY_S)
            elif (
                not is_correct
                and not active_clue.isDailyDouble
                and next_buzz is None
                and not active_clue.answerRevealed
            ):
                verdict_clear_args = (sess.round_seq, active_clue.key, player.id)
        broadcast_state(
            db,
            "judge",
            {
                "playerId": player.id,
                "correct": is_correct,
                "delta": delta,
                "ai": True,
                "verdict": decision.verdict,
                "transcript": stt_res.transcript,
                "reason": decision.reason,
            },
        )
        out_state = serialize_snapshot(db, include_secrets=False)

    if next_timeout_args is not None:
        _schedule_ai_answer_timeout(*next_timeout_args)
    elif auto_close_args is not None:
        _schedule_auto_close_clue(*auto_close_args)
    elif verdict_clear_args is not None:
        _schedule_ai_verdict_clear(*verdict_clear_args)
    return StateResponse(ok=True, state=out_state)


# ---- AI Host TTS Endpoints ----
@app.get("/api/ai/tts")
async def api_ai_tts(clueText: str | None = None) -> Response:
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is not None:
            authoritative_text = active_clue.clue.strip()
        elif sess.view == "final" and sess.final_step == "clue":
            _, game_data = _load_active_deck(db, sess)
            fj = game_data.get("finalJeopardy") if game_data is not None else None
            if fj is None or not fj.get("clue", "").strip():
                raise HTTPException(status_code=400, detail="No active Final Jeopardy clue")
            authoritative_text = fj["clue"].strip()
        else:
            raise HTTPException(status_code=400, detail="No active clue")
        if clueText is not None and clueText.strip() and clueText.strip() != authoritative_text:
            raise HTTPException(status_code=400, detail="clueText must match the active clue")

    try:
        tts = await ai_host.synthesize_edge_tts(authoritative_text)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from None

    return Response(
        content=tts.audio_bytes,
        media_type=tts.media_type,
        headers={
            "X-Audio-Duration-Ms": str(tts.duration_ms),
            "Cache-Control": "no-store",
        },
    )


@app.post("/api/tv/tts-done")
async def api_tv_tts_done(body: TtsDoneRequest | None = None) -> StateResponse:
    global _ai_final_state, _ai_final_word_reveal_start_at_ms
    with Session(engine) as db:
        sess = ensure_session(db)
        if body is not None and body.roundSeq is not None and sess.round_seq != body.roundSeq:
            return StateResponse(
                ok=False,
                reason="stale_round",
                state=serialize_snapshot(db, include_secrets=False),
            )
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is None and sess.view == "final" and sess.final_step == "clue":
            if _ai_final_state is None or _ai_final_state.status != "reading":
                return StateResponse(
                    ok=False,
                    reason="not_reading",
                    state=serialize_snapshot(db, include_secrets=False),
                )
            _cancel_ai_reading_task()
            _ai_final_state = AiHostState(status="idle")
            _ai_final_word_reveal_start_at_ms = None
            broadcast_state(db, "tts_done")
            return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=False))
        if (
            active_clue is None
            or active_clue.answerRevealed
            or active_clue.aiState is None
            or active_clue.aiState.status != "reading"
        ):
            return StateResponse(
                ok=False,
                reason="not_reading",
                state=serialize_snapshot(db, include_secrets=False),
            )
        _cancel_ai_reading_task()
        if active_clue.isDailyDouble:
            dd_pid = active_clue.ddPlayerId
            dd_player = db.get(Player, dd_pid) if dd_pid else None
            sess.armed = False
            active_clue.wordRevealStartAtMs = None
            active_clue.buzzUnlockAtMs = None
            active_clue.aiState = AiHostState(
                status="dd_answering",
                answeringPlayerId=dd_pid,
                answeringPlayerName=dd_player.name if dd_player else None,
                answeringPlayerAvatar=dd_player.avatar if dd_player else None,
                answerWindowEndsAtMs=None,
            )
        else:
            sess.armed = True
            active_clue.wordRevealStartAtMs = None
            active_clue.buzzUnlockAtMs = None
            active_clue.aiState = AiHostState(status="idle")
        _save_active_clue(sess, active_clue)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        broadcast_state(db, "tts_done")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=False))


@app.post("/api/player/dd-wager")
async def api_player_dd_wager(body: PlayerWagerRequest) -> WagerResponse:
    pid = sanitize_str(body.playerId, 64)
    clue_text_for_tts: str | None = None
    with Session(engine) as pre_db:
        pre_sess = ensure_session(pre_db)
        if _is_ai_mic_paused(pre_db, pre_sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        pre_clue = _load_active_clue(pre_sess)
        if pre_sess.phase != "daily_double_wager" or pre_clue is None or not pre_clue.isDailyDouble:
            return WagerResponse(
                ok=False,
                reason="not_daily_double",
                state=serialize_snapshot(pre_db, include_secrets=False),
            )
        if pre_clue.ddPlayerId and pid != pre_clue.ddPlayerId:
            return WagerResponse(
                ok=False,
                reason="wrong_player",
                state=serialize_snapshot(pre_db, include_secrets=False),
            )
        if pre_sess.ai_host_enabled and _as_ai_tts_mode(pre_sess.ai_tts_mode) == "edge":
            clue_text_for_tts = pre_clue.clue

    edge_tts_result = (
        await _try_synthesize_edge_tts(clue_text_for_tts)
        if clue_text_for_tts is not None
        else None
    )

    dd_reading_timeout: tuple[int, float] | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if sess.phase != "daily_double_wager" or active_clue is None or not active_clue.isDailyDouble:
            return WagerResponse(
                ok=False,
                reason="not_daily_double",
                state=serialize_snapshot(db, include_secrets=False),
            )
        if active_clue.ddPlayerId and pid != active_clue.ddPlayerId:
            return WagerResponse(
                ok=False,
                reason="wrong_player",
                state=serialize_snapshot(db, include_secrets=False),
            )

        max_w = max(0, active_clue.ddMaxWager)
        min_w = min(5, max_w)
        clamped = max(min_w, min(body.wager, max_w)) if max_w > 0 else 0
        active_clue.ddWager = clamped
        active_clue.wager = clamped
        active_clue.ddSubmitted = True
        active_clue.ddIntroPlaying = False
        if sess.ai_host_enabled:
            dd_pid = active_clue.ddPlayerId or pid
            dd_player = db.get(Player, dd_pid)
            now_ms = int(time.time() * 1000)
            word_count = len(active_clue.clue.split())
            active_clue.ddPlayerId = dd_pid
            active_clue.ddReady = True
            active_clue.wordRevealStartAtMs = now_ms + 150
            active_clue.wordRevealMs = _clamp_word_reveal_ms(sess.word_reveal_ms)
            if edge_tts_result is not None and _as_ai_tts_mode(sess.ai_tts_mode) == "edge":
                active_clue.wordTimings = edge_tts_result.word_timings
                active_clue.ttsDurationMs = edge_tts_result.duration_ms
                delay_s = max(
                    0.1,
                    (active_clue.wordRevealStartAtMs + edge_tts_result.duration_ms - now_ms) / 1000.0,
                )
            else:
                active_clue.wordTimings = None
                active_clue.ttsDurationMs = None
                delay_s = max(12.0, word_count * 0.65 + 4.0)
            active_clue.aiState = AiHostState(
                status="reading",
                answeringPlayerId=dd_pid,
                answeringPlayerName=dd_player.name if dd_player else None,
                answeringPlayerAvatar=dd_player.avatar if dd_player else None,
                answerWindowEndsAtMs=None,
            )
            sess.round_seq += 1
            dd_reading_timeout = (sess.round_seq, delay_s)
        _save_active_clue(sess, active_clue)
        _recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        broadcast_state(db, "dd_wager", {"playerId": pid, "wager": clamped})
        out_state = serialize_snapshot(db, include_secrets=False)
    if dd_reading_timeout is not None:
        _schedule_ai_reading_timeout(*dd_reading_timeout)
    return WagerResponse(ok=True, wager=clamped, state=out_state)


@app.post("/api/player/final-wager")
async def api_player_final_wager(body: PlayerWagerRequest) -> WagerResponse:
    pid = sanitize_str(body.playerId, 64)
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")
    final_clue_seq: int | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        if sess.phase != "final_wager":
            return WagerResponse(
                ok=False,
                reason="not_final_wager",
                state=serialize_snapshot(db, include_secrets=False),
            )
        player = db.get(Player, pid)
        max_w = max(0, player.score) if player else 0
        clamped = max(0, min(body.wager, max_w))
        wagers = _load_final_wagers(sess)
        wagers[pid] = clamped
        sess.final_wagers_json = json.dumps(wagers)
        if sess.ai_host_enabled and sess.view == "final" and sess.final_step == "category":
            players = list(db.exec(select(Player)).all())
            if players and all(p.id in wagers for p in players) and not _is_ai_mic_paused(db, sess):
                sess.round_seq += 1
                final_clue_seq = sess.round_seq
                _set_transition_deadline(final_clue_seq, _AI_FINAL_CLUE_DELAY_S)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        broadcast_state(db, "final_wager", {"playerId": pid})
        out_state = serialize_snapshot(db, include_secrets=False)
    if final_clue_seq is not None:
        _schedule_final_clue_transition(final_clue_seq, _AI_FINAL_CLUE_DELAY_S)
    return WagerResponse(ok=True, wager=clamped, state=out_state)


@app.post("/api/player/final-wager/unlock")
async def api_player_final_wager_unlock(body: PlayerIdRequest) -> StateResponse:
    pid = sanitize_str(body.playerId, 64)
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")
    with Session(engine) as db:
        sess = ensure_session(db)
        if sess.phase != "final_wager":
            return StateResponse(
                ok=False,
                reason="not_final_wager",
                state=serialize_snapshot(db, include_secrets=False),
            )
        _cancel_ai_transition_task()
        wagers = _load_final_wagers(sess)
        wagers.pop(pid, None)
        sess.final_wagers_json = json.dumps(wagers)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        broadcast_state(db, "final_wager_unlock", {"playerId": pid})
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=False))


@app.post("/api/player/final-answer")
async def api_player_final_answer(body: PlayerAnswerRequest) -> FinalAnswerResponse:
    global _ai_final_state, _ai_final_word_reveal_start_at_ms
    pid = sanitize_str(body.playerId, 64)
    ans = sanitize_str(body.answer, 160)
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")

    judge_job: tuple[int, str, str, str, str, list[tuple[str, str]]] | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        if sess.phase != "final_clue":
            return FinalAnswerResponse(
                ok=False,
                reason="not_final_clue",
                state=serialize_snapshot(db, include_secrets=False),
            )
        answers = _load_final_answers(sess)
        answers[pid] = ans
        sess.final_answers_json = json.dumps(answers)
        sess.updated_at = utcnow()
        if sess.ai_host_enabled and sess.view == "final" and sess.final_step == "clue":
            players = list(db.exec(select(Player).order_by(col(Player.joined_at), col(Player.name))).all())
            all_answered = len(players) > 0 and all(p.id in answers for p in players)
            if all_answered and (_ai_final_state is None or _ai_final_state.status != "judging"):
                _, game_data = _load_active_deck(db, sess)
                fj = game_data.get("finalJeopardy") if game_data is not None else None
                if fj is not None:
                    _cancel_ai_reading_task()
                    _ai_final_word_reveal_start_at_ms = None
                    sess.round_seq += 1
                    trigger_seq = sess.round_seq
                    _ai_final_state = AiHostState(status="judging")
                    judge_job = (
                        trigger_seq,
                        fj["category"],
                        fj["clue"],
                        fj["answer"],
                        sess.ai_judge_model,
                        [(p.id, answers.get(p.id, "")) for p in players],
                    )
        db.add(sess)
        db.commit()
        broadcast_state(db, "final_answer", {"playerId": pid})
        if judge_job is None:
            return FinalAnswerResponse(ok=True, answer=ans, state=serialize_snapshot(db, include_secrets=False))

    trigger_seq, fj_category, fj_clue, fj_answer, judge_model, player_answers = judge_job

    async def _judge_one(player_id: str, transcript: str) -> tuple[str, ai_host.JudgeDecision]:
        if not transcript.strip():
            return player_id, ai_host.JudgeDecision(
                verdict="incorrect",
                confidence=1.0,
                reason="No answer submitted.",
            )
        dec = await ai_host.judge_answer(
            clue=fj_clue,
            expected_answer=fj_answer,
            category=fj_category,
            transcript=transcript,
            model=judge_model,
        )
        return player_id, dec

    try:
        judged_pairs = await asyncio.gather(
            *(_judge_one(p_id, p_ans) for p_id, p_ans in player_answers)
        )
    except Exception as exc:
        err_msg = f"AI Final Jeopardy judging failed: {type(exc).__name__}"
        with Session(engine) as e_db:
            e_sess = ensure_session(e_db)
            if e_sess.round_seq == trigger_seq:
                _ai_final_state = AiHostState(status="idle", error=err_msg)
            broadcast_state(e_db, "ai_error", {"error": err_msg})
            return FinalAnswerResponse(
                ok=True,
                answer=ans,
                reason=err_msg,
                state=serialize_snapshot(e_db, include_secrets=False),
            )

    results_transition_seq: int | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        if (
            sess.round_seq != trigger_seq
            or not sess.ai_host_enabled
            or sess.view != "final"
            or sess.final_step != "clue"
        ):
            return FinalAnswerResponse(
                ok=True,
                answer=ans,
                state=serialize_snapshot(db, include_secrets=False),
            )
        _, game_data = _load_active_deck(db, sess)
        currency = game_data.get("currency", "$") if game_data else "$"
        snap_before_reveal = _capture_event_snapshot(db, sess)
        _record_game_event(
            db,
            event_type="final_step",
            summary="Revealed Final Jeopardy answer",
            snapshot_before_json=snap_before_reveal,
        )
        _ai_final_results.clear()
        for p_id, dec in judged_pairs:
            p = db.get(Player, p_id)
            if p is None:
                continue
            _apply_final_score(
                db,
                sess,
                p,
                correct=(dec.verdict == "correct"),
                currency=currency,
                allow_toggle=False,
                ai_prefixed=True,
            )
            _ai_final_results[p_id] = FinalAiVerdict(
                verdict=dec.verdict,
                confidence=dec.confidence,
                reason=dec.reason,
            )
        sess.final_step = "answer"
        sess.round_seq += 1
        results_transition_seq = sess.round_seq
        _recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)
        _ai_final_state = AiHostState(status="verdict")
        db.commit()
        if not _is_ai_mic_paused(db, sess):
            _set_transition_deadline(results_transition_seq, _AI_FINAL_RESULTS_DELAY_S)
        else:
            results_transition_seq = None
        broadcast_state(db, "view", {"view": "final", "finalStep": "answer", "aiFinalJudged": True})
        out_state = serialize_snapshot(db, include_secrets=False)

    if results_transition_seq is not None:
        _schedule_final_results_transition(results_transition_seq, _AI_FINAL_RESULTS_DELAY_S)
    return FinalAnswerResponse(ok=True, answer=ans, state=out_state)


@app.post("/api/player/final-answer/unlock")
async def api_player_final_answer_unlock(body: PlayerIdRequest) -> StateResponse:
    pid = sanitize_str(body.playerId, 64)
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")
    with Session(engine) as db:
        sess = ensure_session(db)
        if sess.phase != "final_clue":
            return StateResponse(
                ok=False,
                reason="not_final_clue",
                state=serialize_snapshot(db, include_secrets=False),
            )
        if _ai_final_state is not None and _ai_final_state.status == "judging":
            raise HTTPException(
                status_code=409,
                detail="Final Jeopardy answers are currently being judged.",
            )
        _cancel_ai_transition_task()
        answers = _load_final_answers(sess)
        answers.pop(pid, None)
        sess.final_answers_json = json.dumps(answers)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        broadcast_state(db, "final_answer_unlock", {"playerId": pid})
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=False))


# ---- Host Control Endpoints ----
@app.post("/api/host/view")
async def api_host_view(body: ViewRequest) -> StateResponse:
    global _ai_final_state
    global _ai_final_word_reveal_start_at_ms, _ai_final_word_timings, _ai_final_tts_duration_ms
    fj_clue_text_for_tts: str | None = None
    if body.view == "final" and body.finalStep == "clue":
        with Session(engine) as pre_db:
            pre_sess = ensure_session(pre_db)
            if pre_sess.ai_host_enabled and _as_ai_tts_mode(pre_sess.ai_tts_mode) == "edge":
                _, pre_game_data = _load_active_deck(pre_db, pre_sess)
                fj = pre_game_data.get("finalJeopardy") if pre_game_data is not None else None
                if fj is not None and fj.get("clue", "").strip():
                    fj_clue_text_for_tts = fj["clue"].strip()

    edge_tts_result = (
        await _try_synthesize_edge_tts(fj_clue_text_for_tts)
        if fj_clue_text_for_tts is not None
        else None
    )

    round_transition_seq: int | None = None
    final_reading_args: tuple[int, float] | None = None
    prewarm_args: tuple[GameData | None, int | None, dict[str, bool] | None, bool] | None = None
    cancel_prewarm = False
    with Session(engine) as db:
        sess = ensure_session(db)
        prev_view = sess.view
        prev_round_idx = sess.active_round_idx
        prev_final_step = sess.final_step
        is_game_active = prev_view in ("round", "round_transition", "final", "game_over")
        if is_game_active and body.view in ("title", "lobby"):
            raise HTTPException(
                status_code=400,
                detail="End the current game before returning to Game Setup.",
            )
        if not is_game_active and body.view not in ("title", "lobby", "round"):
            raise HTTPException(
                status_code=400,
                detail="Start the game before jumping to this phase.",
            )
        if not is_game_active and body.view == "round" and (body.roundIdx or 0) != 0:
            raise HTTPException(
                status_code=400,
                detail="Start the game at Round 1.",
            )
        if prev_view in ("final", "game_over") and body.view in ("round", "round_transition"):
            raise HTTPException(
                status_code=400,
                detail="Cannot jump back to a previous round. Use Undo in History if needed.",
            )
        if (
            prev_view in ("round", "round_transition")
            and body.view == "round"
            and body.roundIdx is not None
            and max(0, body.roundIdx) < prev_round_idx
        ):
            raise HTTPException(
                status_code=400,
                detail="Cannot jump back to a previous round. Use Undo in History if needed.",
            )
        if body.view == "final" and body.finalStep in ("clue", "answer"):
            players = list(db.exec(select(Player)).all())
            wagers = _load_final_wagers(sess)
            missing = [p.name for p in players if p.id not in wagers]
            if missing:
                raise HTTPException(
                    status_code=400,
                    detail=f"All players must lock in their Final Jeopardy wager first (waiting on: {', '.join(missing)}).",
                )
        _cancel_all_ai_tasks()
        _reset_ai_runtime_state(clear_final_results=(body.view not in ("final", "game_over")))
        snap_before = _capture_event_snapshot(db, sess)
        _, game_data = _load_active_deck(db, sess)

        sess.view = body.view
        if body.roundIdx is not None:
            sess.active_round_idx = max(0, body.roundIdx)
        if body.finalStep is not None:
            sess.final_step = body.finalStep
        if body.view != "round":
            _save_active_clue(sess, None)
        if prev_view in ("title", "lobby") and sess.view == "round" and sess.ai_host_enabled:
            players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
            _ensure_active_player(sess, players)
        sess.round_seq += 1
        _clear_buzzes(db)
        _recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)

        changed = (
            prev_view != sess.view
            or prev_round_idx != sess.active_round_idx
            or prev_final_step != sess.final_step
        )
        if changed:
            if prev_view in ("title", "lobby") and sess.view == "round":
                _record_game_event(
                    db,
                    event_type="game_started",
                    summary="Started game",
                    snapshot_before_json=snap_before,
                )
            elif sess.view == "final":
                if prev_view == "final":
                    step_labels = {
                        "category": "Returned to Final Jeopardy wagers",
                        "clue": "Showed Final Jeopardy clue",
                        "answer": "Revealed Final Jeopardy answer",
                    }
                    _record_game_event(
                        db,
                        event_type="final_step",
                        summary=step_labels.get(sess.final_step, "Updated Final Jeopardy"),
                        snapshot_before_json=snap_before,
                    )
                elif prev_view == "game_over":
                    _record_game_event(
                        db,
                        event_type="view_change",
                        summary="Returned to Final Jeopardy",
                        snapshot_before_json=snap_before,
                    )
                else:
                    _record_game_event(
                        db,
                        event_type="next_round",
                        summary="Started Final Jeopardy",
                        snapshot_before_json=snap_before,
                    )
            elif sess.view == "round":
                if prev_view == "round_transition" and prev_round_idx == sess.active_round_idx:
                    _record_game_event(
                        db,
                        event_type="view_change",
                        summary=f"Viewed completed {_round_label(game_data, sess.active_round_idx)} board",
                        snapshot_before_json=snap_before,
                    )
                else:
                    _record_game_event(
                        db,
                        event_type="next_round",
                        summary=f"Started {_round_label(game_data, sess.active_round_idx)}",
                        snapshot_before_json=snap_before,
                    )
            elif sess.view == "round_transition":
                _record_game_event(
                    db,
                    event_type="view_change",
                    summary=f"Opened {_round_label(game_data, sess.active_round_idx)} standings",
                    snapshot_before_json=snap_before,
                )
            elif sess.view == "game_over":
                _record_game_event(
                    db,
                    event_type="next_round",
                    summary="Showed Final Results",
                    snapshot_before_json=snap_before,
                )

        if sess.view == "round_transition" and sess.ai_host_enabled and not _is_ai_mic_paused(db, sess):
            round_transition_seq = sess.round_seq
            _set_transition_deadline(round_transition_seq, _AI_ROUND_TRANSITION_DELAY_S)
        elif sess.view == "final" and sess.final_step == "clue" and sess.ai_host_enabled:
            now_ms = int(time.time() * 1000)
            _ai_final_state = AiHostState(status="reading")
            _ai_final_word_reveal_start_at_ms = now_ms + 150
            if edge_tts_result is not None and _as_ai_tts_mode(sess.ai_tts_mode) == "edge":
                _ai_final_word_timings = edge_tts_result.word_timings
                _ai_final_tts_duration_ms = edge_tts_result.duration_ms
                reading_delay_s = max(
                    0.1,
                    (_ai_final_word_reveal_start_at_ms + edge_tts_result.duration_ms - now_ms) / 1000.0,
                )
            else:
                _ai_final_word_timings = None
                _ai_final_tts_duration_ms = None
                reading_delay_s = _final_reading_timeout_seconds(game_data)
            if not _is_ai_mic_paused(db, sess):
                final_reading_args = (sess.round_seq, reading_delay_s)
        if sess.ai_host_enabled and _as_ai_tts_mode(sess.ai_tts_mode) == "edge":
            if sess.view == "round":
                if prev_view != "round" or prev_round_idx != sess.active_round_idx:
                    prewarm_args = (game_data, sess.active_round_idx, _load_played_clues(sess), False)
            elif sess.view == "final":
                if prev_view != "final":
                    prewarm_args = (game_data, None, None, True)
            elif sess.view in ("title", "lobby", "game_over"):
                cancel_prewarm = True
        db.commit()
        broadcast_state(db, "view", {"view": sess.view, "finalStep": sess.final_step})
        out_state = serialize_snapshot(db, include_secrets=True)
    if cancel_prewarm:
        _cancel_ai_tts_prewarm_task()
    elif prewarm_args is not None:
        _schedule_round_tts_prewarm(
            prewarm_args[0],
            prewarm_args[1],
            played=prewarm_args[2],
            include_final=prewarm_args[3],
        )
    if round_transition_seq is not None:
        _schedule_round_transition(round_transition_seq, _AI_ROUND_TRANSITION_DELAY_S)
    elif final_reading_args is not None:
        _schedule_ai_final_reading_timeout(*final_reading_args)
    return StateResponse(ok=True, state=out_state)


def _open_clue_in_session(
    db: Session,
    sess: GameSession,
    game_data: GameData,
    round_idx: int,
    cat_idx: int,
    clue_idx: int,
    *,
    edge_tts_result: ai_host.EdgeTtsResult | None = None,
) -> tuple[int, bool, float, float]:
    """Open a clue card on the active session, log open_clue event, and return task scheduling info."""
    rnd = game_data["rounds"][round_idx]
    cat = rnd["categories"][cat_idx]
    clue = cat["clues"][clue_idx]

    players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
    _ensure_active_player(sess, players)
    snap_before = _capture_event_snapshot(db, sess)
    currency = game_data.get("currency", "$")

    key = f"{round_idx}:{cat_idx}:{clue_idx}"
    played = _load_played_clues(sess)
    was_played = bool(played.get(key))
    is_dd = bool(clue.get("dailyDouble")) and not was_played

    dd_pid = sess.active_player_id or (players[0].id if players else None)
    dd_player = next((p for p in players if p.id == dd_pid), None)
    max_tile = _round_max_tile(game_data, round_idx)
    dd_max = max(max_tile, dd_player.score if dd_player else 0)
    img_pos: ImagePosition = "left" if clue.get("imagePosition") == "left" else "right"
    now_ms = int(time.time() * 1000)
    q_mode = _as_question_mode(sess.question_mode)
    _cancel_all_ai_tasks()
    _reset_ai_runtime_state()
    word_reveal_start_at_ms: int | None = None
    clue_word_reveal_ms: int | None = None
    word_timings: list[WordTiming] | None = None
    tts_duration_ms: int | None = None
    ai_state: AiHostState | None = None
    ai_reading_timeout_s = 0.0
    auto_arm_delay_s = 0.0
    unlock_at_ms: int | None = None
    if not is_dd and sess.ai_host_enabled:
        word_count = len(clue["clue"].split())
        clue_word_reveal_ms = _clamp_word_reveal_ms(sess.word_reveal_ms)
        word_reveal_start_at_ms = now_ms + 950
        ai_state = AiHostState(status="reading")
        if edge_tts_result is not None and _as_ai_tts_mode(sess.ai_tts_mode) == "edge":
            word_timings = edge_tts_result.word_timings
            tts_duration_ms = edge_tts_result.duration_ms
            ai_reading_timeout_s = max(
                0.1,
                (word_reveal_start_at_ms + edge_tts_result.duration_ms - now_ms) / 1000.0,
            )
        else:
            ai_reading_timeout_s = max(12.0, word_count * 0.65 + 4.0)
        should_arm_immediately = False
    elif not is_dd and q_mode == "word_by_word":
        word_count = len(clue["clue"].split())
        clue_word_reveal_ms = _clamp_word_reveal_ms(sess.word_reveal_ms)
        word_reveal_start_at_ms = now_ms + 620
        unlock_at_ms = (
            word_reveal_start_at_ms + max(0, word_count - 1) * clue_word_reveal_ms
        )
        auto_arm_delay_s = max(0.0, (unlock_at_ms - now_ms) / 1000.0)
        should_arm_immediately = False
    else:
        delay_s = max(0, min(30, sess.buzz_delay_seconds)) if not is_dd else 0
        unlock_at_ms = now_ms + delay_s * 1000 if (not is_dd and delay_s > 0) else None
        auto_arm_delay_s = float(delay_s) if (not is_dd and delay_s > 0) else 0.0
        should_arm_immediately = (not is_dd) and (delay_s == 0)

    active_clue = ActiveClueState(
        roundIdx=round_idx,
        catIdx=cat_idx,
        clueIdx=clue_idx,
        key=key,
        category=cat["title"],
        value=clue["value"],
        wager=clue["value"],
        clue=clue["clue"],
        answer=clue["answer"],
        image=clue.get("image", ""),
        imagePosition=img_pos,
        isDailyDouble=is_dd,
        ddPlayerId=dd_pid,
        ddMaxWager=dd_max,
        ddWager=None,
        ddSubmitted=False,
        ddReady=not is_dd,
        ddIntroPlaying=is_dd,
        answerRevealed=False,
        buzzUnlockAtMs=unlock_at_ms,
        wordRevealStartAtMs=word_reveal_start_at_ms,
        wordRevealMs=clue_word_reveal_ms,
        wordTimings=word_timings,
        ttsDurationMs=tts_duration_ms,
        aiState=ai_state,
        attempts=[],
        beforeScores={p.id: p.score for p in players},
        beforeActivePlayerId=sess.active_player_id,
        wasPlayed=was_played,
    )

    sess.view = "round"
    sess.active_round_idx = round_idx
    _save_active_clue(sess, active_clue)
    _clear_buzzes(db)
    sess.round_seq += 1
    sess.armed = should_arm_immediately
    _recompute_phase(sess)
    sess.updated_at = utcnow()
    db.add(sess)
    label = _card_label(cat["title"], clue["value"], currency)
    _record_game_event(
        db,
        event_type="open_clue",
        summary=f"Opened {label} (Daily Double)" if is_dd else f"Opened {label}",
        card_label=label,
        snapshot_before_json=snap_before,
    )
    return sess.round_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s


def _schedule_post_open_clue_tasks(
    current_seq: int,
    is_dd: bool,
    ai_reading_timeout_s: float,
    auto_arm_delay_s: float,
) -> None:
    if is_dd:
        async def _finish_dd_intro(expected_seq: int) -> None:
            await asyncio.sleep(1.8)
            with Session(engine) as bg_db:
                bg_sess = ensure_session(bg_db)
                if bg_sess.round_seq != expected_seq:
                    return
                bg_clue = _load_active_clue(bg_sess)
                if bg_clue is not None and bg_clue.isDailyDouble and bg_clue.ddIntroPlaying:
                    bg_clue.ddIntroPlaying = False
                    _save_active_clue(bg_sess, bg_clue)
                    bg_db.add(bg_sess)
                    bg_db.commit()
                    broadcast_state(bg_db, "dd_intro_done")

        asyncio.create_task(_finish_dd_intro(current_seq))
    elif ai_reading_timeout_s > 0:
        _schedule_ai_reading_timeout(current_seq, ai_reading_timeout_s)
    elif auto_arm_delay_s > 0:
        async def _auto_arm_buzzers(expected_seq: int, delay: float) -> None:
            await asyncio.sleep(delay)
            with Session(engine) as bg_db:
                bg_sess = ensure_session(bg_db)
                if bg_sess.round_seq != expected_seq:
                    return
                bg_clue = _load_active_clue(bg_sess)
                if (
                    bg_clue is None
                    or bg_clue.isDailyDouble
                    or bg_clue.answerRevealed
                    or bg_clue.buzzUnlockAtMs is None
                ):
                    return
                bg_sess.armed = True
                bg_clue.buzzUnlockAtMs = None
                _save_active_clue(bg_sess, bg_clue)
                bg_sess.updated_at = utcnow()
                bg_db.add(bg_sess)
                bg_db.commit()
                broadcast_state(bg_db, "buzzer_lock", {"armed": True})

        asyncio.create_task(_auto_arm_buzzers(current_seq, auto_arm_delay_s))


@app.post("/api/host/open-clue")
async def api_host_open_clue(body: OpenClueRequest) -> StateResponse:
    clue_text_for_tts: str | None = None
    with Session(engine) as pre_db:
        pre_sess = ensure_session(pre_db)
        if _is_ai_mic_paused(pre_db, pre_sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)
        _, pre_game_data = _load_active_deck(pre_db, pre_sess)
        if pre_game_data is None:
            raise HTTPException(status_code=400, detail="No game loaded")
        try:
            pre_clue = pre_game_data["rounds"][body.roundIdx]["categories"][body.catIdx]["clues"][body.clueIdx]
        except (IndexError, KeyError):
            raise HTTPException(status_code=404, detail="Clue not found")
        key_pre = f"{body.roundIdx}:{body.catIdx}:{body.clueIdx}"
        was_played_pre = bool(_load_played_clues(pre_sess).get(key_pre))
        is_dd_pre = bool(pre_clue.get("dailyDouble")) and not was_played_pre
        if (
            not is_dd_pre
            and pre_sess.ai_host_enabled
            and _as_ai_tts_mode(pre_sess.ai_tts_mode) == "edge"
        ):
            clue_text_for_tts = pre_clue["clue"]

    edge_tts_result = (
        await _try_synthesize_edge_tts(clue_text_for_tts)
        if clue_text_for_tts is not None
        else None
    )

    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)
        _, game_data = _load_active_deck(db, sess)
        if game_data is None:
            raise HTTPException(status_code=400, detail="No game loaded")
        try:
            _ = game_data["rounds"][body.roundIdx]["categories"][body.catIdx]["clues"][body.clueIdx]
        except (IndexError, KeyError):
            raise HTTPException(status_code=404, detail="Clue not found")

        current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s = _open_clue_in_session(
            db,
            sess,
            game_data,
            body.roundIdx,
            body.catIdx,
            body.clueIdx,
            edge_tts_result=edge_tts_result,
        )
        key = f"{body.roundIdx}:{body.catIdx}:{body.clueIdx}"
        db.commit()
        broadcast_state(db, "open_clue", {"key": key, "isDailyDouble": is_dd})
        _schedule_post_open_clue_tasks(current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s)
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/dd-skip-intro")
async def api_host_dd_skip_intro() -> StateResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is not None and active_clue.isDailyDouble:
            active_clue.ddIntroPlaying = False
            _save_active_clue(sess, active_clue)
            db.add(sess)
            db.commit()
            broadcast_state(db, "dd_intro_done")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/dd-player")
async def api_host_dd_player(body: DailyDoublePlayerRequest) -> StateResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        _, game_data = _load_active_deck(db, sess)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is None or not active_clue.isDailyDouble:
            raise HTTPException(status_code=400, detail="No active Daily Double")
        player = db.get(Player, body.playerId)
        if not player:
            raise HTTPException(status_code=404, detail="Player not found")
        max_tile = _round_max_tile(game_data, active_clue.roundIdx)
        active_clue.ddPlayerId = player.id
        active_clue.ddMaxWager = max(max_tile, player.score)
        active_clue.ddWager = None
        active_clue.ddSubmitted = False
        _save_active_clue(sess, active_clue)
        db.add(sess)
        db.commit()
        broadcast_state(db, "dd_player_changed")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/dd-confirm")
async def api_host_dd_confirm(body: DailyDoubleConfirmRequest) -> StateResponse:
    clue_text_for_tts: str | None = None
    with Session(engine) as pre_db:
        pre_sess = ensure_session(pre_db)
        if _is_ai_mic_paused(pre_db, pre_sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        pre_clue = _load_active_clue(pre_sess)
        if pre_clue is None or not pre_clue.isDailyDouble:
            raise HTTPException(status_code=400, detail="No active Daily Double")
        if pre_sess.ai_host_enabled and _as_ai_tts_mode(pre_sess.ai_tts_mode) == "edge":
            clue_text_for_tts = pre_clue.clue

    edge_tts_result = (
        await _try_synthesize_edge_tts(clue_text_for_tts)
        if clue_text_for_tts is not None
        else None
    )

    dd_reading_timeout: tuple[int, float] | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is None or not active_clue.isDailyDouble:
            raise HTTPException(status_code=400, detail="No active Daily Double")
        _, game_data = _load_active_deck(db, sess)
        if body.playerId:
            dd_override = db.get(Player, body.playerId)
            if dd_override is None:
                raise HTTPException(status_code=404, detail="Player not found")
            if body.playerId != active_clue.ddPlayerId:
                max_tile = _round_max_tile(game_data, active_clue.roundIdx)
                active_clue.ddPlayerId = dd_override.id
                active_clue.ddMaxWager = max(max_tile, dd_override.score)
        max_w = max(0, active_clue.ddMaxWager)
        min_w = min(5, max_w)
        chosen = body.wager if body.wager is not None else active_clue.ddWager
        if chosen is None:
            chosen = min(max_w, max(min_w, active_clue.value or min_w))
        clamped = max(min_w, min(chosen, max_w)) if max_w > 0 else 0
        active_clue.wager = clamped
        active_clue.ddWager = clamped
        active_clue.ddSubmitted = True
        active_clue.ddIntroPlaying = False
        active_clue.ddReady = True
        if sess.ai_host_enabled:
            dd_pid = active_clue.ddPlayerId
            dd_player = db.get(Player, dd_pid) if dd_pid else None
            now_ms = int(time.time() * 1000)
            word_count = len(active_clue.clue.split())
            active_clue.wordRevealStartAtMs = now_ms + 150
            active_clue.wordRevealMs = _clamp_word_reveal_ms(sess.word_reveal_ms)
            if edge_tts_result is not None and _as_ai_tts_mode(sess.ai_tts_mode) == "edge":
                active_clue.wordTimings = edge_tts_result.word_timings
                active_clue.ttsDurationMs = edge_tts_result.duration_ms
                delay_s = max(
                    0.1,
                    (active_clue.wordRevealStartAtMs + edge_tts_result.duration_ms - now_ms) / 1000.0,
                )
            else:
                active_clue.wordTimings = None
                active_clue.ttsDurationMs = None
                delay_s = max(12.0, word_count * 0.65 + 4.0)
            active_clue.aiState = AiHostState(
                status="reading",
                answeringPlayerId=dd_pid,
                answeringPlayerName=dd_player.name if dd_player else None,
                answeringPlayerAvatar=dd_player.avatar if dd_player else None,
                answerWindowEndsAtMs=None,
            )
            sess.round_seq += 1
            dd_reading_timeout = (sess.round_seq, delay_s)
        _save_active_clue(sess, active_clue)
        _recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        broadcast_state(db, "dd_confirmed", {"wager": clamped})
        out_state = serialize_snapshot(db, include_secrets=True)
    if dd_reading_timeout is not None:
        _schedule_ai_reading_timeout(*dd_reading_timeout)
    return StateResponse(ok=True, state=out_state)


def _apply_clue_verdict(
    db: Session,
    sess: GameSession,
    active_clue: ActiveClueState,
    player: Player,
    *,
    correct: bool,
    auto_advance_ai: bool = False,
    ai_transcript: str | None = None,
    ai_verdict: AiVerdict | None = None,
    ai_confidence: float | None = None,
    ai_reason: str | None = None,
) -> tuple[int, BuzzEntry | None, int | None]:
    _, game_data = _load_active_deck(db, sess)
    currency = game_data.get("currency", "$") if game_data else "$"
    snap_before = _capture_event_snapshot(db, sess)
    active_buzz = db.exec(select(BuzzEntry).where(BuzzEntry.status == "active")).first()
    is_manual_score = (not active_clue.isDailyDouble) and (
        active_buzz is None or active_buzz.player_id != player.id
    )

    wager = active_clue.wager or active_clue.value
    delta = wager if correct else -wager
    prev_active = sess.active_player_id
    player.score += delta
    db.add(player)

    active_clue.attempts.append(
        ClueAttempt(
            playerId=player.id,
            playerName=f"{player.avatar} {player.name}".strip(),
            delta=delta,
            correct=correct,
            prevActivePlayerId=prev_active,
        )
    )

    next_buzz: BuzzEntry | None = None
    next_ends_at_ms: int | None = None
    if correct:
        sess.active_player_id = player.id
        active_clue.answerRevealed = True
        active_clue.buzzUnlockAtMs = None
        active_clue.wordRevealStartAtMs = None
        sess.armed = False
        if auto_advance_ai:
            active_clue.aiState = AiHostState(
                status="verdict",
                answeringPlayerId=player.id,
                answeringPlayerName=player.name,
                answeringPlayerAvatar=player.avatar,
                answerWindowEndsAtMs=None,
                transcript=ai_transcript,
                verdict=ai_verdict or "correct",
                confidence=ai_confidence,
                reason=ai_reason,
            )
        elif active_clue.aiState is not None:
            active_clue.aiState = AiHostState(status="idle")
    else:
        if active_clue.isDailyDouble:
            active_clue.answerRevealed = True
            active_clue.buzzUnlockAtMs = None
            active_clue.wordRevealStartAtMs = None
            sess.armed = False
            if auto_advance_ai:
                active_clue.aiState = AiHostState(
                    status="verdict",
                    answeringPlayerId=player.id,
                    answeringPlayerName=player.name,
                    answeringPlayerAvatar=player.avatar,
                    answerWindowEndsAtMs=None,
                    transcript=ai_transcript,
                    verdict=ai_verdict or "incorrect",
                    confidence=ai_confidence,
                    reason=ai_reason,
                )
            elif active_clue.aiState is not None:
                active_clue.aiState = AiHostState(status="idle")
        else:
            buzz = db.exec(select(BuzzEntry).where(BuzzEntry.player_id == player.id)).first()
            if buzz:
                buzz.status = "wrong"
                db.add(buzz)
                db.flush()
            next_buzz = _promote_next_buzz(db)
            if auto_advance_ai:
                if next_buzz is not None:
                    win_s = _clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                    next_ends_at_ms = int(time.time() * 1000) + win_s * 1000
                    sess.armed = False
                    active_clue.aiState = AiHostState(
                        status="listening",
                        answeringPlayerId=next_buzz.player_id,
                        answeringPlayerName=next_buzz.name,
                        answeringPlayerAvatar=next_buzz.avatar,
                        answerWindowEndsAtMs=next_ends_at_ms,
                        transcript=ai_transcript,
                        verdict=ai_verdict or "incorrect",
                        confidence=ai_confidence,
                        reason=ai_reason,
                    )
                else:
                    sess.armed = True
                    active_clue.aiState = AiHostState(
                        status="verdict",
                        answeringPlayerId=player.id,
                        answeringPlayerName=player.name,
                        answeringPlayerAvatar=player.avatar,
                        answerWindowEndsAtMs=None,
                        transcript=ai_transcript,
                        verdict=ai_verdict or "incorrect",
                        confidence=ai_confidence,
                        reason=ai_reason,
                    )
            elif sess.ai_host_enabled and not active_clue.answerRevealed:
                if next_buzz is not None:
                    win_s = _clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                    next_ends_at_ms = int(time.time() * 1000) + win_s * 1000
                    sess.armed = False
                    active_clue.aiState = AiHostState(
                        status="listening",
                        answeringPlayerId=next_buzz.player_id,
                        answeringPlayerName=next_buzz.name,
                        answeringPlayerAvatar=next_buzz.avatar,
                        answerWindowEndsAtMs=next_ends_at_ms,
                    )
                else:
                    if not _is_ai_mic_paused(db, sess):
                        sess.armed = True
                    active_clue.aiState = AiHostState(status="idle")
            elif active_clue.aiState is not None:
                active_clue.aiState = AiHostState(status="idle")

    _save_active_clue(sess, active_clue)
    sess.updated_at = utcnow()
    db.add(sess)

    label = _card_label(active_clue.category, wager if active_clue.isDailyDouble else active_clue.value, currency)
    if active_clue.isDailyDouble:
        _record_game_event(
            db,
            event_type="dd_score",
            summary=(
                f"{player.name} got DD {label} ({_fmt_delta(delta, currency)})"
                if correct
                else f"{player.name} missed DD {label} ({_fmt_delta(delta, currency)})"
            ),
            card_label=label,
            player=player,
            score_delta=delta,
            outcome="correct" if correct else "no_winner",
            is_clue_result=True,
            snapshot_before_json=snap_before,
        )
    else:
        ev_type = (
            "manual_score"
            if is_manual_score
            else ("score_correct" if correct else "score_wrong")
        )
        prefix = "AI judged: " if auto_advance_ai else ""
        _record_game_event(
            db,
            event_type=ev_type,
            summary=(
                f"{prefix}{player.name} got {label} ({_fmt_delta(delta, currency)})"
                if correct
                else f"{prefix}{player.name} missed {label} ({_fmt_delta(delta, currency)})"
            ),
            card_label=label,
            player=player,
            score_delta=delta,
            outcome="correct" if correct else "wrong",
            is_clue_result=correct,
            snapshot_before_json=snap_before,
        )

    return delta, next_buzz, next_ends_at_ms


@app.post("/api/host/judge")
async def api_host_judge(body: JudgeRequest) -> StateResponse:
    auto_close_args: tuple[int, str, float] | None = None
    next_timeout_args: tuple[int, str, int, float] | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is None:
            raise HTTPException(status_code=400, detail="No active clue")
        player = db.get(Player, body.playerId)
        if not player:
            raise HTTPException(status_code=404, detail="Player not found")

        _cancel_all_ai_tasks()
        delta, next_buzz, next_ends_at_ms = _apply_clue_verdict(
            db,
            sess,
            active_clue,
            player,
            correct=body.correct,
            auto_advance_ai=False,
        )
        db.commit()
        if sess.ai_host_enabled and active_clue.answerRevealed:
            auto_close_args = (sess.round_seq, active_clue.key, _AI_AUTO_CLOSE_DELAY_S)
        elif (
            sess.ai_host_enabled
            and not active_clue.isDailyDouble
            and not active_clue.answerRevealed
            and next_buzz is not None
            and next_ends_at_ms is not None
        ):
            win_s = _clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
            next_timeout_args = (sess.round_seq, next_buzz.player_id, next_ends_at_ms, win_s + 1.5)
        broadcast_state(db, "judge", {"playerId": player.id, "correct": body.correct, "delta": delta})
        out_state = serialize_snapshot(db, include_secrets=True)
    if auto_close_args is not None:
        _schedule_auto_close_clue(*auto_close_args)
    elif next_timeout_args is not None:
        _schedule_ai_answer_timeout(*next_timeout_args)
    return StateResponse(ok=True, state=out_state)


@app.post("/api/host/reveal")
async def api_host_reveal() -> StateResponse:
    auto_close_args: tuple[int, str, float] | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is None:
            raise HTTPException(status_code=400, detail="No active clue")
        _cancel_all_ai_tasks()
        _, game_data = _load_active_deck(db, sess)
        currency = game_data.get("currency", "$") if game_data else "$"
        snap_before = _capture_event_snapshot(db, sess)
        already_won = any(a.correct for a in active_clue.attempts)
        label = _card_label(active_clue.category, active_clue.value, currency)
        active_clue.answerRevealed = True
        active_clue.buzzUnlockAtMs = None
        active_clue.wordRevealStartAtMs = None
        if active_clue.aiState is not None:
            active_clue.aiState = AiHostState(status="idle")
        sess.armed = False
        _save_active_clue(sess, active_clue)
        db.add(sess)
        _record_game_event(
            db,
            event_type="reveal_answer",
            summary=f"Revealed {label}" if already_won else f"Revealed {label} (no winner)",
            card_label=label,
            outcome="revealed" if already_won else "no_winner",
            is_clue_result=not already_won,
            snapshot_before_json=snap_before,
        )
        db.commit()
        if sess.ai_host_enabled:
            auto_close_args = (sess.round_seq, active_clue.key, _AI_AUTO_CLOSE_DELAY_S)
        broadcast_state(db, "reveal")
        out_state = serialize_snapshot(db, include_secrets=True)
    if auto_close_args is not None:
        _schedule_auto_close_clue(*auto_close_args)
    return StateResponse(ok=True, state=out_state)


def _close_clue_in_session(
    db: Session,
    sess: GameSession,
    *,
    mark_played: bool = True,
) -> tuple[bool, int | None]:
    """Close the active clue, returning (entered_round_transition, transition_seq)."""
    _, game_data = _load_active_deck(db, sess)
    active_clue = _load_active_clue(sess)
    entered_transition = False
    transition_seq: int | None = None
    if active_clue is not None:
        currency = game_data.get("currency", "$") if game_data else "$"
        should_record_close = mark_played and (not active_clue.answerRevealed) and (not active_clue.wasPlayed)
        snap_before = _capture_event_snapshot(db, sess) if should_record_close else ""
        label = _card_label(active_clue.category, active_clue.value, currency)

        if mark_played:
            played_before = _load_played_clues(sess)
            stack = _load_undo_stack(sess)
            stack.append(
                UndoSnapshot(
                    label=f"{active_clue.category} (${active_clue.value})",
                    view="round",
                    activeRoundIdx=active_clue.roundIdx,
                    activePlayerId=active_clue.beforeActivePlayerId,
                    playedClues=played_before,
                    scores=active_clue.beforeScores,
                )
            )
            _save_undo_stack(sess, stack)

            played_after = dict(played_before)
            played_after[active_clue.key] = True
            sess.played_clues_json = json.dumps(played_after)
            if game_data is not None and _is_round_complete(game_data, active_clue.roundIdx, played_after):
                sess.active_round_idx = active_clue.roundIdx
                sess.view = "round_transition"
                entered_transition = True
                if sess.ai_host_enabled:
                    sess.round_seq += 1
                    transition_seq = sess.round_seq
        else:
            for pid, old_score in active_clue.beforeScores.items():
                p = db.get(Player, pid)
                if p:
                    p.score = old_score
                    db.add(p)
            sess.active_player_id = active_clue.beforeActivePlayerId
            played = _load_played_clues(sess)
            played.pop(active_clue.key, None)
            sess.played_clues_json = json.dumps(played)

        _save_active_clue(sess, None)
        _clear_buzzes(db)
        _recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)
        if should_record_close:
            _record_game_event(
                db,
                event_type="close_clue",
                summary=f"Marked {label} played",
                card_label=label,
                snapshot_before_json=snap_before,
            )
    else:
        _save_active_clue(sess, None)
        _clear_buzzes(db)
        _recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)
    return entered_transition, transition_seq


@app.post("/api/host/close-clue")
async def api_host_close_clue(body: CloseClueRequest) -> StateResponse:
    _cancel_all_ai_tasks()
    transition_seq: int | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        entered_transition, transition_seq = _close_clue_in_session(
            db, sess, mark_played=body.markPlayed
        )
        db.commit()
        if entered_transition and transition_seq is not None and not _is_ai_mic_paused(db, sess):
            _set_transition_deadline(transition_seq, _AI_ROUND_TRANSITION_DELAY_S)
        else:
            transition_seq = None
        broadcast_state(db, "close_clue", {"markPlayed": body.markPlayed})
        out_state = serialize_snapshot(db, include_secrets=True)
    if transition_seq is not None:
        _schedule_round_transition(transition_seq, _AI_ROUND_TRANSITION_DELAY_S)
    return StateResponse(ok=True, state=out_state)


@app.post("/api/host/toggle-played")
async def api_host_toggle_played(body: TogglePlayedRequest) -> StateResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        _, game_data = _load_active_deck(db, sess)
        snap_before = _capture_event_snapshot(db, sess)
        key = f"{body.roundIdx}:{body.catIdx}:{body.clueIdx}"
        played = _load_played_clues(sess)
        now_played = not bool(played.get(key))
        if not now_played:
            played.pop(key, None)
        else:
            played[key] = True
        sess.played_clues_json = json.dumps(played)
        db.add(sess)
        currency = game_data.get("currency", "$") if game_data else "$"
        label: str | None = None
        if game_data is not None:
            try:
                cat = game_data["rounds"][body.roundIdx]["categories"][body.catIdx]
                clue = cat["clues"][body.clueIdx]
                label = _card_label(cat["title"], clue["value"], currency)
            except (IndexError, KeyError):
                label = None
        _record_game_event(
            db,
            event_type="view_change",
            summary=f"Marked {label or key} {'played' if now_played else 'unplayed'}",
            card_label=label,
            snapshot_before_json=snap_before,
        )
        db.commit()
        broadcast_state(db, "toggle_played")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/events/undo")
async def api_host_events_undo() -> StateResponse:
    with Session(engine) as db:
        latest = db.exec(
            select(GameEvent).order_by(col(GameEvent.id).desc()).limit(1)
        ).first()
        if latest is None:
            raise HTTPException(status_code=400, detail="No events to undo")
        if latest.event_type == "game_started":
            raise HTTPException(
                status_code=400,
                detail="Cannot undo the start of the game; use End Game instead.",
            )
        _cancel_all_ai_tasks()
        sess = ensure_session(db)
        _restore_event_snapshot(db, sess, latest.snapshot_before_json)
        _sync_ai_final_results_after_restore(sess)
        db.delete(latest)
        db.commit()
        broadcast_state(db, "event_undo", {"eventId": latest.id, "summary": latest.summary})
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/events/rollback")
async def api_host_events_rollback(body: RollbackEventRequest) -> StateResponse:
    with Session(engine) as db:
        target = db.get(GameEvent, body.eventId)
        if target is None:
            raise HTTPException(status_code=404, detail="Event not found")
        if target.event_type == "game_started":
            raise HTTPException(
                status_code=400,
                detail="Cannot undo the start of the game; use End Game instead.",
            )
        _cancel_all_ai_tasks()
        sess = ensure_session(db)
        _restore_event_snapshot(db, sess, target.snapshot_before_json)
        _sync_ai_final_results_after_restore(sess)
        db.exec(delete(GameEvent).where(col(GameEvent.id) >= body.eventId))
        db.commit()
        broadcast_state(db, "event_rollback", {"eventId": body.eventId, "summary": target.summary})
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/undo")
async def api_host_undo() -> StateResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        stack = _load_undo_stack(sess)
        if not stack:
            return StateResponse(ok=False, state=serialize_snapshot(db, include_secrets=True))
        _cancel_all_ai_tasks()
        _reset_ai_runtime_state()
        snap = stack.pop()
        _save_undo_stack(sess, stack)
        sess.played_clues_json = json.dumps(snap.playedClues)
        sess.view = snap.view
        sess.active_round_idx = snap.activeRoundIdx
        sess.active_player_id = snap.activePlayerId
        sess.round_seq += 1
        _save_active_clue(sess, None)
        for pid, old_score in snap.scores.items():
            p = db.get(Player, pid)
            if p:
                p.score = old_score
                db.add(p)
        _clear_buzzes(db)
        _recompute_phase(sess)
        _sync_ai_final_results_after_restore(sess)
        db.add(sess)
        db.commit()
        broadcast_state(db, "undo")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


def _advance_to_next_round(db: Session, sess: GameSession) -> str:
    """Advance from the current round / round_transition / final to the next phase."""
    _reset_ai_runtime_state(clear_final_results=(sess.view != "final"))
    _, game_data = _load_active_deck(db, sess)
    snap_before = _capture_event_snapshot(db, sess)
    rounds = game_data["rounds"] if game_data is not None else []
    if sess.view == "final":
        sess.view = "game_over"
        summary = "Showed Final Results"
    elif sess.active_round_idx + 1 < len(rounds):
        sess.active_round_idx += 1
        sess.view = "round"
        summary = f"Started {_round_label(game_data, sess.active_round_idx)}"
        # Official Jeopardy rule: lowest-scoring player picks first in Double Jeopardy
        players = list(db.exec(select(Player).order_by(col(Player.score), col(Player.joined_at))).all())
        if players:
            sess.active_player_id = players[0].id
    elif game_data is not None and game_data.get("finalJeopardy") is not None:
        sess.view = "final"
        sess.final_step = "category"
        summary = "Started Final Jeopardy"
    else:
        sess.view = "game_over"
        summary = "Showed Final Results"
    sess.round_seq += 1
    _save_active_clue(sess, None)
    _clear_buzzes(db)
    _recompute_phase(sess)
    sess.updated_at = utcnow()
    db.add(sess)
    _record_game_event(
        db,
        event_type="next_round",
        summary=summary,
        snapshot_before_json=snap_before,
    )
    return summary


@app.post("/api/host/next-round")
async def api_host_next_round() -> StateResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        if sess.view in ("title", "lobby"):
            raise HTTPException(
                status_code=400,
                detail="Start the game before advancing to the next phase.",
            )
        if sess.view == "game_over":
            raise HTTPException(
                status_code=400,
                detail="Already on Final Results.",
            )
        _cancel_all_ai_tasks()
        _advance_to_next_round(db, sess)
        db.commit()
        if sess.ai_host_enabled and _as_ai_tts_mode(sess.ai_tts_mode) == "edge":
            _, next_game_data = _load_active_deck(db, sess)
            if sess.view == "round":
                _schedule_round_tts_prewarm(
                    next_game_data,
                    sess.active_round_idx,
                    played=_load_played_clues(sess),
                )
            elif sess.view == "final":
                _schedule_round_tts_prewarm(next_game_data, None, include_final=True)
            else:
                _cancel_ai_tts_prewarm_task()
        else:
            _cancel_ai_tts_prewarm_task()
        broadcast_state(db, "next_round")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/buzzer/next")
async def api_host_buzzer_next() -> StateResponse:
    next_timeout_args: tuple[int, str, int, float] | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is not None and active_clue.isDailyDouble:
            return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))

        _cancel_ai_window_task()
        _cancel_ai_verdict_clear_task()
        buzzes = list(db.exec(select(BuzzEntry).order_by(col(BuzzEntry.id))).all())
        for b in buzzes:
            if b.status == "active":
                b.status = "wrong"
                db.add(b)
                break
        db.flush()
        next_buzz = _promote_next_buzz(db)

        if active_clue is not None and not active_clue.answerRevealed:
            if sess.ai_host_enabled:
                if next_buzz is not None:
                    win_s = _clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                    next_ends_at_ms = int(time.time() * 1000) + win_s * 1000
                    sess.armed = False
                    active_clue.aiState = AiHostState(
                        status="listening",
                        answeringPlayerId=next_buzz.player_id,
                        answeringPlayerName=next_buzz.name,
                        answeringPlayerAvatar=next_buzz.avatar,
                        answerWindowEndsAtMs=next_ends_at_ms,
                    )
                    next_timeout_args = (sess.round_seq, next_buzz.player_id, next_ends_at_ms, win_s + 1.5)
                else:
                    sess.armed = True
                    active_clue.aiState = AiHostState(status="idle")
                _save_active_clue(sess, active_clue)
                sess.updated_at = utcnow()
                db.add(sess)
            elif active_clue.aiState is not None:
                active_clue.aiState = AiHostState(status="idle")
                _save_active_clue(sess, active_clue)
                db.add(sess)
        elif active_clue is not None and active_clue.aiState is not None:
            active_clue.aiState = AiHostState(status="idle")
            _save_active_clue(sess, active_clue)
            db.add(sess)
        db.commit()
        broadcast_state(db, "buzzer_next")
        out_state = serialize_snapshot(db, include_secrets=True)
    if next_timeout_args is not None:
        _schedule_ai_answer_timeout(*next_timeout_args)
    return StateResponse(ok=True, state=out_state)


@app.post("/api/host/buzzer/reset")
async def api_host_buzzer_reset(body: ToggleLockRequest | None = None) -> StateResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is not None and active_clue.isDailyDouble:
            return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))

        _cancel_all_ai_tasks()
        _clear_buzzes(db)
        new_armed = body.armed if (body is not None and body.armed is not None) else True
        if active_clue is not None:
            changed_clue = False
            if active_clue.buzzUnlockAtMs is not None:
                active_clue.buzzUnlockAtMs = None
                changed_clue = True
            if new_armed and active_clue.wordRevealStartAtMs is not None:
                active_clue.wordRevealStartAtMs = None
                changed_clue = True
            if active_clue.aiState is not None and active_clue.aiState.status != "idle":
                active_clue.aiState = AiHostState(status="idle")
                changed_clue = True
            if changed_clue:
                _save_active_clue(sess, active_clue)
        sess.round_seq += 1
        sess.armed = new_armed
        db.add(sess)
        db.commit()
        broadcast_state(db, "buzzer_reset")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/buzzer/toggle-lock")
async def api_host_buzzer_lock(body: ToggleLockRequest | None = None) -> ToggleLockResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        if _is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=_AI_MIC_PAUSED_MSG)

        active_clue = _load_active_clue(sess)
        if active_clue is not None and active_clue.isDailyDouble:
            return ToggleLockResponse(
                ok=True,
                armed=sess.armed,
                state=serialize_snapshot(db, include_secrets=True),
            )

        _cancel_all_ai_tasks()
        new_armed = body.armed if (body is not None and body.armed is not None) else (not sess.armed)
        if active_clue is not None:
            changed_clue = False
            if active_clue.buzzUnlockAtMs is not None:
                active_clue.buzzUnlockAtMs = None
                changed_clue = True
            if new_armed and active_clue.wordRevealStartAtMs is not None:
                active_clue.wordRevealStartAtMs = None
                changed_clue = True
            if new_armed and active_clue.aiState is not None and active_clue.aiState.status in ("reading", "listening", "judging"):
                active_clue.aiState = AiHostState(status="idle")
                changed_clue = True
            if changed_clue:
                _save_active_clue(sess, active_clue)
        sess.armed = new_armed
        db.add(sess)
        db.commit()
        broadcast_state(db, "buzzer_lock", {"armed": sess.armed})
        return ToggleLockResponse(ok=True, armed=sess.armed, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/players")
async def api_host_add_player(body: AddLocalPlayerRequest) -> StateResponse:
    name = sanitize_str(body.name, 24)
    avatar = sanitize_str(body.avatar, 8, "🎄")
    if not name:
        raise HTTPException(status_code=400, detail="name is required")
    pid = f"local_{int(time.time() * 1000)}"
    transition_spec: _ResumeTaskSpec | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        was_paused = _is_ai_mic_paused(db, sess)
        p = Player(id=pid, name=name, avatar=avatar, score=0, from_phone=False)
        db.add(p)
        db.commit()
        players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
        _ensure_active_player(sess, players)
        db.add(sess)
        db.commit()
        is_paused = _is_ai_mic_paused(db, sess)
        transition_spec = _sync_ai_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        broadcast_state(db, "player_added")
        out_state = serialize_snapshot(db, include_secrets=True)
    _start_transition_task(transition_spec)
    return StateResponse(ok=True, state=out_state)


@app.patch("/api/host/players/{player_id}")
async def api_host_update_player(player_id: str, body: UpdatePlayerRequest) -> StateResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        p = db.get(Player, player_id)
        if not p:
            raise HTTPException(status_code=404, detail="Player not found")
        _, game_data = _load_active_deck(db, sess)
        currency = game_data.get("currency", "$") if game_data else "$"
        snap_before = _capture_event_snapshot(db, sess)
        old_score = p.score
        if body.name is not None:
            p.name = sanitize_str(body.name, 24, p.name)
        if body.score is not None:
            p.score = body.score
        if body.scoreDelta is not None:
            p.score += body.scoreDelta
        if body.setActive:
            sess.active_player_id = p.id
            db.add(sess)
        db.add(p)
        actual_delta = p.score - old_score
        if actual_delta != 0:
            if body.score is not None and body.scoreDelta is None:
                summary = (
                    f"Set {p.name}'s score to {_fmt_money(p.score, currency)} "
                    f"({_fmt_delta(actual_delta, currency)})"
                )
            else:
                summary = f"Adjusted {p.name}'s score ({_fmt_delta(actual_delta, currency)})"
            _record_game_event(
                db,
                event_type="score_adjust",
                summary=summary,
                player=p,
                score_delta=actual_delta,
                outcome="adjust",
                snapshot_before_json=snap_before,
            )
        db.commit()
        broadcast_state(db, "player_updated")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.delete("/api/host/players/{player_id}")
async def api_host_delete_player(player_id: str) -> StateResponse:
    global _ai_board_state
    transition_spec: _ResumeTaskSpec | None = None
    next_timeout_args: tuple[int, str, int, float] | None = None
    with Session(engine) as db:
        sess = ensure_session(db)
        was_paused = _is_ai_mic_paused(db, sess)
        p = db.get(Player, player_id)
        if p:
            db.delete(p)
        _player_mic_status.pop(player_id, None)
        _player_sse_counts.pop(player_id, None)
        if _ai_board_state is not None and _ai_board_state.answeringPlayerId == player_id:
            _ai_board_state = None
        buzz = db.exec(select(BuzzEntry).where(BuzzEntry.player_id == player_id)).first()
        promoted_buzz: BuzzEntry | None = None
        if buzz:
            was_active = buzz.status == "active"
            db.delete(buzz)
            db.flush()
            if was_active:
                promoted_buzz = _promote_next_buzz(db)
        db.commit()
        players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
        _ensure_active_player(sess, players)
        is_paused = _is_ai_mic_paused(db, sess)

        active_clue = _load_active_clue(sess)
        if active_clue is not None:
            was_answering = (
                active_clue.aiState is not None
                and active_clue.aiState.answeringPlayerId == player_id
            )
            was_dd_player = active_clue.isDailyDouble and active_clue.ddPlayerId == player_id
            if was_answering or was_dd_player:
                _cancel_ai_window_task()
                _cancel_ai_verdict_clear_task()
                if active_clue.isDailyDouble:
                    _, game_data = _load_active_deck(db, sess)
                    new_dd_pid = sess.active_player_id if was_dd_player else active_clue.ddPlayerId
                    new_dd_player = db.get(Player, new_dd_pid) if new_dd_pid else None
                    if was_dd_player:
                        active_clue.ddPlayerId = new_dd_pid
                        if not active_clue.ddReady:
                            max_tile = _round_max_tile(game_data, active_clue.roundIdx)
                            active_clue.ddMaxWager = max(
                                max_tile, new_dd_player.score if new_dd_player else 0
                            )
                            active_clue.ddWager = None
                            active_clue.ddSubmitted = False
                    if active_clue.ddReady and not active_clue.answerRevealed and sess.ai_host_enabled:
                        if new_dd_player is not None:
                            keep_reading = (
                                active_clue.aiState is not None
                                and active_clue.aiState.status == "reading"
                            )
                            active_clue.aiState = AiHostState(
                                status="reading" if keep_reading else "dd_answering",
                                answeringPlayerId=new_dd_player.id,
                                answeringPlayerName=new_dd_player.name,
                                answeringPlayerAvatar=new_dd_player.avatar,
                                answerWindowEndsAtMs=None,
                            )
                        else:
                            active_clue.aiState = AiHostState(status="idle")
                    elif active_clue.aiState is not None and active_clue.aiState.answeringPlayerId == player_id:
                        active_clue.aiState = AiHostState(status="idle")
                elif not active_clue.answerRevealed:
                    next_buzz = promoted_buzz or _promote_next_buzz(db)
                    if next_buzz is not None:
                        if sess.ai_host_enabled:
                            win_s = _clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                            next_ends_at_ms = (
                                None if is_paused else (int(time.time() * 1000) + win_s * 1000)
                            )
                            sess.armed = False
                            active_clue.aiState = AiHostState(
                                status="listening",
                                answeringPlayerId=next_buzz.player_id,
                                answeringPlayerName=next_buzz.name,
                                answeringPlayerAvatar=next_buzz.avatar,
                                answerWindowEndsAtMs=next_ends_at_ms,
                            )
                            if not is_paused and next_ends_at_ms is not None:
                                next_timeout_args = (
                                    sess.round_seq,
                                    next_buzz.player_id,
                                    next_ends_at_ms,
                                    win_s + 1.5,
                                )
                        elif active_clue.aiState is not None:
                            active_clue.aiState = AiHostState(status="idle")
                    else:
                        if sess.ai_host_enabled or active_clue.aiState is not None:
                            active_clue.aiState = AiHostState(status="idle")
                        if not is_paused:
                            sess.armed = True
                elif active_clue.aiState is not None and active_clue.aiState.answeringPlayerId == player_id:
                    active_clue.aiState = AiHostState(status="idle")
                _save_active_clue(sess, active_clue)
                sess.updated_at = utcnow()

        db.add(sess)
        db.commit()
        transition_spec = _sync_ai_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        broadcast_state(db, "player_removed")
        out_state = serialize_snapshot(db, include_secrets=True)
    if next_timeout_args is not None:
        _schedule_ai_answer_timeout(*next_timeout_args)
    else:
        _start_transition_task(transition_spec)
    return StateResponse(ok=True, state=out_state)


@app.post("/api/host/final/wager")
async def api_host_set_final_wager(body: PlayerWagerRequest) -> StateResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        player = db.get(Player, body.playerId)
        max_w = max(0, player.score) if player else 0
        clamped = max(0, min(body.wager, max_w))
        wagers = _load_final_wagers(sess)
        wagers[body.playerId] = clamped
        sess.final_wagers_json = json.dumps(wagers)
        db.add(sess)
        db.commit()
        broadcast_state(db, "final_wager")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


def _apply_final_score(
    db: Session,
    sess: GameSession,
    p: Player,
    *,
    correct: bool,
    currency: str = "$",
    allow_toggle: bool = True,
    ai_prefixed: bool = False,
) -> int:
    snap_before = _capture_event_snapshot(db, sess)
    wagers = _load_final_wagers(sess)
    scored = _load_final_scored(sess)
    wager = max(0, wagers.get(p.id, 0))
    old_score = p.score

    prev = scored.get(p.id)
    if prev == "correct":
        p.score -= wager
    elif prev == "wrong":
        p.score += wager

    new_status: FinalScoreStatus = "correct" if correct else "wrong"
    if allow_toggle and prev == new_status:
        scored.pop(p.id, None)
        outcome: EventOutcome = "adjust"
        summary = f"Cleared Final score for {p.name}"
    else:
        p.score += wager if correct else -wager
        scored[p.id] = new_status
        delta_label = _fmt_delta(wager if correct else -wager, currency)
        outcome = "correct" if correct else "wrong"
        prefix = "AI judged: " if ai_prefixed else ""
        summary = (
            f"{prefix}{p.name} got Final Jeopardy ({delta_label})"
            if correct
            else f"{prefix}{p.name} missed Final Jeopardy ({delta_label})"
        )

    actual_delta = p.score - old_score
    sess.final_scored_json = json.dumps(scored)
    db.add(p)
    db.add(sess)
    _record_game_event(
        db,
        event_type="final_score",
        summary=summary,
        player=p,
        score_delta=actual_delta,
        outcome=outcome,
        snapshot_before_json=snap_before,
    )
    return actual_delta


@app.post("/api/host/final/score")
async def api_host_final_score(body: FinalScoreRequest) -> StateResponse:
    with Session(engine) as db:
        sess = ensure_session(db)
        p = db.get(Player, body.playerId)
        if not p:
            raise HTTPException(status_code=404, detail="Player not found")
        _, game_data = _load_active_deck(db, sess)
        currency = game_data.get("currency", "$") if game_data else "$"
        _apply_final_score(db, sess, p, correct=body.correct, currency=currency, allow_toggle=True)
        db.commit()
        broadcast_state(db, "final_scored")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


@app.post("/api/host/settings")
async def api_host_settings(body: SettingsRequest) -> StateResponse:
    global _ai_ignore_missing_mics
    transition_spec: _ResumeTaskSpec | None = None
    prewarm_args: tuple[GameData | None, int | None, dict[str, bool] | None, bool] | None = None
    cancel_prewarm = False
    with Session(engine) as db:
        sess = ensure_session(db)
        was_paused = _is_ai_mic_paused(db, sess)
        prev_ai_host_enabled = sess.ai_host_enabled
        prev_ai_tts_mode = _as_ai_tts_mode(sess.ai_tts_mode)
        if body.snowEnabled is not None:
            sess.snow_enabled = body.snowEnabled
        if body.soundEnabled is not None:
            sess.sound_enabled = body.soundEnabled
        if body.buzzDelaySeconds is not None:
            sess.buzz_delay_seconds = max(0, min(30, body.buzzDelaySeconds))
        if body.showBuzzCountdown is not None:
            sess.show_buzz_countdown = body.showBuzzCountdown
        if body.questionMode is not None:
            sess.question_mode = _as_question_mode(body.questionMode)
        if body.wordRevealMs is not None:
            sess.word_reveal_ms = _clamp_word_reveal_ms(body.wordRevealMs)
        if body.aiHostEnabled is not None:
            if body.aiHostEnabled != sess.ai_host_enabled:
                _ai_ignore_missing_mics = False
            sess.ai_host_enabled = body.aiHostEnabled
        if body.aiTtsMode is not None:
            sess.ai_tts_mode = _as_ai_tts_mode(body.aiTtsMode)
        if body.aiSttModel is not None:
            sess.ai_stt_model = _sanitize_ai_model(body.aiSttModel, ai_host.DEFAULT_STT_MODEL)
        if body.aiJudgeModel is not None:
            sess.ai_judge_model = _sanitize_ai_model(body.aiJudgeModel, ai_host.DEFAULT_JUDGE_MODEL)
        if body.aiAnswerWindowSeconds is not None:
            sess.ai_answer_window_seconds = _clamp_ai_answer_window_seconds(body.aiAnswerWindowSeconds)

        if prev_ai_host_enabled and not sess.ai_host_enabled:
            _cancel_all_ai_tasks()
            _reset_ai_runtime_state()
            active_clue = _load_active_clue(sess)
            if active_clue is not None:
                was_reading = (
                    active_clue.aiState is not None
                    and active_clue.aiState.status == "reading"
                )
                active_clue.aiState = None
                if not active_clue.isDailyDouble and not active_clue.answerRevealed and was_reading:
                    sess.armed = True
                    active_clue.wordRevealStartAtMs = None
                    active_clue.buzzUnlockAtMs = None
                _save_active_clue(sess, active_clue)
            sess.updated_at = utcnow()

        new_ai_tts_mode = _as_ai_tts_mode(sess.ai_tts_mode)
        if not sess.ai_host_enabled or new_ai_tts_mode != "edge":
            cancel_prewarm = True
        elif (not prev_ai_host_enabled and sess.ai_host_enabled) or (
            prev_ai_tts_mode != "edge" and new_ai_tts_mode == "edge"
        ):
            _, cur_game_data = _load_active_deck(db, sess)
            if sess.view == "round":
                prewarm_args = (cur_game_data, sess.active_round_idx, _load_played_clues(sess), False)
            elif sess.view == "final" and sess.final_step in ("category", "clue"):
                prewarm_args = (cur_game_data, None, None, True)

        db.add(sess)
        db.commit()
        is_paused = _is_ai_mic_paused(db, sess)
        transition_spec = _sync_ai_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        broadcast_state(db, "settings")
        out_state = serialize_snapshot(db, include_secrets=True)
    if cancel_prewarm:
        _cancel_ai_tts_prewarm_task()
    elif prewarm_args is not None:
        _schedule_round_tts_prewarm(
            prewarm_args[0],
            prewarm_args[1],
            played=prewarm_args[2],
            include_final=prewarm_args[3],
        )
    _start_transition_task(transition_spec)
    return StateResponse(ok=True, state=out_state)


@app.post("/api/host/reset-game")
async def api_host_reset_game() -> StateResponse:
    global _ai_ignore_missing_mics
    _ai_ignore_missing_mics = False
    _cancel_all_ai_tasks()
    _cancel_ai_tts_prewarm_task()
    _reset_ai_runtime_state(clear_final_results=True)
    with Session(engine) as db:
        sess = ensure_session(db)
        sess.played_clues_json = "{}"
        _save_active_clue(sess, None)
        sess.active_round_idx = 0
        sess.final_step = "category"
        sess.final_wagers_json = "{}"
        sess.final_answers_json = "{}"
        sess.final_scored_json = "{}"
        sess.undo_stack_json = "[]"
        sess.view = "lobby"
        sess.round_seq += 1
        _clear_buzzes(db)
        _clear_game_events(db)
        for p in db.exec(select(Player)).all():
            p.score = 0
            db.add(p)
        _recompute_phase(sess)
        db.add(sess)
        db.commit()
        broadcast_state(db, "reset_game")
        return StateResponse(ok=True, state=serialize_snapshot(db, include_secrets=True))


# ---- Persistent SQLite Game Library + Versioned Schema API ----
def _safe_game_id(name: str) -> str:
    stem = Path(name).stem.lower()
    slug = re.sub(r"[^a-z0-9_-]+", "-", stem).strip("-")
    return slug[:64] or f"game-{int(time.time())}"


@app.get("/api/schema")
async def api_get_schema() -> SchemaResponse:
    return SchemaResponse(schemaVersion=CURRENT_SCHEMA_VERSION, schema_definition=JSON_SCHEMA)


@app.get("/api/qr")
async def api_get_qr(target: Literal["buzzer", "host"] = "buzzer") -> QrMatrixResponse:
    """Dynamically generates a high-error-correction (H, 30%) QR matrix for the live Wi-Fi buzzer or host URL."""
    url = HOST_URL if target == "host" else BUZZER_URL
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=1,
        border=0,
    )
    qr.add_data(url)
    qr.make(fit=True)
    matrix: list[list[bool]] = [[bool(cell) for cell in row] for row in qr.get_matrix()]
    return QrMatrixResponse(url=url, size=len(matrix), matrix=matrix)


@app.get("/api/games")
async def api_list_games() -> GameListResponse:
    with Session(engine) as db:
        sync_games_from_disk(db)
        decks = list(db.exec(select(GameDeck).order_by(col(GameDeck.id))).all())
        return GameListResponse(
            schemaVersion=CURRENT_SCHEMA_VERSION,
            games=[deck_summary(d) for d in decks],
        )


@app.post("/api/games")
async def api_save_game(body: SaveGameRequest) -> SaveGameResponse:
    title_raw = body.gameData.get("title")
    title_hint = title_raw if isinstance(title_raw, str) and title_raw.strip() else "jeopardy"
    suggested = body.filename or f"{title_hint}-game"
    game_id = _safe_game_id(suggested)
    filename = f"{game_id}.json"
    with Session(engine) as db:
        try:
            deck, _, warnings = upsert_game_deck(db, game_id, filename, body.gameData, write_disk=True)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

        if body.loadImmediately:
            sess = ensure_session(db)
            if sess.view not in ("round", "round_transition", "final", "game_over"):
                global _ai_ignore_missing_mics
                _ai_ignore_missing_mics = False
                _cancel_all_ai_tasks()
                _cancel_ai_tts_prewarm_task()
                _reset_ai_runtime_state(clear_final_results=True)
                sess.game_id = deck.id
                sess.played_clues_json = "{}"
                _save_active_clue(sess, None)
                sess.active_round_idx = 0
                sess.final_step = "category"
                sess.final_wagers_json = "{}"
                sess.final_answers_json = "{}"
                sess.final_scored_json = "{}"
                sess.undo_stack_json = "[]"
                _clear_game_events(db)
                players = list(db.exec(select(Player)).all())
                for p in players:
                    p.score = 0
                    db.add(p)
                sess.view = "lobby"
                sess.round_seq += 1
                _clear_buzzes(db)
                _recompute_phase(sess)
                db.add(sess)
                db.commit()
                broadcast_state(db, "game_loaded", {"gameId": deck.id})

        return SaveGameResponse(
            ok=True,
            id=deck.id,
            filename=deck.filename,
            warnings=warnings,
            summary=deck_summary(deck),
            state=serialize_snapshot(db, include_secrets=True),
        )


@app.post("/api/host/load-game/{game_id}")
async def api_host_load_game(game_id: str) -> LoadGameResponse:
    global _ai_ignore_missing_mics
    with Session(engine) as db:
        deck = db.get(GameDeck, game_id)
        if not deck:
            raise HTTPException(status_code=404, detail="Game not found")
        sess = ensure_session(db)
        if sess.view in ("round", "round_transition", "final", "game_over"):
            raise HTTPException(
                status_code=400,
                detail="End the current game before switching game decks.",
            )
        _ai_ignore_missing_mics = False
        _cancel_all_ai_tasks()
        _cancel_ai_tts_prewarm_task()
        _reset_ai_runtime_state(clear_final_results=True)
        sess.game_id = deck.id
        sess.played_clues_json = "{}"
        _save_active_clue(sess, None)
        sess.active_round_idx = 0
        sess.final_step = "category"
        sess.final_wagers_json = "{}"
        sess.final_answers_json = "{}"
        sess.final_scored_json = "{}"
        sess.undo_stack_json = "[]"
        _clear_game_events(db)
        players = list(db.exec(select(Player)).all())
        for p in players:
            p.score = 0
            db.add(p)
        sess.view = "lobby"
        sess.round_seq += 1
        _clear_buzzes(db)
        _recompute_phase(sess)
        db.add(sess)
        db.commit()
        broadcast_state(db, "game_loaded", {"gameId": deck.id})
        return LoadGameResponse(
            ok=True,
            summary=deck_summary(deck),
            state=serialize_snapshot(db, include_secrets=True),
        )


@app.delete("/api/games/{game_id}")
async def api_delete_game(game_id: str) -> DeleteGameResponse:
    with Session(engine) as db:
        deck = db.get(GameDeck, game_id)
        if not deck:
            raise HTTPException(status_code=404, detail="Game not found")
        disk_path = GAMES_DIR / deck.filename
        db.delete(deck)
        db.commit()
        if disk_path.is_file():
            disk_path.unlink()
        return DeleteGameResponse(ok=True, id=game_id)


# ---- Static Assets & SPA Routing ----
@app.get("/favicon.ico")
async def get_favicon() -> Response:
    return Response(status_code=204)


if GAME_IMAGES_DIR.is_dir():
    app.mount("/game-images", StaticFiles(directory=GAME_IMAGES_DIR), name="game-images")

if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

if (FRONTEND_DIST / "guide").is_dir():
    app.mount("/guide", StaticFiles(directory=FRONTEND_DIST / "guide"), name="guide")


@app.get("/")
@app.get("/board")
@app.get("/host")
@app.get("/host-answer-key.html")
@app.get("/buzzer")
@app.get("/play")
async def serve_spa() -> FileResponse:
    index_file = FRONTEND_DIST / "index.html"
    if not index_file.is_file():
        raise HTTPException(
            status_code=503,
            detail="Frontend not built yet. Run: cd frontend && npm run build",
        )
    return FileResponse(index_file, headers={"Cache-Control": "no-cache"})


# ---- Local-Only Multi-Interface Runner (Wi-Fi en0 + 127.0.0.1) ----
class _NoSignalUvicornServer(uvicorn.Server):
    """Allows running two uvicorn listeners concurrently in one asyncio loop."""

    def install_signal_handlers(self) -> None:
        pass


_TRYCLOUDFLARE_RE = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")


async def _start_cloudflare_tunnel(
    port: int,
    timeout_s: float = 15.0,
) -> tuple[asyncio.subprocess.Process, str]:
    """Launch a free Cloudflare Quick Tunnel pointing at http://127.0.0.1:<port>."""
    binary = shutil.which("cloudflared")
    if not binary:
        raise RuntimeError(
            "cloudflared is not installed. Install it with: brew install cloudflared"
        )
    proc = await asyncio.create_subprocess_exec(
        binary,
        "tunnel",
        "--url",
        f"http://127.0.0.1:{port}",
        "--no-autoupdate",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    assert proc.stdout is not None
    found_url: str | None = None
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        remaining = max(0.1, deadline - time.monotonic())
        try:
            raw_line = await asyncio.wait_for(proc.stdout.readline(), timeout=remaining)
        except asyncio.TimeoutError:
            break
        if not raw_line:
            break
        line = raw_line.decode("utf-8", errors="ignore")
        match = _TRYCLOUDFLARE_RE.search(line)
        if match:
            found_url = match.group(0)
            break

    if not found_url:
        proc.terminate()
        try:
            await asyncio.wait_for(proc.wait(), timeout=3.0)
        except asyncio.TimeoutError:
            proc.kill()
        raise RuntimeError(
            "Timed out waiting for Cloudflare Quick Tunnel URL (check internet connection)."
        )

    async def _drain_tunnel_output(stream: asyncio.StreamReader) -> None:
        try:
            while await stream.readline():
                pass
        except Exception:
            pass

    asyncio.create_task(_drain_tunnel_output(proc.stdout))
    return proc, found_url


async def serve_local_only(*, use_tunnel: bool = True) -> None:
    tunnel_proc: asyncio.subprocess.Process | None = None
    tunnel_url: str | None = None

    if use_tunnel:
        print("☁️  Starting Cloudflare Quick Tunnel for trusted HTTPS phone mic access...")
        try:
            tunnel_proc, tunnel_url = await _start_cloudflare_tunnel(PORT)
            _set_public_base_url(tunnel_url)
        except RuntimeError as exc:
            print(f"⚠️  {exc} — falling back to Local Wi-Fi HTTP.", file=sys.stderr)

    hosts = [WIFI_IP, "127.0.0.1"] if WIFI_IP != "127.0.0.1" else ["127.0.0.1"]
    servers = [
        _NoSignalUvicornServer(
            uvicorn.Config(
                app,
                host=h,
                port=PORT,
                log_level="info",
                access_log=True,
            )
        )
        for h in hosts
    ]

    mode_label = (
        "FastAPI + SQLite · Cloudflare HTTPS Tunnel"
        if tunnel_url
        else "FastAPI + SQLite · Local Wi-Fi Only"
    )
    print("")
    print(f"🎄 Christmas Jeopardy Server is LIVE ({mode_label})")
    print("---------------------------------------------------------------------------")
    print(f"  Interface : {WIFI_IFACE} ({WIFI_IP})")
    if tunnel_url:
        print(f"  HTTPS URL : {tunnel_url}")
        print(f"  Local TV  : http://127.0.0.1:{PORT}/")
    print(f"  TV Board  : {BOARD_URL}")
    print(f"  Host Desk : {HOST_URL}")
    print(f"  Phones    : {BUZZER_URL}")
    print("---------------------------------------------------------------------------")
    print("  Press Ctrl+C to stop the server and close the port.")
    print("")

    try:
        await asyncio.gather(*(srv.serve() for srv in servers))
    except (KeyboardInterrupt, asyncio.CancelledError):
        for srv in servers:
            srv.should_exit = True
    finally:
        if tunnel_proc is not None and tunnel_proc.returncode is None:
            tunnel_proc.terminate()
            try:
                await asyncio.wait_for(tunnel_proc.wait(), timeout=3.0)
            except asyncio.TimeoutError:
                tunnel_proc.kill()


def _start_cloudflare_tunnel_sync(port: int, timeout_s: float = 15.0) -> tuple[subprocess.Popen[bytes], str]:
    """Synchronous Cloudflare Quick Tunnel launcher for --reload supervisor mode."""
    binary = shutil.which("cloudflared")
    if not binary:
        raise RuntimeError(
            "cloudflared is not installed. Install it with: brew install cloudflared"
        )
    proc = subprocess.Popen(
        [binary, "tunnel", "--url", f"http://127.0.0.1:{port}", "--no-autoupdate"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        bufsize=0,
    )
    assert proc.stdout is not None
    fd = proc.stdout.fileno()
    found_url: str | None = None
    buf = b""
    deadline = time.monotonic() + timeout_s
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        ready, _, _ = _select.select([fd], [], [], remaining)
        if not ready:
            break
        chunk = os.read(fd, 4096)
        if not chunk:
            break
        buf += chunk
        while b"\n" in buf:
            raw_line, buf = buf.split(b"\n", 1)
            line = raw_line.decode("utf-8", errors="ignore")
            match = _TRYCLOUDFLARE_RE.search(line)
            if match:
                found_url = match.group(0)
                break
        if found_url:
            break
        partial_match = _TRYCLOUDFLARE_RE.search(buf.decode("utf-8", errors="ignore"))
        if partial_match:
            found_url = partial_match.group(0)
            break

    if not found_url:
        proc.terminate()
        try:
            proc.wait(timeout=3.0)
        except subprocess.TimeoutExpired:
            proc.kill()
        raise RuntimeError(
            "Timed out waiting for Cloudflare Quick Tunnel URL (check internet connection)."
        )

    def _drain_stdout(stream: IO[bytes]) -> None:
        try:
            while stream.read(4096):
                pass
        except Exception:
            pass

    threading.Thread(
        target=_drain_stdout,
        args=(proc.stdout,),
        name="cloudflared-stdout-drain",
        daemon=True,
    ).start()
    return proc, found_url


def _run_with_reload(*, use_tunnel: bool) -> None:
    tunnel_proc: subprocess.Popen[bytes] | None = None
    tunnel_url: str | None = None

    if use_tunnel:
        print("☁️  Starting Cloudflare Quick Tunnel (persists across Python hot reloads)...")
        try:
            tunnel_proc, tunnel_url = _start_cloudflare_tunnel_sync(PORT)
            _set_public_base_url(tunnel_url)
            os.environ["PUBLIC_URL"] = tunnel_url
            os.environ["CLOUDFLARE_TUNNEL"] = "0"
        except RuntimeError as exc:
            print(f"⚠️  {exc} — falling back to Local Wi-Fi HTTP.", file=sys.stderr)

    mode_label = (
        "FastAPI + SQLite · Hot Reload + Cloudflare HTTPS Tunnel"
        if tunnel_url
        else "FastAPI + SQLite · Hot Reload (Local Wi-Fi Only)"
    )
    print("")
    print(f"🎄 Christmas Jeopardy Server is LIVE ({mode_label})")
    print("---------------------------------------------------------------------------")
    print(f"  Interface : {WIFI_IFACE} ({WIFI_IP})")
    if tunnel_url:
        print(f"  HTTPS URL : {tunnel_url}")
        print(f"  Local TV  : http://127.0.0.1:{PORT}/")
    print(f"  TV Board  : {BOARD_URL}")
    print(f"  Host Desk : {HOST_URL}")
    print(f"  Phones    : {BUZZER_URL}")
    print("---------------------------------------------------------------------------")
    print("  Watching *.py for changes · Press Ctrl+C to stop.")
    print("")

    bind_host = "127.0.0.1" if tunnel_url else "0.0.0.0"
    try:
        uvicorn.run(
            "server:app",
            host=bind_host,
            port=PORT,
            reload=True,
            reload_dirs=[str(BASE_DIR)],
            reload_includes=["*.py"],
            reload_excludes=["frontend/*", ".venv/*", "alembic/*", "__pycache__/*"],
            log_level="info",
            access_log=True,
        )
    finally:
        if tunnel_proc is not None and tunnel_proc.poll() is None:
            tunnel_proc.terminate()
            try:
                tunnel_proc.wait(timeout=3.0)
            except subprocess.TimeoutExpired:
                tunnel_proc.kill()


def main() -> None:
    env_tunnel = os.environ.get("CLOUDFLARE_TUNNEL", "").strip().lower()
    default_tunnel = env_tunnel not in ("0", "false", "no", "off")
    parser = argparse.ArgumentParser(description="Christmas Jeopardy Server")
    parser.add_argument(
        "--no-tunnel",
        action="store_true",
        default=False,
        help="Disable the automatic Cloudflare Quick Tunnel and run on Local Wi-Fi HTTP only.",
    )
    parser.add_argument(
        "--reload",
        "-r",
        action="store_true",
        default=False,
        help="Enable Python hot reloading on *.py edits (keeps Cloudflare Tunnel URL alive across reloads).",
    )
    args = parser.parse_args()
    use_tunnel = default_tunnel and not args.no_tunnel
    try:
        if args.reload:
            _run_with_reload(use_tunnel=use_tunnel)
        else:
            asyncio.run(serve_local_only(use_tunnel=use_tunnel))
    except KeyboardInterrupt:
        print("\nStopping server...")


if __name__ == "__main__":
    main()
