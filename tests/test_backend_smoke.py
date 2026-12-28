"""Fast, deterministic backend smoke test suite."""

from __future__ import annotations

import asyncio
import time
from typing import Any

import pytest
from sqlalchemy import text

from backend.ai import llm as ai_llm
from backend.ai import local_stt
from backend.config import (
    DEFAULT_JUDGE_MODEL,
    DEFAULT_STT_MODEL,
    FALLBACK_JUDGE_MODEL,
    JUDGE_MODEL_OPTIONS,
    LOCAL_MLX_WHISPER_MODEL,
    STT_MODEL_OPTIONS,
)
from backend.schemas.common import AiHostState
from tests.conftest import seed_fake_voice_cache


def _start_game_with_two_players(client: Any) -> None:
    assert client.post("/api/player/join", json={"playerId": "p1", "name": "Alice", "avatar": "🎅"}).status_code == 200
    assert client.post("/api/player/join", json={"playerId": "p2", "name": "Bob", "avatar": "🎄"}).status_code == 200
    res = client.post("/api/host/view", json={"view": "round", "roundIdx": 0})
    assert res.status_code == 200
    assert res.json()["state"]["view"] == "round"


def test_sqlite_wal_and_busy_timeout(test_env: dict[str, Any]) -> None:
    app = test_env["app"]
    with app.state.runtime.engine.connect() as conn:
        mode = conn.execute(text("PRAGMA journal_mode;")).scalar()
        timeout = conn.execute(text("PRAGMA busy_timeout;")).scalar()
    assert str(mode).lower() == "wal"
    assert int(timeout) == 5000


def test_public_secret_redaction(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    _start_game_with_two_players(client)

    # Before opening any clue: public /api/state must strip answers & dailyDouble flags
    pub = client.get("/api/state").json()
    host = client.get("/api/host/state").json()

    pub_clues = pub["game"]["rounds"][0]["categories"][0]["clues"]
    host_clues = host["game"]["rounds"][0]["categories"][0]["clues"]
    assert pub_clues[0]["answer"] is None
    assert pub_clues[1]["dailyDouble"] is None
    assert host_clues[0]["answer"] == "Synthetic Answer One"
    assert host_clues[1]["dailyDouble"] is True
    assert pub["game"]["finalJeopardy"]["answer"] == ""
    assert host["game"]["finalJeopardy"]["answer"] == "Synthetic Final Answer"

    # Open regular clue: unrevealed answer hidden from /api/state, visible on /api/host/state
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    pub_open = client.get("/api/state").json()
    host_open = client.get("/api/host/state").json()
    assert pub_open["activeClue"]["answer"] is None
    assert pub_open["activeClue"]["beforeScores"] == {}
    assert host_open["activeClue"]["answer"] == "Synthetic Answer One"

    # After reveal: answer becomes visible on /api/state
    assert client.post("/api/host/reveal").status_code == 200
    pub_rev = client.get("/api/state").json()
    assert pub_rev["activeClue"]["answer"] == "Synthetic Answer One"


def test_clue_open_buzz_race_promote_all_missed_and_correct(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    _start_game_with_two_players(client)

    # Open clue (0, 0, 0) worth $200
    open_res = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).json()
    assert open_res["state"]["armed"] is True

    # Buzz race: p1 first, then p2 slightly later
    b1 = client.post("/api/player/buzz", json={"playerId": "p1", "name": "Alice"}).json()
    assert b1["ok"] is True
    assert b1["order"] == 1
    assert b1["status"] == "active"

    time.sleep(0.015)
    b2 = client.post("/api/player/buzz", json={"playerId": "p2", "name": "Bob"}).json()
    assert b2["ok"] is True
    assert b2["order"] == 2
    assert b2["status"] == "waiting"

    queue = b2["state"]["queue"]
    assert len(queue) == 2
    assert queue[0]["playerId"] == "p1" and queue[0]["deltaMs"] == 0
    assert queue[1]["playerId"] == "p2" and queue[1]["deltaMs"] >= 0

    # Duplicate buzz rejected
    dup = client.post("/api/player/buzz", json={"playerId": "p1", "name": "Alice"}).json()
    assert dup["ok"] is False
    assert dup["reason"] == "already_buzzed"

    # Judge p1 wrong -> promotes p2 to active, p1 score = -200
    j1 = client.post("/api/host/judge", json={"playerId": "p1", "correct": False}).json()
    assert j1["ok"] is True
    scores = {p["id"]: p["score"] for p in j1["state"]["players"]}
    assert scores == {"p1": -200, "p2": 0}
    q_after_j1 = {q["playerId"]: q["status"] for q in j1["state"]["queue"]}
    assert q_after_j1 == {"p1": "wrong", "p2": "active"}

    # Judge p2 correct -> p2 score = +200, answer revealed, activePlayerId = p2
    j2 = client.post("/api/host/judge", json={"playerId": "p2", "correct": True}).json()
    assert j2["state"]["activeClue"]["answerRevealed"] is True
    assert j2["state"]["activePlayerId"] == "p2"
    scores2 = {p["id"]: p["score"] for p in j2["state"]["players"]}
    assert scores2 == {"p1": -200, "p2": 200}

    # Close clue and test all-missed auto-reveal on next clue (0, 1, 0) in AI Host Mode
    assert client.post("/api/host/close-clue", json={"markPlayed": True}).status_code == 200

    # Enable AI Host Mode using fake prepared voice cache
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/player/mic-status", json={"playerId": "p1", "micReady": True, "micState": "granted"}).status_code == 200
    assert client.post("/api/player/mic-status", json={"playerId": "p2", "micReady": True, "micState": "granted"}).status_code == 200

    # Open clue (0, 1, 0) and arm immediately via toggle-lock
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 1, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200

    # Both p1 and p2 buzz and get judged wrong -> all_missed triggers auto-reveal!
    assert client.post("/api/player/buzz", json={"playerId": "p1"}).json()["ok"] is True
    assert client.post("/api/player/buzz", json={"playerId": "p2"}).json()["ok"] is True
    j_miss1 = client.post("/api/host/judge", json={"playerId": "p1", "correct": False}).json()
    assert j_miss1["state"]["activeClue"]["answerRevealed"] is False
    j_miss2 = client.post("/api/host/judge", json={"playerId": "p2", "correct": False}).json()
    assert j_miss2["state"]["activeClue"]["answerRevealed"] is True


def test_event_undo_and_rollback_integrity(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    _start_game_with_two_players(client)

    # Open clue -> judge p1 correct (+200) -> close clue
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/judge", json={"playerId": "p1", "correct": True}).status_code == 200
    assert client.post("/api/host/close-clue", json={"markPlayed": True}).status_code == 200

    # Adjust p2 score by +500
    adj = client.patch("/api/host/players/p2", json={"scoreDelta": 500}).json()
    scores = {p["id"]: p["score"] for p in adj["state"]["players"]}
    assert scores == {"p1": 200, "p2": 500}
    events = adj["state"]["hostEvents"]
    assert events[0]["eventType"] == "score_adjust"

    # Undo latest event (score_adjust) -> p2 returns to 0, p1 stays 200
    undo_res = client.post("/api/host/events/undo").json()
    scores_after_undo = {p["id"]: p["score"] for p in undo_res["state"]["players"]}
    assert scores_after_undo == {"p1": 200, "p2": 0}

    # Find the open_clue event and rollback to it -> scores return to 0/0 and clue is closed & unplayed
    open_ev = next(ev for ev in undo_res["state"]["hostEvents"] if ev["eventType"] == "open_clue")
    rb_res = client.post("/api/host/events/rollback", json={"eventId": open_ev["id"]}).json()
    scores_after_rb = {p["id"]: p["score"] for p in rb_res["state"]["players"]}
    assert scores_after_rb == {"p1": 0, "p2": 0}
    assert rb_res["state"]["activeClue"] is None
    assert rb_res["state"]["playedClues"] == {}

    # Attempting to undo game_started must be rejected with 400
    err = client.post("/api/host/events/undo")
    assert err.status_code == 400


def test_ai_no_buzz_timer_and_unintelligible_retry(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    client = test_env["client"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/player/mic-status", json={"playerId": "p1", "micReady": True, "micState": "granted"}).status_code == 200
    assert client.post("/api/player/mic-status", json={"playerId": "p2", "micReady": True, "micState": "granted"}).status_code == 200

    # 1) No-buzz timer test: open clue, unlock buzzer -> noBuzzEndsAtMs set -> wait 0.25s -> auto-revealed!
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    lock_res = client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).json()
    assert lock_res["state"]["activeClue"]["noBuzzEndsAtMs"] is not None
    assert lock_res["state"]["activeClue"]["answerRevealed"] is False

    time.sleep(0.3)
    after_timeout = client.get("/api/host/state").json()
    assert after_timeout["activeClue"]["answerRevealed"] is True
    assert after_timeout["armed"] is False

    assert client.post("/api/host/close-clue", json={"markPlayed": True}).status_code == 200

    # 2) Unintelligible 1-extra-chance retry test with mocked STT & Judge
    stt_calls: list[int] = []

    async def fake_transcribe(
        audio_bytes: bytes,
        media_type: str,
        model: str = "",
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        stt_calls.append(len(audio_bytes))
        return ai_llm.TranscriptionResult(transcript="", intelligible=False)

    monkeypatch.setattr(ai_llm, "transcribe_audio", fake_transcribe)

    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 1, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200
    buzz = client.post("/api/player/buzz", json={"playerId": "p1"}).json()
    assert buzz["ok"] is True
    assert buzz["state"]["activeClue"]["aiState"]["status"] == "listening"

    # First unintelligible submission -> grants 1 extra chance (stays listening, score unchanged!)
    r1 = client.post(
        "/api/player/voice-answer",
        data={"playerId": "p1"},
        files={"audio": ("clip.webm", b"silent-bytes", "audio/webm")},
    )
    assert r1.status_code == 200
    s1 = r1.json()["state"]
    assert s1["activeClue"]["aiState"]["status"] == "listening"
    assert "one more try" in (s1["activeClue"]["aiState"]["error"] or "").lower()
    assert {p["id"]: p["score"] for p in s1["players"]}["p1"] == 0

    # Second unintelligible submission -> ruled incorrect, score deducted (-200)
    r2 = client.post(
        "/api/player/voice-answer",
        data={"playerId": "p1"},
        files={"audio": ("clip.webm", b"silent-bytes", "audio/webm")},
    )
    assert r2.status_code == 200
    s2 = r2.json()["state"]
    assert {p["id"]: p["score"] for p in s2["players"]}["p1"] == -200
    assert s2["activeClue"]["aiState"]["verdict"] == "incorrect"
    assert len(stt_calls) == 2


def test_ai_touchpad_board_cursor_and_select(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200

    # Initial cursor starts at (0, 0)
    st = client.get("/api/state").json()
    assert st["boardCursor"] == {"roundIdx": 0, "catIdx": 0, "clueIdx": 0}

    # Player without board control cannot move cursor
    r_other = client.post("/api/player/board-cursor", json={"playerId": "p2", "catIdx": 1, "clueIdx": 2})
    assert r_other.status_code == 200
    assert r_other.json()["ok"] is False

    # Board-control player moves cursor to (1, 1) and selects it
    r_move = client.post("/api/player/board-cursor", json={"playerId": "p1", "catIdx": 1, "clueIdx": 1})
    assert r_move.status_code == 200
    assert r_move.json()["state"]["boardCursor"] == {"roundIdx": 0, "catIdx": 1, "clueIdx": 1}

    r_sel = client.post("/api/player/board-select", json={"playerId": "p1", "catIdx": 1, "clueIdx": 1})
    assert r_sel.status_code == 200
    assert r_sel.json()["state"]["activeClue"]["key"] == "0:1:1"

    # Close card back to board -> cursor stays on the previously played card (1, 1), and selecting it is rejected (409)
    assert client.post("/api/host/close-clue", json={"markPlayed": True}).status_code == 200
    st_after = client.get("/api/state").json()
    assert st_after["boardCursor"] == {"roundIdx": 0, "catIdx": 1, "clueIdx": 1}
    assert st_after["playedClues"]["0:1:1"] is True

    r_dup = client.post("/api/player/board-select", json={"playerId": "p1", "catIdx": 1, "clueIdx": 1})
    assert r_dup.status_code == 409


def test_stt_browser_fallback_and_mlx_whisper_dispatch(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    agent_models_used: list[Any] = []
    agent_prompts_used: list[str] = []

    class _FakeAgentResult:
        def __init__(self, output: ai_llm.TranscriptionResult) -> None:
            self.output = output

    class _FakeAgent:
        def __init__(self, model: Any, **_kwargs: Any) -> None:
            agent_models_used.append(model)

        async def run(self, prompt: Any) -> _FakeAgentResult:
            agent_prompts_used.append(prompt[0] if isinstance(prompt, list) else str(prompt))
            return _FakeAgentResult(
                ai_llm.TranscriptionResult(transcript="What is Rudolph?", intelligible=True)
            )

    monkeypatch.setattr(ai_llm, "Agent", _FakeAgent)

    # 1) retired browser:web-speech audio upload transparently coerces to DEFAULT_STT_MODEL
    browser_res = asyncio.run(
        ai_llm.transcribe_audio(b"fake-audio", "audio/webm", model="browser:web-speech")
    )
    assert browser_res.intelligible is True
    assert browser_res.transcript == "What is Rudolph?"
    assert agent_models_used == [DEFAULT_STT_MODEL]
    assert "category '" not in agent_prompts_used[-1]

    # 2) local:mlx-whisper dispatches directly to local_stt.transcribe_mlx_whisper with category
    mlx_calls: list[tuple[int, str, str | None]] = []

    async def fake_mlx_ok(
        audio_bytes: bytes,
        media_type: str,
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        mlx_calls.append((len(audio_bytes), media_type, category))
        return ai_llm.TranscriptionResult(transcript="What is Santa Claus?", intelligible=True)

    monkeypatch.setattr(local_stt, "transcribe_mlx_whisper", fake_mlx_ok)
    mlx_res = asyncio.run(
        ai_llm.transcribe_audio(
            b"mlx-bytes",
            "audio/mp4",
            model=LOCAL_MLX_WHISPER_MODEL,
            category="Holiday Icons",
        )
    )
    assert mlx_res.intelligible is True
    assert mlx_res.transcript == "What is Santa Claus?"
    assert mlx_calls == [(9, "audio/mp4", "Holiday Icons")]
    assert len(agent_models_used) == 1  # No cloud STT call made

    # 3) local:mlx-whisper failure falls back cleanly to DEFAULT_STT_MODEL with category context
    async def fake_mlx_missing(
        audio_bytes: bytes,
        media_type: str,
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        raise ModuleNotFoundError("No module named 'mlx_whisper'")

    monkeypatch.setattr(local_stt, "transcribe_mlx_whisper", fake_mlx_missing)
    fb_res = asyncio.run(
        ai_llm.transcribe_audio(
            b"mlx-bytes",
            "audio/webm",
            model=LOCAL_MLX_WHISPER_MODEL,
            category="Holiday Icons",
        )
    )
    assert fb_res.intelligible is True
    assert fb_res.transcript == "What is Rudolph?"
    assert agent_models_used == [DEFAULT_STT_MODEL, DEFAULT_STT_MODEL]
    assert "Holiday Icons" in agent_prompts_used[-1]
    assert "resolve homophones and proper-noun spelling" in agent_prompts_used[-1]


def test_live_transcript_overlay_and_clearing(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    client = test_env["client"]
    app = test_env["app"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200

    # Rejected when not listening
    r_idle = client.post(
        "/api/player/live-transcript",
        json={"playerId": "p1", "transcript": "Hello"},
    )
    assert r_idle.status_code == 200
    assert r_idle.json()["ok"] is False
    assert r_idle.json()["reason"] == "not_listening"

    # Open regular clue, unlock, p1 buzzes in -> listening
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200
    buzz = client.post("/api/player/buzz", json={"playerId": "p1"}).json()
    assert buzz["ok"] is True
    assert buzz["state"]["activeClue"]["aiState"]["status"] == "listening"

    # Track broadcasts to confirm duplicate transcripts do not broadcast
    broadcast_events: list[str] = []
    orig_broadcast_pair = app.state.runtime.hub.broadcast_pair

    def spy_broadcast_pair(pub_snap: Any, host_snap: Any, event_type: str = "state", extra: Any = None) -> None:
        broadcast_events.append(event_type)
        orig_broadcast_pair(pub_snap, host_snap, event_type=event_type, extra=extra)

    monkeypatch.setattr(app.state.runtime.hub, "broadcast_pair", spy_broadcast_pair)

    # Non-answering player rejected
    r_other = client.post(
        "/api/player/live-transcript",
        json={"playerId": "p2", "transcript": "Not my turn"},
    )
    assert r_other.status_code == 200
    assert r_other.json()["ok"] is False
    assert r_other.json()["reason"] == "not_active_player"
    assert broadcast_events == []

    # Answering player streams live transcript -> overlaid without writing to SQLite
    r1 = client.post(
        "/api/player/live-transcript",
        json={"playerId": "p1", "transcript": "What is Santa"},
    )
    assert r1.status_code == 200
    assert r1.json()["ok"] is True
    assert r1.json()["state"]["aiState"]["transcript"] == "What is Santa"
    assert r1.json()["state"]["activeClue"]["aiState"]["transcript"] == "What is Santa"
    assert broadcast_events == ["ai_live_transcript"]

    # Duplicate text does not broadcast again
    r_dup = client.post(
        "/api/player/live-transcript",
        json={"playerId": "p1", "transcript": "What is Santa"},
    )
    assert r_dup.status_code == 200
    assert r_dup.json()["ok"] is True
    assert broadcast_events == ["ai_live_transcript"]

    # Updated text broadcasts and persists in GET /api/state overlay
    r2 = client.post(
        "/api/player/live-transcript",
        json={"playerId": "p1", "transcript": "What is Santa Claus"},
    )
    assert r2.status_code == 200
    assert r2.json()["state"]["activeClue"]["aiState"]["transcript"] == "What is Santa Claus"
    assert broadcast_events == ["ai_live_transcript", "ai_live_transcript"]

    pub_state = client.get("/api/state").json()
    assert pub_state["aiState"]["transcript"] == "What is Santa Claus"
    assert pub_state["activeClue"]["aiState"]["transcript"] == "What is Santa Claus"

    # Zero SQLite writes while streaming
    with app.state.runtime.engine.connect() as conn:
        raw_clue_json = conn.execute(text("SELECT active_clue_json FROM gamesession")).scalar()
    assert "What is Santa" not in (raw_clue_json or "")

    # Transitioning to judging clears live_transcript
    seen_during_judge: list[str | None] = []

    async def fake_judge(**kwargs: Any) -> ai_llm.JudgeDecision:
        seen_during_judge.append(
            app.state.runtime.ai_state.live_transcript[2]
            if app.state.runtime.ai_state.live_transcript
            else None
        )
        return ai_llm.JudgeDecision(verdict="incorrect", confidence=1.0, reason="Nope.")

    monkeypatch.setattr(ai_llm, "judge_answer", fake_judge)
    ans = client.post(
        "/api/player/voice-answer",
        data={"playerId": "p1", "textAnswer": "Final Spoken Answer"},
    )
    assert ans.status_code == 200
    assert seen_during_judge == [None]
    assert app.state.runtime.ai_state.live_transcript is None
    assert ans.json()["state"]["activeClue"]["aiState"]["transcript"] == "Final Spoken Answer"


def test_answer_timeout_judges_captured_live_transcript(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    client = test_env["client"]
    app = test_env["app"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200

    # Open clue (0, 0, 0) worth $200, unlock, p1 buzzes in -> listening
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200
    buzz = client.post("/api/player/buzz", json={"playerId": "p1"}).json()
    assert buzz["ok"] is True
    expected_seq = buzz["state"]["roundSeq"]
    expected_ends_at_ms = buzz["state"]["activeClue"]["aiState"]["answerWindowEndsAtMs"]
    assert expected_ends_at_ms is not None

    # Player streams a live transcript, but voice-answer never arrives
    live_res = client.post(
        "/api/player/live-transcript",
        json={"playerId": "p1", "transcript": "What is Synthetic Answer One?"},
    )
    assert live_res.status_code == 200
    assert live_res.json()["ok"] is True

    judge_calls: list[str] = []

    async def fake_judge(**kwargs: Any) -> ai_llm.JudgeDecision:
        # Yield once to confirm TimerRegistry.cancel did not self-cancel the timeout task
        await asyncio.sleep(0)
        judge_calls.append(kwargs["transcript"])
        return ai_llm.JudgeDecision(verdict="correct", confidence=1.0, reason="Spot on!")

    monkeypatch.setattr(ai_llm, "judge_answer", fake_judge)

    # Fire answer timeout shortly on the app's event loop
    async def _fire_timeout() -> None:
        app.state.services.ai.schedule_answer_timeout(
            expected_seq, "p1", expected_ends_at_ms, 0.02
        )
        await asyncio.sleep(0.15)

    assert client.portal is not None
    client.portal.call(_fire_timeout)

    assert judge_calls == ["What is Synthetic Answer One?"]
    final_state = client.get("/api/host/state").json()
    scores = {p["id"]: p["score"] for p in final_state["players"]}
    assert scores == {"p1": 200, "p2": 0}
    assert final_state["activeClue"]["answerRevealed"] is True
    assert final_state["activeClue"]["aiState"]["verdict"] == "correct"
    assert final_state["activeClue"]["aiState"]["transcript"] == "What is Synthetic Answer One?"


def test_live_audio_chunk_mlx_whisper_overlay_and_guards(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    client = test_env["client"]
    app = test_env["app"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post(
        "/api/host/settings",
        json={"aiHostEnabled": True, "aiSttModel": LOCAL_MLX_WHISPER_MODEL},
    ).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200

    # Open regular clue, unlock, p1 buzzes in -> listening
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200
    buzz = client.post("/api/player/buzz", json={"playerId": "p1"}).json()
    assert buzz["ok"] is True
    expected_category = buzz["state"]["activeClue"]["category"]

    mlx_calls: list[tuple[int, str, str | None]] = []

    async def fake_mlx(
        audio_bytes: bytes,
        media_type: str,
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        mlx_calls.append((len(audio_bytes), media_type, category))
        return ai_llm.TranscriptionResult(transcript="What is Frosty", intelligible=True)

    monkeypatch.setattr(local_stt, "transcribe_mlx_whisper", fake_mlx)

    broadcast_events: list[str] = []
    orig_broadcast_pair = app.state.runtime.hub.broadcast_pair

    def spy_broadcast_pair(pub_snap: Any, host_snap: Any, event_type: str = "state", extra: Any = None) -> None:
        broadcast_events.append(event_type)
        orig_broadcast_pair(pub_snap, host_snap, event_type=event_type, extra=extra)

    monkeypatch.setattr(app.state.runtime.hub, "broadcast_pair", spy_broadcast_pair)

    # Non-answering player ignored without calling MLX Whisper
    r_other = client.post(
        "/api/player/live-audio-chunk",
        data={"playerId": "p2"},
        files={"audio": ("chunk.webm", b"other-bytes", "audio/webm")},
    )
    assert r_other.status_code == 200
    assert r_other.json()["ok"] is False
    assert r_other.json()["reason"] == "not_active_player"
    assert mlx_calls == []
    assert broadcast_events == []

    # Answering player streams chunk -> calls transcribe_mlx_whisper with category, overlays in memory
    r1 = client.post(
        "/api/player/live-audio-chunk",
        data={"playerId": "p1"},
        files={"audio": ("chunk.webm", b"chunk-1234", "audio/webm")},
    )
    assert r1.status_code == 200
    assert r1.json()["ok"] is True
    assert r1.json()["state"]["aiState"]["transcript"] == "What is Frosty"
    assert r1.json()["state"]["activeClue"]["aiState"]["transcript"] == "What is Frosty"
    assert mlx_calls == [(10, "audio/webm", expected_category)]
    assert broadcast_events == ["ai_live_transcript"]

    # Duplicate transcript does not broadcast again
    r_dup = client.post(
        "/api/player/live-audio-chunk",
        data={"playerId": "p1"},
        files={"audio": ("chunk.webm", b"chunk-5678", "audio/webm")},
    )
    assert r_dup.status_code == 200
    assert r_dup.json()["ok"] is True
    assert broadcast_events == ["ai_live_transcript"]

    # Zero SQLite writes during streaming
    with app.state.runtime.engine.connect() as conn:
        raw_clue_json = conn.execute(text("SELECT active_clue_json FROM gamesession")).scalar()
    assert "What is Frosty" not in (raw_clue_json or "")

    # Transcription error returns ok=False gracefully without breaking the game
    async def fake_mlx_fail(
        audio_bytes: bytes,
        media_type: str,
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        raise RuntimeError("boom")

    monkeypatch.setattr(local_stt, "transcribe_mlx_whisper", fake_mlx_fail)

    async def fake_cloud_transcribe(
        audio_bytes: bytes,
        media_type: str,
        model: str = "",
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        if model == LOCAL_MLX_WHISPER_MODEL:
            raise RuntimeError("boom")
        return ai_llm.TranscriptionResult(
            transcript="What is Rudolph the Red-Nosed Reindeer", intelligible=True
        )

    monkeypatch.setattr(ai_llm, "transcribe_audio", fake_cloud_transcribe)
    r_err = client.post(
        "/api/player/live-audio-chunk",
        data={"playerId": "p1"},
        files={"audio": ("chunk.webm", b"bad-bytes", "audio/webm")},
    )
    assert r_err.status_code == 200
    assert r_err.json()["ok"] is False
    assert r_err.json()["reason"] == "transcription_failed"
    assert r_err.json()["state"]["aiState"]["transcript"] == "What is Frosty"

    # Cloud Gemini STT model also works with /api/player/live-audio-chunk
    assert client.post(
        "/api/host/settings",
        json={"aiSttModel": DEFAULT_STT_MODEL},
    ).status_code == 200
    r_gemini = client.post(
        "/api/player/live-audio-chunk",
        data={"playerId": "p1"},
        files={"audio": ("chunk.webm", b"gemini-bytes", "audio/webm")},
    )
    assert r_gemini.status_code == 200
    assert r_gemini.json()["ok"] is True
    assert r_gemini.json()["state"]["aiState"]["transcript"] == "What is Rudolph the Red-Nosed Reindeer"
    assert r_gemini.json()["state"]["activeClue"]["aiState"]["transcript"] == "What is Rudolph the Red-Nosed Reindeer"

    # Legacy browser:web-speech coerces cleanly to DEFAULT_STT_MODEL in settings, snapshot, and live-audio-chunk
    assert "browser:web-speech" not in STT_MODEL_OPTIONS
    with app.state.runtime.engine.begin() as conn:
        conn.execute(
            text("UPDATE gamesession SET ai_stt_model = 'browser:web-speech'")
        )
    assert client.get("/api/host/state").json()["aiSttModel"] == DEFAULT_STT_MODEL
    r_legacy_chunk = client.post(
        "/api/player/live-audio-chunk",
        data={"playerId": "p1"},
        files={"audio": ("chunk.webm", b"bytes", "audio/webm")},
    )
    assert r_legacy_chunk.status_code == 200
    assert r_legacy_chunk.json()["ok"] is True

    upd_legacy_stt = client.post(
        "/api/host/settings",
        json={"aiSttModel": "browser:web-speech"},
    )
    assert upd_legacy_stt.status_code == 200
    assert upd_legacy_stt.json()["state"]["aiSttModel"] == DEFAULT_STT_MODEL


def test_judge_model_mutual_fallback_and_legacy_coercion(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    assert JUDGE_MODEL_OPTIONS == (
        "google-decisions:gemini-decision-2",
        "google:gemini-3.5-flash-lite",
    )
    assert DEFAULT_JUDGE_MODEL == "google-decisions:gemini-decision-2"
    assert FALLBACK_JUDGE_MODEL == "google:gemini-3.5-flash-lite"

    # Legacy/unknown models coerce to DEFAULT_JUDGE_MODEL
    assert ai_llm.resolve_judge_model("google:gemini-3.8-flash") == DEFAULT_JUDGE_MODEL
    assert ai_llm.resolve_judge_model("google:gemini-helium") == DEFAULT_JUDGE_MODEL
    assert ai_llm.resolve_judge_model(None) == DEFAULT_JUDGE_MODEL
    assert ai_llm.judge_candidate_models("google-decisions:gemini-decision-2") == [
        "google-decisions:gemini-decision-2",
        "google:gemini-3.5-flash-lite",
    ]
    assert ai_llm.judge_candidate_models("google:gemini-3.5-flash-lite") == [
        "google:gemini-3.5-flash-lite",
        "google-decisions:gemini-decision-2",
    ]
    assert ai_llm.judge_candidate_models("google:gemini-3.8-flash") == [
        "google-decisions:gemini-decision-2",
        "google:gemini-3.5-flash-lite",
    ]

    # judge_answer falls back mutually when primary fails
    calls: list[str] = []

    async def fake_run_judge_once(target_model: Any, prompt: str) -> ai_llm.JudgeDecision:
        calls.append(str(target_model))
        if len(calls) == 1:
            raise RuntimeError("primary failed")
        return ai_llm.JudgeDecision(verdict="correct", confidence=0.95, reason="Accepted.")

    monkeypatch.setattr(ai_llm, "_run_judge_once", fake_run_judge_once)

    calls.clear()
    res1 = asyncio.run(
        ai_llm.judge_answer("Clue", "Answer", "Cat", "Answer", model=DEFAULT_JUDGE_MODEL)
    )
    assert res1.verdict == "correct"
    assert calls == [DEFAULT_JUDGE_MODEL, FALLBACK_JUDGE_MODEL]

    calls.clear()
    res2 = asyncio.run(
        ai_llm.judge_answer("Clue", "Answer", "Cat", "Answer", model=FALLBACK_JUDGE_MODEL)
    )
    assert res2.verdict == "correct"
    assert calls == [FALLBACK_JUDGE_MODEL, DEFAULT_JUDGE_MODEL]

    calls.clear()
    res3 = asyncio.run(
        ai_llm.judge_answer("Clue", "Answer", "Cat", "Answer", model="google:gemini-helium")
    )
    assert res3.verdict == "correct"
    assert calls == [DEFAULT_JUDGE_MODEL, FALLBACK_JUDGE_MODEL]

    # Snapshot & settings API coerce retired judge models to DEFAULT_JUDGE_MODEL
    client = test_env["client"]
    app = test_env["app"]
    with app.state.runtime.engine.begin() as conn:
        conn.execute(
            text("UPDATE gamesession SET ai_judge_model = 'google:gemini-3.8-flash'")
        )
    assert client.get("/api/host/state").json()["aiJudgeModel"] == DEFAULT_JUDGE_MODEL

    upd_fb = client.post("/api/host/settings", json={"aiJudgeModel": FALLBACK_JUDGE_MODEL})
    assert upd_fb.status_code == 200
    assert upd_fb.json()["state"]["aiJudgeModel"] == FALLBACK_JUDGE_MODEL

    upd_legacy = client.post("/api/host/settings", json={"aiJudgeModel": "google:gemini-helium"})
    assert upd_legacy.status_code == 200
    assert upd_legacy.json()["state"]["aiJudgeModel"] == DEFAULT_JUDGE_MODEL


def test_display_theme_default_update_and_coercion(test_env: dict[str, Any]) -> None:
    from backend.db.codecs import as_display_theme

    client = test_env["client"]
    app = test_env["app"]

    # Defaults to "christmas" on both public and host snapshots
    assert client.get("/api/state").json()["displayTheme"] == "christmas"
    assert client.get("/api/host/state").json()["displayTheme"] == "christmas"

    # Updates cleanly to "jeopardy"
    upd = client.post("/api/host/settings", json={"displayTheme": "jeopardy"})
    assert upd.status_code == 200
    assert upd.json()["state"]["displayTheme"] == "jeopardy"
    assert client.get("/api/state").json()["displayTheme"] == "jeopardy"

    # Rejects unknown literal via API validation
    bad = client.post("/api/host/settings", json={"displayTheme": "halloween"})
    assert bad.status_code == 422

    # Coerces unknown/legacy persisted values to "christmas"
    assert as_display_theme("unknown") == "christmas"
    assert as_display_theme(None) == "christmas"
    assert as_display_theme("jeopardy") == "jeopardy"
    with app.state.runtime.engine.begin() as conn:
        conn.execute(text("UPDATE gamesession SET display_theme = 'invalid-theme'"))
    assert client.get("/api/state").json()["displayTheme"] == "christmas"
    assert client.get("/api/host/state").json()["displayTheme"] == "christmas"


def test_cloudflare_tunnel_waits_for_registration_and_dns(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    import logging
    import os
    import shutil
    import socket
    import subprocess

    from backend.network import CloudflareTunnel

    # Default timeout increased to 25.0s
    assert CloudflareTunnel(8000).timeout_s == 25.0

    # 1) dig polls until A/AAAA record appears without poisoning local OS DNS,
    #    then warms local OS DNS via socket.getaddrinfo
    tunnel = CloudflareTunnel(
        8000,
        dns_timeout_s=1.0,
        dns_poll_interval_s=0.01,
        local_dns_warm_timeout_s=0.2,
    )
    dig_calls: list[list[str]] = []
    getaddrinfo_calls: list[tuple[str, int]] = []

    def fake_which(cmd: str) -> str | None:
        if cmd == "dig":
            return "/usr/bin/dig"
        if cmd == "cloudflared":
            return "/usr/local/bin/cloudflared"
        return None

    def fake_run(cmd: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
        dig_calls.append(cmd)
        if len(dig_calls) == 1:
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
        return subprocess.CompletedProcess(cmd, 0, stdout="104.16.132.229\n", stderr="")

    def fake_getaddrinfo(host: str, port: int, *_args: Any, **_kwargs: Any) -> list[Any]:
        getaddrinfo_calls.append((host, port))
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("104.16.132.229", port))]

    monkeypatch.setattr(shutil, "which", fake_which)
    monkeypatch.setattr(subprocess, "run", fake_run)
    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)

    assert tunnel._wait_for_dns("https://warm-tunnel.trycloudflare.com") is True
    assert len(dig_calls) == 2
    assert dig_calls[0] == ["/usr/bin/dig", "+short", "@1.1.1.1", "warm-tunnel.trycloudflare.com"]
    assert getaddrinfo_calls == [("warm-tunnel.trycloudflare.com", 443)]

    # 2) DNS timeout logs a warning and returns False (never raises)
    def fake_run_empty(cmd: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    monkeypatch.setattr(subprocess, "run", fake_run_empty)
    getaddrinfo_calls.clear()
    short_tunnel = CloudflareTunnel(
        8000,
        dns_timeout_s=0.05,
        dns_poll_interval_s=0.01,
        local_dns_warm_timeout_s=0.05,
    )
    with caplog.at_level(logging.WARNING, logger="backend.network"):
        assert short_tunnel._wait_for_dns("https://slow-dns.trycloudflare.com") is False
    assert getaddrinfo_calls == []
    assert any("slow-dns.trycloudflare.com" in rec.message for rec in caplog.records)

    # 3) Fallback to socket.getaddrinfo when dig is absent
    monkeypatch.setattr(shutil, "which", lambda cmd: "/usr/local/bin/cloudflared" if cmd == "cloudflared" else None)
    assert tunnel._wait_for_dns("https://no-dig.trycloudflare.com") is True
    assert getaddrinfo_calls == [("no-dig.trycloudflare.com", 443)]

    # 4) Fallback to socket.getaddrinfo when dig returns non-zero
    monkeypatch.setattr(shutil, "which", fake_which)
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda cmd, **_kw: subprocess.CompletedProcess(cmd, 9, stdout="", stderr="refused"),
    )
    getaddrinfo_calls.clear()
    assert tunnel._wait_for_dns("https://dig-fail.trycloudflare.com") is True
    assert getaddrinfo_calls == [("dig-fail.trycloudflare.com", 443)]

    # 5) start_sync waits for "Registered tunnel connection" and still returns URL on DNS timeout
    r_fd, w_fd = os.pipe()
    os.write(w_fd, b"INF Your quick Tunnel has been created! Visit it at:\n")
    os.write(w_fd, b"INF https://sync-test.trycloudflare.com\n")
    os.write(w_fd, b"INF Registered tunnel connection connIndex=0\n")
    os.close(w_fd)
    stdout_obj = os.fdopen(r_fd, "rb", buffering=0)

    class _FakeSyncProc:
        def __init__(self) -> None:
            self.stdout = stdout_obj

        def poll(self) -> int | None:
            return 0

        def terminate(self) -> None:
            pass

        def wait(self, timeout: float | None = None) -> int:
            return 0

        def kill(self) -> None:
            pass

    monkeypatch.setattr(subprocess, "Popen", lambda *_a, **_kw: _FakeSyncProc())
    dns_checked: list[str] = []
    monkeypatch.setattr(short_tunnel, "_wait_for_dns", lambda url: (dns_checked.append(url), False)[1])
    assert short_tunnel.start_sync() == "https://sync-test.trycloudflare.com"
    assert dns_checked == ["https://sync-test.trycloudflare.com"]
    assert short_tunnel.url == "https://sync-test.trycloudflare.com"

    # 6) start_async waits for "Registered tunnel connection" and calls DNS wait
    class _FakeStreamReader:
        def __init__(self, lines: list[bytes]) -> None:
            self._lines = list(lines)

        async def readline(self) -> bytes:
            await asyncio.sleep(0)
            return self._lines.pop(0) if self._lines else b""

    class _FakeAsyncProc:
        def __init__(self) -> None:
            self.returncode: int | None = 0
            self.stdout = _FakeStreamReader([
                b"INF Your quick Tunnel has been created!\n",
                b"INF https://async-test.trycloudflare.com\n",
                b"INF registered tunnel connection connIndex=0\n",
            ])

        def terminate(self) -> None:
            pass

        async def wait(self) -> int:
            return 0

        def kill(self) -> None:
            pass

    async def fake_create_subprocess_exec(*_args: Any, **_kwargs: Any) -> _FakeAsyncProc:
        return _FakeAsyncProc()

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_create_subprocess_exec)
    async_dns_checked: list[str] = []
    monkeypatch.setattr(
        short_tunnel,
        "_wait_for_dns",
        lambda url: (async_dns_checked.append(url), True)[1],
    )

    async def _run_async_start() -> str:
        res = await short_tunnel.start_async()
        await asyncio.sleep(0.01)
        return res

    assert asyncio.run(_run_async_start()) == "https://async-test.trycloudflare.com"
    assert async_dns_checked == ["https://async-test.trycloudflare.com"]
    assert short_tunnel.url == "https://async-test.trycloudflare.com"


def test_silent_timeout_marks_incorrect_immediately_and_preserves_transcript(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    client = test_env["client"]
    app = test_env["app"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200

    # 1) Silent timeout marks incorrect immediately without retrying
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200
    buzz = client.post("/api/player/buzz", json={"playerId": "p1"}).json()
    assert buzz["ok"] is True
    expected_seq = buzz["state"]["roundSeq"]
    first_ends_at_ms = buzz["state"]["activeClue"]["aiState"]["answerWindowEndsAtMs"]
    assert first_ends_at_ms is not None

    async def _fire_timeout(seq: int, ends_at_ms: int) -> None:
        app.state.services.ai.schedule_answer_timeout(seq, "p1", ends_at_ms, 0.02)
        await asyncio.sleep(0.12)

    assert client.portal is not None
    client.portal.call(_fire_timeout, expected_seq, first_ends_at_ms)

    after_miss = client.get("/api/host/state").json()
    miss_ai = after_miss["activeClue"]["aiState"]
    assert miss_ai["status"] == "verdict"
    assert miss_ai["verdict"] == "incorrect"
    assert miss_ai["transcript"] == ""
    assert miss_ai["reason"] == "Time's up — no answer heard."
    assert {p["id"]: p["score"] for p in after_miss["players"]}["p1"] == -200

    assert client.post("/api/host/close-clue", json={"markPlayed": True}).status_code == 200

    # 2) Incorrect spoken answer preserves aiState.transcript in snapshot (while hiding judge reason)
    async def fake_judge(**_kwargs: Any) -> ai_llm.JudgeDecision:
        return ai_llm.JudgeDecision(
            verdict="incorrect",
            confidence=0.99,
            reason="Actually the answer is Synthetic Answer Two.",
        )

    monkeypatch.setattr(ai_llm, "judge_answer", fake_judge)

    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 1, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200
    assert client.post("/api/player/buzz", json={"playerId": "p2"}).json()["ok"] is True

    ans = client.post(
        "/api/player/voice-answer",
        data={"playerId": "p2", "textAnswer": "Wrong Spoken Guess"},
    )
    assert ans.status_code == 200
    pub_after = client.get("/api/state").json()
    pub_ai = pub_after["activeClue"]["aiState"]
    assert pub_ai["status"] == "verdict"
    assert pub_ai["verdict"] == "incorrect"
    assert pub_ai["transcript"] == "Wrong Spoken Guess"
    assert pub_ai["reason"] is None


def test_player_test_stt_endpoint_no_mutation(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    client = test_env["client"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post(
        "/api/host/settings",
        json={"aiHostEnabled": True, "aiSttModel": LOCAL_MLX_WHISPER_MODEL},
    ).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200

    before = client.get("/api/host/state").json()

    # Empty audio rejected with 400
    r_empty = client.post(
        "/api/player/test-stt",
        files={"audio": ("empty.webm", b"", "audio/webm")},
    )
    assert r_empty.status_code == 400

    calls: list[tuple[int, str, str, str | None]] = []

    async def fake_transcribe(
        audio_bytes: bytes,
        media_type: str,
        model: str = "",
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        calls.append((len(audio_bytes), media_type, model, category))
        await asyncio.sleep(0.01)
        return ai_llm.TranscriptionResult(transcript="Testing one two three", intelligible=True)

    monkeypatch.setattr(ai_llm, "transcribe_audio", fake_transcribe)

    r_ok = client.post(
        "/api/player/test-stt",
        data={"category": "Holiday Classics"},
        files={"audio": ("test.webm", b"fake-audio-bytes", "audio/webm")},
    )
    assert r_ok.status_code == 200
    payload = r_ok.json()
    assert payload["ok"] is True
    assert payload["model"] == LOCAL_MLX_WHISPER_MODEL
    assert payload["transcript"] == "Testing one two three"
    assert payload["intelligible"] is True
    assert isinstance(payload["latencyMs"], int) and payload["latencyMs"] >= 0
    assert payload["error"] is None
    assert calls == [(16, "audio/webm", LOCAL_MLX_WHISPER_MODEL, "Holiday Classics")]

    # Failure returns ok=False with formatted error string
    async def fake_transcribe_fail(
        audio_bytes: bytes,
        media_type: str,
        model: str = "",
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        raise RuntimeError("decode boom")

    monkeypatch.setattr(ai_llm, "transcribe_audio", fake_transcribe_fail)

    r_err = client.post(
        "/api/player/test-stt",
        files={"audio": ("bad.webm", b"bad-bytes", "audio/webm")},
    )
    assert r_err.status_code == 200
    err_payload = r_err.json()
    assert err_payload["ok"] is False
    assert err_payload["model"] == LOCAL_MLX_WHISPER_MODEL
    assert err_payload["error"] == "RuntimeError: decode boom"
    assert isinstance(err_payload["latencyMs"], int) and err_payload["latencyMs"] >= 0

    # Zero game-state mutation
    after = client.get("/api/host/state").json()
    assert after == before

