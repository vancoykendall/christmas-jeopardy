"""AI Host orchestrator: tracked timers, mic-pause sync, TTS serving, voice-pick & voice-answer."""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from functools import partial

from fastapi import HTTPException
from fastapi.responses import Response
from sqlmodel import Session, select

from backend.ai import llm as ai_llm
from backend.ai.voice_cache import load_prepared_clue_tts
from backend.config import (
    AI_EARLY_BUZZ_LEAD_MS,
    AI_MIC_PAUSED_MSG,
    DEFAULT_CARD_PICK_MODEL,
    DEFAULT_STT_MODEL,
    STT_MODEL_OPTIONS,
)
from backend.db.codecs import (
    clamp_ai_answer_window_seconds,
    clamp_word_reveal_ms,
    load_active_clue,
    load_final_wagers,
    load_played_clues,
    sanitize_str,
    save_active_clue,
)
from backend.db.repositories import (
    ensure_session,
    has_pending_buzzers,
    load_active_deck,
)
from backend.db.tables import GameSession, Player, utcnow
from backend.runtime.container import AppRuntime
from backend.runtime.timers import TimerKey
from backend.schemas.api import StateResponse, VoicePickResponse
from backend.schemas.common import AiHostState
from backend.schemas.state import ActiveClueState, GameSnapshot
from backend.services.events import EventLogService, card_label, recompute_phase
from backend.services.game import GameEngineService, ai_reading_delay_seconds
from backend.services.snapshot import SnapshotBuilder

logger = logging.getLogger("jeopardy")

ResumeTaskSpec = Callable[[], None]


class AiOrchestratorService:
    """Manages all scheduled timers, mic-pause resume, voice-pick, voice-answer, and TTS."""

    def __init__(
        self,
        runtime: AppRuntime,
        snapshots: SnapshotBuilder,
        events: EventLogService,
        game: GameEngineService,
    ) -> None:
        self.runtime = runtime
        self.snapshots = snapshots
        self.events = events
        self.game = game

    def arm_no_buzz_deadline(self, active_clue: ActiveClueState) -> int:
        ends_at_ms = int(time.time() * 1000) + int(self.runtime.settings.ai_no_buzz_timeout_s * 1000)
        active_clue.noBuzzEndsAtMs = ends_at_ms
        return ends_at_ms

    # ---- Tracked Timers ----
    def schedule_reading_timeout(self, expected_seq: int, delay_s: float) -> None:
        async def _timeout_unlock() -> None:
            try:
                await asyncio.sleep(delay_s)
            except asyncio.CancelledError:
                return
            no_buzz_args: tuple[int, str, int, float] | None = None
            async with self.runtime.state_lock:
                with self.runtime.open_session() as bg_db:
                    bg_sess = ensure_session(bg_db)
                    if bg_sess.round_seq != expected_seq or not bg_sess.ai_host_enabled:
                        return
                    if self.snapshots.is_ai_mic_paused(bg_db, bg_sess):
                        return
                    bg_clue = load_active_clue(bg_sess)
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
                        self.runtime.ai_state.live_transcript = None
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
                        logger.info(
                            "Daily Double answering ready after Edge TTS (seq=%d, key=%s)",
                            bg_sess.round_seq,
                            bg_clue.key,
                        )
                    else:
                        bg_sess.armed = True
                        bg_clue.buzzUnlockAtMs = None
                        bg_clue.wordRevealStartAtMs = None
                        no_buzz_ends_at_ms = self.arm_no_buzz_deadline(bg_clue)
                        bg_clue.aiState = AiHostState(status="idle")
                        logger.info(
                            "Buzzer auto-armed after Edge TTS (seq=%d, key=%s, no_buzz_s=%.0f)",
                            bg_sess.round_seq,
                            bg_clue.key,
                            self.runtime.settings.ai_no_buzz_timeout_s,
                        )
                        no_buzz_args = (
                            bg_sess.round_seq,
                            bg_clue.key,
                            no_buzz_ends_at_ms,
                            self.runtime.settings.ai_no_buzz_timeout_s,
                        )
                    save_active_clue(bg_sess, bg_clue)
                    bg_sess.updated_at = utcnow()
                    bg_db.add(bg_sess)
                    bg_db.commit()
                    self.snapshots.broadcast(bg_db, "tts_done", {"timeout": True})
            if no_buzz_args is not None:
                self.schedule_no_buzz_timeout(*no_buzz_args)

        self.runtime.timers.schedule(TimerKey.AI_READING, _timeout_unlock())

    def schedule_no_buzz_timeout(
        self,
        expected_seq: int,
        expected_key: str,
        expected_ends_at_ms: int,
        delay_s: float | None = None,
    ) -> None:
        effective_delay = (
            self.runtime.settings.ai_no_buzz_timeout_s if delay_s is None else delay_s
        )

        async def _timeout_no_buzz() -> None:
            try:
                await asyncio.sleep(effective_delay)
            except asyncio.CancelledError:
                return
            auto_close_args: tuple[int, str, float] | None = None
            async with self.runtime.state_lock:
                with self.runtime.open_session() as bg_db:
                    bg_sess = ensure_session(bg_db)
                    if bg_sess.round_seq != expected_seq or not bg_sess.ai_host_enabled:
                        return
                    if self.snapshots.is_ai_mic_paused(bg_db, bg_sess):
                        return
                    bg_clue = load_active_clue(bg_sess)
                    if (
                        bg_clue is None
                        or bg_clue.key != expected_key
                        or bg_clue.isDailyDouble
                        or bg_clue.answerRevealed
                        or not bg_sess.armed
                        or bg_clue.noBuzzEndsAtMs != expected_ends_at_ms
                        or has_pending_buzzers(bg_db)
                        or (
                            bg_clue.aiState is not None
                            and bg_clue.aiState.status not in ("idle", "verdict")
                        )
                    ):
                        return
                    self.runtime.timers.cancel(TimerKey.AI_VERDICT_CLEAR)
                    self.runtime.ai_state.live_transcript = None
                    _, game_data = load_active_deck(bg_db, bg_sess)
                    currency = game_data.get("currency", "$") if game_data else "$"
                    snap_before = self.events.capture_snapshot(bg_db, bg_sess)
                    label = card_label(bg_clue.category, bg_clue.value, currency)
                    bg_clue.answerRevealed = True
                    bg_clue.buzzUnlockAtMs = None
                    bg_clue.wordRevealStartAtMs = None
                    bg_clue.noBuzzEndsAtMs = None
                    bg_clue.aiState = AiHostState(status="idle")
                    bg_sess.armed = False
                    save_active_clue(bg_sess, bg_clue)
                    bg_sess.updated_at = utcnow()
                    bg_db.add(bg_sess)
                    self.events.record_event(
                        bg_db,
                        event_type="reveal_answer",
                        summary=f"Time's up on {label} (no buzz)",
                        card_label=label,
                        outcome="no_winner",
                        is_clue_result=True,
                        snapshot_before_json=snap_before,
                    )
                    bg_db.commit()
                    logger.info(
                        "No buzz after %.0fs — auto-revealed answer (seq=%d, key=%s)",
                        effective_delay,
                        bg_sess.round_seq,
                        bg_clue.key,
                    )
                    auto_close_args = (
                        bg_sess.round_seq,
                        bg_clue.key,
                        self.runtime.settings.ai_auto_close_delay_s,
                    )
                    self.snapshots.broadcast(bg_db, "reveal", {"aiNoBuzzTimeout": True})
            if auto_close_args is not None:
                self.schedule_auto_close_clue(*auto_close_args)

        self.runtime.timers.schedule(TimerKey.AI_NO_BUZZ, _timeout_no_buzz())

    def schedule_final_reading_timeout(self, expected_seq: int, delay_s: float) -> None:
        async def _timeout_final_reading() -> None:
            try:
                await asyncio.sleep(delay_s)
            except asyncio.CancelledError:
                return
            async with self.runtime.state_lock:
                with self.runtime.open_session() as bg_db:
                    bg_sess = ensure_session(bg_db)
                    if (
                        bg_sess.round_seq != expected_seq
                        or not bg_sess.ai_host_enabled
                        or bg_sess.view != "final"
                        or bg_sess.final_step != "clue"
                    ):
                        return
                    if self.snapshots.is_ai_mic_paused(bg_db, bg_sess):
                        return
                    ai_st = self.runtime.ai_state
                    if ai_st.final_state is None or ai_st.final_state.status != "reading":
                        return
                    ai_st.final_state = AiHostState(status="idle")
                    ai_st.final_word_reveal_start_at_ms = None
                    self.snapshots.broadcast(bg_db, "tts_done", {"timeout": True})

        self.runtime.timers.schedule(TimerKey.AI_READING, _timeout_final_reading())

    def schedule_verdict_clear(
        self,
        expected_seq: int,
        expected_key: str,
        expected_answering_pid: str,
        delay_s: float | None = None,
    ) -> None:
        effective_delay = (
            self.runtime.settings.ai_verdict_clear_delay_s if delay_s is None else delay_s
        )

        async def _clear_verdict() -> None:
            try:
                await asyncio.sleep(effective_delay)
            except asyncio.CancelledError:
                return
            async with self.runtime.state_lock:
                with self.runtime.open_session() as bg_db:
                    bg_sess = ensure_session(bg_db)
                    if bg_sess.round_seq != expected_seq or not bg_sess.ai_host_enabled:
                        return
                    if self.snapshots.is_ai_mic_paused(bg_db, bg_sess):
                        return
                    bg_clue = load_active_clue(bg_sess)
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
                    self.runtime.ai_state.live_transcript = None
                    bg_clue.aiState = AiHostState(status="idle")
                    save_active_clue(bg_sess, bg_clue)
                    bg_sess.updated_at = utcnow()
                    bg_db.add(bg_sess)
                    bg_db.commit()
                    self.snapshots.broadcast(bg_db, "ai_verdict_clear")

        self.runtime.timers.schedule(TimerKey.AI_VERDICT_CLEAR, _clear_verdict())

    def schedule_auto_close_clue(
        self, expected_seq: int, expected_key: str, delay_s: float
    ) -> None:
        async def _auto_close() -> None:
            try:
                await asyncio.sleep(delay_s)
            except asyncio.CancelledError:
                return
            transition_seq: int | None = None
            async with self.runtime.state_lock:
                with self.runtime.open_session() as bg_db:
                    bg_sess = ensure_session(bg_db)
                    if bg_sess.round_seq != expected_seq or not bg_sess.ai_host_enabled:
                        return
                    if self.snapshots.is_ai_mic_paused(bg_db, bg_sess):
                        return
                    bg_clue = load_active_clue(bg_sess)
                    if bg_clue is None or bg_clue.key != expected_key or not bg_clue.answerRevealed:
                        return
                    entered_transition, transition_seq = self.game.close_clue_in_session(
                        bg_db, bg_sess, mark_played=True
                    )
                    bg_db.commit()
                    if (
                        entered_transition
                        and transition_seq is not None
                        and not self.snapshots.is_ai_mic_paused(bg_db, bg_sess)
                    ):
                        self.runtime.timers.set_transition_deadline(
                            transition_seq, self.runtime.settings.ai_round_transition_delay_s
                        )
                    else:
                        transition_seq = None
                    self.snapshots.broadcast(
                        bg_db, "close_clue", {"markPlayed": True, "aiAutoClose": True}
                    )
            if transition_seq is not None:
                self.schedule_round_transition(
                    transition_seq, self.runtime.settings.ai_round_transition_delay_s
                )

        self.runtime.timers.schedule(TimerKey.AI_AUTO_CLOSE, _auto_close())

    def schedule_round_transition(self, expected_seq: int, delay_s: float) -> None:
        if self.runtime.timers.get_transition_deadline(expected_seq) is None:
            self.runtime.timers.set_transition_deadline(expected_seq, delay_s)

        async def _auto_next_round() -> None:
            try:
                await asyncio.sleep(delay_s)
            except asyncio.CancelledError:
                return
            async with self.runtime.state_lock:
                with self.runtime.open_session() as bg_db:
                    bg_sess = ensure_session(bg_db)
                    if (
                        bg_sess.round_seq != expected_seq
                        or bg_sess.view != "round_transition"
                        or not bg_sess.ai_host_enabled
                    ):
                        return
                    if self.snapshots.is_ai_mic_paused(bg_db, bg_sess):
                        self.runtime.timers.pop_transition_deadline(expected_seq)
                        self.snapshots.broadcast(bg_db, "mic_paused")
                        return
                    self.runtime.timers.pop_transition_deadline(expected_seq)
                    self.game.advance_to_next_round(bg_db, bg_sess)
                    bg_db.commit()
                    self.snapshots.broadcast(bg_db, "next_round", {"aiAutoTransition": True})

        self.runtime.timers.schedule(
            TimerKey.AI_TRANSITION, _auto_next_round(), preserve_deadline=True
        )

    def schedule_final_clue_transition(self, expected_seq: int, delay_s: float) -> None:
        if self.runtime.timers.get_transition_deadline(expected_seq) is None:
            self.runtime.timers.set_transition_deadline(expected_seq, delay_s)

        async def _auto_final_clue() -> None:
            try:
                await asyncio.sleep(delay_s)
            except asyncio.CancelledError:
                return
            final_reading_args: tuple[int, float] | None = None
            async with self.runtime.state_lock:
                with self.runtime.open_session() as bg_db:
                    bg_sess = ensure_session(bg_db)
                    if (
                        bg_sess.round_seq != expected_seq
                        or bg_sess.view != "final"
                        or bg_sess.final_step != "category"
                        or not bg_sess.ai_host_enabled
                    ):
                        return
                    if self.snapshots.is_ai_mic_paused(bg_db, bg_sess):
                        self.runtime.timers.pop_transition_deadline(expected_seq)
                        self.snapshots.broadcast(bg_db, "mic_paused")
                        return
                    players = list(bg_db.exec(select(Player)).all())
                    wagers = load_final_wagers(bg_sess)
                    if not players or not all(p.id in wagers for p in players):
                        self.runtime.timers.pop_transition_deadline(expected_seq)
                        return
                    _, game_data = load_active_deck(bg_db, bg_sess)
                    fj = game_data.get("finalJeopardy") if game_data is not None else None
                    fj_clue_text = fj.get("clue", "").strip() if fj is not None else ""
                    prepared_tts = (
                        load_prepared_clue_tts(
                            bg_sess.game_id,
                            "final",
                            fj_clue_text,
                            cache_dir=self.runtime.settings.tts_cache_dir,
                        )
                        if fj_clue_text
                        else None
                    )
                    snap_before = self.events.capture_snapshot(bg_db, bg_sess)
                    self.runtime.timers.pop_transition_deadline(expected_seq)
                    bg_sess.final_step = "clue"
                    bg_sess.round_seq += 1
                    recompute_phase(bg_sess)
                    bg_sess.updated_at = utcnow()
                    bg_db.add(bg_sess)
                    self.events.record_event(
                        bg_db,
                        event_type="final_step",
                        summary="Showed Final Jeopardy clue",
                        snapshot_before_json=snap_before,
                    )
                    now_ms = int(time.time() * 1000)
                    ai_st = self.runtime.ai_state
                    ai_st.final_state = AiHostState(status="reading")
                    ai_st.final_word_reveal_start_at_ms = now_ms + 150
                    ai_st.final_word_timings = (
                        prepared_tts.word_timings if prepared_tts is not None else None
                    )
                    ai_st.final_tts_duration_ms = (
                        prepared_tts.duration_ms if prepared_tts is not None else None
                    )
                    reading_delay_s = ai_reading_delay_seconds(
                        ai_st.final_word_reveal_start_at_ms,
                        now_ms,
                        ai_st.final_tts_duration_ms,
                        fj_clue_text,
                        clamp_word_reveal_ms(bg_sess.word_reveal_ms),
                    )
                    bg_db.commit()
                    final_reading_args = (bg_sess.round_seq, reading_delay_s)
                    self.snapshots.broadcast(
                        bg_db,
                        "view",
                        {"view": "final", "finalStep": "clue", "aiAutoTransition": True},
                    )
            if final_reading_args is not None:
                self.schedule_final_reading_timeout(*final_reading_args)

        self.runtime.timers.schedule(
            TimerKey.AI_TRANSITION, _auto_final_clue(), preserve_deadline=True
        )

    def schedule_final_results_transition(self, expected_seq: int, delay_s: float) -> None:
        if self.runtime.timers.get_transition_deadline(expected_seq) is None:
            self.runtime.timers.set_transition_deadline(expected_seq, delay_s)

        async def _auto_game_over() -> None:
            try:
                await asyncio.sleep(delay_s)
            except asyncio.CancelledError:
                return
            async with self.runtime.state_lock:
                with self.runtime.open_session() as bg_db:
                    bg_sess = ensure_session(bg_db)
                    if (
                        bg_sess.round_seq != expected_seq
                        or bg_sess.view != "final"
                        or bg_sess.final_step != "answer"
                        or not bg_sess.ai_host_enabled
                    ):
                        return
                    if self.snapshots.is_ai_mic_paused(bg_db, bg_sess):
                        self.runtime.timers.pop_transition_deadline(expected_seq)
                        self.snapshots.broadcast(bg_db, "mic_paused")
                        return
                    snap_before = self.events.capture_snapshot(bg_db, bg_sess)
                    self.runtime.timers.pop_transition_deadline(expected_seq)
                    bg_sess.view = "game_over"
                    bg_sess.round_seq += 1
                    recompute_phase(bg_sess)
                    bg_sess.updated_at = utcnow()
                    bg_db.add(bg_sess)
                    self.events.record_event(
                        bg_db,
                        event_type="next_round",
                        summary="Showed Final Results",
                        snapshot_before_json=snap_before,
                    )
                    self.runtime.ai_state.final_state = None
                    bg_db.commit()
                    self.snapshots.broadcast(
                        bg_db, "view", {"view": "game_over", "aiAutoTransition": True}
                    )

        self.runtime.timers.schedule(
            TimerKey.AI_TRANSITION, _auto_game_over(), preserve_deadline=True
        )

    def schedule_answer_timeout(
        self,
        expected_seq: int,
        player_id: str,
        expected_ends_at_ms: int,
        delay_s: float,
    ) -> None:
        async def _timeout_miss() -> None:
            try:
                await asyncio.sleep(delay_s)
            except asyncio.CancelledError:
                return
            captured_text: str | None = None
            next_timeout_args: tuple[int, str, int, float] | None = None
            auto_close_args: tuple[int, str, float] | None = None
            verdict_clear_args: tuple[int, str, str] | None = None
            no_buzz_args: tuple[int, str, int, float] | None = None
            async with self.runtime.state_lock:
                with self.runtime.open_session() as bg_db:
                    bg_sess = ensure_session(bg_db)
                    if bg_sess.round_seq != expected_seq or not bg_sess.ai_host_enabled:
                        return
                    if self.snapshots.is_ai_mic_paused(bg_db, bg_sess):
                        return
                    bg_clue = load_active_clue(bg_sess)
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
                    live = self.runtime.ai_state.live_transcript
                    if (
                        live is not None
                        and live[0] == expected_seq
                        and live[1] == player_id
                        and live[2].strip()
                    ):
                        captured_text = live[2].strip()
                    else:
                        retry_key = (expected_seq, bg_clue.key, player_id)
                        if retry_key not in self.runtime.ai_state.unintelligible_retried:
                            self.runtime.ai_state.unintelligible_retried.add(retry_key)
                            win_s = clamp_ai_answer_window_seconds(bg_sess.ai_answer_window_seconds)
                            new_ends_at_ms = int(time.time() * 1000) + win_s * 1000
                            bg_clue.aiState = bg_clue.aiState.model_copy(
                                update={
                                    "status": "listening",
                                    "answerWindowEndsAtMs": new_ends_at_ms,
                                    "transcript": None,
                                    "error": "Didn't hear an answer — one more try!",
                                }
                            )
                            self.runtime.ai_state.live_transcript = None
                            save_active_clue(bg_sess, bg_clue)
                            bg_sess.updated_at = utcnow()
                            bg_db.add(bg_sess)
                            bg_db.commit()
                            logger.info(
                                "Silent answer timeout — granting 1 extra try (seq=%d, key=%s, player=%s)",
                                expected_seq,
                                bg_clue.key,
                                player_id,
                            )
                            self.snapshots.broadcast(
                                bg_db,
                                "ai_retry",
                                {"playerId": player_id, "reason": "timeout"},
                            )
                            next_timeout_args = (
                                expected_seq,
                                player_id,
                                new_ends_at_ms,
                                float(win_s) + 1.5,
                            )
                        else:
                            delta, next_buzz, next_ends_at_ms = self.game.apply_clue_verdict(
                                bg_db,
                                bg_sess,
                                bg_clue,
                                player,
                                correct=False,
                                auto_advance_ai=True,
                                ai_transcript="",
                                ai_verdict="incorrect",
                                ai_confidence=1.0,
                                ai_reason="Time's up — no answer heard.",
                            )
                            if (
                                next_buzz is None
                                and not bg_clue.isDailyDouble
                                and not bg_clue.answerRevealed
                                and bg_sess.armed
                                and not has_pending_buzzers(bg_db)
                            ):
                                nb_ends = self.arm_no_buzz_deadline(bg_clue)
                                save_active_clue(bg_sess, bg_clue)
                                bg_db.add(bg_sess)
                                no_buzz_args = (
                                    bg_sess.round_seq,
                                    bg_clue.key,
                                    nb_ends,
                                    self.runtime.settings.ai_no_buzz_timeout_s,
                                )
                            bg_db.commit()
                            if next_buzz is not None and next_ends_at_ms is not None:
                                win_s = clamp_ai_answer_window_seconds(bg_sess.ai_answer_window_seconds)
                                next_timeout_args = (
                                    bg_sess.round_seq,
                                    next_buzz.player_id,
                                    next_ends_at_ms,
                                    win_s + 1.5,
                                )
                            elif bg_clue.answerRevealed:
                                auto_close_args = (
                                    bg_sess.round_seq,
                                    bg_clue.key,
                                    self.runtime.settings.ai_auto_close_delay_s,
                                )
                            elif not bg_clue.isDailyDouble and not bg_clue.answerRevealed:
                                verdict_clear_args = (bg_sess.round_seq, bg_clue.key, player.id)
                            self.snapshots.broadcast(
                                bg_db,
                                "judge",
                                {
                                    "playerId": player.id,
                                    "correct": False,
                                    "delta": delta,
                                    "aiTimeout": True,
                                },
                            )
            if captured_text is not None:
                logger.info(
                    "Answer window timed out with live transcript captured — judging live transcript (seq=%d, player=%s, transcript=%r)",
                    expected_seq,
                    player_id,
                    captured_text,
                )
                await self.handle_voice_answer(player_id, b"", "", captured_text)
                return
            if next_timeout_args is not None:
                self.schedule_answer_timeout(*next_timeout_args)
            elif auto_close_args is not None:
                self.schedule_auto_close_clue(*auto_close_args)
            else:
                if verdict_clear_args is not None:
                    self.schedule_verdict_clear(*verdict_clear_args)
                if no_buzz_args is not None:
                    self.schedule_no_buzz_timeout(*no_buzz_args)

        self.runtime.timers.schedule(TimerKey.AI_ANSWER_WINDOW, _timeout_miss())

    def schedule_post_open_clue_tasks(
        self,
        current_seq: int,
        is_dd: bool,
        ai_reading_timeout_s: float,
        auto_arm_delay_s: float,
    ) -> None:
        if is_dd:
            async def _finish_dd_intro() -> None:
                try:
                    await asyncio.sleep(self.runtime.settings.dd_intro_delay_s)
                except asyncio.CancelledError:
                    return
                async with self.runtime.state_lock:
                    with self.runtime.open_session() as bg_db:
                        bg_sess = ensure_session(bg_db)
                        if bg_sess.round_seq != current_seq:
                            return
                        bg_clue = load_active_clue(bg_sess)
                        if bg_clue is not None and bg_clue.isDailyDouble and bg_clue.ddIntroPlaying:
                            bg_clue.ddIntroPlaying = False
                            save_active_clue(bg_sess, bg_clue)
                            bg_db.add(bg_sess)
                            bg_db.commit()
                            self.snapshots.broadcast(bg_db, "dd_intro_done")

            self.runtime.timers.schedule(TimerKey.DD_INTRO, _finish_dd_intro())
        elif ai_reading_timeout_s > 0:
            self.schedule_reading_timeout(current_seq, ai_reading_timeout_s)
        elif auto_arm_delay_s > 0:
            async def _auto_arm_buzzers() -> None:
                try:
                    await asyncio.sleep(auto_arm_delay_s)
                except asyncio.CancelledError:
                    return
                async with self.runtime.state_lock:
                    with self.runtime.open_session() as bg_db:
                        bg_sess = ensure_session(bg_db)
                        if bg_sess.round_seq != current_seq:
                            return
                        bg_clue = load_active_clue(bg_sess)
                        if (
                            bg_clue is None
                            or bg_clue.isDailyDouble
                            or bg_clue.answerRevealed
                            or bg_clue.buzzUnlockAtMs is None
                        ):
                            return
                        bg_sess.armed = True
                        bg_clue.buzzUnlockAtMs = None
                        save_active_clue(bg_sess, bg_clue)
                        bg_sess.updated_at = utcnow()
                        bg_db.add(bg_sess)
                        bg_db.commit()
                        logger.info(
                            "Buzzer auto-armed (seq=%d, key=%s)",
                            bg_sess.round_seq,
                            bg_clue.key,
                        )
                        self.snapshots.broadcast(bg_db, "buzzer_lock", {"armed": True})

            self.runtime.timers.schedule(TimerKey.AUTO_ARM, _auto_arm_buzzers())

    def sync_transition_for_mic_pause(
        self,
        db: Session,
        sess: GameSession,
        *,
        was_paused: bool,
        is_paused: bool,
    ) -> ResumeTaskSpec | None:
        """Pause or prepare to resume auto-transition and active-clue AI timers when aiMicPaused changes."""
        timers = self.runtime.timers
        ai_st = self.runtime.ai_state
        settings = self.runtime.settings
        if is_paused:
            if sess.view in ("round_transition", "final"):
                timers.cancel(TimerKey.AI_TRANSITION)
            return None
        if was_paused and not is_paused and sess.ai_host_enabled:
            if (
                sess.view == "round_transition"
                and timers.get_transition_deadline(sess.round_seq) is None
            ):
                timers.set_transition_deadline(sess.round_seq, settings.ai_round_transition_delay_s)
                return partial(
                    self.schedule_round_transition,
                    sess.round_seq,
                    settings.ai_round_transition_delay_s,
                )
            if sess.view == "final" and sess.final_step == "category":
                players = list(db.exec(select(Player)).all())
                wagers = load_final_wagers(sess)
                if (
                    players
                    and all(p.id in wagers for p in players)
                    and timers.get_transition_deadline(sess.round_seq) is None
                ):
                    timers.set_transition_deadline(sess.round_seq, settings.ai_final_clue_delay_s)
                    return partial(
                        self.schedule_final_clue_transition,
                        sess.round_seq,
                        settings.ai_final_clue_delay_s,
                    )
            if sess.view == "final" and sess.final_step == "clue":
                if (
                    ai_st.final_state is not None
                    and ai_st.final_state.status == "reading"
                    and not timers.is_running(TimerKey.AI_READING)
                ):
                    now_ms = int(time.time() * 1000)
                    ai_st.final_word_reveal_start_at_ms = now_ms + 150
                    _, game_data = load_active_deck(db, sess)
                    fj = game_data.get("finalJeopardy") if game_data is not None else None
                    fj_clue = fj.get("clue", "") if fj is not None else ""
                    delay_s = ai_reading_delay_seconds(
                        ai_st.final_word_reveal_start_at_ms,
                        now_ms,
                        ai_st.final_tts_duration_ms,
                        fj_clue,
                        clamp_word_reveal_ms(sess.word_reveal_ms),
                    )
                    return partial(self.schedule_final_reading_timeout, sess.round_seq, delay_s)
            if sess.view == "final" and sess.final_step == "answer":
                if timers.get_transition_deadline(sess.round_seq) is None:
                    timers.set_transition_deadline(sess.round_seq, settings.ai_final_results_delay_s)
                    return partial(
                        self.schedule_final_results_transition,
                        sess.round_seq,
                        settings.ai_final_results_delay_s,
                    )
            if sess.view == "round":
                active_clue = load_active_clue(sess)
                if active_clue is not None:
                    if active_clue.answerRevealed:
                        if not timers.is_running(TimerKey.AI_AUTO_CLOSE):
                            return partial(
                                self.schedule_auto_close_clue,
                                sess.round_seq,
                                active_clue.key,
                                settings.ai_auto_close_delay_s,
                            )
                    elif active_clue.aiState is not None:
                        answering_pid = active_clue.aiState.answeringPlayerId
                        if (
                            active_clue.aiState.status == "reading"
                            and not timers.is_running(TimerKey.AI_READING)
                        ):
                            now_ms = int(time.time() * 1000)
                            active_clue.wordRevealStartAtMs = now_ms + 150
                            save_active_clue(sess, active_clue)
                            sess.updated_at = utcnow()
                            db.add(sess)
                            db.commit()
                            delay_s = ai_reading_delay_seconds(
                                active_clue.wordRevealStartAtMs,
                                now_ms,
                                active_clue.ttsDurationMs,
                                active_clue.clue,
                                clamp_word_reveal_ms(sess.word_reveal_ms),
                                early_lead_ms=0 if active_clue.isDailyDouble else AI_EARLY_BUZZ_LEAD_MS,
                            )
                            return partial(self.schedule_reading_timeout, sess.round_seq, delay_s)
                        if (
                            active_clue.aiState.status == "listening"
                            and not active_clue.isDailyDouble
                            and answering_pid is not None
                            and not timers.is_running(TimerKey.AI_ANSWER_WINDOW)
                        ):
                            win_s = clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                            ends_at_ms = int(time.time() * 1000) + win_s * 1000
                            active_clue.aiState = active_clue.aiState.model_copy(
                                update={"answerWindowEndsAtMs": ends_at_ms}
                            )
                            save_active_clue(sess, active_clue)
                            sess.updated_at = utcnow()
                            db.add(sess)
                            db.commit()
                            return partial(
                                self.schedule_answer_timeout,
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
                            and not timers.is_running(TimerKey.AI_VERDICT_CLEAR)
                        ):
                            ends_at_ms = (
                                self.arm_no_buzz_deadline(active_clue)
                                if (sess.armed and not has_pending_buzzers(db))
                                else None
                            )
                            if ends_at_ms is not None:
                                save_active_clue(sess, active_clue)
                                sess.updated_at = utcnow()
                                db.add(sess)
                                db.commit()

                            def _resume_verdict_and_no_buzz(
                                seq: int = sess.round_seq,
                                key: str = active_clue.key,
                                pid: str = answering_pid,
                                nb_ends: int | None = ends_at_ms,
                            ) -> None:
                                self.schedule_verdict_clear(
                                    seq, key, pid, settings.ai_verdict_clear_delay_s
                                )
                                if nb_ends is not None:
                                    self.schedule_no_buzz_timeout(
                                        seq, key, nb_ends, settings.ai_no_buzz_timeout_s
                                    )

                            return _resume_verdict_and_no_buzz
                        if (
                            sess.armed
                            and not active_clue.isDailyDouble
                            and active_clue.aiState.status == "idle"
                            and not has_pending_buzzers(db)
                            and not timers.is_running(TimerKey.AI_NO_BUZZ)
                        ):
                            ends_at_ms = self.arm_no_buzz_deadline(active_clue)
                            save_active_clue(sess, active_clue)
                            sess.updated_at = utcnow()
                            db.add(sess)
                            db.commit()
                            return partial(
                                self.schedule_no_buzz_timeout,
                                sess.round_seq,
                                active_clue.key,
                                ends_at_ms,
                                settings.ai_no_buzz_timeout_s,
                            )
                    elif (
                        sess.armed
                        and not active_clue.isDailyDouble
                        and not has_pending_buzzers(db)
                        and not timers.is_running(TimerKey.AI_NO_BUZZ)
                    ):
                        ends_at_ms = self.arm_no_buzz_deadline(active_clue)
                        save_active_clue(sess, active_clue)
                        sess.updated_at = utcnow()
                        db.add(sess)
                        db.commit()
                        return partial(
                            self.schedule_no_buzz_timeout,
                            sess.round_seq,
                            active_clue.key,
                            ends_at_ms,
                            settings.ai_no_buzz_timeout_s,
                        )
        return None

    # ---- Voice Pick, Voice Answer, and TTS ----
    async def handle_voice_pick(
        self,
        player_id: str,
        audio_bytes: bytes,
        media_type: str,
        clean_text: str,
    ) -> VoicePickResponse:
        pid = sanitize_str(player_id, 64)
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")

        pick_token = 0
        async with self.runtime.state_lock:
            with self.runtime.open_session() as db:
                sess = ensure_session(db)
                if not sess.ai_host_enabled:
                    return VoicePickResponse(
                        ok=False, status="error", reason="AI Host Mode is not enabled."
                    )
                if self.snapshots.is_ai_mic_paused(db, sess):
                    raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)
                if sess.view != "round" or load_active_clue(sess) is not None:
                    return VoicePickResponse(
                        ok=False, status="error", reason="Cannot pick a clue right now."
                    )
                if sess.active_player_id is not None and pid != sess.active_player_id:
                    return VoicePickResponse(
                        ok=False, status="error", reason="It is not your turn to pick a clue."
                    )
                _, game_data = load_active_deck(db, sess)
                if game_data is None or not (0 <= sess.active_round_idx < len(game_data["rounds"])):
                    return VoicePickResponse(
                        ok=False, status="error", reason="No active round board is loaded."
                    )
                acquired = self.runtime.ai_state.acquire_voice_pick_token()
                if acquired is None:
                    raise HTTPException(status_code=409, detail="A card pick is already in progress.")
                pick_token = acquired

                round_idx = sess.active_round_idx
                rnd = game_data["rounds"][round_idx]
                currency = game_data.get("currency", "$")
                categories = [
                    ai_llm.BoardCategoryOption(
                        catIdx=c_idx,
                        title=cat["title"],
                        clues=[
                            ai_llm.BoardClueOption(clueIdx=q_idx, value=clue["value"])
                            for q_idx, clue in enumerate(cat["clues"])
                        ],
                    )
                    for c_idx, cat in enumerate(rnd["categories"])
                ]
                expected_seq = sess.round_seq
                stt_model = sess.ai_stt_model
                card_pick_model = (
                    sess.ai_card_pick_model
                    if sess.ai_card_pick_model.startswith("google-decisions:")
                    else DEFAULT_CARD_PICK_MODEL
                )
                picker = db.get(Player, pid)
                self.runtime.ai_state.board_state = AiHostState(
                    status="picking",
                    answeringPlayerId=pid,
                    answeringPlayerName=picker.name if picker else None,
                    answeringPlayerAvatar=picker.avatar if picker else None,
                )
                self.snapshots.broadcast(db, "ai_picking", {"playerId": pid})

        transcript = ""
        unintelligible = False
        decision: ai_llm.CardPickDecision | None = None
        err_msg: str | None = None
        try:
            if audio_bytes:
                stt_res = await ai_llm.transcribe_audio(audio_bytes, media_type, model=stt_model)
            else:
                stt_res = ai_llm.TranscriptionResult(
                    transcript=clean_text, intelligible=bool(clean_text)
                )
            transcript = stt_res.transcript.strip()
            if not stt_res.intelligible or not transcript:
                unintelligible = True
            else:
                decision = await ai_llm.pick_board_card(
                    categories=categories,
                    transcript=transcript,
                    currency=currency,
                    model=card_pick_model,
                )
        except Exception as exc:
            logger.exception("Voice pick failed (player=%s, transcript=%r)", pid, transcript)
            err_msg = f"AI card picking failed: {type(exc).__name__}"
        finally:
            self.runtime.ai_state.release_voice_pick_token(pick_token)

        if err_msg is not None:
            async with self.runtime.state_lock:
                with self.runtime.open_session() as e_db:
                    self.snapshots.broadcast(e_db, "ai_error", {"playerId": pid, "error": err_msg})
            return VoicePickResponse(
                ok=False, status="error", transcript=transcript, reason=err_msg
            )

        if unintelligible or decision is None:
            async with self.runtime.state_lock:
                with self.runtime.open_session() as u_db:
                    self.snapshots.broadcast(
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
        async with self.runtime.state_lock:
            with self.runtime.open_session() as db:
                sess = ensure_session(db)
                if self.snapshots.is_ai_mic_paused(db, sess):
                    self.snapshots.broadcast(db, "state")
                    raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)
                if (
                    not sess.ai_host_enabled
                    or sess.view != "round"
                    or load_active_clue(sess) is not None
                    or sess.round_seq != expected_seq
                    or sess.active_round_idx != round_idx
                    or (sess.active_player_id is not None and pid != sess.active_player_id)
                ):
                    self.snapshots.broadcast(db, "state")
                    return VoicePickResponse(
                        ok=False,
                        status="error",
                        transcript=transcript,
                        reason="Board state changed before your pick completed.",
                    )
                _, game_data = load_active_deck(db, sess)
                if game_data is None or not (0 <= round_idx < len(game_data["rounds"])):
                    self.snapshots.broadcast(db, "state")
                    return VoicePickResponse(
                        ok=False,
                        status="error",
                        transcript=transcript,
                        reason="No active round board is loaded.",
                    )

                rnd = game_data["rounds"][round_idx]
                played = load_played_clues(sess)
                currency = game_data.get("currency", "$")
                card_lbl: str | None = None
                if decision.catIdx is not None and decision.clueIdx is not None:
                    if 0 <= decision.catIdx < len(rnd["categories"]) and 0 <= decision.clueIdx < len(
                        rnd["categories"][decision.catIdx]["clues"]
                    ):
                        cat = rnd["categories"][decision.catIdx]
                        clue = cat["clues"][decision.clueIdx]
                        card_lbl = card_label(cat["title"], clue["value"], currency)

                if decision.status == "matched":
                    cat_idx = decision.catIdx
                    clue_idx = decision.clueIdx
                    if (
                        cat_idx is None
                        or clue_idx is None
                        or not (0 <= cat_idx < len(rnd["categories"]))
                        or not (0 <= clue_idx < len(rnd["categories"][cat_idx]["clues"]))
                    ):
                        self.snapshots.broadcast(
                            db,
                            "ai_pick_rejected",
                            {"status": "not_found", "transcript": transcript},
                        )
                        return VoicePickResponse(
                            ok=False,
                            status="not_found",
                            transcript=transcript,
                            reason="I couldn't find that card on the board — please try again.",
                        )

                    key = f"{round_idx}:{cat_idx}:{clue_idx}"
                    if played.get(key):
                        label = card_lbl or f"({cat_idx}, {clue_idx})"
                        self.snapshots.broadcast(
                            db,
                            "ai_pick_rejected",
                            {
                                "status": "already_played",
                                "transcript": transcript,
                                "cardLabel": label,
                            },
                        )
                        return VoicePickResponse(
                            ok=False,
                            status="already_played",
                            transcript=transcript,
                            reason=f"{label} has already been played — please choose another card.",
                            cardLabel=label,
                        )

                    current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s = (
                        self.game.open_clue_in_session(
                            db, sess, game_data, round_idx, cat_idx, clue_idx
                        )
                    )
                    db.commit()
                    post_open_task = (current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s)
                    self.snapshots.broadcast(
                        db,
                        "open_clue",
                        {
                            "key": key,
                            "isDailyDouble": is_dd,
                            "aiVoicePick": True,
                            "transcript": transcript,
                        },
                    )
                    response = VoicePickResponse(
                        ok=True,
                        status="valid",
                        transcript=transcript,
                        reason=decision.reason,
                        cardLabel=card_lbl,
                    )
                else:
                    self.snapshots.broadcast(
                        db,
                        "ai_pick_rejected",
                        {
                            "status": decision.status,
                            "transcript": transcript,
                            "reason": decision.reason,
                        },
                    )
                    response = VoicePickResponse(
                        ok=False,
                        status=decision.status,
                        transcript=transcript,
                        reason=decision.reason,
                        cardLabel=card_lbl,
                    )

        if post_open_task is not None:
            self.schedule_post_open_clue_tasks(*post_open_task)
        return response

    def handle_live_transcript(
        self,
        db: Session,
        player_id: str,
        transcript: str,
    ) -> StateResponse:
        pid = sanitize_str(player_id, 64)
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")
        clean_text = sanitize_str(transcript, 200)

        sess = ensure_session(db)
        if not sess.ai_host_enabled:
            return StateResponse(
                ok=False,
                reason="ai_host_disabled",
                state=self.snapshots.build_single(db, include_secrets=False),
            )
        active_clue = load_active_clue(sess)
        if (
            active_clue is None
            or active_clue.answerRevealed
            or active_clue.aiState is None
            or active_clue.aiState.status not in ("listening", "dd_answering")
        ):
            return StateResponse(
                ok=False,
                reason="not_listening",
                state=self.snapshots.build_single(db, include_secrets=False),
            )
        if active_clue.aiState.answeringPlayerId != pid:
            return StateResponse(
                ok=False,
                reason="not_active_player",
                state=self.snapshots.build_single(db, include_secrets=False),
            )

        current = self.runtime.ai_state.live_transcript
        if not clean_text:
            if current is None or current[0] != sess.round_seq or current[1] != pid:
                return StateResponse(
                    ok=True,
                    state=self.snapshots.build_single(db, include_secrets=False),
                )
            self.runtime.ai_state.live_transcript = None
        else:
            next_entry = (sess.round_seq, pid, clean_text)
            if current == next_entry:
                return StateResponse(
                    ok=True,
                    state=self.snapshots.build_single(db, include_secrets=False),
                )
            self.runtime.ai_state.live_transcript = next_entry

        out_state, _ = self.snapshots.broadcast(
            db,
            "ai_live_transcript",
            {"playerId": pid, "transcript": clean_text},
        )
        return StateResponse(ok=True, state=out_state)

    async def handle_live_audio_chunk(
        self,
        player_id: str,
        audio_bytes: bytes,
        media_type: str,
    ) -> StateResponse:
        pid = sanitize_str(player_id, 64)
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")

        async with self.runtime.state_lock:
            with self.runtime.open_session() as db:
                sess = ensure_session(db)
                if not sess.ai_host_enabled:
                    return StateResponse(
                        ok=False,
                        reason="ai_host_disabled",
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                active_clue = load_active_clue(sess)
                if (
                    active_clue is None
                    or active_clue.answerRevealed
                    or active_clue.aiState is None
                    or active_clue.aiState.status not in ("listening", "dd_answering")
                ):
                    return StateResponse(
                        ok=False,
                        reason="not_listening",
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                if active_clue.aiState.answeringPlayerId != pid:
                    return StateResponse(
                        ok=False,
                        reason="not_active_player",
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                if not audio_bytes:
                    return StateResponse(
                        ok=False,
                        reason="empty_audio",
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                expected_seq = sess.round_seq
                stt_model = (
                    sess.ai_stt_model
                    if sess.ai_stt_model in STT_MODEL_OPTIONS
                    else DEFAULT_STT_MODEL
                )
                category = active_clue.category

        try:
            stt_res = await ai_llm.transcribe_audio(
                audio_bytes,
                media_type,
                model=stt_model,
                category=category,
            )
        except Exception as exc:
            logger.debug(
                "Live audio chunk STT failed (model=%s, player=%s, bytes=%d): %s",
                stt_model,
                pid,
                len(audio_bytes),
                exc,
            )
            async with self.runtime.state_lock:
                with self.runtime.open_session() as db:
                    return StateResponse(
                        ok=False,
                        reason="transcription_failed",
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )

        clean_text = sanitize_str(stt_res.transcript, 200)

        async with self.runtime.state_lock:
            with self.runtime.open_session() as db:
                sess = ensure_session(db)
                active_clue = load_active_clue(sess)
                current_stt_model = (
                    sess.ai_stt_model
                    if sess.ai_stt_model in STT_MODEL_OPTIONS
                    else DEFAULT_STT_MODEL
                )
                if (
                    not sess.ai_host_enabled
                    or current_stt_model != stt_model
                    or sess.round_seq != expected_seq
                    or active_clue is None
                    or active_clue.answerRevealed
                    or active_clue.aiState is None
                    or active_clue.aiState.status not in ("listening", "dd_answering")
                    or active_clue.aiState.answeringPlayerId != pid
                ):
                    return StateResponse(
                        ok=False,
                        reason="superseded",
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                if not clean_text:
                    return StateResponse(
                        ok=True,
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                next_entry = (sess.round_seq, pid, clean_text)
                if self.runtime.ai_state.live_transcript == next_entry:
                    return StateResponse(
                        ok=True,
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                self.runtime.ai_state.live_transcript = next_entry
                out_state, _ = self.snapshots.broadcast(
                    db,
                    "ai_live_transcript",
                    {"playerId": pid, "transcript": clean_text},
                )
                return StateResponse(ok=True, state=out_state)

    async def handle_voice_answer(
        self,
        player_id: str,
        audio_bytes: bytes,
        media_type: str,
        clean_text: str,
    ) -> StateResponse:
        pid = sanitize_str(player_id, 64)
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")

        async with self.runtime.state_lock:
            with self.runtime.open_session() as db:
                sess = ensure_session(db)
                if self.snapshots.is_ai_mic_paused(db, sess):
                    raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

                active_clue = load_active_clue(sess)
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
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                assert active_clue.aiState is not None
                expected_pid = (
                    active_clue.ddPlayerId
                    if is_dd_answering
                    else active_clue.aiState.answeringPlayerId
                )
                if active_clue.aiState.answeringPlayerId != pid or (
                    expected_pid is not None and expected_pid != pid
                ):
                    return StateResponse(
                        ok=False,
                        reason="not_active_player",
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )

                self.runtime.timers.cancel(TimerKey.AI_ANSWER_WINDOW)
                self.runtime.ai_state.live_transcript = None
                player = db.get(Player, pid)
                if player is None:
                    raise HTTPException(status_code=404, detail="Player not found")

                expected_seq = sess.round_seq
                expected_clue_key = active_clue.key
                expected_is_dd = active_clue.isDailyDouble
                clue_text = active_clue.clue
                expected_answer = active_clue.answer or ""
                category = active_clue.category
                stt_model = sess.ai_stt_model
                judge_model = sess.ai_judge_model

                active_clue.aiState = active_clue.aiState.model_copy(
                    update={"status": "judging", "answerWindowEndsAtMs": None, "error": None}
                )
                save_active_clue(sess, active_clue)
                sess.updated_at = utcnow()
                db.add(sess)
                db.commit()
                self.snapshots.broadcast(db, "ai_judging", {"playerId": pid})

        try:
            if audio_bytes:
                stt_res = await ai_llm.transcribe_audio(
                    audio_bytes,
                    media_type,
                    model=stt_model,
                    category=category,
                )
            else:
                stt_res = ai_llm.TranscriptionResult(
                    transcript=clean_text, intelligible=bool(clean_text)
                )

            if stt_res.transcript:
                async with self.runtime.state_lock:
                    with self.runtime.open_session() as t_db:
                        t_sess = ensure_session(t_db)
                        t_clue = load_active_clue(t_sess)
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
                            save_active_clue(t_sess, t_clue)
                            t_sess.updated_at = utcnow()
                            t_db.add(t_sess)
                            t_db.commit()
                            self.snapshots.broadcast(
                                t_db,
                                "ai_transcript",
                                {"playerId": pid, "transcript": stt_res.transcript},
                            )

            if not stt_res.intelligible or not stt_res.transcript.strip():
                retry_key = (expected_seq, expected_clue_key, pid)
                if retry_key not in self.runtime.ai_state.unintelligible_retried:
                    self.runtime.ai_state.unintelligible_retried.add(retry_key)
                    retry_msg = "Didn't catch that — one more try!"
                    retry_timeout_args: tuple[int, str, int, float] | None = None
                    retry_state: GameSnapshot | None = None
                    async with self.runtime.state_lock:
                        with self.runtime.open_session() as r_db:
                            r_sess = ensure_session(r_db)
                            r_clue = load_active_clue(r_sess)
                            if (
                                r_sess.round_seq == expected_seq
                                and r_clue is not None
                                and r_clue.key == expected_clue_key
                                and not r_clue.answerRevealed
                                and r_clue.aiState is not None
                                and r_clue.aiState.status == "judging"
                                and r_clue.aiState.answeringPlayerId == pid
                            ):
                                if r_clue.isDailyDouble:
                                    r_clue.aiState = r_clue.aiState.model_copy(
                                        update={
                                            "status": "dd_answering",
                                            "answerWindowEndsAtMs": None,
                                            "transcript": None,
                                            "error": retry_msg,
                                        }
                                    )
                                elif self.snapshots.is_ai_mic_paused(r_db, r_sess):
                                    r_clue.aiState = r_clue.aiState.model_copy(
                                        update={
                                            "status": "listening",
                                            "answerWindowEndsAtMs": None,
                                            "transcript": None,
                                            "error": retry_msg,
                                        }
                                    )
                                else:
                                    now_retry_ms = int(time.time() * 1000)
                                    win_s = clamp_ai_answer_window_seconds(
                                        r_sess.ai_answer_window_seconds
                                    )
                                    ends_at = now_retry_ms + win_s * 1000
                                    r_clue.aiState = r_clue.aiState.model_copy(
                                        update={
                                            "status": "listening",
                                            "answerWindowEndsAtMs": ends_at,
                                            "transcript": None,
                                            "error": retry_msg,
                                        }
                                    )
                                    retry_timeout_args = (
                                        r_sess.round_seq,
                                        pid,
                                        ends_at,
                                        float(win_s) + 1.5,
                                    )
                                save_active_clue(r_sess, r_clue)
                                r_sess.updated_at = utcnow()
                                self.runtime.ai_state.live_transcript = None
                                r_db.add(r_sess)
                                r_db.commit()
                                logger.info(
                                    "Unintelligible answer — granting 1 extra try (seq=%d, key=%s, player=%s)",
                                    r_sess.round_seq,
                                    r_clue.key,
                                    pid,
                                )
                                retry_state, _ = self.snapshots.broadcast(
                                    r_db, "ai_retry", {"playerId": pid, "reason": "unintelligible"}
                                )
                    if retry_timeout_args is not None:
                        self.schedule_answer_timeout(*retry_timeout_args)
                    if retry_state is not None:
                        return StateResponse(ok=True, state=retry_state)
                decision = ai_llm.JudgeDecision(
                    verdict="incorrect",
                    confidence=1.0,
                    reason="No clear answer was heard.",
                )
            else:
                decision = await ai_llm.judge_answer(
                    clue=clue_text,
                    expected_answer=expected_answer,
                    category=category,
                    transcript=stt_res.transcript,
                    model=judge_model,
                )
        except Exception as exc:
            logger.exception("Voice answer failed (player=%s)", pid)
            err_msg = f"AI timed out or errored ({type(exc).__name__}) — please try again or let the host score."
            err_timeout_args: tuple[int, str, int, float] | None = None
            async with self.runtime.state_lock:
                with self.runtime.open_session() as e_db:
                    e_sess = ensure_session(e_db)
                    e_clue = load_active_clue(e_sess)
                    if (
                        e_sess.round_seq == expected_seq
                        and e_clue is not None
                        and e_clue.aiState is not None
                        and e_clue.aiState.status == "judging"
                        and e_clue.aiState.answeringPlayerId == pid
                    ):
                        if e_clue.isDailyDouble:
                            e_clue.aiState = e_clue.aiState.model_copy(
                                update={
                                    "status": "dd_answering",
                                    "answerWindowEndsAtMs": None,
                                    "error": err_msg,
                                }
                            )
                        elif self.snapshots.is_ai_mic_paused(e_db, e_sess):
                            e_clue.aiState = e_clue.aiState.model_copy(
                                update={
                                    "status": "listening",
                                    "answerWindowEndsAtMs": None,
                                    "error": err_msg,
                                }
                            )
                        else:
                            now_err_ms = int(time.time() * 1000)
                            win_s = clamp_ai_answer_window_seconds(e_sess.ai_answer_window_seconds)
                            ends_at = now_err_ms + win_s * 1000
                            e_clue.aiState = e_clue.aiState.model_copy(
                                update={
                                    "status": "listening",
                                    "answerWindowEndsAtMs": ends_at,
                                    "error": err_msg,
                                }
                            )
                            err_timeout_args = (e_sess.round_seq, pid, ends_at, float(win_s) + 1.5)
                        save_active_clue(e_sess, e_clue)
                        e_sess.updated_at = utcnow()
                        self.runtime.ai_state.live_transcript = None
                        e_db.add(e_sess)
                        e_db.commit()
                        self.snapshots.broadcast(e_db, "ai_error", {"playerId": pid, "error": err_msg})
            if err_timeout_args is not None:
                self.schedule_answer_timeout(*err_timeout_args)
            raise HTTPException(status_code=503, detail=err_msg) from None

        next_timeout_args: tuple[int, str, int, float] | None = None
        auto_close_args: tuple[int, str, float] | None = None
        verdict_clear_args: tuple[int, str, str] | None = None
        no_buzz_args: tuple[int, str, int, float] | None = None
        async with self.runtime.state_lock:
            with self.runtime.open_session() as db:
                sess = ensure_session(db)
                active_clue = load_active_clue(sess)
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
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                player = db.get(Player, pid)
                if player is None:
                    raise HTTPException(status_code=404, detail="Player not found")

                is_correct = decision.verdict == "correct"
                delta, next_buzz, next_ends_at_ms = self.game.apply_clue_verdict(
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
                is_paused = self.snapshots.is_ai_mic_paused(db, sess)
                if is_paused and next_buzz is not None and active_clue.aiState is not None:
                    active_clue.aiState = active_clue.aiState.model_copy(
                        update={"answerWindowEndsAtMs": None}
                    )
                    save_active_clue(sess, active_clue)
                    db.add(sess)
                elif (
                    not is_paused
                    and sess.ai_host_enabled
                    and not is_correct
                    and not active_clue.isDailyDouble
                    and next_buzz is None
                    and not active_clue.answerRevealed
                    and sess.armed
                    and not has_pending_buzzers(db)
                ):
                    nb_ends = self.arm_no_buzz_deadline(active_clue)
                    save_active_clue(sess, active_clue)
                    db.add(sess)
                    no_buzz_args = (
                        sess.round_seq,
                        active_clue.key,
                        nb_ends,
                        self.runtime.settings.ai_no_buzz_timeout_s,
                    )
                db.commit()
                if not is_paused:
                    if next_buzz is not None and next_ends_at_ms is not None:
                        win_s = clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                        next_timeout_args = (
                            sess.round_seq,
                            next_buzz.player_id,
                            next_ends_at_ms,
                            win_s + 1.5,
                        )
                    elif sess.ai_host_enabled and active_clue.answerRevealed:
                        auto_close_args = (
                            sess.round_seq,
                            active_clue.key,
                            self.runtime.settings.ai_auto_close_delay_s,
                        )
                    elif (
                        not is_correct
                        and not active_clue.isDailyDouble
                        and next_buzz is None
                        and not active_clue.answerRevealed
                    ):
                        verdict_clear_args = (sess.round_seq, active_clue.key, player.id)
                out_state, _ = self.snapshots.broadcast(
                    db,
                    "judge",
                    {
                        "playerId": player.id,
                        "correct": is_correct,
                        "delta": delta,
                        "ai": True,
                        "verdict": decision.verdict,
                        "transcript": stt_res.transcript,
                        "reason": decision.reason if is_correct else None,
                    },
                )

        if next_timeout_args is not None:
            self.schedule_answer_timeout(*next_timeout_args)
        elif auto_close_args is not None:
            self.schedule_auto_close_clue(*auto_close_args)
        else:
            if verdict_clear_args is not None:
                self.schedule_verdict_clear(*verdict_clear_args)
            if no_buzz_args is not None:
                self.schedule_no_buzz_timeout(*no_buzz_args)
        return StateResponse(ok=True, state=out_state)

    def get_tts_audio(self, db: Session, clue_text: str | None = None) -> Response:
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if active_clue is not None:
            clue_key = active_clue.key
            authoritative_text = active_clue.clue.strip()
        elif sess.view == "final" and sess.final_step == "clue":
            _, game_data = load_active_deck(db, sess)
            fj = game_data.get("finalJeopardy") if game_data is not None else None
            if fj is None or not fj.get("clue", "").strip():
                raise HTTPException(status_code=400, detail="No active Final Jeopardy clue")
            clue_key = "final"
            authoritative_text = fj["clue"].strip()
        else:
            raise HTTPException(status_code=400, detail="No active clue")
        if clue_text is not None and clue_text.strip() and clue_text.strip() != authoritative_text:
            raise HTTPException(status_code=400, detail="clueText must match the active clue")

        tts = load_prepared_clue_tts(
            sess.game_id,
            clue_key,
            authoritative_text,
            cache_dir=self.runtime.settings.tts_cache_dir,
        )
        if tts is None:
            raise HTTPException(status_code=404, detail="Prepared voice audio not found for this clue")

        return Response(
            content=tts.audio_bytes,
            media_type=tts.media_type,
            headers={
                "X-Audio-Duration-Ms": str(tts.duration_ms),
                "Cache-Control": "no-store",
            },
        )
