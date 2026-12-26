"""Game deck library and voice preparation endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlmodel import Session

from backend.deps import ServiceContainer, get_db, get_services
from backend.schemas.api import (
    DeleteGameResponse,
    GameListResponse,
    LoadGameResponse,
    PrepareVoiceResponse,
    SaveGameRequest,
    SaveGameResponse,
)

router = APIRouter()


@router.get("/api/games")
async def api_list_games(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> GameListResponse:
    return services.decks.list_games(db)


@router.post("/api/games")
async def api_save_game(
    body: SaveGameRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> SaveGameResponse:
    async with services.runtime.state_lock:
        return services.decks.save_game(db, body)


@router.post("/api/host/load-game/{game_id}")
async def api_host_load_game(
    game_id: str,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> LoadGameResponse:
    async with services.runtime.state_lock:
        return services.decks.load_game(db, game_id)


@router.delete("/api/games/{game_id}")
async def api_delete_game(
    game_id: str,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> DeleteGameResponse:
    async with services.runtime.state_lock:
        return services.decks.delete_game(db, game_id)


@router.post("/api/host/decks/{deck_id}/prepare-voice")
async def api_host_prepare_deck_voice(
    deck_id: str,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> PrepareVoiceResponse:
    async with services.runtime.state_lock:
        return services.decks.prepare_voice(db, deck_id)
