"""Final Jeopardy wagers, answers, manual scoring, and parallel AI judging."""

from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING

from fastapi import HTTPException
from sqlmodel import Session, col, select

from backend.ai import llm as ai_llm
from backend.db.codecs import (
    load_final_answers,
    load_final_scored,
    load_final_wagers,
    sanitize_str,
)
from backend.db.repositories import ensure_session, load_active_deck
from backend.db.tables import GameSession, Player, utcnow
from backend.runtime.container import AppRuntime
from backend.runtime.timers import TimerKey
from backend.schemas.api import (
    FinalAnswerResponse,
    FinalScoreRequest,
    PlayerAnswerRequest,
    PlayerIdRequest,
    PlayerWagerRequest,
    StateResponse,
    WagerResponse,
)
from backend.schemas.common import AiHostState, EventOutcome, FinalAiVerdict, FinalScoreStatus
from backend.services.events import EventLogService, fmt_delta, recompute_phase
from backend.services.snapshot import SnapshotBuilder

if TYPE_CHECKING:
    from backend.services.ai_orchestrator import AiOrchestratorService


class FinalJeopardyService:
    """Manages Final Jeopardy wagers, written answers, manual scoring, and AI judging."""

    def __init__(
        self,
        runtime: AppRuntime,
        snapshots: SnapshotBuilder,
        events: EventLogService,
    ) -> None:
        self.runtime = runtime
        self.snapshots = snapshots
        self.events = events
        self.ai: AiOrchestratorService | None = None

    def bind_ai(self, ai: AiOrchestratorService) -> None:
        self.ai = ai

    def _ai(self) -> AiOrchestratorService:
        assert self.ai is not None, "AiOrchestratorService must be bound before use"
        return self.ai

    def apply_final_score(
        self,
        db: Session,
        sess: GameSession,
        p: Player,
        *,
        correct: bool,
        currency: str = "$",
        allow_toggle: bool = True,
        ai_prefixed: bool = False,
    ) -> int:
        snap_before = self.events.capture_snapshot(db, sess)
        wagers = load_final_wagers(sess)
        scored = load_final_scored(sess)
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
            delta_label = fmt_delta(wager if correct else -wager, currency)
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
        self.events.record_event(
            db,
            event_type="final_score",
            summary=summary,
            player=p,
            score_delta=actual_delta,
            outcome=outcome,
            snapshot_before_json=snap_before,
        )
        return actual_delta

    def player_final_wager(self, db: Session, body: PlayerWagerRequest) -> WagerResponse:
        pid = sanitize_str(body.playerId, 64)
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")
        sess = ensure_session(db)
        if sess.phase != "final_wager":
            return WagerResponse(
                ok=False,
                reason="not_final_wager",
                state=self.snapshots.build_single(db, include_secrets=False),
            )
        player = db.get(Player, pid)
        max_w = max(0, player.score) if player else 0
        clamped = max(0, min(body.wager, max_w))
        wagers = load_final_wagers(sess)
        wagers[pid] = clamped
        sess.final_wagers_json = json.dumps(wagers)
        final_clue_seq: int | None = None
        if sess.ai_host_enabled and sess.view == "final" and sess.final_step == "category":
            players = list(db.exec(select(Player)).all())
            if (
                players
                and all(p.id in wagers for p in players)
                and not self.snapshots.is_ai_mic_paused(db, sess)
            ):
                sess.round_seq += 1
                final_clue_seq = sess.round_seq
                self.runtime.timers.set_transition_deadline(
                    final_clue_seq, self.runtime.settings.ai_final_clue_delay_s
                )
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        pub_snap, _ = self.snapshots.broadcast(db, "final_wager", {"playerId": pid})
        if final_clue_seq is not None:
            self._ai().schedule_final_clue_transition(
                final_clue_seq, self.runtime.settings.ai_final_clue_delay_s
            )
        return WagerResponse(ok=True, wager=clamped, state=pub_snap)

    def player_final_wager_unlock(self, db: Session, body: PlayerIdRequest) -> StateResponse:
        pid = sanitize_str(body.playerId, 64)
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")
        sess = ensure_session(db)
        if sess.phase != "final_wager":
            return StateResponse(
                ok=False,
                reason="not_final_wager",
                state=self.snapshots.build_single(db, include_secrets=False),
            )
        self.runtime.timers.cancel(TimerKey.AI_TRANSITION)
        wagers = load_final_wagers(sess)
        wagers.pop(pid, None)
        sess.final_wagers_json = json.dumps(wagers)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        pub_snap, _ = self.snapshots.broadcast(db, "final_wager_unlock", {"playerId": pid})
        return StateResponse(ok=True, state=pub_snap)

    async def player_final_answer(self, body: PlayerAnswerRequest) -> FinalAnswerResponse:
        pid = sanitize_str(body.playerId, 64)
        ans = sanitize_str(body.answer, 160)
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")

        judge_job: tuple[int, str, str, str, str, list[tuple[str, str]]] | None = None
        async with self.runtime.state_lock:
            with self.runtime.open_session() as db:
                sess = ensure_session(db)
                if sess.phase != "final_clue":
                    return FinalAnswerResponse(
                        ok=False,
                        reason="not_final_clue",
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                answers = load_final_answers(sess)
                answers[pid] = ans
                sess.final_answers_json = json.dumps(answers)
                sess.updated_at = utcnow()
                ai_st = self.runtime.ai_state
                if sess.ai_host_enabled and sess.view == "final" and sess.final_step == "clue":
                    players = list(
                        db.exec(select(Player).order_by(col(Player.joined_at), col(Player.name))).all()
                    )
                    all_answered = len(players) > 0 and all(p.id in answers for p in players)
                    if all_answered and (ai_st.final_state is None or ai_st.final_state.status != "judging"):
                        _, game_data = load_active_deck(db, sess)
                        fj = game_data.get("finalJeopardy") if game_data is not None else None
                        if fj is not None:
                            self.runtime.timers.cancel(TimerKey.AI_READING)
                            ai_st.final_word_reveal_start_at_ms = None
                            sess.round_seq += 1
                            trigger_seq = sess.round_seq
                            ai_st.final_state = AiHostState(status="judging")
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
                pub_snap, _ = self.snapshots.broadcast(db, "final_answer", {"playerId": pid})
                if judge_job is None:
                    return FinalAnswerResponse(ok=True, answer=ans, state=pub_snap)

        trigger_seq, fj_category, fj_clue, fj_answer, judge_model, player_answers = judge_job

        async def _judge_one(player_id: str, transcript: str) -> tuple[str, ai_llm.JudgeDecision]:
            if not transcript.strip():
                return player_id, ai_llm.JudgeDecision(
                    verdict="incorrect",
                    confidence=1.0,
                    reason="No answer submitted.",
                )
            dec = await ai_llm.judge_answer(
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
            async with self.runtime.state_lock:
                with self.runtime.open_session() as e_db:
                    e_sess = ensure_session(e_db)
                    if e_sess.round_seq == trigger_seq:
                        self.runtime.ai_state.final_state = AiHostState(status="idle", error=err_msg)
                    pub_snap, _ = self.snapshots.broadcast(e_db, "ai_error", {"error": err_msg})
                    return FinalAnswerResponse(ok=True, answer=ans, reason=err_msg, state=pub_snap)

        results_transition_seq: int | None = None
        async with self.runtime.state_lock:
            with self.runtime.open_session() as db:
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
                        state=self.snapshots.build_single(db, include_secrets=False),
                    )
                _, game_data = load_active_deck(db, sess)
                currency = game_data.get("currency", "$") if game_data else "$"
                snap_before_reveal = self.events.capture_snapshot(db, sess)
                self.events.record_event(
                    db,
                    event_type="final_step",
                    summary="Revealed Final Jeopardy answer",
                    snapshot_before_json=snap_before_reveal,
                )
                ai_st = self.runtime.ai_state
                ai_st.final_results.clear()
                for p_id, dec in judged_pairs:
                    p = db.get(Player, p_id)
                    if p is None:
                        continue
                    self.apply_final_score(
                        db,
                        sess,
                        p,
                        correct=(dec.verdict == "correct"),
                        currency=currency,
                        allow_toggle=False,
                        ai_prefixed=True,
                    )
                    ai_st.final_results[p_id] = FinalAiVerdict(
                        verdict=dec.verdict,
                        confidence=dec.confidence,
                        reason=dec.reason,
                    )
                sess.final_step = "answer"
                sess.round_seq += 1
                results_transition_seq = sess.round_seq
                recompute_phase(sess)
                sess.updated_at = utcnow()
                db.add(sess)
                ai_st.final_state = AiHostState(status="verdict")
                db.commit()
                if not self.snapshots.is_ai_mic_paused(db, sess):
                    self.runtime.timers.set_transition_deadline(
                        results_transition_seq, self.runtime.settings.ai_final_results_delay_s
                    )
                else:
                    results_transition_seq = None
                out_state, _ = self.snapshots.broadcast(
                    db, "view", {"view": "final", "finalStep": "answer", "aiFinalJudged": True}
                )

        if results_transition_seq is not None:
            self._ai().schedule_final_results_transition(
                results_transition_seq, self.runtime.settings.ai_final_results_delay_s
            )
        return FinalAnswerResponse(ok=True, answer=ans, state=out_state)

    def player_final_answer_unlock(self, db: Session, body: PlayerIdRequest) -> StateResponse:
        pid = sanitize_str(body.playerId, 64)
        if not pid:
            raise HTTPException(status_code=400, detail="playerId is required")
        sess = ensure_session(db)
        if sess.phase != "final_clue":
            return StateResponse(
                ok=False,
                reason="not_final_clue",
                state=self.snapshots.build_single(db, include_secrets=False),
            )
        ai_st = self.runtime.ai_state
        if ai_st.final_state is not None and ai_st.final_state.status == "judging":
            raise HTTPException(
                status_code=409,
                detail="Final Jeopardy answers are currently being judged.",
            )
        self.runtime.timers.cancel(TimerKey.AI_TRANSITION)
        answers = load_final_answers(sess)
        answers.pop(pid, None)
        sess.final_answers_json = json.dumps(answers)
        sess.updated_at = utcnow()
        db.add(sess)
        db.commit()
        pub_snap, _ = self.snapshots.broadcast(db, "final_answer_unlock", {"playerId": pid})
        return StateResponse(ok=True, state=pub_snap)

    def host_set_final_wager(self, db: Session, body: PlayerWagerRequest) -> StateResponse:
        sess = ensure_session(db)
        player = db.get(Player, body.playerId)
        max_w = max(0, player.score) if player else 0
        clamped = max(0, min(body.wager, max_w))
        wagers = load_final_wagers(sess)
        wagers[body.playerId] = clamped
        sess.final_wagers_json = json.dumps(wagers)
        db.add(sess)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "final_wager")
        return StateResponse(ok=True, state=host_snap)

    def host_final_score(self, db: Session, body: FinalScoreRequest) -> StateResponse:
        sess = ensure_session(db)
        p = db.get(Player, body.playerId)
        if not p:
            raise HTTPException(status_code=404, detail="Player not found")
        _, game_data = load_active_deck(db, sess)
        currency = game_data.get("currency", "$") if game_data else "$"
        self.apply_final_score(db, sess, p, correct=body.correct, currency=currency, allow_toggle=True)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "final_scored")
        return StateResponse(ok=True, state=host_snap)
