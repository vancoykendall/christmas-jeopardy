"""
Optional local Speech-to-Text powered by MLX Whisper + PyAV (Apple Silicon).

All heavy/optional dependencies (mlx_whisper, av, numpy) are imported dynamically
inside helper functions so the server still starts cleanly on Windows/Intel machines
without Apple Silicon or the `local-stt` extra installed.
"""

from __future__ import annotations

import asyncio
import importlib
import importlib.util
import io
import logging
import os
import threading
import time
import weakref
from pathlib import Path
from typing import TYPE_CHECKING, Any

from backend.config import AI_CALL_TIMEOUT_S, LOCAL_MLX_WHISPER_MODEL

if TYPE_CHECKING:
    from backend.ai.llm import TranscriptionResult

logger = logging.getLogger("jeopardy.ai")

MLX_WHISPER_REPO = "mlx-community/whisper-base.en-mlx"
TARGET_SAMPLE_RATE = 16000

_mlx_locks: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock] = (
    weakref.WeakKeyDictionary()
)
_mlx_thread_lock = threading.Lock()


def _get_mlx_lock() -> asyncio.Lock:
    loop = asyncio.get_running_loop()
    lock = _mlx_locks.get(loop)
    if lock is None:
        lock = asyncio.Lock()
        _mlx_locks[loop] = lock
    return lock


def is_mlx_whisper_available() -> bool:
    """Return True when both `mlx_whisper` and `av` (PyAV) can be found."""
    return (
        importlib.util.find_spec("mlx_whisper") is not None
        and importlib.util.find_spec("av") is not None
    )


def is_mlx_whisper_cached() -> bool:
    """Fast zero-network check returning True when the full MLX Whisper snapshot is cached."""
    if not is_mlx_whisper_available():
        return False
    os.environ.setdefault("HF_HUB_DISABLE_IMPLICIT_TOKEN", "1")
    try:
        hf_hub: Any = importlib.import_module("huggingface_hub")
        snapshot_dir = hf_hub.snapshot_download(MLX_WHISPER_REPO, local_files_only=True)
        snap_path = Path(snapshot_dir)
        has_config = (snap_path / "config.json").is_file()
        has_weights = any(snap_path.glob("*.safetensors")) or any(snap_path.glob("*.npz"))
        return has_config and has_weights
    except Exception:
        return False


def prepare_mlx_whisper_sync() -> None:
    """Download MLX Whisper model files and run a tiny silent warmup."""
    with _mlx_thread_lock:
        os.environ.setdefault("HF_HUB_DISABLE_IMPLICIT_TOKEN", "1")
        hf_hub: Any = importlib.import_module("huggingface_hub")
        hf_hub.snapshot_download(MLX_WHISPER_REPO)

        mlx_whisper: Any = importlib.import_module("mlx_whisper")
        np: Any = importlib.import_module("numpy")
        mlx_whisper.transcribe(
            np.zeros(1600, dtype=np.float32),
            path_or_hf_repo=MLX_WHISPER_REPO,
            language="en",
            fp16=True,
        )


async def prepare_mlx_whisper() -> None:
    """Download and warm up MLX Whisper under the shared inference lock."""
    lock = _get_mlx_lock()
    async with lock:
        await asyncio.to_thread(prepare_mlx_whisper_sync)


def _decode_and_transcribe_sync(
    audio_bytes: bytes,
    media_type: str,
    *,
    category: str | None = None,
) -> str:
    with _mlx_thread_lock:
        os.environ.setdefault("HF_HUB_DISABLE_IMPLICIT_TOKEN", "1")
        av: Any = importlib.import_module("av")
        mlx_whisper: Any = importlib.import_module("mlx_whisper")
        np: Any = importlib.import_module("numpy")

        chunks: list[Any] = []
        resampler = av.AudioResampler(format="fltp", layout="mono", rate=TARGET_SAMPLE_RATE)

        with av.open(io.BytesIO(audio_bytes)) as container:
            if not container.streams.audio:
                logger.warning("MLX Whisper STT: no audio stream found (media_type=%s)", media_type)
                return ""
            for frame in container.decode(audio=0):
                for resampled in resampler.resample(frame):
                    arr = resampled.to_ndarray()
                    chunks.append(arr.reshape(-1))
            for resampled in resampler.resample(None):
                arr = resampled.to_ndarray()
                chunks.append(arr.reshape(-1))

        if not chunks:
            return ""

        audio_np = np.concatenate(chunks).astype(np.float32, copy=False)
        if audio_np.size == 0:
            return ""

        transcribe_kwargs: dict[str, Any] = {
            "path_or_hf_repo": MLX_WHISPER_REPO,
            "language": "en",
            "fp16": True,
        }
        clean_cat = category.strip() if category else ""
        if clean_cat:
            transcribe_kwargs["initial_prompt"] = f"Jeopardy category: {clean_cat}."

        result: Any = mlx_whisper.transcribe(audio_np, **transcribe_kwargs)
        if isinstance(result, dict):
            raw_text = result.get("text", "")
            return raw_text.strip() if isinstance(raw_text, str) else ""
        return ""


async def transcribe_mlx_whisper(
    audio_bytes: bytes,
    media_type: str,
    *,
    category: str | None = None,
) -> TranscriptionResult:
    """Decode audio in-memory via PyAV and transcribe locally with MLX Whisper."""
    from backend.ai.llm import TranscriptionResult

    if not audio_bytes:
        return TranscriptionResult(transcript="", intelligible=False)

    t0 = time.monotonic()
    logger.info(
        "MLX Whisper STT request -> repo=%s media_type=%s bytes=%d category=%r",
        MLX_WHISPER_REPO,
        media_type,
        len(audio_bytes),
        category,
    )
    async def _run_locked() -> str:
        lock = _get_mlx_lock()
        async with lock:
            return await asyncio.to_thread(
                _decode_and_transcribe_sync,
                audio_bytes,
                media_type,
                category=category,
            )

    transcript = await asyncio.wait_for(_run_locked(), timeout=AI_CALL_TIMEOUT_S)
    intelligible = bool(transcript)
    logger.info(
        "MLX Whisper STT done in %.0fms -> intelligible=%s transcript=%r",
        (time.monotonic() - t0) * 1000,
        intelligible,
        transcript,
    )
    return TranscriptionResult(
        transcript=transcript,
        intelligible=intelligible,
        model_used=LOCAL_MLX_WHISPER_MODEL,
    )
