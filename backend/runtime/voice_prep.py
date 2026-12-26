"""Background deck voice preparation manager (replaces _deck_voice_prep_* globals)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import cast

from backend.ai.voice_cache import get_deck_voice_status
from backend.db.repositories import deck_summary
from backend.db.tables import GameDeck
from backend.schemas.common import DeckVoiceStatus
from backend.schemas.deck import DeckSummary, GameData


class VoicePrepManager:
    """Tracks active per-deck TTS preparation tasks, progress, and errors."""

    def __init__(self, cache_dir: Path) -> None:
        self.cache_dir = cache_dir
        self.tasks: dict[str, asyncio.Task[None]] = {}
        self.progress: dict[str, tuple[int, int]] = {}
        self.errors: dict[str, str] = {}

    def is_preparing(self, deck_id: str) -> bool:
        task = self.tasks.get(deck_id)
        return task is not None and not task.done()

    def cancel(self, deck_id: str) -> None:
        task = self.tasks.pop(deck_id, None)
        self.progress.pop(deck_id, None)
        if task is not None and not task.done():
            task.cancel()

    def cancel_all(self) -> None:
        for deck_id in list(self.tasks.keys()):
            self.cancel(deck_id)

    def clear_error(self, deck_id: str) -> None:
        self.errors.pop(deck_id, None)

    def get_status(self, deck_id: str, game_data: GameData | None) -> DeckVoiceStatus:
        preparing = self.is_preparing(deck_id)
        if game_data is None:
            return DeckVoiceStatus(
                deckId=deck_id,
                ready=False,
                preparedCount=0,
                totalCount=0,
                preparing=preparing,
                error=self.errors.get(deck_id),
            )
        if preparing and deck_id in self.progress:
            prepared_count, total_count = self.progress[deck_id]
            ready = False
        else:
            ready, prepared_count, total_count = get_deck_voice_status(
                deck_id, game_data, cache_dir=self.cache_dir
            )
            if preparing:
                ready = False
        return DeckVoiceStatus(
            deckId=deck_id,
            ready=ready,
            preparedCount=prepared_count,
            totalCount=total_count,
            preparing=preparing,
            error=self.errors.get(deck_id),
        )

    def deck_summary_with_voice(self, deck: GameDeck) -> DeckSummary:
        game_data: GameData | None = None
        try:
            game_data = cast(GameData, json.loads(deck.data_json))
        except Exception:
            game_data = None
        voice_status = self.get_status(deck.id, game_data)
        return deck_summary(deck).model_copy(
            update={
                "voiceReady": voice_status.ready,
                "voiceStatus": voice_status,
            }
        )
