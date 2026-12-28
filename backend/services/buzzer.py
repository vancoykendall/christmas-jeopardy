"""Buzzer race, queue promotion, reset, and lock toggling service."""

from __future__ import annotations

import time
from typing import TYPE_CHECKING

from fastapi import HTTPException
from sqlmodel import Session, col, delete, select

from backend.config import AI_MIC_PAUSED_MSG
from backend.db.codecs import (
    as_buzz_status,
    clamp_ai_answer_window_seconds,
    load_active_clue,
    sanitize_str,
    save_active_clue,
)
from backend.db.repositories import (
    clear_buzzes,
    ensure_active_player,
    ensure_session,
    has_pending_buzzers,
    list_buzzes,
    promote_next_buzz,
)
from backend.db.tables import BuzzEntry, Player, utcnow
from backend.runtime.container import AppRuntime
from backend.runtime.timers import TimerKey
from backend.schemas.api import (
    BuzzRequest,
    BuzzResponse,
    StateResponse,
    ToggleLockRequest,
    ToggleLockResponse,
)
from backend.schemas.common import AiHostState, BuzzStatus
from backend.services.game import all_players_missed_clue
from backend.services.snapshot import SnapshotBuilder

if TYPE_CHECKING:
    from backend.services.ai_orchestrator import AiOrchestratorService


class BuzzerService:
    """Manages player buzzing, queue promotion, buzzer reset, and lock state."""

    def __init__(self, runtime: AppRuntime, snapshots: SnapshotBuilder) -> None:
        self.runtime = runtime
        self.snapshots = snapshots
        self.ai: AiOrchestratorService | None = None

    def bind_ai(self, ai: AiOrchestratorService) -> None:
        self.ai = ai

    def _ai(self) -> AiOrchestratorService:
        assert self.ai is not None, "AiOrchestratorService must be bound before use"
        return self.ai

    def player_buzz(self, db: Session, body: BuzzRequest) -> BuzzResponse:
        pid = sanitize_str(body.playerId, 64)
        name = sanitize_str(body.name, 24, "Player")
        avatar = sanitize_str(body.avatar, 8, "🎅")
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")

        sess = ensure_session(db)
        player = db.get(Player, pid)
        if player is None:
            player = Player(id=pid, name=name, avatar=avatar, score=0, from_phone=True)
            db.add(player)
            db.commit()
            players = list(db.exec(select(Player).order_by(col(Player.joined_at))).all())
            ensure_active_player(sess, players)
            db.add(sess)
            db.commit()

        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        can_join_ai_race = (
            sess.ai_host_enabled
            and sess.phase == "buzzer"
            and active_clue is not None
            and not active_clue.isDailyDouble
            and not active_clue.answerRevealed
            and active_clue.aiState is not None
            and active_clue.aiState.status == "listening"
        )
        if (
            sess.phase != "buzzer"
            or (not sess.armed and not can_join_ai_race)
            or active_clue is None
            or active_clue.isDailyDouble
            or active_clue.answerRevealed
        ):
            return BuzzResponse(
                ok=False,
                reason="locked",
                state=self.snapshots.build_single(db, include_secrets=False),
            )

        buzzes = list_buzzes(db)
        for idx, b in enumerate(buzzes):
            if b.player_id == pid:
                return BuzzResponse(
                    ok=False,
                    reason="already_buzzed",
                    order=idx + 1,
                    status=as_buzz_status(b.status),
                    state=self.snapshots.build_single(db, include_secrets=False),
                )

        now_ms = int(time.time() * 1000)
        wave_buzzes = [b for b in buzzes if b.status in ("active", "waiting")]
        first_ts = wave_buzzes[0].timestamp_ms if wave_buzzes else now_ms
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
        if sess.ai_host_enabled:
            self.runtime.timers.cancel(TimerKey.AI_NO_BUZZ)
            if active_clue.noBuzzEndsAtMs is not None:
                active_clue.noBuzzEndsAtMs = None
                save_active_clue(sess, active_clue)
                db.add(sess)
        if sess.ai_host_enabled and status == "active":
            self.runtime.timers.cancel(TimerKey.AI_VERDICT_CLEAR)
            sess.armed = False
            active_clue.noBuzzEndsAtMs = None
            win_s = clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
            ends_at_ms = now_ms + win_s * 1000
            active_clue.aiState = AiHostState(
                status="listening",
                answeringPlayerId=player.id,
                answeringPlayerName=player.name,
                answeringPlayerAvatar=player.avatar,
                answerWindowEndsAtMs=ends_at_ms,
            )
            save_active_clue(sess, active_clue)
            sess.updated_at = utcnow()
            db.add(sess)
            ai_timeout_args = (sess.round_seq, player.id, ends_at_ms, win_s + 1.5)
        db.commit()
        if ai_timeout_args is not None:
            self._ai().schedule_answer_timeout(*ai_timeout_args)
        order = len(buzzes) + 1
        pub_snap, _ = self.snapshots.broadcast(
            db,
            "buzz",
            {
                "playerId": pid,
                "name": player.name,
                "avatar": player.avatar,
                "order": order,
                "status": status,
            },
        )
        return BuzzResponse(ok=True, order=order, status=status, state=pub_snap)

    def host_buzzer_next(self, db: Session) -> StateResponse:
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if active_clue is not None and active_clue.isDailyDouble:
            return StateResponse(
                ok=True, state=self.snapshots.build_single(db, include_secrets=True)
            )

        self.runtime.timers.cancel(TimerKey.AI_NO_BUZZ)
        self.runtime.timers.cancel(TimerKey.AI_ANSWER_WINDOW)
        self.runtime.timers.cancel(TimerKey.AI_VERDICT_CLEAR)

        buzzes = list_buzzes(db)
        for b in buzzes:
            if b.status == "active":
                b.status = "wrong"
                db.add(b)
                break
        db.flush()
        next_buzz = promote_next_buzz(db)

        next_timeout_args: tuple[int, str, int, float] | None = None
        auto_close_args: tuple[int, str, float] | None = None
        no_buzz_args: tuple[int, str, int, float] | None = None
        if active_clue is not None and not active_clue.answerRevealed:
            if sess.ai_host_enabled:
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
                    next_timeout_args = (
                        sess.round_seq,
                        next_buzz.player_id,
                        next_ends_at_ms,
                        win_s + 1.5,
                    )
                elif all_players_missed_clue(db, active_clue):
                    active_clue.answerRevealed = True
                    active_clue.buzzUnlockAtMs = None
                    active_clue.wordRevealStartAtMs = None
                    active_clue.noBuzzEndsAtMs = None
                    sess.armed = False
                    active_clue.aiState = AiHostState(status="idle")
                    auto_close_args = (
                        sess.round_seq,
                        active_clue.key,
                        self.runtime.settings.ai_auto_close_delay_s,
                    )
                else:
                    sess.armed = True
                    nb_ends = self._ai().arm_no_buzz_deadline(active_clue)
                    active_clue.aiState = AiHostState(status="idle")
                    no_buzz_args = (
                        sess.round_seq,
                        active_clue.key,
                        nb_ends,
                        self.runtime.settings.ai_no_buzz_timeout_s,
                    )
                save_active_clue(sess, active_clue)
                sess.updated_at = utcnow()
                db.add(sess)
            elif active_clue.aiState is not None:
                active_clue.aiState = AiHostState(status="idle")
                save_active_clue(sess, active_clue)
                db.add(sess)
        elif active_clue is not None and active_clue.aiState is not None:
            active_clue.aiState = AiHostState(status="idle")
            save_active_clue(sess, active_clue)
            db.add(sess)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "buzzer_next")
        if next_timeout_args is not None:
            self._ai().schedule_answer_timeout(*next_timeout_args)
        elif auto_close_args is not None:
            self._ai().schedule_auto_close_clue(*auto_close_args)
        elif no_buzz_args is not None:
            self._ai().schedule_no_buzz_timeout(*no_buzz_args)
        return StateResponse(ok=True, state=host_snap)

    def host_buzzer_reset(
        self, db: Session, body: ToggleLockRequest | None = None
    ) -> StateResponse:
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if active_clue is not None and active_clue.isDailyDouble:
            return StateResponse(
                ok=True, state=self.snapshots.build_single(db, include_secrets=True)
            )

        self.runtime.timers.cancel_ai_tasks()
        self.runtime.timers.cancel(TimerKey.AUTO_ARM)
        clear_buzzes(db)
        new_armed = body.armed if (body is not None and body.armed is not None) else True
        sess.round_seq += 1
        sess.armed = new_armed
        no_buzz_args: tuple[int, str, int, float] | None = None
        if active_clue is not None:
            changed_clue = False
            if active_clue.buzzUnlockAtMs is not None:
                active_clue.buzzUnlockAtMs = None
                changed_clue = True
            if active_clue.wordRevealStartAtMs is not None:
                active_clue.wordRevealStartAtMs = None
                changed_clue = True
            if active_clue.aiState is not None and active_clue.aiState.status != "idle":
                active_clue.aiState = AiHostState(status="idle")
                changed_clue = True
            if sess.ai_host_enabled and new_armed and not active_clue.answerRevealed:
                nb_ends = self._ai().arm_no_buzz_deadline(active_clue)
                no_buzz_args = (
                    sess.round_seq,
                    active_clue.key,
                    nb_ends,
                    self.runtime.settings.ai_no_buzz_timeout_s,
                )
                changed_clue = True
            elif active_clue.noBuzzEndsAtMs is not None:
                active_clue.noBuzzEndsAtMs = None
                changed_clue = True
            if changed_clue:
                save_active_clue(sess, active_clue)
        db.add(sess)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "buzzer_reset")
        if no_buzz_args is not None:
            self._ai().schedule_no_buzz_timeout(*no_buzz_args)
        return StateResponse(ok=True, state=host_snap)

    def host_buzzer_toggle_lock(
        self, db: Session, body: ToggleLockRequest | None = None
    ) -> ToggleLockResponse:
        sess = ensure_session(db)
        if self.snapshots.is_ai_mic_paused(db, sess):
            raise HTTPException(status_code=409, detail=AI_MIC_PAUSED_MSG)

        active_clue = load_active_clue(sess)
        if active_clue is not None and active_clue.isDailyDouble:
            return ToggleLockResponse(
                ok=True,
                armed=sess.armed,
                state=self.snapshots.build_single(db, include_secrets=True),
            )

        self.runtime.timers.cancel_ai_tasks()
        self.runtime.timers.cancel(TimerKey.AUTO_ARM)
        new_armed = (
            body.armed if (body is not None and body.armed is not None) else (not sess.armed)
        )
        sess.armed = new_armed
        no_buzz_args: tuple[int, str, int, float] | None = None
        if active_clue is not None:
            changed_clue = False
            if active_clue.buzzUnlockAtMs is not None:
                active_clue.buzzUnlockAtMs = None
                changed_clue = True
            if active_clue.wordRevealStartAtMs is not None:
                active_clue.wordRevealStartAtMs = None
                changed_clue = True
            if (
                new_armed
                and active_clue.aiState is not None
                and active_clue.aiState.status in ("reading", "listening", "judging")
            ):
                active_clue.aiState = AiHostState(status="idle")
                active_clue.noBuzzEndsAtMs = None
                db.exec(
                    delete(BuzzEntry).where(col(BuzzEntry.status).in_(("active", "waiting")))
                )
                db.flush()
                changed_clue = True
            if (
                sess.ai_host_enabled
                and new_armed
                and not active_clue.answerRevealed
                and not has_pending_buzzers(db)
            ):
                nb_ends = self._ai().arm_no_buzz_deadline(active_clue)
                no_buzz_args = (
                    sess.round_seq,
                    active_clue.key,
                    nb_ends,
                    self.runtime.settings.ai_no_buzz_timeout_s,
                )
                changed_clue = True
            elif active_clue.noBuzzEndsAtMs is not None:
                active_clue.noBuzzEndsAtMs = None
                changed_clue = True
            if changed_clue:
                save_active_clue(sess, active_clue)
        db.add(sess)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "buzzer_lock", {"armed": sess.armed})
        if no_buzz_args is not None:
            self._ai().schedule_no_buzz_timeout(*no_buzz_args)
        return ToggleLockResponse(ok=True, armed=sess.armed, state=host_snap)
