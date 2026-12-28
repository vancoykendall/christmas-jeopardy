"""Event sourcing, undo, rollback, and formatting helpers."""

from __future__ import annotations

import json
import time
from typing import TYPE_CHECKING

from fastapi import HTTPException
from sqlmodel import Session, col, delete, select

from backend.db.codecs import (
    as_buzz_status,
    as_final_step,
    as_phase,
    as_view,
    load_active_clue,
    load_undo_stack,
    save_active_clue,
    save_undo_stack,
)
from backend.db.repositories import clear_buzzes, ensure_session, list_buzzes
from backend.db.tables import BuzzEntry, GameEvent, GameSession, Player, utcnow
from backend.runtime.container import AppRuntime
from backend.schemas.common import AiHostState, EventOutcome
from backend.schemas.deck import GameData
from backend.schemas.state import BuzzSnapshotItem, EventSnapshotState, GameSnapshot
from backend.services.snapshot import SnapshotBuilder

if TYPE_CHECKING:
    from backend.services.ai_orchestrator import AiOrchestratorService


def fmt_money(amount: int, currency: str = "$") -> str:
    if amount < 0:
        return f"−{currency}{abs(amount):,}"
    return f"{currency}{amount:,}"


def fmt_delta(delta: int, currency: str = "$") -> str:
    if delta >= 0:
        return f"+{currency}{abs(delta):,}"
    return f"−{currency}{abs(delta):,}"


def card_label(category: str, value: int, currency: str = "$") -> str:
    return f"{category} · {fmt_money(value, currency)}"


def round_label(game_data: GameData | None, idx: int) -> str:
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


def recompute_phase(sess: GameSession) -> None:
    active_clue = load_active_clue(sess)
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


class EventLogService:
    """Handles capturing, recording, undoing, and rolling back GameEvent snapshots."""

    def __init__(self, runtime: AppRuntime, snapshots: SnapshotBuilder) -> None:
        self.runtime = runtime
        self.snapshots = snapshots
        self.ai: AiOrchestratorService | None = None

    def bind_ai(self, ai: AiOrchestratorService) -> None:
        self.ai = ai

    def capture_snapshot(self, db: Session, sess: GameSession) -> str:
        players = list(db.exec(select(Player)).all())
        buzzes = list_buzzes(db)
        snap = EventSnapshotState(
            view=as_view(sess.view),
            active_round_idx=sess.active_round_idx,
            active_player_id=sess.active_player_id,
            armed=sess.armed,
            round_seq=sess.round_seq,
            phase=as_phase(sess.phase),
            played_clues_json=sess.played_clues_json,
            active_clue_json=sess.active_clue_json,
            final_step=as_final_step(sess.final_step),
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
                    status=as_buzz_status(b.status),
                )
                for b in buzzes
            ],
        )
        return snap.model_dump_json()

    def record_event(
        self,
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

    def restore_snapshot(self, db: Session, sess: GameSession, snapshot_json: str) -> None:
        self.runtime.ai_state.board_state = None
        self.runtime.ai_state.voice_pick_token = None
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

        restored_clue = load_active_clue(sess)
        clear_pending_buzzes = False
        if restored_clue is not None:
            changed_restored = False
            buzz_unlock_cleared = False
            ai_state_reset = False
            if restored_clue.ddIntroPlaying:
                restored_clue.ddIntroPlaying = False
                changed_restored = True
            now_ms = int(time.time() * 1000)
            if (
                restored_clue.buzzUnlockAtMs is not None
                and (
                    (not restored_clue.isDailyDouble and not restored_clue.answerRevealed)
                    or restored_clue.buzzUnlockAtMs <= now_ms
                )
            ):
                restored_clue.buzzUnlockAtMs = None
                restored_clue.wordRevealStartAtMs = None
                changed_restored = True
                buzz_unlock_cleared = True
            if restored_clue.aiState is not None and restored_clue.aiState.status in (
                "reading",
                "listening",
                "judging",
            ):
                restored_clue.wordRevealStartAtMs = None
                restored_clue.buzzUnlockAtMs = None
                restored_clue.noBuzzEndsAtMs = None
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
                    if (
                        ai_state_reset or buzz_unlock_cleared or idle_without_countdown
                    ) and not self.snapshots.is_ai_mic_paused(db, sess):
                        sess.armed = True
                        if ai_state_reset or idle_without_countdown:
                            clear_pending_buzzes = True
                        if restored_clue.noBuzzEndsAtMs is not None:
                            restored_clue.noBuzzEndsAtMs = None
                            changed_restored = True
                    elif ai_state_reset:
                        clear_pending_buzzes = True

            if changed_restored:
                save_active_clue(sess, restored_clue)

        for pid, old_score in snap.scores.items():
            p = db.get(Player, pid)
            if p is not None:
                p.score = old_score
                db.add(p)

        clear_buzzes(db)
        db.flush()
        for b in snap.buzzes:
            if clear_pending_buzzes and b.status in ("active", "waiting"):
                continue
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

        recompute_phase(sess)
        sess.updated_at = utcnow()
        db.add(sess)

    def undo_latest(self, db: Session) -> GameSnapshot:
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
        self.runtime.timers.cancel_all()
        sess = ensure_session(db)
        self.restore_snapshot(db, sess, latest.snapshot_before_json)
        self.runtime.ai_state.sync_final_results_after_restore(sess)
        db.delete(latest)
        db.commit()
        is_paused = self.snapshots.is_ai_mic_paused(db, sess)
        spec = (
            self.ai.sync_transition_for_mic_pause(db, sess, was_paused=True, is_paused=False)
            if (self.ai is not None and sess.ai_host_enabled and not is_paused)
            else None
        )
        _, host_snap = self.snapshots.broadcast(
            db, "event_undo", {"eventId": latest.id, "summary": latest.summary}
        )
        if spec is not None:
            spec()
        return host_snap

    def rollback_to(self, db: Session, event_id: int) -> GameSnapshot:
        target = db.get(GameEvent, event_id)
        if target is None:
            raise HTTPException(status_code=404, detail="Event not found")
        if target.event_type == "game_started":
            raise HTTPException(
                status_code=400,
                detail="Cannot undo the start of the game; use End Game instead.",
            )
        self.runtime.timers.cancel_all()
        sess = ensure_session(db)
        self.restore_snapshot(db, sess, target.snapshot_before_json)
        self.runtime.ai_state.sync_final_results_after_restore(sess)
        db.exec(delete(GameEvent).where(col(GameEvent.id) >= event_id))
        db.commit()
        is_paused = self.snapshots.is_ai_mic_paused(db, sess)
        spec = (
            self.ai.sync_transition_for_mic_pause(db, sess, was_paused=True, is_paused=False)
            if (self.ai is not None and sess.ai_host_enabled and not is_paused)
            else None
        )
        _, host_snap = self.snapshots.broadcast(
            db, "event_rollback", {"eventId": event_id, "summary": target.summary}
        )
        if spec is not None:
            spec()
        return host_snap

    def undo_legacy(self, db: Session) -> tuple[bool, GameSnapshot]:
        sess = ensure_session(db)
        stack = load_undo_stack(sess)
        if not stack:
            return False, self.snapshots.build_single(db, include_secrets=True)
        self.runtime.timers.cancel_all()
        self.runtime.ai_state.reset()
        snap = stack.pop()
        save_undo_stack(sess, stack)
        sess.played_clues_json = json.dumps(snap.playedClues)
        sess.view = snap.view
        sess.active_round_idx = snap.activeRoundIdx
        sess.active_player_id = snap.activePlayerId
        sess.round_seq += 1
        save_active_clue(sess, None)
        for pid, old_score in snap.scores.items():
            p = db.get(Player, pid)
            if p:
                p.score = old_score
                db.add(p)
        clear_buzzes(db)
        recompute_phase(sess)
        self.runtime.ai_state.sync_final_results_after_restore(sess)
        db.add(sess)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "undo")
        return True, host_snap
