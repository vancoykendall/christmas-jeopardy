"""AppRuntime container owning DB engine, hub, presence, timers, AI state, voice prep, and state_lock."""

from __future__ import annotations

import asyncio

from sqlalchemy import Engine
from sqlmodel import Session

from backend.config import AppSettings, NetworkUrls
from backend.db.engine import create_db_engine
from backend.network import resolve_network_urls
from backend.realtime.hub import RealtimeHub
from backend.realtime.presence import PresenceRegistry
from backend.runtime.ai_state import AiRuntimeState
from backend.runtime.timers import TimerRegistry
from backend.runtime.voice_prep import VoicePrepManager


class AppRuntime:
    """Per-application runtime state container (zero module-level mutable globals)."""

    def __init__(self, settings: AppSettings) -> None:
        self.settings = settings
        self.network: NetworkUrls = resolve_network_urls(
            settings.port,
            public_url=settings.public_url,
            detect_network=settings.detect_network,
        )
        self.engine: Engine = create_db_engine(settings.db_path)
        self.hub = RealtimeHub()
        self.presence = PresenceRegistry()
        self.timers = TimerRegistry()
        self.ai_state = AiRuntimeState()
        self.voice_prep = VoicePrepManager(settings.tts_cache_dir)
        self.state_lock = asyncio.Lock()

    def open_session(self) -> Session:
        return Session(self.engine)

    def shutdown(self) -> None:
        self.timers.cancel_all()
        self.voice_prep.cancel_all()
        self.ai_state.cancel_whisper_prepare()
        self.hub.clear()
        self.presence.clear()
        self.hub.set_loop(None)
