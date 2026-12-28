"""In-memory AI Host runtime state (replaces module-level _ai_* globals)."""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass, field

from backend.ai import local_stt
from backend.config import DEFAULT_STT_MODEL, LOCAL_MLX_WHISPER_MODEL, STT_MODEL_OPTIONS
from backend.db.codecs import load_final_scored
from backend.db.tables import GameSession
from backend.schemas.common import AiHostState, BoardCursor, FinalAiVerdict, WordTiming
from backend.schemas.state import LocalSttStatus

WHISPER_FALSE_CACHE_TTL_S = 15.0


@dataclass
class AiRuntimeState:
    board_state: AiHostState | None = None
    board_cursor: BoardCursor | None = None
    final_state: AiHostState | None = None
    final_word_reveal_start_at_ms: int | None = None
    final_word_timings: list[WordTiming] | None = None
    final_tts_duration_ms: int | None = None
    final_results: dict[str, FinalAiVerdict] = field(default_factory=dict)
    unintelligible_retried: set[tuple[int, str, str]] = field(default_factory=set)
    voice_pick_token: int | None = None
    voice_pick_counter: int = 0
    ignore_missing_mics: bool = False
    whisper_preparing: bool = False
    whisper_prepare_error: str | None = None
    whisper_ready_cache: bool | None = None
    whisper_ready_cached_at: float = 0.0
    whisper_prepare_task: asyncio.Task[None] | None = None

    def invalidate_whisper_ready_cache(self) -> None:
        self.whisper_ready_cache = None
        self.whisper_ready_cached_at = 0.0

    def is_whisper_ready(self) -> bool:
        """Return True when MLX Whisper model files are cached locally (caches True and False w/ TTL)."""
        if self.whisper_preparing or self.whisper_prepare_error is not None:
            return False
        if self.whisper_ready_cache is True:
            self.whisper_prepare_error = None
            return True
        now = time.monotonic()
        if (
            self.whisper_ready_cache is False
            and (now - self.whisper_ready_cached_at) < WHISPER_FALSE_CACHE_TTL_S
        ):
            return False
        if local_stt.is_mlx_whisper_cached():
            self.whisper_ready_cache = True
            self.whisper_ready_cached_at = now
            self.whisper_prepare_error = None
            return True
        self.whisper_ready_cache = False
        self.whisper_ready_cached_at = now
        return False

    def resolve_stt_model(self, model: str | None) -> str:
        """Resolve effective STT model, falling back to DEFAULT_STT_MODEL if local Whisper isn't ready."""
        if model == LOCAL_MLX_WHISPER_MODEL:
            return LOCAL_MLX_WHISPER_MODEL if self.is_whisper_ready() else DEFAULT_STT_MODEL
        if model in STT_MODEL_OPTIONS:
            return model
        return DEFAULT_STT_MODEL

    def get_local_stt_status(self) -> LocalSttStatus:
        available = local_stt.is_mlx_whisper_available()
        ready = False if self.whisper_preparing else self.is_whisper_ready()
        return LocalSttStatus(
            available=available,
            ready=ready,
            downloading=self.whisper_preparing,
            error=self.whisper_prepare_error,
        )

    def cancel_whisper_prepare(self) -> None:
        task = self.whisper_prepare_task
        if task is not None and not task.done():
            task.cancel()
        self.whisper_prepare_task = None

    def reset(self, *, clear_final_results: bool = False) -> None:
        self.board_state = None
        self.final_state = None
        self.final_word_reveal_start_at_ms = None
        self.final_word_timings = None
        self.final_tts_duration_ms = None
        self.voice_pick_token = None
        self.unintelligible_retried.clear()
        if clear_final_results:
            self.final_results.clear()
            self.board_cursor = None

    def sync_final_results_after_restore(self, sess: GameSession) -> None:
        if sess.view != "final" or sess.final_step != "answer":
            self.final_results.clear()
        else:
            scored = load_final_scored(sess)
            for pid in list(self.final_results.keys()):
                if pid not in scored:
                    self.final_results.pop(pid, None)
        self.final_state = None
        self.final_word_reveal_start_at_ms = None
        self.final_word_timings = None
        self.final_tts_duration_ms = None

    def acquire_voice_pick_token(self) -> int | None:
        if self.voice_pick_token is not None:
            return None
        self.voice_pick_counter += 1
        self.voice_pick_token = self.voice_pick_counter
        return self.voice_pick_token

    def release_voice_pick_token(self, token: int) -> None:
        if self.voice_pick_token == token:
            self.voice_pick_token = None
            if self.board_state is not None and self.board_state.status == "picking":
                self.board_state = None
