"""FastAPI dependency injection helpers and ServiceContainer."""

from __future__ import annotations

from collections.abc import Generator
from typing import cast

from fastapi import Depends, Request
from sqlmodel import Session
from starlette.requests import HTTPConnection

from backend.runtime.container import AppRuntime
from backend.services.ai_orchestrator import AiOrchestratorService
from backend.services.buzzer import BuzzerService
from backend.services.decks import DeckService
from backend.services.events import EventLogService
from backend.services.final_jeopardy import FinalJeopardyService
from backend.services.game import GameEngineService
from backend.services.snapshot import SnapshotBuilder


class ServiceContainer:
    """Wires all domain services for a given AppRuntime with zero circular imports."""

    def __init__(self, runtime: AppRuntime) -> None:
        self.runtime = runtime
        self.snapshots = SnapshotBuilder(runtime)
        self.events = EventLogService(runtime, self.snapshots)
        self.decks = DeckService(runtime, self.snapshots)
        self.game = GameEngineService(runtime, self.snapshots, self.events, self.decks)
        self.buzzer = BuzzerService(runtime, self.snapshots)
        self.final_jeopardy = FinalJeopardyService(runtime, self.snapshots, self.events)
        self.ai = AiOrchestratorService(runtime, self.snapshots, self.events, self.game)

        self.game.bind_ai(self.ai)
        self.buzzer.bind_ai(self.ai)
        self.final_jeopardy.bind_ai(self.ai)
        self.events.bind_ai(self.ai)


def get_runtime(conn: HTTPConnection) -> AppRuntime:
    return cast(AppRuntime, conn.app.state.runtime)


def get_services(conn: HTTPConnection) -> ServiceContainer:
    return cast(ServiceContainer, conn.app.state.services)


def get_db(request: Request) -> Generator[Session, None, None]:
    runtime = get_runtime(request)
    with runtime.open_session() as db:
        yield db


DbDep = Depends(get_db)
RuntimeDep = Depends(get_runtime)
ServicesDep = Depends(get_services)
