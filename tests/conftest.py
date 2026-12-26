"""Pytest fixtures for isolated temporary SQLite + FastAPI TestClient testing."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import DEFAULT_EDGE_VOICE, AppSettings


def make_dummy_game() -> dict[str, Any]:
    return {
        "schemaVersion": 1,
        "title": "Test",
        "titleAccent": "Jeopardy",
        "subtitle": "Automated Smoke Deck",
        "currency": "$",
        "timerSeconds": 20,
        "teams": ["Alpha", "Beta"],
        "rounds": [
            {
                "id": "round-1",
                "accentPrefix": "",
                "name": "The Board",
                "categories": [
                    {
                        "title": "Category One",
                        "clues": [
                            {
                                "value": 200,
                                "clue": "Synthetic clue one for testing.",
                                "answer": "Synthetic Answer One",
                            },
                            {
                                "value": 400,
                                "clue": "Synthetic daily double clue.",
                                "answer": "Synthetic DD Answer",
                                "dailyDouble": True,
                            },
                        ],
                    },
                    {
                        "title": "Category Two",
                        "clues": [
                            {
                                "value": 200,
                                "clue": "Synthetic clue two for testing.",
                                "answer": "Synthetic Answer Two",
                            },
                            {
                                "value": 400,
                                "clue": "Synthetic clue three for testing.",
                                "answer": "Synthetic Answer Three",
                            },
                        ],
                    },
                ],
            }
        ],
        "finalJeopardy": {
            "category": "Final Test",
            "prompt": "Place your wagers!",
            "clue": "Synthetic final clue text.",
            "answer": "Synthetic Final Answer",
        },
    }


def seed_fake_voice_cache(tts_cache_dir: Path, deck_id: str, game_data: dict[str, Any]) -> None:
    """Populate a valid fake manifest.json + .mp3 files so AI Host Mode can be enabled offline."""
    deck_dir = tts_cache_dir / deck_id
    deck_dir.mkdir(parents=True, exist_ok=True)
    entries: dict[str, Any] = {}
    for r_idx, rnd in enumerate(game_data["rounds"]):
        for c_idx, cat in enumerate(rnd["categories"]):
            for cl_idx, clue in enumerate(cat["clues"]):
                text = clue["clue"].strip()
                text_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
                fname = f"{text_hash[:16]}.mp3"
                (deck_dir / fname).write_bytes(b"FAKE_MP3_BYTES")
                entries[f"{r_idx}:{c_idx}:{cl_idx}"] = {
                    "file": fname,
                    "textHash": text_hash,
                    "durationMs": 500,
                    "wordTimings": [{"text": "Synthetic", "offsetMs": 0, "durationMs": 200}],
                }
    fj = game_data.get("finalJeopardy")
    if fj:
        text = fj["clue"].strip()
        text_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
        fname = f"{text_hash[:16]}.mp3"
        (deck_dir / fname).write_bytes(b"FAKE_MP3_BYTES")
        entries["final"] = {
            "file": fname,
            "textHash": text_hash,
            "durationMs": 500,
            "wordTimings": [{"text": "Synthetic", "offsetMs": 0, "durationMs": 200}],
        }
    (deck_dir / "manifest.json").write_text(
        json.dumps({"voice": DEFAULT_EDGE_VOICE, "entries": entries}, indent=2),
        encoding="utf-8",
    )


@pytest.fixture()
def test_env(tmp_path: Path):
    """Create an isolated FastAPI app + TestClient backed by a temp SQLite DB in tmp_path."""
    games_dir = tmp_path / "games"
    games_dir.mkdir()
    tts_cache_dir = tmp_path / "tts_cache"
    tts_cache_dir.mkdir()
    deck_id = "smoke-deck"
    game_data = make_dummy_game()
    (games_dir / f"{deck_id}.json").write_text(json.dumps(game_data, indent=2), encoding="utf-8")

    settings = AppSettings(
        db_path=tmp_path / "test_jeopardy.db",
        games_dir=games_dir,
        tts_cache_dir=tts_cache_dir,
        detect_network=False,
        configure_logging=False,
        load_dotenv_on_init=False,
        ai_no_buzz_timeout_s=0.15,
        ai_auto_close_delay_s=5.0,
        ai_verdict_clear_delay_s=0.15,
        ai_round_transition_delay_s=5.0,
        ai_final_clue_delay_s=5.0,
        ai_final_results_delay_s=5.0,
        dd_intro_delay_s=0.1,
    )
    app = create_app(settings=settings)
    with TestClient(app, client=("127.0.0.1", 50000)) as client:
        yield {
            "app": app,
            "client": client,
            "deck_id": deck_id,
            "game_data": game_data,
            "tts_cache_dir": tts_cache_dir,
        }
