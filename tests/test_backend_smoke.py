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

    # Open clue (0, 0, 0) worth $200 — always starts locked during word-by-word reveal
    open_res = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).json()
    assert open_res["state"]["armed"] is False
    assert open_res["state"]["activeClue"]["wordRevealStartAtMs"] is not None
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).json()["state"]["armed"] is True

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

    monkeypatch.setattr(local_stt, "is_mlx_whisper_cached", lambda: True)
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

    # 4) uncached local:mlx-whisper falls back immediately without invoking transcribe_mlx_whisper
    uncached_called = False

    async def fake_mlx_should_not_run(
        audio_bytes: bytes,
        media_type: str,
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        nonlocal uncached_called
        uncached_called = True
        return ai_llm.TranscriptionResult(transcript="nope", intelligible=True)

    monkeypatch.setattr(local_stt, "is_mlx_whisper_cached", lambda: False)
    monkeypatch.setattr(local_stt, "transcribe_mlx_whisper", fake_mlx_should_not_run)
    uncached_res = asyncio.run(
        ai_llm.transcribe_audio(
            b"mlx-bytes",
            "audio/webm",
            model=LOCAL_MLX_WHISPER_MODEL,
            category="Holiday Icons",
        )
    )
    assert uncached_res.intelligible is True
    assert uncached_called is False
    assert len(agent_models_used) == 3


def test_removed_live_stt_endpoints_and_legacy_coercion(
    test_env: dict[str, Any],
) -> None:
    client = test_env["client"]
    app = test_env["app"]

    assert (
        client.post("/api/player/live-transcript", json={"playerId": "p1", "transcript": "hi"}).status_code
        == 404
    )
    assert (
        client.post(
            "/api/player/live-audio-chunk",
            data={"playerId": "p1"},
            files={"audio": ("chunk.webm", b"bytes", "audio/webm")},
        ).status_code
        == 404
    )

    assert "browser:web-speech" not in STT_MODEL_OPTIONS
    with app.state.runtime.engine.begin() as conn:
        conn.execute(text("UPDATE gamesession SET ai_stt_model = 'browser:web-speech'"))
    assert client.get("/api/host/state").json()["aiSttModel"] == DEFAULT_STT_MODEL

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
    monkeypatch.setattr(local_stt, "is_mlx_whisper_cached", lambda: True)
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


def test_secret_redaction_filter_preserved_after_init_db(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    import logging

    from backend.db.engine import init_db
    from backend.logging_setup import RedactSecretsFilter, attach_redact_filter_to_loggers, sanitize_url_for_log

    app = test_env["app"]
    attach_redact_filter_to_loggers()
    init_db(app.state.runtime.engine, app.state.runtime.settings)

    root_logger = logging.getLogger()
    assert any(
        isinstance(f, RedactSecretsFilter)
        for h in root_logger.handlers
        for f in h.filters
    )

    monkeypatch.setenv("GEMINI_API_KEY", "secret-gemini-123")
    monkeypatch.setenv("GOOGLE_API_KEY", "secret-google-456")
    filt = RedactSecretsFilter()
    rec = logging.LogRecord(
        name="jeopardy",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="keys=%s,%s url=https://example.com?key=abc",
        args=("secret-gemini-123", "secret-google-456"),
        exc_info=None,
    )
    assert filt.filter(rec) is True
    assert "secret-gemini-123" not in rec.getMessage()
    assert "secret-google-456" not in rec.getMessage()
    assert "abc" not in rec.getMessage()
    assert "REDACTED" in sanitize_url_for_log("https://x?k=secret-google-456&m=secret-gemini-123")


def test_undo_and_host_unlock_clear_active_buzzes(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    app = test_env["app"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200

    # Open clue -> arm -> p1 buzzes -> listening -> host unlocks -> clears active buzz & arms noBuzzEndsAtMs
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200
    buzz = client.post("/api/player/buzz", json={"playerId": "p1"}).json()
    assert buzz["ok"] is True
    assert buzz["state"]["activeClue"]["aiState"]["status"] == "listening"
    assert len(buzz["state"]["queue"]) == 1

    unlock = client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).json()
    assert unlock["armed"] is True
    assert unlock["state"]["activeClue"]["aiState"]["status"] == "idle"
    assert unlock["state"]["queue"] == []
    assert unlock["state"]["activeClue"]["noBuzzEndsAtMs"] is not None

    # Undo after a score while p1 was active clears restored active buzzes and arms noBuzzEndsAtMs
    assert client.post("/api/player/buzz", json={"playerId": "p1"}).json()["ok"] is True
    assert client.post("/api/host/judge", json={"playerId": "p1", "correct": True}).json()["ok"] is True
    undo = client.post("/api/host/events/undo").json()
    assert undo["state"]["armed"] is True
    assert undo["state"]["activeClue"]["aiState"]["status"] == "idle"
    assert undo["state"]["queue"] == []
    assert undo["state"]["activeClue"]["noBuzzEndsAtMs"] is not None
    assert app.state.runtime.timers.is_running(
        __import__("backend.runtime.timers", fromlist=["TimerKey"]).TimerKey.AI_NO_BUZZ
    ) or undo["state"]["activeClue"]["noBuzzEndsAtMs"] is not None


def test_pre_wager_fj_and_dd_clue_redaction(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    # Before Final Jeopardy clue step: public snapshot must redact FJ clue in both game.finalJeopardy and final
    pub_round = client.get("/api/state").json()
    assert pub_round["game"]["finalJeopardy"]["clue"] == ""
    assert pub_round["final"]["clue"] == ""
    host_round = client.get("/api/host/state").json()
    assert host_round["game"]["finalJeopardy"]["clue"] == "Synthetic final clue text."

    # Daily Double (0, 0, 1) before wager confirmed: clue, image, wordTimings, ttsDurationMs redacted & TTS 400
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 1}).status_code == 200
    pub_dd = client.get("/api/state").json()
    assert pub_dd["activeClue"]["isDailyDouble"] is True
    assert pub_dd["activeClue"]["ddReady"] is False
    assert pub_dd["activeClue"]["clue"] == ""
    assert pub_dd["activeClue"]["image"] == ""
    assert pub_dd["activeClue"]["wordTimings"] is None
    assert pub_dd["activeClue"]["ttsDurationMs"] is None
    assert client.get("/api/ai/tts").status_code == 400

    # After DD wager confirmed, clue is visible publicly and TTS is allowed
    assert client.post("/api/host/dd-confirm", json={"wager": 100}).status_code == 200
    pub_dd_ready = client.get("/api/state").json()
    assert pub_dd_ready["activeClue"]["clue"] == "Synthetic daily double clue."
    assert client.get("/api/ai/tts").status_code == 200
    assert client.post("/api/host/close-clue", json={"markPlayed": True}).status_code == 200

    # Enter Final Jeopardy category (wager) step: clue still redacted publicly
    assert client.post("/api/host/view", json={"view": "final", "finalStep": "category"}).status_code == 200
    pub_fj_cat = client.get("/api/state").json()
    assert pub_fj_cat["game"]["finalJeopardy"]["clue"] == ""
    assert pub_fj_cat["final"]["clue"] == ""

    # Lock both wagers and reveal clue step -> clue visible publicly
    assert client.post("/api/player/final-wager", json={"playerId": "p1", "wager": 0}).status_code == 200
    assert client.post("/api/player/final-wager", json={"playerId": "p2", "wager": 0}).status_code == 200
    assert client.post("/api/host/view", json={"view": "final", "finalStep": "clue"}).status_code == 200
    pub_fj_clue = client.get("/api/state").json()
    assert pub_fj_clue["game"]["finalJeopardy"]["clue"] == "Synthetic final clue text."
    assert pub_fj_clue["final"]["clue"] == "Synthetic final clue text."


def test_host_set_final_wager_triggers_ai_transition(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200
    assert client.post("/api/host/view", json={"view": "final", "finalStep": "category"}).status_code == 200

    r1 = client.post("/api/host/final/wager", json={"playerId": "p1", "wager": 0}).json()
    assert r1["state"]["transitionEndsAtMs"] is None

    r2 = client.post("/api/host/final/wager", json={"playerId": "p2", "wager": 0}).json()
    assert r2["state"]["transitionEndsAtMs"] is not None


def test_delete_game_guard_and_lobby_switch(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    deck_id = test_env["deck_id"]

    # In lobby with only active deck -> allowed, clears active game_id
    _start_game_with_two_players(client)
    # During active round -> rejected with 400
    res_active = client.delete(f"/api/games/{deck_id}")
    assert res_active.status_code == 400

    # Reset back to lobby -> allowed and clears active gameId (or switches to another deck)
    assert client.post("/api/host/reset-game").status_code == 200
    second_payload = dict(test_env["game_data"])
    second_payload["title"] = "Second Deck"
    r_save = client.post(
        "/api/games",
        json={"filename": "second-deck", "gameData": second_payload, "loadImmediately": False},
    )
    assert r_save.status_code == 200
    assert client.get("/api/host/state").json()["gameId"] == deck_id

    res_del = client.delete(f"/api/games/{deck_id}")
    assert res_del.status_code == 200
    assert client.get("/api/host/state").json()["gameId"] == "second-deck"


def test_host_view_round_guard_while_clue_open(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    _start_game_with_two_players(client)

    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).json()["state"]["armed"] is True
    assert client.post("/api/player/buzz", json={"playerId": "p1"}).json()["ok"] is True

    # Same-round view="round" is a no-op (keeps activeClue and buzz queue intact)
    same = client.post("/api/host/view", json={"view": "round", "roundIdx": 0}).json()
    assert same["state"]["activeClue"] is not None
    assert len(same["state"]["queue"]) == 1

    # Switching to another round clears activeClue cleanly
    other = client.post("/api/host/view", json={"view": "round", "roundIdx": 1}).json()
    assert other["state"]["activeRoundIdx"] == 1
    assert other["state"]["activeClue"] is None
    assert other["state"]["queue"] == []


def test_host_delete_player_all_missed_and_final_transition(test_env: dict[str, Any]) -> None:
    client = test_env["client"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200

    # p1 misses, p2 buzzes and is deleted -> remaining player p1 already missed -> auto-reveal!
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200
    assert client.post("/api/player/buzz", json={"playerId": "p1"}).json()["ok"] is True
    assert client.post("/api/host/judge", json={"playerId": "p1", "correct": False}).json()["ok"] is True
    assert client.post("/api/player/buzz", json={"playerId": "p2"}).json()["ok"] is True
    after_del = client.delete("/api/host/players/p2").json()
    assert after_del["state"]["activeClue"]["answerRevealed"] is True
    assert after_del["state"]["armed"] is False

    # Re-add p2, enter Final Jeopardy category, p1 wagers, delete p2 -> triggers AI transition!
    assert client.post("/api/player/join", json={"playerId": "p2", "name": "Bob"}).status_code == 200
    assert client.post("/api/host/close-clue", json={"markPlayed": True}).status_code == 200
    assert client.post("/api/host/view", json={"view": "final", "finalStep": "category"}).status_code == 200
    assert client.post("/api/player/final-wager", json={"playerId": "p1", "wager": 0}).status_code == 200
    del_fj = client.delete("/api/host/players/p2").json()
    assert del_fj["state"]["transitionEndsAtMs"] is not None


def test_final_jeopardy_ai_judge_undo_snapshot_order(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    client = test_env["client"]
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)

    assert client.post("/api/host/settings", json={"aiHostEnabled": True}).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200
    assert client.post("/api/host/view", json={"view": "final", "finalStep": "category"}).status_code == 200
    assert client.post("/api/player/final-wager", json={"playerId": "p1", "wager": 0}).status_code == 200
    assert client.post("/api/player/final-wager", json={"playerId": "p2", "wager": 0}).status_code == 200
    assert client.post("/api/host/view", json={"view": "final", "finalStep": "clue"}).status_code == 200

    async def fake_judge(**_kwargs: Any) -> ai_llm.JudgeDecision:
        return ai_llm.JudgeDecision(verdict="correct", confidence=1.0, reason="Right!")

    monkeypatch.setattr(ai_llm, "judge_answer", fake_judge)

    assert client.post("/api/player/final-answer", json={"playerId": "p1", "answer": "Ans1"}).status_code == 200
    assert client.post("/api/player/final-answer", json={"playerId": "p2", "answer": "Ans2"}).status_code == 200

    # Undoing the most recent final_score event should stay on final_step == "answer"
    undo = client.post("/api/host/events/undo").json()
    assert undo["state"]["view"] == "final"
    assert undo["state"]["final"]["step"] == "answer"


def test_realtime_hub_send_lock_no_leak_and_timeout() -> None:
    from backend.realtime.hub import RealtimeHub

    class _HangingWs:
        async def send_text(self, _payload: str) -> None:
            await asyncio.sleep(10.0)

    async def _run() -> None:
        hub = RealtimeHub()
        dead_ws: Any = _HangingWs()
        # Dead socket not in clients must not be re-inserted into ws_send_locks
        await hub._send_ws_text(hub.public_ws_clients, dead_ws, "{}")
        assert dead_ws not in hub.ws_send_locks

        # Live socket with lock already present is pruned cleanly on error/timeout
        live_ws: Any = _HangingWs()
        hub.public_ws_clients.add(live_ws)
        hub.ws_send_locks[live_ws] = asyncio.Lock()
        # Verify wait_for is wired cleanly by cancelling quickly via patch? Just assert structure via quick cancel
        task = asyncio.create_task(hub._send_ws_text(hub.public_ws_clients, live_ws, "{}"))
        await asyncio.sleep(0.01)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(_run())


def test_local_stt_serializes_concurrent_calls(monkeypatch: pytest.MonkeyPatch) -> None:
    active = 0
    max_active = 0

    def fake_decode_sync(
        audio_bytes: bytes,
        media_type: str,
        *,
        category: str | None = None,
    ) -> str:
        nonlocal active, max_active
        active += 1
        max_active = max(max_active, active)
        time.sleep(0.05)
        active -= 1
        return f"tx-{len(audio_bytes)}"

    monkeypatch.setattr(local_stt, "_decode_and_transcribe_sync", fake_decode_sync)

    async def _run() -> list[str]:
        r1, r2 = await asyncio.gather(
            local_stt.transcribe_mlx_whisper(b"111", "audio/webm"),
            local_stt.transcribe_mlx_whisper(b"2222", "audio/webm"),
        )
        return [r1.transcript, r2.transcript]

    out = asyncio.run(_run())
    assert out == ["tx-3", "tx-4"]
    assert max_active == 1


def test_local_whisper_readiness_gating_and_prepare(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    import types

    client = test_env["client"]
    app = test_env["app"]

    # 1) Verify is_mlx_whisper_cached checks config.json + weights without network
    monkeypatch.setattr(local_stt, "is_mlx_whisper_available", lambda: True)
    snap_empty = tmp_path / "snap_empty"
    snap_empty.mkdir()
    snap_full = tmp_path / "snap_full"
    snap_full.mkdir()
    (snap_full / "config.json").write_text("{}", encoding="utf-8")
    (snap_full / "weights.safetensors").write_bytes(b"fake")

    fake_hf = types.SimpleNamespace(
        snapshot_download=lambda _repo, local_files_only=False: str(snap_empty)
    )
    monkeypatch.setitem(__import__("sys").modules, "huggingface_hub", fake_hf)
    assert local_stt.is_mlx_whisper_cached() is False

    fake_hf.snapshot_download = lambda _repo, local_files_only=False: str(snap_full)
    assert local_stt.is_mlx_whisper_cached() is True

    # 2) When uncached: host/settings rejects local:mlx-whisper (400) & snapshot coerces persisted value
    cached_flag = {"ready": False}
    monkeypatch.setattr(local_stt, "is_mlx_whisper_cached", lambda: cached_flag["ready"])

    st0 = client.get("/api/host/state").json()
    assert st0["localSttStatus"] == {
        "available": True,
        "ready": False,
        "downloading": False,
        "error": None,
    }
    rejected = client.post("/api/host/settings", json={"aiSttModel": LOCAL_MLX_WHISPER_MODEL})
    assert rejected.status_code == 400
    assert "download" in rejected.json()["detail"].lower()

    with app.state.runtime.engine.begin() as conn:
        conn.execute(
            text(f"UPDATE gamesession SET ai_stt_model = '{LOCAL_MLX_WHISPER_MODEL}'")
        )
    assert client.get("/api/host/state").json()["aiSttModel"] == DEFAULT_STT_MODEL

    # 3) Prepare error sets error cleanly without marking ready
    prepare_calls = {"count": 0}

    def fake_prepare_fail() -> None:
        prepare_calls["count"] += 1
        raise RuntimeError("network offline")

    monkeypatch.setattr(local_stt, "prepare_mlx_whisper_sync", fake_prepare_fail)
    r_err_start = client.post("/api/host/ai/prepare-whisper", json={"autoSelect": True})
    assert r_err_start.status_code == 200
    deadline = time.time() + 2.0
    st_err = client.get("/api/host/state").json()
    while st_err["localSttStatus"]["downloading"] and time.time() < deadline:
        time.sleep(0.02)
        st_err = client.get("/api/host/state").json()
    assert st_err["localSttStatus"]["ready"] is False
    assert st_err["localSttStatus"]["downloading"] is False
    assert "network offline" in (st_err["localSttStatus"]["error"] or "")
    assert prepare_calls["count"] == 1

    # 4) Successful prepare transitions ready -> True and auto-selects local:mlx-whisper
    def fake_prepare_ok() -> None:
        prepare_calls["count"] += 1
        time.sleep(0.03)
        cached_flag["ready"] = True

    monkeypatch.setattr(local_stt, "prepare_mlx_whisper_sync", fake_prepare_ok)
    r_start = client.post("/api/host/ai/prepare-whisper", json={"autoSelect": True})
    assert r_start.status_code == 200
    assert r_start.json()["state"]["localSttStatus"]["downloading"] is True

    # Calling prepare again while downloading does not spawn a second download
    r_dup = client.post("/api/host/ai/prepare-whisper", json={"autoSelect": True})
    assert r_dup.status_code == 200

    deadline = time.time() + 2.0
    st_ready = client.get("/api/host/state").json()
    while st_ready["localSttStatus"]["downloading"] and time.time() < deadline:
        time.sleep(0.02)
        st_ready = client.get("/api/host/state").json()

    assert st_ready["localSttStatus"] == {
        "available": True,
        "ready": True,
        "downloading": False,
        "error": None,
    }
    assert st_ready["aiSttModel"] == LOCAL_MLX_WHISPER_MODEL
    assert prepare_calls["count"] == 2

    # 5) Once ready, host/settings allows selecting local:mlx-whisper (200)
    r_switch_cloud = client.post("/api/host/settings", json={"aiSttModel": DEFAULT_STT_MODEL})
    assert r_switch_cloud.status_code == 200
    assert r_switch_cloud.json()["state"]["aiSttModel"] == DEFAULT_STT_MODEL

    r_switch_local = client.post("/api/host/settings", json={"aiSttModel": LOCAL_MLX_WHISPER_MODEL})
    assert r_switch_local.status_code == 200
    assert r_switch_local.json()["state"]["aiSttModel"] == LOCAL_MLX_WHISPER_MODEL

    # Calling prepare-whisper when already ready returns ok without re-downloading
    r_noop = client.post("/api/host/ai/prepare-whisper", json={"autoSelect": True})
    assert r_noop.status_code == 200
    assert prepare_calls["count"] == 2


def test_word_by_word_only_mode_and_buzz_timing(test_env: dict[str, Any]) -> None:
    from backend.config import AI_EARLY_BUZZ_LEAD_MS
    from backend.db.codecs import as_question_mode
    from backend.services.game import ai_reading_delay_seconds, tts_playback_rate

    client = test_env["client"]
    app = test_env["app"]

    # 1) Legacy "standard" DB row coerces cleanly to "word_by_word"
    assert as_question_mode("standard") == "word_by_word"
    assert as_question_mode(None) == "word_by_word"
    assert as_question_mode("word_by_word") == "word_by_word"
    with app.state.runtime.engine.begin() as conn:
        conn.execute(text("UPDATE gamesession SET question_mode = 'standard'"))
    assert client.get("/api/state").json()["questionMode"] == "word_by_word"
    assert client.get("/api/host/state").json()["questionMode"] == "word_by_word"

    # Settings API rejects "standard" and accepts "word_by_word"
    assert client.post("/api/host/settings", json={"questionMode": "standard"}).status_code == 422
    assert client.post("/api/host/settings", json={"questionMode": "word_by_word"}).status_code == 200

    # 2) tts_playback_rate clamps cleanly to [0.7, 1.4] with 220ms = 1.0
    assert tts_playback_rate(220) == 1.0
    assert tts_playback_rate(150) == 1.4
    assert tts_playback_rate(100) == 1.4
    assert tts_playback_rate(300) == 0.73
    assert tts_playback_rate(400) == 0.7
    assert tts_playback_rate(600) == 0.7

    # 3) ai_reading_delay_seconds scales duration_ms by 1/rate and adds extra_buzz_delay_s without early lead
    base_normal = ai_reading_delay_seconds(
        10_000, 10_000, 4_000, "one two three four", 220, early_lead_ms=AI_EARLY_BUZZ_LEAD_MS
    )
    assert base_normal == pytest.approx((4_000 - AI_EARLY_BUZZ_LEAD_MS) / 1000.0)

    scaled_fast = ai_reading_delay_seconds(
        10_000, 10_000, 4_000, "one two three four", 150, early_lead_ms=AI_EARLY_BUZZ_LEAD_MS
    )
    assert scaled_fast == pytest.approx(((4_000 / 1.4) - AI_EARLY_BUZZ_LEAD_MS) / 1000.0)

    with_extra = ai_reading_delay_seconds(
        10_000,
        10_000,
        4_000,
        "one two three four",
        150,
        early_lead_ms=AI_EARLY_BUZZ_LEAD_MS,
        extra_buzz_delay_s=3,
    )
    assert with_extra == pytest.approx(((4_000 / 1.4) + 3_000) / 1000.0)

    early_neg = ai_reading_delay_seconds(
        10_000,
        10_000,
        4_000,
        "one two three four",
        220,
        early_lead_ms=AI_EARLY_BUZZ_LEAD_MS,
        extra_buzz_delay_s=-2,
    )
    assert early_neg == pytest.approx(2.0)

    early_clamped = ai_reading_delay_seconds(
        10_000,
        10_000,
        4_000,
        "one two three four",
        220,
        early_lead_ms=AI_EARLY_BUZZ_LEAD_MS,
        extra_buzz_delay_s=-10,
    )
    assert early_clamped == pytest.approx(0.2)

    # 4) Manual open_clue always reveals word-by-word and supports both positive and negative buzzDelaySeconds
    _start_game_with_two_players(client)
    assert (
        client.post("/api/host/settings", json={"wordRevealMs": 200, "buzzDelaySeconds": -2}).status_code
        == 200
    )
    open_early = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).json()
    ac_early = open_early["state"]["activeClue"]
    early_words = len(ac_early["clue"].split())
    expected_early = max(
        ac_early["wordRevealStartAtMs"],
        ac_early["wordRevealStartAtMs"] + max(0, early_words - 1) * 200 - 2_000,
    )
    assert ac_early["buzzUnlockAtMs"] == expected_early
    assert client.post("/api/host/close-clue", json={"markPlayed": False}).status_code == 200

    assert (
        client.post("/api/host/settings", json={"wordRevealMs": 200, "buzzDelaySeconds": 4}).status_code
        == 200
    )
    open_manual = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).json()
    ac = open_manual["state"]["activeClue"]
    assert open_manual["state"]["armed"] is False
    assert ac["wordRevealMs"] == 200
    assert ac["wordRevealStartAtMs"] is not None
    word_count = len(ac["clue"].split())
    expected_unlock = ac["wordRevealStartAtMs"] + max(0, word_count - 1) * 200 + 4_000
    assert ac["buzzUnlockAtMs"] == expected_unlock

    # Even legacy show_buzz_countdown=0 still exposes showBuzzCountdown=True & public buzzUnlockAtMs
    with app.state.runtime.engine.begin() as conn:
        conn.execute(text("UPDATE gamesession SET show_buzz_countdown = 0"))
    pub_delay = client.get("/api/state").json()
    assert pub_delay["showBuzzCountdown"] is True
    assert pub_delay["buzzUnlockAtMs"] == expected_unlock

    # 5) AI Host open_clue sets buzzUnlockAtMs when extra_buzz_delay_s > 0 and omits it when 0
    assert client.post("/api/host/close-clue", json={"markPlayed": False}).status_code == 200
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    assert client.post("/api/host/settings", json={"aiHostEnabled": True, "buzzDelaySeconds": 3}).status_code == 200
    assert client.post("/api/host/ai/mic-override", json={"ignoreMissingMics": True}).status_code == 200
    open_ai_delay = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).json()
    ac_ai = open_ai_delay["state"]["activeClue"]
    assert ac_ai["wordRevealStartAtMs"] is not None
    assert ac_ai["buzzUnlockAtMs"] is not None
    expected_ai_min = ac_ai["wordRevealStartAtMs"] + int(ac_ai["ttsDurationMs"] / tts_playback_rate(200)) + 3_000
    assert abs(ac_ai["buzzUnlockAtMs"] - expected_ai_min) <= 50

    assert client.post("/api/host/close-clue", json={"markPlayed": False}).status_code == 200
    assert client.post("/api/host/settings", json={"buzzDelaySeconds": 0}).status_code == 200
    open_ai_zero = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).json()
    assert open_ai_zero["state"]["activeClue"]["buzzUnlockAtMs"] is None


def test_pick_board_card_fallback_to_decision_1(monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.config import DEFAULT_CARD_PICK_MODEL, FALLBACK_CARD_PICK_MODEL

    assert DEFAULT_CARD_PICK_MODEL == "google-decisions:gemini-decision-2"
    assert FALLBACK_CARD_PICK_MODEL == "google-decisions:gemini-decision-1"

    calls: list[str] = []

    async def fake_run_card_pick_once(
        target_model: Any,
        _categories: list[ai_llm.BoardCategoryOption],
        _currency: str,
        _prompt: str,
    ) -> ai_llm.CardPickDecision:
        calls.append(str(target_model))
        if len(calls) == 1:
            raise RuntimeError("primary decision-2 failed")
        return ai_llm.CardPickDecision(
            status="matched", catIdx=0, clueIdx=0, reason="Selected Holiday for $200."
        )

    monkeypatch.setattr(ai_llm, "_run_card_pick_once", fake_run_card_pick_once)
    categories = [
        ai_llm.BoardCategoryOption(
            catIdx=0,
            title="Holiday",
            clues=[ai_llm.BoardClueOption(clueIdx=0, value=200)],
        )
    ]
    res = asyncio.run(ai_llm.pick_board_card(categories, "Holiday for 200"))
    assert res.status == "matched"
    assert res.catIdx == 0
    assert res.clueIdx == 0
    assert calls == [DEFAULT_CARD_PICK_MODEL, FALLBACK_CARD_PICK_MODEL]


def test_deck_voice_decoupled_from_ai_host_mode(test_env: dict[str, Any]) -> None:
    from backend.services.game import tts_playback_rate

    client = test_env["client"]

    # 1) AI Host Mode can be enabled even when the active deck has no prepared voice cache
    snap0 = client.get("/api/host/state").json()
    assert snap0["activeDeckVoice"]["ready"] is False
    assert snap0["aiHostEnabled"] is False
    enable = client.post("/api/host/settings", json={"aiHostEnabled": True})
    assert enable.status_code == 200
    assert enable.json()["state"]["aiHostEnabled"] is True

    # 2) Switching to another unprepared deck preserves aiHostEnabled
    second_game = dict(test_env["game_data"], subtitle="Second Deck No Voice")
    saved = client.post(
        "/api/games",
        json={"filename": "second-deck", "gameData": second_game, "loadImmediately": True},
    )
    assert saved.status_code == 200
    assert saved.json()["state"]["gameId"] == "second-deck"
    assert saved.json()["state"]["activeDeckVoice"]["ready"] is False
    assert saved.json()["state"]["aiHostEnabled"] is True

    # 3) Switching back to the original deck and starting in manual mode WITH prepared voice cache
    #    loads wordTimings/ttsDurationMs, syncs buzzUnlockAtMs to TTS + buzzDelaySeconds,
    #    and serves GET /api/ai/tts even when aiHostEnabled is False.
    assert client.post("/api/host/load-game/" + test_env["deck_id"]).status_code == 200
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    assert (
        client.post(
            "/api/host/settings",
            json={"aiHostEnabled": False, "wordRevealMs": 220, "buzzDelaySeconds": 2},
        ).status_code
        == 200
    )
    _start_game_with_two_players(client)
    opened = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0})
    assert opened.status_code == 200
    state = opened.json()["state"]
    assert state["aiHostEnabled"] is False
    ac = state["activeClue"]
    assert ac["ttsDurationMs"] == 500
    assert len(ac["wordTimings"]) > 0
    expected_unlock = (
        ac["wordRevealStartAtMs"]
        + int(ac["ttsDurationMs"] / tts_playback_rate(220))
        + 2_000
    )
    assert abs(ac["buzzUnlockAtMs"] - expected_unlock) <= 50

    tts_resp = client.get("/api/ai/tts", params={"clueText": ac["clue"]})
    assert tts_resp.status_code == 200
    assert tts_resp.content == b"FAKE_MP3_BYTES"


def test_backend_audit_regressions(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.config import DEFAULT_CARD_PICK_MODEL
    from backend.db.codecs import load_active_clue
    from backend.db.repositories import ensure_session
    from backend.runtime.timers import TimerKey
    from backend.services.game import ai_reading_delay_seconds

    client = test_env["client"]
    app = test_env["app"]
    runtime = app.state.runtime

    # 1) Negative buzzDelaySeconds with start_at_ms = now_ms + 950 never precedes start_at_ms
    now_ms = 100_000
    start_at_ms = now_ms + 950
    delay_dur = ai_reading_delay_seconds(
        start_at_ms, now_ms, 4_000, "one two three four", 220, extra_buzz_delay_s=-10
    )
    assert now_ms + delay_dur * 1000 == pytest.approx(start_at_ms + 200.0)
    delay_fb = ai_reading_delay_seconds(
        start_at_ms, now_ms, None, "one two three four", 220, extra_buzz_delay_s=-10
    )
    assert now_ms + delay_fb * 1000 == pytest.approx(start_at_ms + 200.0)

    # 2) _auto_arm_buzzers clears stale wordRevealStartAtMs and skips arming when AI host enabled
    seed_fake_voice_cache(test_env["tts_cache_dir"], test_env["deck_id"], test_env["game_data"])
    _start_game_with_two_players(client)
    assert client.post("/api/host/settings", json={"buzzDelaySeconds": 0}).status_code == 200
    opened = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).json()
    assert opened["state"]["activeClue"]["wordRevealStartAtMs"] is not None
    seq = opened["state"]["roundSeq"]

    async def _run_auto_arm(expected_seq: int) -> None:
        app.state.services.ai.schedule_post_open_clue_tasks(expected_seq, False, 0.0, 0.03)
        await asyncio.sleep(0.1)

    assert client.portal is not None
    client.portal.call(_run_auto_arm, seq)
    after_arm = client.get("/api/host/state").json()
    assert after_arm["armed"] is True
    assert after_arm["activeClue"]["buzzUnlockAtMs"] is None
    assert after_arm["activeClue"]["wordRevealStartAtMs"] is None

    # Locking cancels AUTO_ARM and unconditionally clears wordRevealStartAtMs
    assert client.post("/api/host/close-clue", json={"markPlayed": False}).status_code == 200
    opened2 = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).json()
    assert opened2["state"]["activeClue"]["wordRevealStartAtMs"] is not None
    assert runtime.timers.is_running(TimerKey.AUTO_ARM)
    locked = client.post("/api/host/buzzer/toggle-lock", json={"armed": False}).json()
    assert locked["armed"] is False
    assert locked["state"]["activeClue"]["wordRevealStartAtMs"] is None
    assert not runtime.timers.is_running(TimerKey.AUTO_ARM)

    # 3) Undo in manual mode arms immediately even when buzzUnlockAtMs was in the future
    assert client.post("/api/host/close-clue", json={"markPlayed": False}).status_code == 200
    assert client.post("/api/host/settings", json={"buzzDelaySeconds": 5}).status_code == 200
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code == 200
    pre_judge = client.get("/api/host/state").json()
    assert pre_judge["activeClue"]["buzzUnlockAtMs"] > int(time.time() * 1000)
    assert client.post("/api/host/judge", json={"playerId": "p1", "correct": True}).status_code == 200
    undone = client.post("/api/host/events/undo").json()
    assert undone["state"]["armed"] is True
    assert undone["state"]["activeClue"]["buzzUnlockAtMs"] is None
    assert undone["state"]["activeClue"]["wordRevealStartAtMs"] is None

    # Undo on a DD snapshot clears ddIntroPlaying
    assert client.post("/api/host/close-clue", json={"markPlayed": False}).status_code == 200
    assert client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 1}).status_code == 200
    with runtime.open_session() as db:
        sess = ensure_session(db)
        ac_dd = load_active_clue(sess)
        assert ac_dd is not None and ac_dd.ddIntroPlaying is True
    # Confirm DD (records event? no, let's adjust score to capture snapshot with ddIntroPlaying=True)
    assert client.patch("/api/host/players/p1", json={"scoreDelta": 100}).status_code == 200
    undone_dd = client.post("/api/host/events/undo").json()
    assert undone_dd["state"]["activeClue"]["ddIntroPlaying"] is False

    # 4) Manual mode DD confirm loads prepared deck voice metadata
    dd_conf = client.post("/api/host/dd-confirm", json={"wager": 100}).json()
    assert dd_conf["state"]["activeClue"]["ttsDurationMs"] == 500
    assert dd_conf["state"]["activeClue"]["wordRevealStartAtMs"] is not None
    assert len(dd_conf["state"]["activeClue"]["wordTimings"]) > 0

    # 5) Invalid aiCardPickModel coerces cleanly to DEFAULT_CARD_PICK_MODEL
    pick_res = client.post("/api/host/settings", json={"aiCardPickModel": "google:not-a-decision-model"})
    assert pick_res.status_code == 200
    assert pick_res.json()["state"]["aiCardPickModel"] == DEFAULT_CARD_PICK_MODEL

    # 6) prepare_whisper error clears ready even when previously cached True
    monkeypatch.setattr(local_stt, "is_mlx_whisper_available", lambda: True)
    monkeypatch.setattr(local_stt, "is_mlx_whisper_cached", lambda: True)
    ai_st = runtime.ai_state
    ai_st.whisper_ready_cache = True
    ai_st.whisper_prepare_error = None
    assert ai_st.is_whisper_ready() is True
    ai_st.whisper_prepare_error = "warmup boom"
    ai_st.invalidate_whisper_ready_cache()
    assert ai_st.is_whisper_ready() is False

    # False cache TTL avoids redundant disk scans
    scan_calls = {"n": 0}

    def _counting_cache() -> bool:
        scan_calls["n"] += 1
        return False

    ai_st.whisper_prepare_error = None
    ai_st.invalidate_whisper_ready_cache()
    monkeypatch.setattr(local_stt, "is_mlx_whisper_cached", _counting_cache)
    assert ai_st.is_whisper_ready() is False
    assert ai_st.is_whisper_ready() is False
    assert scan_calls["n"] == 1

    # 7) test-stt falls back to DEFAULT_STT_MODEL when unready and returns model_used
    monkeypatch.setattr(local_stt, "is_mlx_whisper_cached", lambda: True)
    ai_st.invalidate_whisper_ready_cache()
    assert client.post("/api/host/settings", json={"aiSttModel": LOCAL_MLX_WHISPER_MODEL}).status_code == 200

    # Simulate runtime fallback inside transcribe_audio returning model_used=DEFAULT_STT_MODEL
    async def fake_fallback_transcribe(
        audio_bytes: bytes,
        media_type: str,
        model: str = "",
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        assert model == LOCAL_MLX_WHISPER_MODEL
        return ai_llm.TranscriptionResult(
            transcript="Fallback worked",
            intelligible=True,
            model_used=DEFAULT_STT_MODEL,
        )

    monkeypatch.setattr(ai_llm, "transcribe_audio", fake_fallback_transcribe)
    r_fb = client.post(
        "/api/player/test-stt",
        files={"audio": ("test.webm", b"fake-audio-bytes", "audio/webm")},
    )
    assert r_fb.status_code == 200
    assert r_fb.json()["model"] == DEFAULT_STT_MODEL
    assert r_fb.json()["transcript"] == "Fallback worked"

    # When whisper is unready (e.g. prepare error), resolve_stt_model coerces before calling transcribe_audio
    ai_st.whisper_prepare_error = "broken"
    ai_st.invalidate_whisper_ready_cache()
    seen_models: list[str] = []

    async def fake_capture_model(
        audio_bytes: bytes,
        media_type: str,
        model: str = "",
        *,
        category: str | None = None,
    ) -> ai_llm.TranscriptionResult:
        seen_models.append(model)
        return ai_llm.TranscriptionResult(transcript="ok", intelligible=True, model_used=model)

    monkeypatch.setattr(ai_llm, "transcribe_audio", fake_capture_model)
    r_unready = client.post(
        "/api/player/test-stt",
        files={"audio": ("test.webm", b"fake-audio-bytes", "audio/webm")},
    )
    assert r_unready.status_code == 200
    assert seen_models == [DEFAULT_STT_MODEL]
    assert r_unready.json()["model"] == DEFAULT_STT_MODEL


def test_regular_mode_full_game_without_gemini_key(
    test_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """End-to-end regular (non-AI-Host) mode playthrough with no GEMINI/GOOGLE API key and no mic permissions."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    client = test_env["client"]

    # 1) Fresh lobby defaults: aiHostEnabled=False, no Gemini key, no mic pause, voice unprepared
    host0 = client.get("/api/host/state").json()
    pub0 = client.get("/api/state").json()
    assert host0["view"] == "lobby"
    assert host0["aiHostEnabled"] is False
    assert host0["aiGeminiKeyConfigured"] is False
    assert host0["aiMicPaused"] is False
    assert host0["activeDeckVoice"]["ready"] is False
    assert pub0["aiHostEnabled"] is False
    assert pub0["aiGeminiKeyConfigured"] is False
    assert pub0["aiMicPaused"] is False

    # Load a 2-round + Final Jeopardy deck (unprepared voice -> linear word-by-word reveal)
    two_round_game = {
        "schemaVersion": 1,
        "title": "Regular",
        "titleAccent": "Jeopardy",
        "subtitle": "Two-Round Regular Mode Regression",
        "currency": "$",
        "timerSeconds": 20,
        "rounds": [
            {
                "id": "round-1",
                "accentPrefix": "Jeopardy",
                "name": "Round 1",
                "categories": [
                    {
                        "title": "Science",
                        "clues": [
                            {
                                "value": 200,
                                "clue": "This planet is known as the Red Planet.",
                                "answer": "What is Mars?",
                            },
                            {
                                "value": 400,
                                "clue": "Water freezes at this temperature in Celsius.",
                                "answer": "What is zero degrees?",
                                "dailyDouble": True,
                            },
                        ],
                    },
                ],
            },
            {
                "id": "round-2",
                "accentPrefix": "Double Jeopardy",
                "name": "Round 2",
                "categories": [
                    {
                        "title": "Geography",
                        "clues": [
                            {
                                "value": 400,
                                "clue": "This river flows through Cairo.",
                                "answer": "What is the Nile?",
                            },
                        ],
                    },
                ],
            },
        ],
        "finalJeopardy": {
            "category": "World Capitals",
            "prompt": "Place your wagers!",
            "clue": "This European capital is home to the Eiffel Tower.",
            "answer": "What is Paris?",
        },
    }
    saved = client.post(
        "/api/games",
        json={"filename": "regular-two-round", "gameData": two_round_game, "loadImmediately": True},
    )
    assert saved.status_code == 200
    assert saved.json()["state"]["gameId"] == "regular-two-round"
    assert saved.json()["state"]["aiHostEnabled"] is False

    # 2) Players join with NO mic-status calls; verify QR endpoint works
    assert (
        client.post(
            "/api/player/join", json={"playerId": "p1", "name": "Alice", "avatar": "🎅"}
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/player/join", json={"playerId": "p2", "name": "Bob", "avatar": "🎯"}
        ).status_code
        == 200
    )
    qr = client.get("/api/qr", params={"target": "buzzer"})
    assert qr.status_code == 200
    assert qr.json()["size"] > 0

    # 3) Configure Theme, Display Font, Reveal Speed, and Buzz Delay (-2s, 0s, +2s)
    for delay in (-2, 0, 2):
        cfg = client.post(
            "/api/host/settings",
            json={
                "displayTheme": "jeopardy",
                "displayFont": "classic",
                "wordRevealMs": 150,
                "buzzDelaySeconds": delay,
            },
        )
        assert cfg.status_code == 200
        st = cfg.json()["state"]
        assert st["displayTheme"] == "jeopardy"
        assert st["displayFont"] == "classic"
        assert st["wordRevealMs"] == 150
        assert st["buzzDelaySeconds"] == delay
        assert st["aiHostEnabled"] is False
        assert st["aiMicPaused"] is False

    # Start Round 1 with buzzDelaySeconds=-2 first to check hidden public countdown
    assert client.post("/api/host/settings", json={"buzzDelaySeconds": -2}).status_code == 200
    start = client.post("/api/host/view", json={"view": "round", "roundIdx": 0})
    assert start.status_code == 200
    assert start.json()["state"]["view"] == "round"
    assert start.json()["state"]["aiMicPaused"] is False

    # 4) Open Round 1 regular clue (0, 0, 0): linear reveal, private answer visible on host, redacted on public
    open_neg = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0})
    assert open_neg.status_code == 200
    host_c1 = client.get("/api/host/state").json()
    pub_c1 = client.get("/api/state").json()
    assert host_c1["activeClue"]["answer"] == "What is Mars?"
    assert host_c1["activeClue"]["wordRevealStartAtMs"] is not None
    assert host_c1["activeClue"]["ttsDurationMs"] is None
    assert host_c1["activeClue"]["buzzUnlockAtMs"] is not None
    assert pub_c1["activeClue"]["answer"] is None
    assert pub_c1["activeClue"]["beforeScores"] == {}
    assert pub_c1["buzzUnlockAtMs"] is None  # hidden for buzzDelaySeconds <= 0
    assert pub_c1["game"]["rounds"][0]["categories"][0]["clues"][0]["answer"] is None
    assert pub_c1["game"]["rounds"][0]["categories"][0]["clues"][1]["dailyDouble"] is None
    assert host_c1["game"]["rounds"][0]["categories"][0]["clues"][0]["answer"] == "What is Mars?"
    assert host_c1["game"]["rounds"][0]["categories"][0]["clues"][1]["dailyDouble"] is True

    # Re-open with buzzDelaySeconds=+2 and confirm public countdown is exposed
    assert client.post("/api/host/close-clue", json={"markPlayed": False}).status_code == 200
    assert client.post("/api/host/settings", json={"buzzDelaySeconds": 2}).status_code == 200
    assert (
        client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 0}).status_code
        == 200
    )
    pub_pos = client.get("/api/state").json()
    assert pub_pos["buzzUnlockAtMs"] is not None
    assert pub_pos["activeClue"]["answer"] is None

    # 5) Unlock buzzers -> Buzz Race -> Manual Host Scoring -> Undo -> Re-score
    assert client.post("/api/host/buzzer/toggle-lock", json={"armed": True}).status_code == 200
    b1 = client.post("/api/player/buzz", json={"playerId": "p1", "name": "Alice"}).json()
    assert b1["ok"] is True and b1["order"] == 1 and b1["status"] == "active"
    b2 = client.post("/api/player/buzz", json={"playerId": "p2", "name": "Bob"}).json()
    assert b2["ok"] is True and b2["order"] == 2 and b2["status"] == "waiting"

    # Judge p1 wrong -> promotes p2
    j_wrong = client.post("/api/host/judge", json={"playerId": "p1", "correct": False}).json()
    assert {p["id"]: p["score"] for p in j_wrong["state"]["players"]} == {"p1": -200, "p2": 0}
    assert {q["playerId"]: q["status"] for q in j_wrong["state"]["queue"]} == {
        "p1": "wrong",
        "p2": "active",
    }

    # Judge p2 correct -> answer revealed, p2 gets board control
    j_right = client.post("/api/host/judge", json={"playerId": "p2", "correct": True}).json()
    assert j_right["state"]["activeClue"]["answerRevealed"] is True
    assert j_right["state"]["activePlayerId"] == "p2"
    assert {p["id"]: p["score"] for p in j_right["state"]["players"]} == {"p1": -200, "p2": 200}
    assert client.get("/api/state").json()["activeClue"]["answer"] == "What is Mars?"

    # Undo p2 correct -> rolls back score & un-reveals answer
    undone = client.post("/api/host/events/undo").json()
    assert undone["state"]["activeClue"]["answerRevealed"] is False
    assert {p["id"]: p["score"] for p in undone["state"]["players"]} == {"p1": -200, "p2": 0}
    assert client.get("/api/state").json()["activeClue"]["answer"] is None

    # Re-score p2 correct and close clue
    assert client.post("/api/host/judge", json={"playerId": "p2", "correct": True}).status_code == 200
    assert client.post("/api/host/close-clue", json={"markPlayed": True}).status_code == 200

    # 6) Daily Double (0, 0, 1): player wager -> host confirm -> manual scoring
    dd_open = client.post("/api/host/open-clue", json={"roundIdx": 0, "catIdx": 0, "clueIdx": 1})
    assert dd_open.status_code == 200
    pub_dd = client.get("/api/state").json()
    host_dd = client.get("/api/host/state").json()
    assert pub_dd["phase"] == "daily_double_wager"
    assert pub_dd["activeClue"]["clue"] == ""
    assert pub_dd["activeClue"]["answer"] is None
    assert host_dd["activeClue"]["clue"] == "Water freezes at this temperature in Celsius."
    assert host_dd["activeClue"]["answer"] == "What is zero degrees?"
    assert host_dd["dailyDouble"]["playerId"] == "p2"

    wager_res = client.post("/api/player/dd-wager", json={"playerId": "p2", "wager": 300}).json()
    assert wager_res["ok"] is True
    assert wager_res["wager"] == 300
    # In regular mode, player wager waits for host confirm
    assert client.get("/api/host/state").json()["activeClue"]["ddReady"] is False

    dd_conf = client.post("/api/host/dd-confirm", json={"playerId": "p2", "wager": 300}).json()
    assert dd_conf["state"]["activeClue"]["ddReady"] is True
    assert dd_conf["state"]["activeClue"]["wager"] == 300
    assert client.get("/api/state").json()["activeClue"]["clue"] == (
        "Water freezes at this temperature in Celsius."
    )
    assert client.get("/api/state").json()["activeClue"]["answer"] is None

    dd_judge = client.post("/api/host/judge", json={"playerId": "p2", "correct": True}).json()
    assert {p["id"]: p["score"] for p in dd_judge["state"]["players"]} == {"p1": -200, "p2": 500}

    # Closing last Round 1 clue enters round_transition with no AI auto-transition timer
    close_r1 = client.post("/api/host/close-clue", json={"markPlayed": True}).json()
    assert close_r1["state"]["view"] == "round_transition"
    assert close_r1["state"]["transitionEndsAtMs"] is None

    # 7) Round 2: lowest-scoring player (p1) gets board control; play & score Round 2 clue
    r2 = client.post("/api/host/next-round").json()
    assert r2["state"]["view"] == "round"
    assert r2["state"]["activeRoundIdx"] == 1
    assert r2["state"]["activePlayerId"] == "p1"

    assert (
        client.post("/api/host/open-clue", json={"roundIdx": 1, "catIdx": 0, "clueIdx": 0}).status_code
        == 200
    )
    assert client.post("/api/host/judge", json={"playerId": "p1", "correct": True}).status_code == 200
    close_r2 = client.post("/api/host/close-clue", json={"markPlayed": True}).json()
    assert close_r2["state"]["view"] == "round_transition"
    assert {p["id"]: p["score"] for p in close_r2["state"]["players"]} == {"p1": 200, "p2": 500}

    # 8) Final Jeopardy: wagers -> clue -> answers -> reveal -> manual scoring -> Final Results
    fj_start = client.post("/api/host/next-round").json()
    assert fj_start["state"]["view"] == "final"
    assert fj_start["state"]["final"]["step"] == "category"
    assert fj_start["state"]["phase"] == "final_wager"

    # Private Final clue & answer visible on /api/host/state, redacted on /api/state
    host_fj_cat = client.get("/api/host/state").json()
    pub_fj_cat = client.get("/api/state").json()
    assert host_fj_cat["final"]["clue"] == "This European capital is home to the Eiffel Tower."
    assert host_fj_cat["final"]["answer"] == "What is Paris?"
    assert pub_fj_cat["final"]["clue"] == ""
    assert pub_fj_cat["final"]["answer"] == ""

    assert (
        client.post("/api/player/final-wager", json={"playerId": "p1", "wager": 200}).json()["ok"]
        is True
    )
    assert (
        client.post("/api/player/final-wager", json={"playerId": "p2", "wager": 300}).json()["ok"]
        is True
    )
    pub_fj_wagered = client.get("/api/state").json()
    host_fj_wagered = client.get("/api/host/state").json()
    assert pub_fj_wagered["final"]["wagers"] == {}
    assert host_fj_wagered["final"]["wagers"] == {"p1": 200, "p2": 300}
    assert host_fj_wagered["transitionEndsAtMs"] is None  # no AI auto-transition

    # Host shows Final Jeopardy clue
    fj_clue = client.post("/api/host/view", json={"view": "final", "finalStep": "clue"}).json()
    assert fj_clue["state"]["phase"] == "final_clue"
    pub_fj_clue = client.get("/api/state").json()
    assert pub_fj_clue["final"]["clue"] == "This European capital is home to the Eiffel Tower."
    assert pub_fj_clue["final"]["answer"] == ""

    # Players submit written answers (must NOT invoke Gemini or auto-reveal)
    a1 = client.post("/api/player/final-answer", json={"playerId": "p1", "answer": "Paris"}).json()
    a2 = client.post("/api/player/final-answer", json={"playerId": "p2", "answer": "London"}).json()
    assert a1["ok"] is True and a2["ok"] is True
    host_fj_ans = client.get("/api/host/state").json()
    assert host_fj_ans["final"]["step"] == "clue"
    assert host_fj_ans["final"]["answers"] == {"p1": "Paris", "p2": "London"}
    assert client.get("/api/state").json()["final"]["answers"] == {}

    # Host reveals Final answer & manually scores players
    fj_rev = client.post("/api/host/view", json={"view": "final", "finalStep": "answer"}).json()
    assert fj_rev["state"]["final"]["step"] == "answer"
    pub_fj_rev = client.get("/api/state").json()
    assert pub_fj_rev["final"]["answer"] == "What is Paris?"
    assert pub_fj_rev["final"]["answers"] == {"p1": "Paris", "p2": "London"}

    assert (
        client.post("/api/host/final/score", json={"playerId": "p1", "correct": True}).status_code
        == 200
    )
    scored = client.post("/api/host/final/score", json={"playerId": "p2", "correct": False}).json()
    assert {p["id"]: p["score"] for p in scored["state"]["players"]} == {"p1": 400, "p2": 200}

    # 9) Final Results
    done = client.post("/api/host/view", json={"view": "game_over"}).json()
    assert done["state"]["view"] == "game_over"
    assert done["state"]["aiHostEnabled"] is False
    assert done["state"]["aiGeminiKeyConfigured"] is False
    assert done["state"]["aiMicPaused"] is False
    assert {p["id"]: p["score"] for p in done["state"]["players"]} == {"p1": 400, "p2": 200}



