"""FastAPI application factory, LocalWifiGuardMiddleware, lifespan, and static/SPA routes."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import replace

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from sqlmodel import delete
from starlette.types import ASGIApp, Receive, Scope, Send

from backend.config import AppSettings, load_env_files
from backend.db.engine import init_db
from backend.db.repositories import ensure_session
from backend.db.tables import BuzzEntry, Player
from backend.deps import ServiceContainer
from backend.logging_setup import attach_redact_filter_to_loggers, configure_logging
from backend.network import is_private_ipv4, resolve_network_urls
from backend.routers import ai, decks, host, player, public, realtime
from backend.runtime.container import AppRuntime


class LocalWifiGuardMiddleware:
    """Pure ASGI middleware so SSE StreamingResponse and WebSocket frames are never buffered."""

    def __init__(self, asgi_app: ASGIApp, runtime: AppRuntime) -> None:
        self.app = asgi_app
        self.runtime = runtime

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        scope_type = scope.get("type")
        if scope_type in ("http", "websocket") and not self.runtime.network.tunnel_active:
            client = scope.get("client")
            client_ip = (
                str(client[0])
                if isinstance(client, (tuple, list)) and len(client) >= 1 and client[0]
                else None
            )
            if not is_private_ipv4(client_ip):
                if scope_type == "websocket":
                    await send(
                        {
                            "type": "websocket.close",
                            "code": 1008,
                            "reason": "Local Wi-Fi access only.",
                        }
                    )
                    return
                resp = JSONResponse({"detail": "Local Wi-Fi access only."}, status_code=403)
                await resp(scope, receive, send)
                return
        await self.app(scope, receive, send)


def create_app(settings: AppSettings | None = None) -> FastAPI:
    """Construct and wire a complete Christmas Jeopardy FastAPI application."""
    cfg = settings if settings is not None else AppSettings.from_env()
    if cfg.load_dotenv_on_init:
        load_env_files()
    if cfg.configure_logging:
        configure_logging()

    # Keep create_app() free of subprocess calls; detect Wi-Fi lazily on startup if enabled
    initial_cfg = replace(cfg, detect_network=False)
    runtime = AppRuntime(initial_cfg)
    runtime.settings = cfg
    services = ServiceContainer(runtime)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
        if cfg.detect_network and not runtime.network.tunnel_active:
            runtime.network = resolve_network_urls(
                cfg.port,
                public_url=cfg.public_url,
                detect_network=True,
            )
        runtime.hub.set_loop(asyncio.get_running_loop())
        runtime.presence.clear()
        runtime.hub.clear()
        init_db(runtime.engine, cfg)
        attach_redact_filter_to_loggers()
        with runtime.open_session() as db:
            sess = ensure_session(db)
            changed = False
            if sess.view in ("title", "lobby"):
                db.exec(delete(BuzzEntry))
                db.exec(delete(Player))
                sess.active_player_id = None
                changed = True
            if services.decks.enforce_ai_host_voice_ready(db, sess):
                changed = True
            if changed:
                db.add(sess)
                db.commit()
        try:
            yield
        finally:
            runtime.shutdown()

    app = FastAPI(title="Christmas Jeopardy Local Server", lifespan=lifespan)
    app.state.runtime = runtime
    app.state.services = services
    app.add_middleware(LocalWifiGuardMiddleware, runtime=runtime)

    # Register API & realtime routers
    app.include_router(realtime.router)
    app.include_router(public.router)
    app.include_router(player.router)
    app.include_router(ai.router)
    app.include_router(host.router)
    app.include_router(decks.router)

    # Static assets & SPA fallback
    @app.get("/favicon.ico")
    async def get_favicon() -> Response:
        return Response(status_code=204)

    if cfg.game_images_dir.is_dir():
        app.mount("/game-images", StaticFiles(directory=cfg.game_images_dir), name="game-images")

    if (cfg.frontend_dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=cfg.frontend_dist / "assets"), name="assets")

    if (cfg.frontend_dist / "guide").is_dir():
        app.mount("/guide", StaticFiles(directory=cfg.frontend_dist / "guide"), name="guide")

    @app.get("/")
    @app.get("/board")
    @app.get("/host")
    @app.get("/host-answer-key.html")
    @app.get("/buzzer")
    @app.get("/play")
    async def serve_spa() -> FileResponse:
        index_file = cfg.frontend_dist / "index.html"
        if not index_file.is_file():
            raise HTTPException(
                status_code=503,
                detail="Frontend not built yet. Run: cd frontend && npm run build",
            )
        return FileResponse(index_file, headers={"Cache-Control": "no-cache"})

    return app
