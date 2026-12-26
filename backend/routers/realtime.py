"""WebSocket and SSE realtime stream endpoints."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse

from backend.db.codecs import sanitize_str
from backend.db.repositories import ensure_session
from backend.db.tables import Player
from backend.deps import ServiceContainer, get_services
from backend.runtime.timers import TimerKey

logger = logging.getLogger("jeopardy")

router = APIRouter()


def _register_player_presence(services: ServiceContainer, player_id: str) -> None:
    if services.runtime.presence.register_connection(player_id):
        with services.runtime.open_session() as db:
            if db.get(Player, player_id) is not None:
                services.snapshots.broadcast(
                    db, "player_presence", {"playerId": player_id, "online": True}
                )


def _unregister_player_presence(services: ServiceContainer, player_id: str) -> None:
    if services.runtime.presence.unregister_connection(player_id):
        with services.runtime.open_session() as db:
            sess = ensure_session(db)
            if services.snapshots.is_ai_mic_paused(db, sess) and sess.view in (
                "round_transition",
                "final",
            ):
                services.runtime.timers.cancel(TimerKey.AI_TRANSITION)
            if db.get(Player, player_id) is not None:
                services.snapshots.broadcast(
                    db, "player_presence", {"playerId": player_id, "online": False}
                )


async def _ws_stream_handler(
    websocket: WebSocket,
    services: ServiceContainer,
    clients: set[WebSocket],
    *,
    include_secrets: bool,
    channel_name: str,
    player_id: str | None = None,
) -> None:
    tracked_pid: str | None = player_id or None
    counted = False
    await websocket.accept()
    hub = services.runtime.hub
    lock = hub.get_ws_lock(websocket)
    try:
        if tracked_pid:
            _register_player_presence(services, tracked_pid)
            counted = True
        async with lock:
            clients.add(websocket)
            with services.runtime.open_session() as db:
                init_snap = services.snapshots.build_single(db, include_secrets=include_secrets)
            await websocket.send_text(
                json.dumps({"type": "init", "state": init_snap.model_dump(exclude_none=False)})
            )
        logger.info(
            "WS connected (%s, playerId=%s, clients=%d)",
            channel_name,
            tracked_pid or "-",
            len(clients),
        )
        while True:
            text = await websocket.receive_text()
            if text.strip() == "ping":
                async with lock:
                    if websocket in clients:
                        await websocket.send_text("pong")
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    except Exception:
        pass
    finally:
        hub.remove_ws(clients, websocket)
        logger.info(
            "WS disconnected (%s, playerId=%s, clients=%d)",
            channel_name,
            tracked_pid or "-",
            len(clients),
        )
        if tracked_pid and counted:
            _unregister_player_presence(services, tracked_pid)


@router.websocket("/api/ws")
async def api_public_ws(
    websocket: WebSocket,
    playerId: str | None = None,
    services: ServiceContainer = Depends(get_services),
) -> None:
    clean_pid = sanitize_str(playerId, 64) or None if playerId else None
    await _ws_stream_handler(
        websocket,
        services,
        services.runtime.hub.public_ws_clients,
        include_secrets=False,
        channel_name="public",
        player_id=clean_pid,
    )


@router.websocket("/api/host/ws")
async def api_host_ws(
    websocket: WebSocket,
    services: ServiceContainer = Depends(get_services),
) -> None:
    await _ws_stream_handler(
        websocket,
        services,
        services.runtime.hub.host_ws_clients,
        include_secrets=True,
        channel_name="host",
    )


async def _sse_generator(
    request: Request,
    services: ServiceContainer,
    subscribers: set[asyncio.Queue[str]],
    include_secrets: bool,
    player_id: str | None = None,
) -> AsyncIterator[str]:
    client_q: asyncio.Queue[str] = asyncio.Queue(maxsize=64)
    tracked_pid: str | None = player_id or None
    counted = False
    try:
        if tracked_pid:
            _register_player_presence(services, tracked_pid)
            counted = True
        subscribers.add(client_q)
        with services.runtime.open_session() as db:
            init_snap = services.snapshots.build_single(db, include_secrets=include_secrets)
        # 2KB comment preamble forces Cloudflare / reverse proxies to flush SSE immediately
        yield f": {' ' * 2048}\n\n"
        yield f"retry: 1500\ndata: {json.dumps({'type': 'init', 'state': init_snap.model_dump()})}\n\n"
        while True:
            if await request.is_disconnected():
                break
            try:
                chunk = await asyncio.wait_for(client_q.get(), timeout=5.0)
                yield chunk
            except asyncio.TimeoutError:
                yield "event: ping\ndata: {}\n\n"
    except asyncio.CancelledError:
        pass
    finally:
        subscribers.discard(client_q)
        if tracked_pid and counted:
            _unregister_player_presence(services, tracked_pid)


@router.get("/api/events")
async def api_public_events(
    request: Request,
    playerId: str | None = None,
    services: ServiceContainer = Depends(get_services),
) -> StreamingResponse:
    clean_pid = sanitize_str(playerId, 64) or None if playerId else None
    return StreamingResponse(
        _sse_generator(
            request,
            services,
            services.runtime.hub.public_subscribers,
            include_secrets=False,
            player_id=clean_pid,
        ),
        media_type="text/event-stream; charset=utf-8",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


@router.get("/api/host/events")
async def api_host_events(
    request: Request,
    services: ServiceContainer = Depends(get_services),
) -> StreamingResponse:
    return StreamingResponse(
        _sse_generator(
            request,
            services,
            services.runtime.hub.host_subscribers,
            include_secrets=True,
        ),
        media_type="text/event-stream; charset=utf-8",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
