"""In-memory AI Host runtime state (replaces module-level _ai_* globals)."""

from __future__ import annotations

from dataclasses import dataclass, field

from backend.db.codecs import load_final_scored
from backend.db.tables import GameSession
from backend.schemas.common import AiHostState, BoardCursor, FinalAiVerdict, WordTiming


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
    live_transcript: tuple[int, str, str] | None = None
    voice_pick_token: int | None = None
    voice_pick_counter: int = 0
    ignore_missing_mics: bool = False

    def reset(self, *, clear_final_results: bool = False) -> None:
        self.board_state = None
        self.final_state = None
        self.final_word_reveal_start_at_ms = None
        self.final_word_timings = None
        self.final_tts_duration_ms = None
        self.voice_pick_token = None
        self.live_transcript = None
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
        self.live_transcript = None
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
