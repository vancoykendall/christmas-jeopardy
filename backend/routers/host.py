"""Host control endpoints: views, clues, Daily Double, judging, undo, buzzer, players, settings, reset."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlmodel import Session

from backend.deps import ServiceContainer, get_db, get_services
from backend.schemas.api import (
    AddLocalPlayerRequest,
    CloseClueRequest,
    DailyDoubleConfirmRequest,
    DailyDoublePlayerRequest,
    FinalScoreRequest,
    JudgeRequest,
    OpenClueRequest,
    PlayerWagerRequest,
    RollbackEventRequest,
    SettingsRequest,
    StateResponse,
    ToggleLockRequest,
    ToggleLockResponse,
    TogglePlayedRequest,
    UpdatePlayerRequest,
    ViewRequest,
)

router = APIRouter()


@router.post("/api/host/view")
async def api_host_view(
    body: ViewRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_view(db, body)


@router.post("/api/host/open-clue")
async def api_host_open_clue(
    body: OpenClueRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_open_clue(db, body)


@router.post("/api/host/dd-skip-intro")
async def api_host_dd_skip_intro(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_dd_skip_intro(db)


@router.post("/api/host/dd-player")
async def api_host_dd_player(
    body: DailyDoublePlayerRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_dd_player(db, body)


@router.post("/api/host/dd-confirm")
async def api_host_dd_confirm(
    body: DailyDoubleConfirmRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_dd_confirm(db, body)


@router.post("/api/host/judge")
async def api_host_judge(
    body: JudgeRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_judge(db, body)


@router.post("/api/host/reveal")
async def api_host_reveal(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_reveal(db)


@router.post("/api/host/close-clue")
async def api_host_close_clue(
    body: CloseClueRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_close_clue(db, body)


@router.post("/api/host/toggle-played")
async def api_host_toggle_played(
    body: TogglePlayedRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_toggle_played(db, body)


@router.post("/api/host/events/undo")
async def api_host_events_undo(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        host_snap = services.events.undo_latest(db)
        return StateResponse(ok=True, state=host_snap)


@router.post("/api/host/events/rollback")
async def api_host_events_rollback(
    body: RollbackEventRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        host_snap = services.events.rollback_to(db, body.eventId)
        return StateResponse(ok=True, state=host_snap)


@router.post("/api/host/undo")
async def api_host_undo(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        ok, host_snap = services.events.undo_legacy(db)
        return StateResponse(ok=ok, state=host_snap)


@router.post("/api/host/next-round")
async def api_host_next_round(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_next_round(db)


@router.post("/api/host/buzzer/next")
async def api_host_buzzer_next(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.buzzer.host_buzzer_next(db)


@router.post("/api/host/buzzer/reset")
async def api_host_buzzer_reset(
    body: ToggleLockRequest | None = None,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.buzzer.host_buzzer_reset(db, body)


@router.post("/api/host/buzzer/toggle-lock")
async def api_host_buzzer_lock(
    body: ToggleLockRequest | None = None,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> ToggleLockResponse:
    async with services.runtime.state_lock:
        return services.buzzer.host_buzzer_toggle_lock(db, body)


@router.post("/api/host/players")
async def api_host_add_player(
    body: AddLocalPlayerRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_add_player(db, body)


@router.patch("/api/host/players/{player_id}")
async def api_host_update_player(
    player_id: str,
    body: UpdatePlayerRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_update_player(db, player_id, body)


@router.delete("/api/host/players/{player_id}")
async def api_host_delete_player(
    player_id: str,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_delete_player(db, player_id)


@router.post("/api/host/final/wager")
async def api_host_set_final_wager(
    body: PlayerWagerRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.final_jeopardy.host_set_final_wager(db, body)


@router.post("/api/host/final/score")
async def api_host_final_score(
    body: FinalScoreRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.final_jeopardy.host_final_score(db, body)


@router.post("/api/host/settings")
async def api_host_settings(
    body: SettingsRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_settings(db, body)


@router.post("/api/host/reset-game")
async def api_host_reset_game(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_reset_game(db)
