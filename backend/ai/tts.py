"""Microsoft Neural edge-tts synthesis with exact WordBoundary timestamps."""

from __future__ import annotations

from dataclasses import dataclass

import edge_tts

from backend.config import DEFAULT_EDGE_VOICE
from backend.schemas.common import WordTiming


@dataclass(frozen=True)
class EdgeTtsResult:
    audio_bytes: bytes
    duration_ms: int
    word_timings: list[WordTiming]
    media_type: str = "audio/mpeg"


async def synthesize_edge_tts(
    text: str,
    voice: str = DEFAULT_EDGE_VOICE,
) -> EdgeTtsResult:
    """Synthesize clue audio via Microsoft Neural edge-tts with exact WordBoundary timestamps."""
    clean_text = text.strip()
    if not clean_text:
        raise RuntimeError("TTS text cannot be empty")

    audio_chunks: list[bytes] = []
    word_timings: list[WordTiming] = []
    try:
        communicate = edge_tts.Communicate(
            clean_text,
            voice=voice,
            boundary="WordBoundary",
        )
        async for chunk in communicate.stream():
            chunk_type = chunk.get("type")
            if chunk_type == "audio":
                data = chunk.get("data")
                if data:
                    audio_chunks.append(data)
            elif chunk_type == "WordBoundary":
                raw_text = chunk.get("text")
                if raw_text is not None:
                    offset_ms = max(0, int(chunk.get("offset", 0)) // 10_000)
                    word_duration_ms = max(0, int(chunk.get("duration", 0)) // 10_000)
                    word_timings.append(
                        WordTiming(
                            text=str(raw_text),
                            offsetMs=offset_ms,
                            durationMs=word_duration_ms,
                        )
                    )
    except Exception as exc:
        raise RuntimeError(f"Edge TTS synthesis failed: {type(exc).__name__}") from None

    audio_bytes = b"".join(audio_chunks)
    if not audio_bytes:
        raise RuntimeError("Edge TTS returned no audio data")

    fallback_duration_ms = max(1000, len(clean_text.split()) * 320)
    if word_timings:
        last = word_timings[-1]
        computed_ms = last.offsetMs + last.durationMs
        duration_ms = computed_ms if computed_ms > 0 else fallback_duration_ms
    else:
        duration_ms = fallback_duration_ms

    return EdgeTtsResult(
        audio_bytes=audio_bytes,
        duration_ms=duration_ms,
        word_timings=word_timings,
        media_type="audio/mpeg",
    )
