"""Core Jeopardy game engine: views, clues, Daily Double, verdicts, players, settings, and reset."""

from __future__ import annotations

import json
import logging
import time
from typing import TYPE_CHECKING

from fastapi import HTTPException
from sqlmodel import Session, col, select

from backend.ai.voice_cache import load_prepared_clue_tts
from backend.config import (
    AI_EARLY_BUZZ_LEAD_MS,
    AI_MIC_PAUSED_MSG,
    DEFAULT_CARD_PICK_MODEL,
    DEFAULT_JUDGE_MODEL,
    DEFAULT_STT_MODEL,
    JUDGE_MODEL_OPTIONS,
    LOCAL_MLX_WHISPER_MODEL,
    STT_MODEL_OPTIONS,
)
from backend.db.codecs import (
    as_display_font,
    as_display_theme,
    as_question_mode,
    clamp_ai_answer_window_seconds,
    clamp_word_reveal_ms,
    load_active_clue,
    load_final_wagers,
    load_played_clues,
    load_undo_stack,
    sanitize_ai_model,
    sanitize_str,
    save_active_clue,
    save_undo_stack,
)
from backend.db.repositories import (
    clear_buzzes,
    ensure_active_player,
    ensure_session,
    has_pending_buzzers,
    load_active_deck,
    promote_next_buzz,
)
from backend.db.tables import BuzzEntry, GameSession, Player, utcnow
from backend.runtime.container import AppRuntime
from backend.runtime.timers import TimerKey
from backend.schemas.api import (
    AddLocalPlayerRequest,
    AiMicOverrideRequest,
    BoardCursorRequest,
    BoardSelectRequest,
    CloseClueRequest,
    DailyDoubleConfirmRequest,
    DailyDoublePlayerRequest,
    JoinRequest,
    JudgeRequest,
    MicStatusRequest,
    OpenClueRequest,
    PlayerWagerRequest,
    SettingsRequest,
    StateResponse,
    TogglePlayedRequest,
    UpdatePlayerRequest,
    ViewRequest,
    WagerResponse,
)
from backend.schemas.common import AiHostState, AiVerdict, BoardCursor, ImagePosition, WordTiming
from backend.schemas.deck import GameData
from backend.schemas.state import ActiveClueState, ClueAttempt, UndoSnapshot
from backend.services.decks import DeckService
from backend.services.events import (
    EventLogService,
    card_label,
    fmt_delta,
    fmt_money,
    recompute_phase,
    round_label,
)
from backend.services.snapshot import SnapshotBuilder

if TYPE_CHECKING:
    from backend.services.ai_orchestrator import AiOrchestratorService

logger = logging.getLogger("jeopardy")


def round_max_tile(game_data: GameData | None, round_idx: int) -> int:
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


def is_round_complete(game_data: GameData, round_idx: int, played: dict[str, bool]) -> bool:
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


def all_players_missed_clue(db: Session, active_clue: ActiveClueState) -> bool:
    """Return True when every registered player has already gotten this clue wrong."""
    all_player_ids = {p.id for p in db.exec(select(Player)).all()}
    if not all_player_ids:
        return False
    missed_ids = {a.playerId for a in active_clue.attempts if not a.correct}
    for b in db.exec(select(BuzzEntry).where(BuzzEntry.status == "wrong")).all():
        missed_ids.add(b.player_id)
    return all_player_ids.issubset(missed_ids)


def tts_playback_rate(word_reveal_ms: int) -> float:
    return max(0.7, min(1.4, round(220.0 / clamp_word_reveal_ms(word_reveal_ms), 2)))


def ai_reading_delay_seconds(
    start_at_ms: int,
    now_ms: int,
    duration_ms: int | None,
    fallback_text: str,
    word_reveal_ms: int,
    *,
    early_lead_ms: int = 0,
    extra_buzz_delay_s: int = 0,
) -> float:
    clamped_extra_ms = max(-10, min(30, extra_buzz_delay_s)) * 1000
    lead_ms = max(0, early_lead_ms) if clamped_extra_ms == 0 else 0
    clamped_reveal_ms = clamp_word_reveal_ms(word_reveal_ms)
    rate = tts_playback_rate(clamped_reveal_ms)
    floor_ms = 200.0 if clamped_extra_ms < 0 else 300.0
    if duration_ms is not None and duration_ms > 0:
        scaled_duration_ms = duration_ms / rate
        effective_duration_ms = max(floor_ms, scaled_duration_ms - lead_ms + clamped_extra_ms)
        min_s = 0.2 if clamped_extra_ms < 0 else 0.1
        return max(min_s, (start_at_ms + effective_duration_ms - now_ms) / 1000.0)
    word_count = max(1, len(fallback_text.split()))
    effective_fallback_ms = max(floor_ms, word_count * clamped_reveal_ms - lead_ms + clamped_extra_ms)
    min_s = 0.2 if clamped_extra_ms < 0 else 0.5
    return max(min_s, (start_at_ms + effective_fallback_ms - now_ms) / 1000.0)


class GameEngineService:
    """Handles core game transitions, Daily Double, player management, and settings."""

    def __init__(
        self,
        runtime: AppRuntime,
        snapshots: SnapshotBuilder,
        events: EventLogService,
        decks: DeckService,
    ) -> None:
        self.runtime = runtime
        self.snapshots = snapshots
        self.events = events
        self.decks = decks
        self.ai: AiOrchestratorService | None = None

    def bind_ai(self, ai: AiOrchestratorService) -> None:
        self.ai = ai

    def _ai(self) -> AiOrchestratorService:
        assert self.ai is not None, "AiOrchestratorService must be bound before use"
        return self.ai

    def open_clue_in_session(
        self,
        db: Session,
        sess: GameSession,
        game_data: GameData,
        round_idx: int,
        cat_idx: int,
        clue_idx: int,
    ) -> tuple[int, bool, float, float]:
        """Open a clue card on the active session, log open_clue event, and return task scheduling info."""
        rnd = game_data["rounds"][round_idx]
        cat = rnd["categories"][cat_idx]
        clue = cat["clues"][clue_idx]

        players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
        ensure_active_player(sess, players)
        snap_before = self.events.capture_snapshot(db, sess)
        currency = game_data.get("currency", "$")

        key = f"{round_idx}:{cat_idx}:{clue_idx}"
        played = load_played_clues(sess)
        was_played = bool(played.get(key))
        is_dd = bool(clue.get("dailyDouble")) and not was_played

        dd_pid = sess.active_player_id or (players[0].id if players else None)
        dd_player = next((p for p in players if p.id == dd_pid), None)
        max_tile = round_max_tile(game_data, round_idx)
        dd_max = max(max_tile, dd_player.score if dd_player else 0)
        img_pos: ImagePosition = "left" if clue.get("imagePosition") == "left" else "right"
        now_ms = int(time.time() * 1000)
        self.runtime.timers.cancel_all()
        self.runtime.ai_state.reset()
        self.runtime.ai_state.board_cursor = BoardCursor(
            roundIdx=round_idx,
            catIdx=cat_idx,
            clueIdx=clue_idx,
        )

        word_reveal_start_at_ms: int | None = None
        clue_word_reveal_ms: int | None = None
        word_timings: list[WordTiming] | None = None
        tts_duration_ms: int | None = None
        ai_state: AiHostState | None = None
        ai_reading_timeout_s = 0.0
        auto_arm_delay_s = 0.0
        unlock_at_ms: int | None = None

        should_arm_immediately = False
        if not is_dd and sess.ai_host_enabled:
            prepared_tts = load_prepared_clue_tts(
                sess.game_id,
                key,
                clue["clue"],
                cache_dir=self.runtime.settings.tts_cache_dir,
            )
            clue_word_reveal_ms = clamp_word_reveal_ms(sess.word_reveal_ms)
            extra_buzz_delay_s = max(-10, min(30, sess.buzz_delay_seconds))
            word_reveal_start_at_ms = now_ms + 950
            ai_state = AiHostState(status="reading")
            word_timings = prepared_tts.word_timings if prepared_tts is not None else None
            tts_duration_ms = prepared_tts.duration_ms if prepared_tts is not None else None
            ai_reading_timeout_s = ai_reading_delay_seconds(
                word_reveal_start_at_ms,
                now_ms,
                tts_duration_ms,
                clue["clue"],
                clue_word_reveal_ms,
                early_lead_ms=AI_EARLY_BUZZ_LEAD_MS,
                extra_buzz_delay_s=extra_buzz_delay_s,
            )
            if extra_buzz_delay_s > 0:
                unlock_at_ms = now_ms + int(round(ai_reading_timeout_s * 1000))
        elif not is_dd:
            prepared_tts = load_prepared_clue_tts(
                sess.game_id,
                key,
                clue["clue"],
                cache_dir=self.runtime.settings.tts_cache_dir,
            )
            clue_word_reveal_ms = clamp_word_reveal_ms(sess.word_reveal_ms)
            delay_s = max(-10, min(30, sess.buzz_delay_seconds))
            if prepared_tts is not None:
                word_reveal_start_at_ms = now_ms + 950
                word_timings = prepared_tts.word_timings
                tts_duration_ms = prepared_tts.duration_ms
                auto_arm_delay_s = ai_reading_delay_seconds(
                    word_reveal_start_at_ms,
                    now_ms,
                    tts_duration_ms,
                    clue["clue"],
                    clue_word_reveal_ms,
                    extra_buzz_delay_s=delay_s,
                )
                unlock_at_ms = now_ms + int(round(auto_arm_delay_s * 1000))
            else:
                word_count = len(clue["clue"].split())
                word_reveal_start_at_ms = now_ms + 620
                reveal_end_ms = word_reveal_start_at_ms + max(0, word_count - 1) * clue_word_reveal_ms
                unlock_at_ms = max(word_reveal_start_at_ms, reveal_end_ms + delay_s * 1000)
                auto_arm_delay_s = max(0.0, (unlock_at_ms - now_ms) / 1000.0)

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
        save_active_clue(sess, active_clue)
        clear_buzzes(db)
        sess.round_seq += 1
        sess.armed = should_arm_immediately
        recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)
        label = card_label(cat["title"], clue["value"], currency)
        self.events.record_event(
            db,
            event_type="open_clue",
            summary=f"Opened {label} (Daily Double)" if is_dd else f"Opened {label}",
            card_label=label,
            snapshot_before_json=snap_before,
        )
        logger.info(
            "Clue opened (seq=%d, key=%s, dd=%s, armed=%s, ai_tts_s=%.2f, auto_arm_s=%.2f)",
            sess.round_seq,
            key,
            is_dd,
            sess.armed,
            ai_reading_timeout_s,
            auto_arm_delay_s,
        )
        return sess.round_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s

    def apply_clue_verdict(
        self,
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
        _, game_data = load_active_deck(db, sess)
        currency = game_data.get("currency", "$") if game_data else "$"
        snap_before = self.events.capture_snapshot(db, sess)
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
            active_clue.noBuzzEndsAtMs = None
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
            safe_wrong_reason = (
                ai_reason if (ai_reason and ai_reason.startswith("Time's up")) else None
            )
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
                        reason=safe_wrong_reason,
                    )
                elif active_clue.aiState is not None:
                    active_clue.aiState = AiHostState(status="idle")
            else:
                buzz = db.exec(select(BuzzEntry).where(BuzzEntry.player_id == player.id)).first()
                if buzz:
                    buzz.status = "wrong"
                    db.add(buzz)
                    db.flush()
                next_buzz = promote_next_buzz(db)
                all_missed = next_buzz is None and all_players_missed_clue(db, active_clue)
                if auto_advance_ai:
                    if next_buzz is not None:
                        win_s = clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                        next_ends_at_ms = int(time.time() * 1000) + win_s * 1000
                        sess.armed = False
                        active_clue.noBuzzEndsAtMs = None
                        active_clue.aiState = AiHostState(
                            status="listening",
                            answeringPlayerId=next_buzz.player_id,
                            answeringPlayerName=next_buzz.name,
                            answeringPlayerAvatar=next_buzz.avatar,
                            answerWindowEndsAtMs=next_ends_at_ms,
                            transcript=ai_transcript,
                            verdict=ai_verdict or "incorrect",
                            confidence=ai_confidence,
                            reason=safe_wrong_reason,
                        )
                    elif all_missed:
                        active_clue.answerRevealed = True
                        active_clue.buzzUnlockAtMs = None
                        active_clue.wordRevealStartAtMs = None
                        active_clue.noBuzzEndsAtMs = None
                        sess.armed = False
                        active_clue.aiState = AiHostState(
                            status="verdict",
                            answeringPlayerId=player.id,
                            answeringPlayerName=player.name,
                            answeringPlayerAvatar=player.avatar,
                            answerWindowEndsAtMs=None,
                            transcript=ai_transcript,
                            verdict=ai_verdict or "incorrect",
                            confidence=ai_confidence,
                            reason=safe_wrong_reason,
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
                            reason=safe_wrong_reason,
                        )
                elif sess.ai_host_enabled and not active_clue.answerRevealed:
                    if next_buzz is not None:
                        win_s = clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                        next_ends_at_ms = int(time.time() * 1000) + win_s * 1000
                        sess.armed = False
                        active_clue.noBuzzEndsAtMs = None
                        active_clue.aiState = AiHostState(
                            status="listening",
                            answeringPlayerId=next_buzz.player_id,
                            answeringPlayerName=next_buzz.name,
                            answeringPlayerAvatar=next_buzz.avatar,
                            answerWindowEndsAtMs=next_ends_at_ms,
                        )
                    elif all_missed:
                        active_clue.answerRevealed = True
                        active_clue.buzzUnlockAtMs = None
                        active_clue.wordRevealStartAtMs = None
                        active_clue.noBuzzEndsAtMs = None
                        sess.armed = False
                        active_clue.aiState = AiHostState(status="idle")
                    else:
                        if not self.snapshots.is_ai_mic_paused(db, sess):
                            sess.armed = True
                        active_clue.aiState = AiHostState(status="idle")
                elif active_clue.aiState is not None:
                    active_clue.aiState = AiHostState(status="idle")

        save_active_clue(sess, active_clue)
        sess.updated_at = utcnow()
        db.add(sess)

        label = card_label(
            active_clue.category,
            wager if active_clue.isDailyDouble else active_clue.value,
            currency,
        )
        if active_clue.isDailyDouble:
            self.events.record_event(
                db,
                event_type="dd_score",
                summary=(
                    f"{player.name} got DD {label} ({fmt_delta(delta, currency)})"
                    if correct
                    else f"{player.name} missed DD {label} ({fmt_delta(delta, currency)})"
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
            self.events.record_event(
                db,
                event_type=ev_type,
                summary=(
                    f"{prefix}{player.name} got {label} ({fmt_delta(delta, currency)})"
                    if correct
                    else f"{prefix}{player.name} missed {label} ({fmt_delta(delta, currency)})"
                ),
                card_label=label,
                player=player,
                score_delta=delta,
                outcome="correct" if correct else "wrong",
                is_clue_result=correct,
                snapshot_before_json=snap_before,
            )

        return delta, next_buzz, next_ends_at_ms

    def close_clue_in_session(
        self,
        db: Session,
        sess: GameSession,
        *,
        mark_played: bool = True,
    ) -> tuple[bool, int | None]:
        """Close the active clue, returning (entered_round_transition, transition_seq)."""
        _, game_data = load_active_deck(db, sess)
        active_clue = load_active_clue(sess)
        entered_transition = False
        transition_seq: int | None = None
        if active_clue is not None:
            currency = game_data.get("currency", "$") if game_data else "$"
            should_record_close = (
                mark_played and (not active_clue.answerRevealed) and (not active_clue.wasPlayed)
            )
            snap_before = self.events.capture_snapshot(db, sess) if should_record_close else ""
            label = card_label(active_clue.category, active_clue.value, currency)

            if mark_played:
                played_before = load_played_clues(sess)
                stack = load_undo_stack(sess)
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
                save_undo_stack(sess, stack)

                played_after = dict(played_before)
                played_after[active_clue.key] = True
                sess.played_clues_json = json.dumps(played_after)
                if game_data is not None and is_round_complete(
                    game_data, active_clue.roundIdx, played_after
                ):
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
                played = load_played_clues(sess)
                played.pop(active_clue.key, None)
                sess.played_clues_json = json.dumps(played)

            save_active_clue(sess, None)
            clear_buzzes(db)
            recompute_phase(sess)
            sess.updated_at = utcnow()
            db.add(sess)
            if should_record_close:
                self.events.record_event(
                    db,
                    event_type="close_clue",
                    summary=f"Marked {label} played",
                    card_label=label,
                    snapshot_before_json=snap_before,
                )
        else:
            save_active_clue(sess, None)
            clear_buzzes(db)
            recompute_phase(sess)
            sess.updated_at = utcnow()
            db.add(sess)
        return entered_transition, transition_seq

    def advance_to_next_round(self, db: Session, sess: GameSession) -> str:
        """Advance from the current round / round_transition / final to the next phase."""
        self.runtime.ai_state.reset(clear_final_results=(sess.view != "final"))
        _, game_data = load_active_deck(db, sess)
        snap_before = self.events.capture_snapshot(db, sess)
        rounds = game_data["rounds"] if game_data is not None else []
        if sess.view == "final":
            sess.view = "game_over"
            summary = "Showed Final Results"
        elif sess.active_round_idx + 1 < len(rounds):
            sess.active_round_idx += 1
            sess.view = "round"
            summary = f"Started {round_label(game_data, sess.active_round_idx)}"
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
        save_active_clue(sess, None)
        clear_buzzes(db)
        recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)
        self.events.record_event(
            db,
            event_type="next_round",
            summary=summary,
            snapshot_before_json=snap_before,
        )
        return summary

    # ---- Route-level operations ----
    def player_join(self, db: Session, body: JoinRequest) -> StateResponse:
        pid = sanitize_str(body.playerId, 64)
        name = sanitize_str(body.name, 24)
        avatar = sanitize_str(body.avatar, 8, "🎅")
        if not pid or not name:
            raise HTTPException(status_code=400, detail="playerId and name are required")

        sess = ensure_session(db)
        was_paused = self.snapshots.is_ai_mic_paused(db, sess)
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
        ensure_active_player(sess, players)
        db.add(sess)
        db.commit()
        is_paused = self.snapshots.is_ai_mic_paused(db, sess)
        spec = self._ai().sync_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        pub_snap, _ = self.snapshots.broadcast(
            db, "join", {"playerId": pid, "name": name, "avatar": avatar}
        )
        if spec is not None:
            spec()
        return StateResponse(ok=True, state=pub_snap)

    def set_player_mic_status(self, db: Session, body: MicStatusRequest) -> StateResponse:
        pid = sanitize_str(body.playerId, 64)
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")

        sess = ensure_session(db)
        if self.runtime.presence.get_mic_status(pid) == (body.micReady, body.micState):
            return StateResponse(
                ok=True, state=self.snapshots.build_single(db, include_secrets=False)
            )
        was_paused = self.snapshots.is_ai_mic_paused(db, sess)
        self.runtime.presence.set_mic_status(pid, body.micReady, body.micState)
        is_paused = self.snapshots.is_ai_mic_paused(db, sess)
        spec = self._ai().sync_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        pub_snap, _ = self.snapshots.broadcast(
            db,
            "mic_status",
            {"playerId": pid, "micReady": body.micReady, "micState": body.micState},
        )
        if spec is not None:
            spec()
        return StateResponse(ok=True, state=pub_snap)

    def host_ai_mic_override(self, db: Session, body: AiMicOverrideRequest) -> StateResponse:
        sess = ensure_session(db)
        was_paused = self.snapshots.is_ai_mic_paused(db, sess)
        self.runtime.ai_state.ignore_missing_mics = body.ignoreMissingMics
        is_paused = self.snapshots.is_ai_mic_paused(db, sess)
        spec = self._ai().sync_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        _, host_snap = self.snapshots.broadcast(
            db, "mic_override", {"ignoreMissingMics": body.ignoreMissingMics}
        )
        if spec is not None:
            spec()
        return StateResponse(ok=True, state=host_snap)

    def player_board_cursor(self, db: Session, body: BoardCursorRequest) -> StateResponse:
        pid = sanitize_str(body.playerId, 64)
        sess = ensure_session(db)
        if not sess.ai_host_enabled:
            raise HTTPException(status_code=400, detail="AI Host Mode is not enabled")
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)
        if sess.view != "round" or load_active_clue(sess) is not None:
            return StateResponse(
                ok=False,
                reason="not_on_board",
                state=self.snapshots.build_single(db, include_secrets=False),
            )
        if sess.active_player_id is not None and pid != sess.active_player_id:
            return StateResponse(
                ok=False,
                reason="not_board_control",
                state=self.snapshots.build_single(db, include_secrets=False),
            )
        _, game_data = load_active_deck(db, sess)
        if game_data is None:
            raise HTTPException(status_code=400, detail="No game loaded")
        rounds = game_data.get("rounds") or []
        if not (0 <= sess.active_round_idx < len(rounds)):
            raise HTTPException(status_code=400, detail="Invalid round")
        cats = rounds[sess.active_round_idx].get("categories") or []
        if not cats:
            raise HTTPException(status_code=400, detail="Round has no categories")
        clamped_cat = max(0, min(body.catIdx, len(cats) - 1))
        clues = cats[clamped_cat].get("clues") or []
        if not clues:
            raise HTTPException(status_code=400, detail="Category has no clues")
        clamped_clue = max(0, min(body.clueIdx, len(clues) - 1))

        self.runtime.ai_state.board_cursor = BoardCursor(
            roundIdx=sess.active_round_idx,
            catIdx=clamped_cat,
            clueIdx=clamped_clue,
        )
        pub_snap, _ = self.snapshots.broadcast(
            db,
            "board_cursor",
            {"roundIdx": sess.active_round_idx, "catIdx": clamped_cat, "clueIdx": clamped_clue},
        )
        return StateResponse(ok=True, state=pub_snap)

    def player_board_select(self, db: Session, body: BoardSelectRequest) -> StateResponse:
        pid = sanitize_str(body.playerId, 64)
        sess = ensure_session(db)
        if not sess.ai_host_enabled:
            raise HTTPException(status_code=400, detail="AI Host Mode is not enabled")
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)
        if sess.view != "round" or load_active_clue(sess) is not None:
            return StateResponse(
                ok=False,
                reason="not_on_board",
                state=self.snapshots.build_single(db, include_secrets=False),
            )
        if sess.active_player_id is not None and pid != sess.active_player_id:
            raise HTTPException(status_code=403, detail="Only the player with board control can pick a card")
        _, game_data = load_active_deck(db, sess)
        if game_data is None:
            raise HTTPException(status_code=400, detail="No game loaded")
        round_idx = sess.active_round_idx
        try:
            _ = game_data["rounds"][round_idx]["categories"][body.catIdx]["clues"][body.clueIdx]
        except (IndexError, KeyError):
            raise HTTPException(status_code=404, detail="Clue not found")

        key = f"{round_idx}:{body.catIdx}:{body.clueIdx}"
        played = load_played_clues(sess)
        if played.get(key):
            raise HTTPException(status_code=409, detail="That card has already been played.")

        current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s = self.open_clue_in_session(
            db, sess, game_data, round_idx, body.catIdx, body.clueIdx
        )
        db.commit()
        pub_snap, _ = self.snapshots.broadcast(
            db, "open_clue", {"key": key, "isDailyDouble": is_dd, "touchPick": True}
        )
        self._ai().schedule_post_open_clue_tasks(
            current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s
        )
        return StateResponse(ok=True, state=pub_snap)

    def player_dd_wager(self, db: Session, body: PlayerWagerRequest) -> WagerResponse:
        pid = sanitize_str(body.playerId, 64)
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if sess.phase != "daily_double_wager" or active_clue is None or not active_clue.isDailyDouble:
            return WagerResponse(
                ok=False,
                reason="not_daily_double",
                state=self.snapshots.build_single(db, include_secrets=False),
            )
        if active_clue.ddPlayerId and pid != active_clue.ddPlayerId:
            return WagerResponse(
                ok=False,
                reason="wrong_player",
                state=self.snapshots.build_single(db, include_secrets=False),
            )

        max_w = max(0, active_clue.ddMaxWager)
        min_w = min(5, max_w)
        clamped = max(min_w, min(body.wager, max_w)) if max_w > 0 else 0
        active_clue.ddWager = clamped
        active_clue.wager = clamped
        active_clue.ddSubmitted = True
        active_clue.ddIntroPlaying = False
        dd_reading_timeout: tuple[int, float] | None = None
        if sess.ai_host_enabled:
            dd_pid = active_clue.ddPlayerId or pid
            dd_player = db.get(Player, dd_pid)
            now_ms = int(time.time() * 1000)
            prepared_tts = load_prepared_clue_tts(
                sess.game_id,
                active_clue.key,
                active_clue.clue,
                cache_dir=self.runtime.settings.tts_cache_dir,
            )
            active_clue.ddPlayerId = dd_pid
            active_clue.ddReady = True
            active_clue.wordRevealStartAtMs = now_ms + 150
            active_clue.wordRevealMs = clamp_word_reveal_ms(sess.word_reveal_ms)
            active_clue.wordTimings = prepared_tts.word_timings if prepared_tts is not None else None
            active_clue.ttsDurationMs = prepared_tts.duration_ms if prepared_tts is not None else None
            delay_s = ai_reading_delay_seconds(
                active_clue.wordRevealStartAtMs,
                now_ms,
                active_clue.ttsDurationMs,
                active_clue.clue,
                active_clue.wordRevealMs,
            )
            active_clue.aiState = AiHostState(
                status="reading",
                answeringPlayerId=dd_pid,
                answeringPlayerName=dd_player.name if dd_player else None,
                answeringPlayerAvatar=dd_player.avatar if dd_player else None,
                answerWindowEndsAtMs=None,
            )
            sess.round_seq += 1
            dd_reading_timeout = (sess.round_seq, delay_s)
        save_active_clue(sess, active_clue)
        recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        pub_snap, _ = self.snapshots.broadcast(db, "dd_wager", {"playerId": pid, "wager": clamped})
        if dd_reading_timeout is not None:
            self._ai().schedule_reading_timeout(*dd_reading_timeout)
        return WagerResponse(ok=True, wager=clamped, state=pub_snap)

    def host_view(self, db: Session, body: ViewRequest) -> StateResponse:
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
            raise HTTPException(status_code=400, detail="Start the game at Round 1.")
        if not is_game_active and body.view == "round":
            if self.runtime.voice_prep.is_preparing(sess.game_id):
                raise HTTPException(
                    status_code=409,
                    detail="Wait for voice preparation to finish before starting the game.",
                )
            self.runtime.voice_prep.cancel_all()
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
            wagers = load_final_wagers(sess)
            missing = [p.name for p in players if p.id not in wagers]
            if missing:
                raise HTTPException(
                    status_code=400,
                    detail=f"All players must lock in their Final Jeopardy wager first (waiting on: {', '.join(missing)}).",
                )

        target_round_idx = max(0, body.roundIdx) if body.roundIdx is not None else prev_round_idx
        if (
            prev_view == "round"
            and body.view == "round"
            and target_round_idx == prev_round_idx
            and load_active_clue(sess) is not None
        ):
            return StateResponse(
                ok=True, state=self.snapshots.build_single(db, include_secrets=True)
            )

        self.runtime.timers.cancel_all()
        self.runtime.ai_state.reset(clear_final_results=(body.view not in ("final", "game_over")))
        snap_before = self.events.capture_snapshot(db, sess)
        _, game_data = load_active_deck(db, sess)

        sess.view = body.view
        if body.roundIdx is not None:
            sess.active_round_idx = max(0, body.roundIdx)
        if body.finalStep is not None:
            sess.final_step = body.finalStep
        if body.view != "round" or (prev_view == "round" and target_round_idx != prev_round_idx):
            save_active_clue(sess, None)
        if prev_view in ("title", "lobby") and sess.view == "round" and sess.ai_host_enabled:
            players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
            ensure_active_player(sess, players)
        sess.round_seq += 1
        clear_buzzes(db)
        recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)

        changed = (
            prev_view != sess.view
            or prev_round_idx != sess.active_round_idx
            or prev_final_step != sess.final_step
        )
        if changed:
            if prev_view in ("title", "lobby") and sess.view == "round":
                self.events.record_event(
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
                    self.events.record_event(
                        db,
                        event_type="final_step",
                        summary=step_labels.get(sess.final_step, "Updated Final Jeopardy"),
                        snapshot_before_json=snap_before,
                    )
                elif prev_view == "game_over":
                    self.events.record_event(
                        db,
                        event_type="view_change",
                        summary="Returned to Final Jeopardy",
                        snapshot_before_json=snap_before,
                    )
                else:
                    self.events.record_event(
                        db,
                        event_type="next_round",
                        summary="Started Final Jeopardy",
                        snapshot_before_json=snap_before,
                    )
            elif sess.view == "round":
                if prev_view == "round_transition" and prev_round_idx == sess.active_round_idx:
                    self.events.record_event(
                        db,
                        event_type="view_change",
                        summary=f"Viewed completed {round_label(game_data, sess.active_round_idx)} board",
                        snapshot_before_json=snap_before,
                    )
                else:
                    self.events.record_event(
                        db,
                        event_type="next_round",
                        summary=f"Started {round_label(game_data, sess.active_round_idx)}",
                        snapshot_before_json=snap_before,
                    )
            elif sess.view == "round_transition":
                self.events.record_event(
                    db,
                    event_type="view_change",
                    summary=f"Opened {round_label(game_data, sess.active_round_idx)} standings",
                    snapshot_before_json=snap_before,
                )
            elif sess.view == "game_over":
                self.events.record_event(
                    db,
                    event_type="next_round",
                    summary="Showed Final Results",
                    snapshot_before_json=snap_before,
                )

        round_transition_seq: int | None = None
        final_reading_args: tuple[int, float] | None = None
        if (
            sess.view == "round_transition"
            and sess.ai_host_enabled
            and not self.snapshots.is_ai_mic_paused(db, sess)
        ):
            round_transition_seq = sess.round_seq
            self.runtime.timers.set_transition_deadline(
                round_transition_seq, self.runtime.settings.ai_round_transition_delay_s
            )
        elif sess.view == "final" and sess.final_step == "clue" and sess.ai_host_enabled:
            fj = game_data.get("finalJeopardy") if game_data is not None else None
            fj_clue_text = fj.get("clue", "").strip() if fj is not None else ""
            prepared_tts = (
                load_prepared_clue_tts(
                    sess.game_id,
                    "final",
                    fj_clue_text,
                    cache_dir=self.runtime.settings.tts_cache_dir,
                )
                if fj_clue_text
                else None
            )
            now_ms = int(time.time() * 1000)
            ai_st = self.runtime.ai_state
            ai_st.final_state = AiHostState(status="reading")
            ai_st.final_word_reveal_start_at_ms = now_ms + 150
            ai_st.final_word_timings = prepared_tts.word_timings if prepared_tts is not None else None
            ai_st.final_tts_duration_ms = prepared_tts.duration_ms if prepared_tts is not None else None
            reading_delay_s = ai_reading_delay_seconds(
                ai_st.final_word_reveal_start_at_ms,
                now_ms,
                ai_st.final_tts_duration_ms,
                fj_clue_text,
                clamp_word_reveal_ms(sess.word_reveal_ms),
            )
            if not self.snapshots.is_ai_mic_paused(db, sess):
                final_reading_args = (sess.round_seq, reading_delay_s)

        db.commit()
        _, host_snap = self.snapshots.broadcast(
            db, "view", {"view": sess.view, "finalStep": sess.final_step}
        )
        if round_transition_seq is not None:
            self._ai().schedule_round_transition(
                round_transition_seq, self.runtime.settings.ai_round_transition_delay_s
            )
        elif final_reading_args is not None:
            self._ai().schedule_final_reading_timeout(*final_reading_args)
        return StateResponse(ok=True, state=host_snap)

    def host_open_clue(self, db: Session, body: OpenClueRequest) -> StateResponse:
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)
        _, game_data = load_active_deck(db, sess)
        if game_data is None:
            raise HTTPException(status_code=400, detail="No game loaded")
        try:
            _ = game_data["rounds"][body.roundIdx]["categories"][body.catIdx]["clues"][body.clueIdx]
        except (IndexError, KeyError):
            raise HTTPException(status_code=404, detail="Clue not found")

        current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s = self.open_clue_in_session(
            db, sess, game_data, body.roundIdx, body.catIdx, body.clueIdx
        )
        key = f"{body.roundIdx}:{body.catIdx}:{body.clueIdx}"
        db.commit()
        _, host_snap = self.snapshots.broadcast(
            db, "open_clue", {"key": key, "isDailyDouble": is_dd}
        )
        self._ai().schedule_post_open_clue_tasks(
            current_seq, is_dd, ai_reading_timeout_s, auto_arm_delay_s
        )
        return StateResponse(ok=True, state=host_snap)

    def host_dd_skip_intro(self, db: Session) -> StateResponse:
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if active_clue is not None and active_clue.isDailyDouble:
            self.runtime.timers.cancel(TimerKey.DD_INTRO)
            active_clue.ddIntroPlaying = False
            save_active_clue(sess, active_clue)
            db.add(sess)
            db.commit()
            _, host_snap = self.snapshots.broadcast(db, "dd_intro_done")
            return StateResponse(ok=True, state=host_snap)
        return StateResponse(ok=True, state=self.snapshots.build_single(db, include_secrets=True))

    def host_dd_player(self, db: Session, body: DailyDoublePlayerRequest) -> StateResponse:
        sess = ensure_session(db)
        _, game_data = load_active_deck(db, sess)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if active_clue is None or not active_clue.isDailyDouble:
            raise HTTPException(status_code=400, detail="No active Daily Double")
        player = db.get(Player, body.playerId)
        if not player:
            raise HTTPException(status_code=404, detail="Player not found")
        max_tile = round_max_tile(game_data, active_clue.roundIdx)
        active_clue.ddPlayerId = player.id
        active_clue.ddMaxWager = max(max_tile, player.score)
        active_clue.ddWager = None
        active_clue.ddSubmitted = False
        save_active_clue(sess, active_clue)
        db.add(sess)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "dd_player_changed")
        return StateResponse(ok=True, state=host_snap)

    def host_dd_confirm(self, db: Session, body: DailyDoubleConfirmRequest) -> StateResponse:
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if active_clue is None or not active_clue.isDailyDouble:
            raise HTTPException(status_code=400, detail="No active Daily Double")
        _, game_data = load_active_deck(db, sess)
        if body.playerId:
            dd_override = db.get(Player, body.playerId)
            if dd_override is None:
                raise HTTPException(status_code=404, detail="Player not found")
            if body.playerId != active_clue.ddPlayerId:
                max_tile = round_max_tile(game_data, active_clue.roundIdx)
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
        dd_reading_timeout: tuple[int, float] | None = None
        prepared_tts = load_prepared_clue_tts(
            sess.game_id,
            active_clue.key,
            active_clue.clue,
            cache_dir=self.runtime.settings.tts_cache_dir,
        )
        if sess.ai_host_enabled:
            dd_pid = active_clue.ddPlayerId
            dd_player = db.get(Player, dd_pid) if dd_pid else None
            now_ms = int(time.time() * 1000)
            active_clue.wordRevealStartAtMs = now_ms + 150
            active_clue.wordRevealMs = clamp_word_reveal_ms(sess.word_reveal_ms)
            active_clue.wordTimings = prepared_tts.word_timings if prepared_tts is not None else None
            active_clue.ttsDurationMs = prepared_tts.duration_ms if prepared_tts is not None else None
            delay_s = ai_reading_delay_seconds(
                active_clue.wordRevealStartAtMs,
                now_ms,
                active_clue.ttsDurationMs,
                active_clue.clue,
                active_clue.wordRevealMs,
            )
            active_clue.aiState = AiHostState(
                status="reading",
                answeringPlayerId=dd_pid,
                answeringPlayerName=dd_player.name if dd_player else None,
                answeringPlayerAvatar=dd_player.avatar if dd_player else None,
                answerWindowEndsAtMs=None,
            )
            sess.round_seq += 1
            dd_reading_timeout = (sess.round_seq, delay_s)
        elif prepared_tts is not None:
            now_ms = int(time.time() * 1000)
            active_clue.wordRevealStartAtMs = now_ms + 150
            active_clue.wordRevealMs = clamp_word_reveal_ms(sess.word_reveal_ms)
            active_clue.wordTimings = prepared_tts.word_timings
            active_clue.ttsDurationMs = prepared_tts.duration_ms
        save_active_clue(sess, active_clue)
        recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "dd_confirmed", {"wager": clamped})
        if dd_reading_timeout is not None:
            self._ai().schedule_reading_timeout(*dd_reading_timeout)
        return StateResponse(ok=True, state=host_snap)

    def host_judge(self, db: Session, body: JudgeRequest) -> StateResponse:
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if active_clue is None:
            raise HTTPException(status_code=400, detail="No active clue")
        player = db.get(Player, body.playerId)
        if not player:
            raise HTTPException(status_code=404, detail="Player not found")

        self.runtime.timers.cancel_ai_tasks()
        active_clue.noBuzzEndsAtMs = None
        delta, next_buzz, next_ends_at_ms = self.apply_clue_verdict(
            db, sess, active_clue, player, correct=body.correct, auto_advance_ai=False
        )
        no_buzz_args: tuple[int, str, int, float] | None = None
        if (
            sess.ai_host_enabled
            and not active_clue.isDailyDouble
            and not active_clue.answerRevealed
            and next_buzz is None
            and sess.armed
            and not has_pending_buzzers(db)
        ):
            nb_ends = self._ai().arm_no_buzz_deadline(active_clue)
            save_active_clue(sess, active_clue)
            db.add(sess)
            no_buzz_args = (
                sess.round_seq,
                active_clue.key,
                nb_ends,
                self.runtime.settings.ai_no_buzz_timeout_s,
            )
        db.commit()

        auto_close_args: tuple[int, str, float] | None = None
        next_timeout_args: tuple[int, str, int, float] | None = None
        if sess.ai_host_enabled and active_clue.answerRevealed:
            auto_close_args = (
                sess.round_seq,
                active_clue.key,
                self.runtime.settings.ai_auto_close_delay_s,
            )
        elif (
            sess.ai_host_enabled
            and not active_clue.isDailyDouble
            and not active_clue.answerRevealed
            and next_buzz is not None
            and next_ends_at_ms is not None
        ):
            win_s = clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
            next_timeout_args = (sess.round_seq, next_buzz.player_id, next_ends_at_ms, win_s + 1.5)

        _, host_snap = self.snapshots.broadcast(
            db, "judge", {"playerId": player.id, "correct": body.correct, "delta": delta}
        )
        if auto_close_args is not None:
            self._ai().schedule_auto_close_clue(*auto_close_args)
        elif next_timeout_args is not None:
            self._ai().schedule_answer_timeout(*next_timeout_args)
        elif no_buzz_args is not None:
            self._ai().schedule_no_buzz_timeout(*no_buzz_args)
        return StateResponse(ok=True, state=host_snap)

    def host_reveal(self, db: Session) -> StateResponse:
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if active_clue is None:
            raise HTTPException(status_code=400, detail="No active clue")
        self.runtime.timers.cancel_ai_tasks()
        _, game_data = load_active_deck(db, sess)
        currency = game_data.get("currency", "$") if game_data else "$"
        snap_before = self.events.capture_snapshot(db, sess)
        already_won = any(a.correct for a in active_clue.attempts)
        label = card_label(active_clue.category, active_clue.value, currency)
        active_clue.answerRevealed = True
        active_clue.buzzUnlockAtMs = None
        active_clue.wordRevealStartAtMs = None
        active_clue.noBuzzEndsAtMs = None
        if active_clue.aiState is not None:
            active_clue.aiState = AiHostState(status="idle")
        sess.armed = False
        save_active_clue(sess, active_clue)
        db.add(sess)
        self.events.record_event(
            db,
            event_type="reveal_answer",
            summary=f"Revealed {label}" if already_won else f"Revealed {label} (no winner)",
            card_label=label,
            outcome="revealed" if already_won else "no_winner",
            is_clue_result=not already_won,
            snapshot_before_json=snap_before,
        )
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "reveal")
        if sess.ai_host_enabled:
            self._ai().schedule_auto_close_clue(
                sess.round_seq, active_clue.key, self.runtime.settings.ai_auto_close_delay_s
            )
        return StateResponse(ok=True, state=host_snap)

    def host_close_clue(self, db: Session, body: CloseClueRequest) -> StateResponse:
        self.runtime.timers.cancel_all()
        sess = ensure_session(db)
        entered_transition, transition_seq = self.close_clue_in_session(
            db, sess, mark_played=body.markPlayed
        )
        db.commit()
        if (
            entered_transition
            and transition_seq is not None
            and not self.snapshots.is_ai_mic_paused(db, sess)
        ):
            self.runtime.timers.set_transition_deadline(
                transition_seq, self.runtime.settings.ai_round_transition_delay_s
            )
        else:
            transition_seq = None
        _, host_snap = self.snapshots.broadcast(db, "close_clue", {"markPlayed": body.markPlayed})
        if transition_seq is not None:
            self._ai().schedule_round_transition(
                transition_seq, self.runtime.settings.ai_round_transition_delay_s
            )
        return StateResponse(ok=True, state=host_snap)

    def host_toggle_played(self, db: Session, body: TogglePlayedRequest) -> StateResponse:
        sess = ensure_session(db)
        _, game_data = load_active_deck(db, sess)
        snap_before = self.events.capture_snapshot(db, sess)
        key = f"{body.roundIdx}:{body.catIdx}:{body.clueIdx}"
        played = load_played_clues(sess)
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
                label = card_label(cat["title"], clue["value"], currency)
            except (IndexError, KeyError):
                label = None
        self.events.record_event(
            db,
            event_type="view_change",
            summary=f"Marked {label or key} {'played' if now_played else 'unplayed'}",
            card_label=label,
            snapshot_before_json=snap_before,
        )
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "toggle_played")
        return StateResponse(ok=True, state=host_snap)

    def host_next_round(self, db: Session) -> StateResponse:
        sess = ensure_session(db)
        if sess.view in ("title", "lobby"):
            raise HTTPException(
                status_code=400, detail="Start the game before advancing to the next phase."
            )
        if sess.view == "game_over":
            raise HTTPException(status_code=400, detail="Already on Final Results.")
        self.runtime.timers.cancel_all()
        self.advance_to_next_round(db, sess)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "next_round")
        return StateResponse(ok=True, state=host_snap)

    def host_add_player(self, db: Session, body: AddLocalPlayerRequest) -> StateResponse:
        name = sanitize_str(body.name, 24)
        avatar = sanitize_str(body.avatar, 8, "🎄")
        if not name:
            raise HTTPException(status_code=400, detail="name is required")
        pid = f"local_{int(time.time() * 1000)}"
        sess = ensure_session(db)
        was_paused = self.snapshots.is_ai_mic_paused(db, sess)
        p = Player(id=pid, name=name, avatar=avatar, score=0, from_phone=False)
        db.add(p)
        db.commit()
        players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
        ensure_active_player(sess, players)
        db.add(sess)
        db.commit()
        is_paused = self.snapshots.is_ai_mic_paused(db, sess)
        spec = self._ai().sync_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        _, host_snap = self.snapshots.broadcast(db, "player_added")
        if spec is not None:
            spec()
        return StateResponse(ok=True, state=host_snap)

    def host_update_player(
        self, db: Session, player_id: str, body: UpdatePlayerRequest
    ) -> StateResponse:
        sess = ensure_session(db)
        p = db.get(Player, player_id)
        if not p:
            raise HTTPException(status_code=404, detail="Player not found")
        _, game_data = load_active_deck(db, sess)
        currency = game_data.get("currency", "$") if game_data else "$"
        snap_before = self.events.capture_snapshot(db, sess)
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
                    f"Set {p.name}'s score to {fmt_money(p.score, currency)} "
                    f"({fmt_delta(actual_delta, currency)})"
                )
            else:
                summary = f"Adjusted {p.name}'s score ({fmt_delta(actual_delta, currency)})"
            self.events.record_event(
                db,
                event_type="score_adjust",
                summary=summary,
                player=p,
                score_delta=actual_delta,
                outcome="adjust",
                snapshot_before_json=snap_before,
            )
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "player_updated")
        return StateResponse(ok=True, state=host_snap)

    def host_delete_player(self, db: Session, player_id: str) -> StateResponse:
        sess = ensure_session(db)
        was_paused = self.snapshots.is_ai_mic_paused(db, sess)
        p = db.get(Player, player_id)
        if p:
            db.delete(p)
        self.runtime.presence.remove_player(player_id)
        if (
            self.runtime.ai_state.board_state is not None
            and self.runtime.ai_state.board_state.answeringPlayerId == player_id
        ):
            self.runtime.ai_state.board_state = None
        buzz = db.exec(select(BuzzEntry).where(BuzzEntry.player_id == player_id)).first()
        promoted_buzz: BuzzEntry | None = None
        if buzz:
            was_active = buzz.status == "active"
            db.delete(buzz)
            db.flush()
            if was_active:
                promoted_buzz = promote_next_buzz(db)
        db.commit()
        players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
        ensure_active_player(sess, players)
        is_paused = self.snapshots.is_ai_mic_paused(db, sess)

        next_timeout_args: tuple[int, str, int, float] | None = None
        auto_close_args: tuple[int, str, float] | None = None
        no_buzz_args: tuple[int, str, int, float] | None = None
        active_clue = load_active_clue(sess)
        if active_clue is not None:
            was_answering = (
                active_clue.aiState is not None
                and active_clue.aiState.answeringPlayerId == player_id
            )
            was_dd_player = active_clue.isDailyDouble and active_clue.ddPlayerId == player_id
            if was_answering or was_dd_player:
                self.runtime.timers.cancel(TimerKey.AI_ANSWER_WINDOW)
                self.runtime.timers.cancel(TimerKey.AI_VERDICT_CLEAR)
                if active_clue.isDailyDouble:
                    _, game_data = load_active_deck(db, sess)
                    new_dd_pid = sess.active_player_id if was_dd_player else active_clue.ddPlayerId
                    new_dd_player = db.get(Player, new_dd_pid) if new_dd_pid else None
                    if was_dd_player:
                        active_clue.ddPlayerId = new_dd_pid
                        if not active_clue.ddReady:
                            max_tile = round_max_tile(game_data, active_clue.roundIdx)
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
                    elif (
                        active_clue.aiState is not None
                        and active_clue.aiState.answeringPlayerId == player_id
                    ):
                        active_clue.aiState = AiHostState(status="idle")
                elif not active_clue.answerRevealed:
                    next_buzz = promoted_buzz or promote_next_buzz(db)
                    if next_buzz is not None:
                        if sess.ai_host_enabled:
                            win_s = clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
                            next_ends_at_ms = (
                                None if is_paused else (int(time.time() * 1000) + win_s * 1000)
                            )
                            sess.armed = False
                            active_clue.noBuzzEndsAtMs = None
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
                    elif all_players_missed_clue(db, active_clue):
                        active_clue.answerRevealed = True
                        active_clue.buzzUnlockAtMs = None
                        active_clue.wordRevealStartAtMs = None
                        active_clue.noBuzzEndsAtMs = None
                        sess.armed = False
                        active_clue.aiState = AiHostState(status="idle")
                        if sess.ai_host_enabled and not is_paused:
                            auto_close_args = (
                                sess.round_seq,
                                active_clue.key,
                                self.runtime.settings.ai_auto_close_delay_s,
                            )
                    else:
                        if sess.ai_host_enabled or active_clue.aiState is not None:
                            active_clue.aiState = AiHostState(status="idle")
                        if not is_paused:
                            sess.armed = True
                            if sess.ai_host_enabled:
                                nb_ends = self._ai().arm_no_buzz_deadline(active_clue)
                                no_buzz_args = (
                                    sess.round_seq,
                                    active_clue.key,
                                    nb_ends,
                                    self.runtime.settings.ai_no_buzz_timeout_s,
                                )
                        else:
                            active_clue.noBuzzEndsAtMs = None
                elif (
                    active_clue.aiState is not None
                    and active_clue.aiState.answeringPlayerId == player_id
                ):
                    active_clue.aiState = AiHostState(status="idle")
                save_active_clue(sess, active_clue)
                sess.updated_at = utcnow()

        final_clue_seq = self._ai().maybe_arm_final_clue_transition(db, sess)
        db.add(sess)
        db.commit()
        handled_clue_timer = (
            next_timeout_args is not None
            or auto_close_args is not None
            or no_buzz_args is not None
        )
        spec = (
            self._ai().sync_transition_for_mic_pause(
                db, sess, was_paused=was_paused, is_paused=is_paused
            )
            if (is_paused or (not handled_clue_timer and final_clue_seq is None))
            else None
        )
        _, host_snap = self.snapshots.broadcast(db, "player_removed")
        if next_timeout_args is not None:
            self._ai().schedule_answer_timeout(*next_timeout_args)
        elif auto_close_args is not None:
            self._ai().schedule_auto_close_clue(*auto_close_args)
        elif no_buzz_args is not None:
            self._ai().schedule_no_buzz_timeout(*no_buzz_args)
        elif final_clue_seq is not None:
            self._ai().schedule_final_clue_transition(
                final_clue_seq, self.runtime.settings.ai_final_clue_delay_s
            )
        elif spec is not None:
            spec()
        return StateResponse(ok=True, state=host_snap)

    def host_settings(self, db: Session, body: SettingsRequest) -> StateResponse:
        sess = ensure_session(db)
        was_paused = self.snapshots.is_ai_mic_paused(db, sess)
        prev_ai_host_enabled = sess.ai_host_enabled
        if body.snowEnabled is not None:
            sess.snow_enabled = body.snowEnabled
        if body.soundEnabled is not None:
            sess.sound_enabled = body.soundEnabled
        if body.displayFont is not None:
            sess.display_font = as_display_font(body.displayFont)
        if body.displayTheme is not None:
            sess.display_theme = as_display_theme(body.displayTheme)
        if body.buzzDelaySeconds is not None:
            sess.buzz_delay_seconds = max(-10, min(30, body.buzzDelaySeconds))
        if body.showBuzzCountdown is not None:
            sess.show_buzz_countdown = body.showBuzzCountdown
        if body.questionMode is not None:
            sess.question_mode = as_question_mode(body.questionMode)
        if body.wordRevealMs is not None:
            sess.word_reveal_ms = clamp_word_reveal_ms(body.wordRevealMs)
        if body.aiHostEnabled is not None:
            if body.aiHostEnabled != sess.ai_host_enabled:
                self.runtime.ai_state.ignore_missing_mics = False
            sess.ai_host_enabled = body.aiHostEnabled
        if body.aiSttModel is not None:
            cleaned_stt = sanitize_ai_model(body.aiSttModel, DEFAULT_STT_MODEL)
            if (
                cleaned_stt == LOCAL_MLX_WHISPER_MODEL
                and not self.runtime.ai_state.is_whisper_ready()
            ):
                raise HTTPException(
                    status_code=400,
                    detail="Local MLX Whisper is not downloaded yet — download it in Settings first.",
                )
            sess.ai_stt_model = (
                cleaned_stt if cleaned_stt in STT_MODEL_OPTIONS else DEFAULT_STT_MODEL
            )
        if body.aiCardPickModel is not None:
            cleaned_pick = sanitize_ai_model(body.aiCardPickModel, DEFAULT_CARD_PICK_MODEL)
            sess.ai_card_pick_model = (
                cleaned_pick
                if cleaned_pick.startswith("google-decisions:")
                else DEFAULT_CARD_PICK_MODEL
            )
        if body.aiJudgeModel is not None:
            cleaned_judge = sanitize_ai_model(body.aiJudgeModel, DEFAULT_JUDGE_MODEL)
            sess.ai_judge_model = (
                cleaned_judge if cleaned_judge in JUDGE_MODEL_OPTIONS else DEFAULT_JUDGE_MODEL
            )
        if body.aiAnswerWindowSeconds is not None:
            sess.ai_answer_window_seconds = clamp_ai_answer_window_seconds(
                body.aiAnswerWindowSeconds
            )

        if prev_ai_host_enabled and not sess.ai_host_enabled:
            self.runtime.timers.cancel_ai_tasks()
            self.runtime.ai_state.reset()
            active_clue = load_active_clue(sess)
            if active_clue is not None:
                was_reading = (
                    active_clue.aiState is not None and active_clue.aiState.status == "reading"
                )
                active_clue.aiState = None
                if not active_clue.isDailyDouble and not active_clue.answerRevealed and was_reading:
                    sess.armed = True
                    active_clue.wordRevealStartAtMs = None
                    active_clue.buzzUnlockAtMs = None
                save_active_clue(sess, active_clue)
            sess.updated_at = utcnow()
        elif not prev_ai_host_enabled and sess.ai_host_enabled:
            self.runtime.timers.cancel(TimerKey.AUTO_ARM)

        db.add(sess)
        db.commit()
        is_paused = self.snapshots.is_ai_mic_paused(db, sess)
        spec = self._ai().sync_transition_for_mic_pause(
            db, sess, was_paused=was_paused, is_paused=is_paused
        )
        _, host_snap = self.snapshots.broadcast(db, "settings")
        if spec is not None:
            spec()
        return StateResponse(ok=True, state=host_snap)

    def host_reset_game(self, db: Session) -> StateResponse:
        sess = ensure_session(db)
        self.decks.reset_session_for_new_game(db, sess)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "reset_game")
        return StateResponse(ok=True, state=host_snap)
