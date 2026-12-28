"""
Application configuration for Christmas Jeopardy.

Avoids import-time side effects (no ipconfig/ifconfig, no dotenv loading, no httpx patching).
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

DEFAULT_STT_MODEL = "google:gemini-3.5-flash-lite"
LOCAL_MLX_WHISPER_MODEL = "local:mlx-whisper"
STT_MODEL_OPTIONS: tuple[str, ...] = (
    LOCAL_MLX_WHISPER_MODEL,
    DEFAULT_STT_MODEL,
    "google:gemini-3.5-flash",
)
DEFAULT_JUDGE_MODEL = "google-decisions:gemini-decision-2"
FALLBACK_JUDGE_MODEL = "google:gemini-3.5-flash-lite"
JUDGE_MODEL_OPTIONS: tuple[str, ...] = (
    DEFAULT_JUDGE_MODEL,
    FALLBACK_JUDGE_MODEL,
)
DEFAULT_CARD_PICK_MODEL = "google-decisions:gemini-decision-2"
FALLBACK_CARD_PICK_MODEL = "google-decisions:gemini-decision-1"
DEFAULT_EDGE_VOICE = "en-US-GuyNeural"
AI_CALL_TIMEOUT_S = 10.0
EDGE_VOICE_OPTIONS: tuple[str, ...] = (
    "en-US-GuyNeural",
    "en-US-JennyNeural",
    "en-US-AriaNeural",
)

AI_MAX_AUDIO_BYTES = 5 * 1024 * 1024
AI_EARLY_BUZZ_LEAD_MS = 500
AI_NO_BUZZ_TIMEOUT_S = 15.0
AI_AUTO_CLOSE_DELAY_S = 4.0
AI_VERDICT_CLEAR_DELAY_S = 2.5
AI_ROUND_TRANSITION_DELAY_S = 10.0
AI_FINAL_CLUE_DELAY_S = 3.0
AI_FINAL_RESULTS_DELAY_S = 10.0
AI_MIC_PAUSED_MSG = "Game paused — waiting for all players to enable their microphone."
HOST_EVENTS_LIMIT = 100


def load_env_files() -> None:
    """Load .env into process environment and mirror GEMINI_API_KEY -> GOOGLE_API_KEY."""
    load_dotenv()
    os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")
    if os.environ.get("GEMINI_API_KEY") and not os.environ.get("GOOGLE_API_KEY"):
        os.environ["GOOGLE_API_KEY"] = os.environ["GEMINI_API_KEY"]


@dataclass
class NetworkUrls:
    wifi_iface: str = "loopback"
    wifi_ip: str = "127.0.0.1"
    port: int = 3030
    tunnel_active: bool = False
    board_url: str = "http://127.0.0.1:3030/"
    host_url: str = "http://127.0.0.1:3030/host"
    buzzer_url: str = "http://127.0.0.1:3030/buzzer"

    def set_public_base_url(self, base_url: str) -> None:
        clean = base_url.strip().rstrip("/")
        if not clean:
            return
        self.tunnel_active = True
        self.board_url = f"{clean}/"
        self.host_url = f"{clean}/host"
        self.buzzer_url = f"{clean}/buzzer"


@dataclass
class AppSettings:
    base_dir: Path = BASE_DIR
    db_path: Path = field(default_factory=lambda: BASE_DIR / "jeopardy.db")
    games_dir: Path = field(default_factory=lambda: BASE_DIR / "games")
    tts_cache_dir: Path = field(default_factory=lambda: BASE_DIR / "tts_cache")
    public_dir: Path = field(default_factory=lambda: BASE_DIR / "public")
    frontend_dist: Path = field(default_factory=lambda: BASE_DIR / "frontend" / "dist")
    alembic_ini_path: Path = field(default_factory=lambda: BASE_DIR / "alembic.ini")
    alembic_dir: Path = field(default_factory=lambda: BASE_DIR / "alembic")
    port: int = 3030
    public_url: str = ""
    detect_network: bool = True
    configure_logging: bool = True
    load_dotenv_on_init: bool = True
    # Timing overrides (useful for deterministic fast tests)
    ai_no_buzz_timeout_s: float = AI_NO_BUZZ_TIMEOUT_S
    ai_auto_close_delay_s: float = AI_AUTO_CLOSE_DELAY_S
    ai_verdict_clear_delay_s: float = AI_VERDICT_CLEAR_DELAY_S
    ai_round_transition_delay_s: float = AI_ROUND_TRANSITION_DELAY_S
    ai_final_clue_delay_s: float = AI_FINAL_CLUE_DELAY_S
    ai_final_results_delay_s: float = AI_FINAL_RESULTS_DELAY_S
    dd_intro_delay_s: float = 1.8

    @property
    def game_images_dir(self) -> Path:
        return self.public_dir / "game-images"

    @classmethod
    def from_env(cls) -> AppSettings:
        port = int(os.environ.get("PORT", "3030"))
        public_url = os.environ.get("PUBLIC_URL", "").strip().rstrip("/")
        return cls(port=port, public_url=public_url)
