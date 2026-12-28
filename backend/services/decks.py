"""Deck management, unified session reset, and background voice preparation."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from pathlib import Path
from typing import cast

from fastapi import HTTPException
from sqlmodel import Session, col, select

from backend.ai.voice_cache import (
    delete_deck_voice_cache,
    get_deck_voice_status,
    prepare_deck_voice,
)
from backend.db.codecs import save_active_clue
from backend.db.repositories import (
    clear_buzzes,
    clear_game_events,
    ensure_session,
    load_active_deck,
    sync_games_from_disk,
    upsert_game_deck,
)
from backend.db.tables import GameDeck, GameSession, Player
from backend.runtime.container import AppRuntime
from backend.schemas.api import (
    DeleteGameResponse,
    GameListResponse,
    LoadGameResponse,
    PrepareVoiceResponse,
    SaveGameRequest,
    SaveGameResponse,
)
from backend.schemas.common import DeckVoiceStatus
from backend.schemas.deck import GameData
from backend.schemas.deck_migration import CURRENT_SCHEMA_VERSION
from backend.services.events import recompute_phase
from backend.services.snapshot import SnapshotBuilder

logger = logging.getLogger("jeopardy")


def safe_game_id(name: str) -> str:
    stem = Path(name).stem.lower()
    slug = re.sub(r"[^a-z0-9_-]+", "-", stem).strip("-")
    return slug[:64] or f"game-{int(time.time())}"


class DeckService:
    """Manages saved game decks, unified session resets, and voice asset preparation."""

    def __init__(self, runtime: AppRuntime, snapshots: SnapshotBuilder) -> None:
        self.runtime = runtime
        self.snapshots = snapshots

    def enforce_ai_host_voice_ready(self, db: Session, sess: GameSession) -> bool:
        """Disable AI Host Mode automatically if the active deck's voice assets are not ready."""
        if not sess.ai_host_enabled:
            return False
        deck, game_data = load_active_deck(db, sess)
        if deck is None or game_data is None:
            sess.ai_host_enabled = False
            return True
        status = self.runtime.voice_prep.get_status(deck.id, game_data)
        if not status.ready:
            sess.ai_host_enabled = False
            return True
        return False

    def reset_session_for_new_game(
        self,
        db: Session,
        sess: GameSession,
        *,
        game_id: str | None = None,
    ) -> None:
        """Unified reset used by reset-game, load-game, and save-game(loadImmediately)."""
        self.runtime.ai_state.ignore_missing_mics = False
        self.runtime.timers.cancel_all()
        self.runtime.ai_state.reset(clear_final_results=True)
        if game_id is not None:
            sess.game_id = game_id
            self.enforce_ai_host_voice_ready(db, sess)
        sess.played_clues_json = "{}"
        save_active_clue(sess, None)
        sess.active_round_idx = 0
        sess.final_step = "category"
        sess.final_wagers_json = "{}"
        sess.final_answers_json = "{}"
        sess.final_scored_json = "{}"
        sess.undo_stack_json = "[]"
        sess.view = "lobby"
        sess.round_seq += 1
        clear_buzzes(db)
        clear_game_events(db)
        for p in db.exec(select(Player)).all():
            p.score = 0
            db.add(p)
        recompute_phase(sess)
        db.add(sess)

    def list_games(self, db: Session) -> GameListResponse:
        sync_games_from_disk(db, self.runtime.settings.games_dir)
        decks = list(db.exec(select(GameDeck).order_by(col(GameDeck.id))).all())
        return GameListResponse(
            schemaVersion=CURRENT_SCHEMA_VERSION,
            games=[self.runtime.voice_prep.deck_summary_with_voice(d) for d in decks],
        )

    def save_game(self, db: Session, body: SaveGameRequest) -> SaveGameResponse:
        title_raw = body.gameData.get("title")
        title_hint = title_raw if isinstance(title_raw, str) and title_raw.strip() else "jeopardy"
        suggested = body.filename or f"{title_hint}-game"
        game_id = safe_game_id(suggested)
        filename = f"{game_id}.json"
        try:
            deck, _, warnings = upsert_game_deck(
                db,
                game_id,
                filename,
                body.gameData,
                games_dir=self.runtime.settings.games_dir,
                write_disk=True,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

        sess = ensure_session(db)
        host_snap = None
        if body.loadImmediately:
            if sess.view not in ("round", "round_transition", "final", "game_over"):
                self.reset_session_for_new_game(db, sess, game_id=deck.id)
                db.commit()
                _, host_snap = self.snapshots.broadcast(db, "game_loaded", {"gameId": deck.id})
        elif sess.game_id == deck.id and self.enforce_ai_host_voice_ready(db, sess):
            db.add(sess)
            db.commit()
            _, host_snap = self.snapshots.broadcast(db, "settings")

        if host_snap is None:
            host_snap = self.snapshots.build_single(db, include_secrets=True)

        return SaveGameResponse(
            ok=True,
            id=deck.id,
            filename=deck.filename,
            warnings=warnings,
            summary=self.runtime.voice_prep.deck_summary_with_voice(deck),
            state=host_snap,
        )

    def load_game(self, db: Session, game_id: str) -> LoadGameResponse:
        deck = db.get(GameDeck, game_id)
        if not deck:
            raise HTTPException(status_code=404, detail="Game not found")
        sess = ensure_session(db)
        if sess.view in ("round", "round_transition", "final", "game_over"):
            raise HTTPException(
                status_code=400,
                detail="End the current game before switching game decks.",
            )
        self.reset_session_for_new_game(db, sess, game_id=deck.id)
        db.commit()
        _, host_snap = self.snapshots.broadcast(db, "game_loaded", {"gameId": deck.id})
        return LoadGameResponse(
            ok=True,
            summary=self.runtime.voice_prep.deck_summary_with_voice(deck),
            state=host_snap,
        )

    def delete_game(self, db: Session, game_id: str) -> DeleteGameResponse:
        deck = db.get(GameDeck, game_id)
        if not deck:
            raise HTTPException(status_code=404, detail="Game not found")
        sess = ensure_session(db)
        switched_active_game = False
        if game_id == sess.game_id:
            if sess.view in ("round", "round_transition", "final", "game_over"):
                raise HTTPException(
                    status_code=400,
                    detail="End the current game before deleting the active game deck.",
                )
            fallback = db.exec(
                select(GameDeck).where(col(GameDeck.id) != game_id).order_by(col(GameDeck.id))
            ).first()
            sess.game_id = fallback.id if fallback is not None else ""
            self.runtime.voice_prep.cancel(game_id)
            self.runtime.voice_prep.clear_error(game_id)
            disk_path = self.runtime.settings.games_dir / deck.filename
            db.delete(deck)
            db.flush()
            self.enforce_ai_host_voice_ready(db, sess)
            db.add(sess)
            db.commit()
            switched_active_game = True
        else:
            self.runtime.voice_prep.cancel(game_id)
            self.runtime.voice_prep.clear_error(game_id)
            disk_path = self.runtime.settings.games_dir / deck.filename
            db.delete(deck)
            db.commit()
        if disk_path.is_file():
            disk_path.unlink()
        delete_deck_voice_cache(game_id, cache_dir=self.runtime.settings.tts_cache_dir)
        if switched_active_game:
            self.snapshots.broadcast(db, "game_deleted", {"gameId": game_id})
        return DeleteGameResponse(ok=True, id=game_id)

    def prepare_voice(self, db: Session, deck_id: str) -> PrepareVoiceResponse:
        sess = ensure_session(db)
        if sess.view not in ("title", "lobby"):
            raise HTTPException(
                status_code=400,
                detail="Voice assets must be prepared before starting the game.",
            )
        deck = db.get(GameDeck, deck_id)
        if deck is None:
            raise HTTPException(status_code=404, detail="Game not found")
        game_data = cast(GameData, json.loads(deck.data_json))

        vp = self.runtime.voice_prep
        if vp.is_preparing(deck_id):
            status = vp.get_status(deck_id, game_data)
            return PrepareVoiceResponse(
                ok=True,
                status=status,
                state=self.snapshots.build_single(db, include_secrets=True),
            )

        ready, prepared_count, total_count = get_deck_voice_status(
            deck_id, game_data, cache_dir=vp.cache_dir
        )
        if ready:
            vp.clear_error(deck_id)
            status = DeckVoiceStatus(
                deckId=deck_id,
                ready=True,
                preparedCount=prepared_count,
                totalCount=total_count,
                preparing=False,
                error=None,
            )
            _, host_snap = self.snapshots.broadcast(db, "voice_prepare_done", status.model_dump())
            return PrepareVoiceResponse(ok=True, status=status, state=host_snap)

        vp.clear_error(deck_id)
        vp.progress[deck_id] = (prepared_count, total_count)

        async def _run_prepare() -> None:
            def _on_progress(done_count: int, total: int) -> None:
                vp.progress[deck_id] = (done_count, total)
                with self.runtime.open_session() as p_db:
                    self.snapshots.broadcast(
                        p_db,
                        "voice_prepare_progress",
                        {
                            "deckId": deck_id,
                            "ready": False,
                            "preparedCount": done_count,
                            "totalCount": total,
                            "preparing": True,
                            "error": None,
                        },
                    )

            try:
                ready_after, done_after, total_after = await prepare_deck_voice(
                    deck_id,
                    game_data,
                    on_progress=_on_progress,
                    cache_dir=vp.cache_dir,
                )
                vp.progress.pop(deck_id, None)
                vp.clear_error(deck_id)
                if vp.tasks.get(deck_id) is asyncio.current_task():
                    vp.tasks.pop(deck_id, None)
                with self.runtime.open_session() as done_db:
                    self.snapshots.broadcast(
                        done_db,
                        "voice_prepare_done",
                        {
                            "deckId": deck_id,
                            "ready": ready_after,
                            "preparedCount": done_after,
                            "totalCount": total_after,
                            "preparing": False,
                            "error": None,
                        },
                    )
            except asyncio.CancelledError:
                vp.progress.pop(deck_id, None)
                if vp.tasks.get(deck_id) is asyncio.current_task():
                    vp.tasks.pop(deck_id, None)
                raise
            except Exception as exc:
                err_text = str(exc) or type(exc).__name__
                logger.exception("Voice preparation failed for deck %s", deck_id)
                vp.progress.pop(deck_id, None)
                vp.errors[deck_id] = err_text
                if vp.tasks.get(deck_id) is asyncio.current_task():
                    vp.tasks.pop(deck_id, None)
                with self.runtime.open_session() as err_db:
                    ready_now, done_now, total_now = get_deck_voice_status(
                        deck_id, game_data, cache_dir=vp.cache_dir
                    )
                    self.snapshots.broadcast(
                        err_db,
                        "voice_prepare_done",
                        {
                            "deckId": deck_id,
                            "ready": ready_now,
                            "preparedCount": done_now,
                            "totalCount": total_now,
                            "preparing": False,
                            "error": err_text,
                        },
                    )

        vp.tasks[deck_id] = asyncio.create_task(_run_prepare())
        status = vp.get_status(deck_id, game_data)
        _, host_snap = self.snapshots.broadcast(db, "voice_prepare_progress", status.model_dump())
        return PrepareVoiceResponse(ok=True, status=status, state=host_snap)
