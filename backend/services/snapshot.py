"""Single-pass SnapshotBuilder producing both public and host GameSnapshots from one DB read."""

from __future__ import annotations

from sqlmodel import Session

from backend.ai.llm import get_ai_status
from backend.config import (
    DEFAULT_CARD_PICK_MODEL,
    DEFAULT_JUDGE_MODEL,
    DEFAULT_STT_MODEL,
    JUDGE_MODEL_OPTIONS,
    STT_MODEL_OPTIONS,
)
from backend.db.codecs import (
    as_buzz_status,
    as_display_font,
    as_display_theme,
    as_final_step,
    as_phase,
    as_question_mode,
    as_view,
    clamp_ai_answer_window_seconds,
    clamp_word_reveal_ms,
    load_active_clue,
    load_final_answers,
    load_final_scored,
    load_final_wagers,
    load_played_clues,
    load_undo_stack,
)
from backend.db.repositories import (
    ensure_session,
    list_buzzes,
    list_players,
    load_active_deck,
    load_host_events,
    load_last_clue_result,
)
from backend.db.tables import GameSession, Player
from backend.runtime.container import AppRuntime
from backend.schemas.common import BoardCursor, NetworkInfo
from backend.schemas.deck import (
    FinalJeopardyData,
    GameData,
    GamePayload,
    PublicCategoryData,
    PublicClueData,
    PublicGameData,
    PublicRoundData,
)
from backend.schemas.state import (
    ActiveClueState,
    DailyDoubleSummary,
    FinalStateOut,
    GameSnapshot,
    PlayerOut,
    QueueItem,
)


def strip_game_for_public(game_data: GameData, reveal_final: bool) -> PublicGameData:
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


class SnapshotBuilder:
    """Builds public and host GameSnapshots in a single DB query pass."""

    def __init__(self, runtime: AppRuntime) -> None:
        self.runtime = runtime

    def get_ai_mic_pause_state(
        self,
        db: Session,
        sess: GameSession,
        *,
        players: list[Player] | None = None,
    ) -> tuple[bool, list[str]]:
        if not sess.ai_host_enabled:
            return False, []
        player_list = players if players is not None else list_players(db)
        missing_ids = [
            p.id for p in player_list if not self.runtime.presence.get_mic_status(p.id)[0]
        ]
        is_active_view = sess.view in ("round", "round_transition", "final")
        is_paused = bool(
            is_active_view
            and len(player_list) > 0
            and not self.runtime.ai_state.ignore_missing_mics
            and len(missing_ids) > 0
        )
        return is_paused, missing_ids

    def is_ai_mic_paused(self, db: Session, sess: GameSession) -> bool:
        paused, _ = self.get_ai_mic_pause_state(db, sess)
        return paused

    def build_pair(self, db: Session) -> tuple[GameSnapshot, GameSnapshot]:
        """Single DB pass returning (public_snapshot, host_snapshot)."""
        return self._build(db, need_public=True, need_host=True)

    def build_single(self, db: Session, *, include_secrets: bool) -> GameSnapshot:
        pub, host = self._build(db, need_public=not include_secrets, need_host=include_secrets)
        return host if include_secrets else pub

    def broadcast(
        self,
        db: Session,
        event_type: str = "state",
        extra: dict[str, object] | None = None,
    ) -> tuple[GameSnapshot, GameSnapshot]:
        """Serialize once, broadcast to both WS and SSE channels, and return (public, host)."""
        pub_snap, host_snap = self.build_pair(db)
        self.runtime.hub.broadcast_pair(pub_snap, host_snap, event_type=event_type, extra=extra)
        return pub_snap, host_snap

    def _build(
        self,
        db: Session,
        *,
        need_public: bool,
        need_host: bool,
    ) -> tuple[GameSnapshot, GameSnapshot]:
        sess = ensure_session(db)
        deck, game_data = load_active_deck(db, sess)
        players = list_players(db)
        buzzes = list_buzzes(db)

        played = load_played_clues(sess)
        active_clue = load_active_clue(sess)
        final_wagers = load_final_wagers(sess)
        final_answers = load_final_answers(sess)
        final_scored = load_final_scored(sess)
        undo_stack = load_undo_stack(sess)
        last_clue_result = load_last_clue_result(db)
        host_events = load_host_events(db) if need_host else []

        view = as_view(sess.view)
        phase = as_phase(sess.phase)
        final_step = as_final_step(sess.final_step)
        reveal_final = view == "final" and final_step == "answer"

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

        fj_meta = game_data.get("finalJeopardy") if game_data is not None else None
        ai_mic_paused, ai_missing_mic_ids = self.get_ai_mic_pause_state(db, sess, players=players)

        can_buzz = (
            sess.armed
            and not ai_mic_paused
            and phase == "buzzer"
            and view != "game_over"
            and active_clue is not None
            and not active_clue.isDailyDouble
            and not active_clue.answerRevealed
        )
        has_pending_buzz = any(b.status in ("active", "waiting") for b in buzzes)
        hide_public_countdown = (not sess.show_buzz_countdown) or (
            active_clue is not None and active_clue.wordRevealStartAtMs is not None
        )

        active_deck_voice = (
            self.runtime.voice_prep.get_status(deck.id, game_data) if deck is not None else None
        )
        ai_stt_model = (
            sess.ai_stt_model
            if sess.ai_stt_model in STT_MODEL_OPTIONS
            else DEFAULT_STT_MODEL
        )
        ai_card_pick_model = (
            sess.ai_card_pick_model
            if sess.ai_card_pick_model.startswith("google-decisions:")
            else DEFAULT_CARD_PICK_MODEL
        )
        ai_judge_model = (
            sess.ai_judge_model
            if sess.ai_judge_model in JUDGE_MODEL_OPTIONS
            else DEFAULT_JUDGE_MODEL
        )
        gemini_configured = get_ai_status()["geminiKeyConfigured"]
        transition_ends_at_ms = (
            None
            if ai_mic_paused
            else (
                self.runtime.timers.get_transition_deadline(sess.round_seq)
                if view in ("round_transition", "final")
                else None
            )
        )

        queue_out = [
            QueueItem(
                order=idx + 1,
                playerId=b.player_id,
                name=b.name,
                avatar=b.avatar,
                timestamp=b.timestamp_ms,
                deltaMs=b.delta_ms,
                status=as_buzz_status(b.status),
            )
            for idx, b in enumerate(buzzes)
        ]
        players_out = [
            PlayerOut(
                id=p.id,
                name=p.name,
                avatar=p.avatar,
                score=p.score,
                fromPhone=p.from_phone,
                online=self.runtime.presence.is_online(p.id, from_phone=p.from_phone),
                micReady=self.runtime.presence.get_mic_status(p.id)[0],
                micState=self.runtime.presence.get_mic_status(p.id)[1],
            )
            for p in players
        ]

        net = self.runtime.network
        network_info = NetworkInfo(
            wifiIp=net.wifi_ip,
            wifiIface=net.wifi_iface,
            port=net.port,
            boardUrl=net.board_url,
            hostUrl=net.host_url,
            buzzerUrl=net.buzzer_url,
        )

        ai_st = self.runtime.ai_state
        board_cursor: BoardCursor | None = None
        if sess.ai_host_enabled and view == "round" and active_clue is None and game_data is not None:
            rounds = game_data.get("rounds") or []
            if 0 <= sess.active_round_idx < len(rounds):
                cats = rounds[sess.active_round_idx].get("categories") or []
                if cats:
                    cur = ai_st.board_cursor
                    if (
                        cur is not None
                        and cur.roundIdx == sess.active_round_idx
                        and 0 <= cur.catIdx < len(cats)
                        and 0 <= cur.clueIdx < len(cats[cur.catIdx].get("clues") or [])
                    ):
                        board_cursor = cur
                    else:
                        board_cursor = BoardCursor(
                            roundIdx=sess.active_round_idx,
                            catIdx=0,
                            clueIdx=0,
                        )
        wager_submitted_ids = list(final_wagers.keys())
        answer_submitted_ids = list(final_answers.keys())
        question_mode = as_question_mode(sess.question_mode)
        word_reveal_ms = clamp_word_reveal_ms(sess.word_reveal_ms)
        ai_answer_window_s = clamp_ai_answer_window_seconds(sess.ai_answer_window_seconds)
        last_undo_label = undo_stack[-1].label if undo_stack else ""
        undo_count = len(undo_stack)
        game_id = deck.id if deck else ""

        def _make_snapshot(include_secrets: bool) -> GameSnapshot:
            out_clue: ActiveClueState | None = None
            if active_clue is not None:
                out_clue = active_clue if include_secrets else active_clue.redacted_for_public()
                if not include_secrets and hide_public_countdown:
                    out_clue = out_clue.model_copy(update={"buzzUnlockAtMs": None})
                if (not can_buzz or not sess.ai_host_enabled or has_pending_buzz) and (
                    out_clue.noBuzzEndsAtMs is not None
                ):
                    out_clue = out_clue.model_copy(update={"noBuzzEndsAtMs": None})
                if (
                    out_clue.aiState is not None
                    and out_clue.aiState.status in ("listening", "dd_answering")
                    and not out_clue.aiState.transcript
                    and ai_st.live_transcript is not None
                ):
                    lt_seq, lt_pid, lt_text = ai_st.live_transcript
                    if (
                        lt_seq == sess.round_seq
                        and lt_pid == out_clue.aiState.answeringPlayerId
                        and lt_text
                    ):
                        out_clue = out_clue.model_copy(
                            update={
                                "aiState": out_clue.aiState.model_copy(
                                    update={"transcript": lt_text}
                                )
                            }
                        )

            out_game: GamePayload | None = None
            if game_data is not None:
                raw_out_game = (
                    game_data if include_secrets else strip_game_for_public(game_data, reveal_final)
                )
                out_game = GamePayload.model_validate(raw_out_game)

            return GameSnapshot(
                gameId=game_id,
                game=out_game,
                view=view,
                activeRoundIdx=sess.active_round_idx,
                activePlayerId=sess.active_player_id,
                armed=can_buzz,
                roundSeq=sess.round_seq,
                phase=phase,
                snowEnabled=sess.snow_enabled,
                soundEnabled=sess.sound_enabled,
                displayFont=as_display_font(sess.display_font),
                displayTheme=as_display_theme(sess.display_theme),
                buzzDelaySeconds=sess.buzz_delay_seconds,
                showBuzzCountdown=sess.show_buzz_countdown,
                questionMode=question_mode,
                wordRevealMs=word_reveal_ms,
                aiHostEnabled=sess.ai_host_enabled,
                activeDeckVoice=active_deck_voice,
                aiSttModel=ai_stt_model,
                aiCardPickModel=ai_card_pick_model,
                aiJudgeModel=ai_judge_model,
                aiAnswerWindowSeconds=ai_answer_window_s,
                aiGeminiKeyConfigured=gemini_configured,
                aiMicPaused=ai_mic_paused,
                aiIgnoreMissingMics=ai_st.ignore_missing_mics,
                aiMissingMicPlayerIds=ai_missing_mic_ids,
                aiState=(
                    out_clue.aiState
                    if out_clue is not None
                    else (
                        ai_st.final_state
                        if view == "final"
                        else (ai_st.board_state if view == "round" else None)
                    )
                ),
                boardCursor=board_cursor,
                transitionEndsAtMs=transition_ends_at_ms,
                buzzUnlockAtMs=(
                    active_clue.buzzUnlockAtMs
                    if active_clue
                    and not sess.armed
                    and (include_secrets or not hide_public_countdown)
                    else None
                ),
                playedClues=played,
                activeClue=out_clue,
                dailyDouble=dd_summary,
                queue=queue_out,
                players=players_out,
                final=FinalStateOut(
                    step=final_step,
                    category=fj_meta["category"] if fj_meta else "",
                    prompt=fj_meta["prompt"] if fj_meta else "",
                    clue=(
                        fj_meta["clue"]
                        if fj_meta and (include_secrets or final_step in ("clue", "answer"))
                        else ""
                    ),
                    answer=(
                        fj_meta["answer"]
                        if fj_meta and (include_secrets or reveal_final)
                        else ""
                    ),
                    maxWagers=max_wagers,
                    wagerSubmittedIds=wager_submitted_ids,
                    answerSubmittedIds=answer_submitted_ids,
                    wagers=final_wagers if (include_secrets or reveal_final) else {},
                    answers=final_answers if (include_secrets or reveal_final) else {},
                    scored=final_scored,
                    aiFinalResults=(
                        dict(ai_st.final_results)
                        if ai_st.final_results
                        and (
                            (view == "final" and final_step == "answer")
                            or (view == "game_over" and final_step == "answer")
                            or include_secrets
                        )
                        else None
                    ),
                    wordRevealStartAtMs=(
                        ai_st.final_word_reveal_start_at_ms
                        if view == "final" and final_step == "clue"
                        else None
                    ),
                    wordTimings=(
                        ai_st.final_word_timings
                        if view == "final" and final_step == "clue"
                        else None
                    ),
                    ttsDurationMs=(
                        ai_st.final_tts_duration_ms
                        if view == "final" and final_step == "clue"
                        else None
                    ),
                ),
                undoCount=undo_count,
                lastUndoLabel=last_undo_label,
                hostEvents=host_events if include_secrets else [],
                lastClueResult=last_clue_result,
                network=network_info,
            )

        pub_snap = _make_snapshot(False) if need_public else None
        host_snap = _make_snapshot(True) if need_host else None
        if pub_snap is not None and host_snap is not None:
            return pub_snap, host_snap
        single = pub_snap if pub_snap is not None else host_snap
        assert single is not None
        return single, single
