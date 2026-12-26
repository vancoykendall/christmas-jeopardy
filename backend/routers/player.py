"""Player HTTP endpoints: join, mic status, buzz, Daily Double & Final Jeopardy submissions."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlmodel import Session

from backend.deps import ServiceContainer, get_db, get_services
from backend.schemas.api import (
    BoardCursorRequest,
    BoardSelectRequest,
    BuzzRequest,
    BuzzResponse,
    FinalAnswerResponse,
    JoinRequest,
    MicStatusRequest,
    PlayerAnswerRequest,
    PlayerIdRequest,
    PlayerWagerRequest,
    StateResponse,
    WagerResponse,
)

router = APIRouter()


@router.post("/api/player/join")
async def api_player_join(
    body: JoinRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.player_join(db, body)


@router.post("/api/player/mic-status")
async def api_player_mic_status(
    body: MicStatusRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.set_player_mic_status(db, body)


@router.post("/api/player/buzz")
async def api_player_buzz(
    body: BuzzRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> BuzzResponse:
    async with services.runtime.state_lock:
        return services.buzzer.player_buzz(db, body)


@router.post("/api/player/board-cursor")
async def api_player_board_cursor(
    body: BoardCursorRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.player_board_cursor(db, body)


@router.post("/api/player/board-select")
async def api_player_board_select(
    body: BoardSelectRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.player_board_select(db, body)


@router.post("/api/player/dd-wager")
async def api_player_dd_wager(
    body: PlayerWagerRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> WagerResponse:
    async with services.runtime.state_lock:
        return services.game.player_dd_wager(db, body)


@router.post("/api/player/final-wager")
async def api_player_final_wager(
    body: PlayerWagerRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> WagerResponse:
    async with services.runtime.state_lock:
        return services.final_jeopardy.player_final_wager(db, body)


@router.post("/api/player/final-wager/unlock")
async def api_player_final_wager_unlock(
    body: PlayerIdRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.final_jeopardy.player_final_wager_unlock(db, body)


@router.post("/api/player/final-answer")
async def api_player_final_answer(
    body: PlayerAnswerRequest,
    services: ServiceContainer = Depends(get_services),
) -> FinalAnswerResponse:
    return await services.final_jeopardy.player_final_answer(body)


@router.post("/api/player/final-answer/unlock")
async def api_player_final_answer_unlock(
    body: PlayerIdRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.final_jeopardy.player_final_answer_unlock(db, body)
