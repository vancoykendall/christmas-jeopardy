"""
Pydantic AI + Gemini helper module for AI Host Mode.

All AI operations use Gemini models via Pydantic AI (STT + Judge) and
google-genai (native Gemini TTS):
  - transcribe_audio(): audio bytes -> TranscriptionResult
  - judge_answer(): clue + expected answer + transcript -> JudgeDecision
  - synthesize_tts_wav(): clue text -> cached RIFF WAV bytes (24kHz 16-bit mono) + duration_ms

API keys are loaded from `.env` (gitignored) or the shell environment and are
never logged or returned to callers.
"""

from __future__ import annotations

import io
import os
import wave
from collections import OrderedDict
from typing import Literal

from dotenv import load_dotenv
from google import genai
from google.genai import types as genai_types
from pydantic import BaseModel, Field
from pydantic_ai import Agent, BinaryContent
from pydantic_ai.models import Model

load_dotenv()

DEFAULT_STT_MODEL = "google-gla:gemini-2.5-flash-lite"
DEFAULT_JUDGE_MODEL = "google-gla:gemini-2.5-flash-lite"
DEFAULT_TTS_MODEL = "gemini-2.5-flash-preview-tts"
DEFAULT_TTS_VOICE = "Kore"
TTS_SAMPLE_RATE = 24000
TTS_CHANNELS = 1
TTS_SAMPLE_WIDTH = 2
TTS_CACHE_MAX_ENTRIES = 64

_STT_INSTRUCTIONS = (
    "You transcribe a player's spoken Jeopardy answer from a short audio clip. "
    "Output the spoken words accurately without extra commentary. "
    "If the clip is silent, contains only background noise, or is completely unintelligible, "
    "return an empty transcript string and set intelligible=False."
)

_JUDGE_INSTRUCTIONS = (
    "You are a fair, upbeat Jeopardy game show judge evaluating a player's spoken answer "
    "that was transcribed by speech-to-text.\n"
    "Rules:\n"
    "- Accept the core correct answer even without strict 'What is' or 'Who is' phrasing.\n"
    "- Tolerate minor speech-to-text transcription quirks, homophones, filler words, articles, "
    "and slight phonetic misspellings of proper nouns.\n"
    "- Reject empty, vague, partial (when a specific full answer is required), or factually wrong answers.\n"
    "- Return a concise 1-sentence host-friendly reason.\n"
    "- When verdict is 'incorrect', do NOT reveal the expected answer in the reason so rebound players "
    "can still guess."
)


def _get_gemini_api_key() -> str | None:
    key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not key:
        return None
    stripped = key.strip()
    return stripped if stripped else None


def get_ai_status() -> dict[str, bool]:
    """Return safe status flags without ever exposing API key values."""
    return {"geminiKeyConfigured": _get_gemini_api_key() is not None}


class TranscriptionResult(BaseModel):
    transcript: str
    intelligible: bool


class JudgeDecision(BaseModel):
    verdict: Literal["correct", "incorrect"]
    confidence: float = Field(ge=0.0, le=1.0)
    reason: str


async def transcribe_audio(
    audio_bytes: bytes,
    media_type: str,
    model: str = DEFAULT_STT_MODEL,
    *,
    model_override: Model | str | None = None,
) -> TranscriptionResult:
    """Transcribe a player's spoken Jeopardy answer using Pydantic AI."""
    if not audio_bytes:
        return TranscriptionResult(transcript="", intelligible=False)

    target_model: Model | str = model_override if model_override is not None else model
    agent: Agent[None, TranscriptionResult] = Agent(
        target_model,
        output_type=TranscriptionResult,
        instructions=_STT_INSTRUCTIONS,
    )
    result = await agent.run(
        [
            "Transcribe the player's spoken Jeopardy answer accurately. "
            "Return empty string and intelligible=False if silent or unintelligible.",
            BinaryContent(data=audio_bytes, media_type=media_type or "audio/webm"),
        ]
    )
    return result.output


async def judge_answer(
    clue: str,
    expected_answer: str,
    category: str,
    transcript: str,
    model: str = DEFAULT_JUDGE_MODEL,
    *,
    model_override: Model | str | None = None,
) -> JudgeDecision:
    """Judge a transcribed Jeopardy answer using Pydantic AI."""
    target_model: Model | str = model_override if model_override is not None else model
    agent: Agent[None, JudgeDecision] = Agent(
        target_model,
        output_type=JudgeDecision,
        instructions=_JUDGE_INSTRUCTIONS,
    )
    prompt = (
        f"Category: {category}\n"
        f"Clue: {clue}\n"
        f"Expected Answer: {expected_answer}\n"
        f"Player's Spoken Transcript: {transcript}\n\n"
        "Decide whether the player's answer should be judged correct or incorrect."
    )
    result = await agent.run(prompt)
    return result.output


_tts_cache: OrderedDict[tuple[str, str, str], tuple[bytes, int]] = OrderedDict()


def _pcm_to_wav(
    pcm_bytes: bytes,
    sample_rate: int = TTS_SAMPLE_RATE,
    channels: int = TTS_CHANNELS,
    sample_width: int = TTS_SAMPLE_WIDTH,
) -> tuple[bytes, int]:
    """Wrap raw linear PCM bytes in a RIFF WAV container and return (wav_bytes, duration_ms)."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(sample_width)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    bytes_per_sec = sample_rate * channels * sample_width
    duration_ms = round((len(pcm_bytes) / bytes_per_sec) * 1000) if bytes_per_sec > 0 else 0
    return buf.getvalue(), max(0, duration_ms)


def _wav_duration_ms(wav_bytes: bytes) -> int:
    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        frames = wf.getnframes()
        rate = wf.getframerate()
    if rate <= 0:
        return 0
    return max(0, round((frames / rate) * 1000))


def _cache_put(key: tuple[str, str, str], value: tuple[bytes, int]) -> None:
    _tts_cache[key] = value
    _tts_cache.move_to_end(key)
    while len(_tts_cache) > TTS_CACHE_MAX_ENTRIES:
        _tts_cache.popitem(last=False)


async def synthesize_tts_wav(
    text: str,
    voice_name: str = DEFAULT_TTS_VOICE,
    model: str = DEFAULT_TTS_MODEL,
) -> tuple[bytes, int]:
    """Generate Gemini native TTS audio as RIFF WAV (24kHz 16-bit mono) with LRU caching."""
    clean_text = text.strip()
    if not clean_text:
        raise RuntimeError("TTS text cannot be empty")

    cache_key = (model, voice_name, clean_text)
    cached = _tts_cache.get(cache_key)
    if cached is not None:
        _tts_cache.move_to_end(cache_key)
        return cached

    api_key = _get_gemini_api_key()
    if api_key is None:
        raise RuntimeError("GEMINI_API_KEY is not configured")

    try:
        client = genai.Client(api_key=api_key)
        response = await client.aio.models.generate_content(
            model=model,
            contents=(
                "Read this Jeopardy clue clearly and naturally like a game show host, "
                f"without adding extra commentary:\n\n{clean_text}"
            ),
            config=genai_types.GenerateContentConfig(
                response_modalities=["AUDIO"],
                speech_config=genai_types.SpeechConfig(
                    voice_config=genai_types.VoiceConfig(
                        prebuilt_voice_config=genai_types.PrebuiltVoiceConfig(
                            voice_name=voice_name
                        )
                    )
                ),
            ),
        )
    except Exception as exc:
        raise RuntimeError(f"Gemini TTS request failed: {type(exc).__name__}") from None

    audio_bytes: bytes | None = None
    candidates = response.candidates or []
    for cand in candidates:
        content = cand.content
        if content is None or not content.parts:
            continue
        for part in content.parts:
            inline = part.inline_data
            if inline is not None and inline.data:
                audio_bytes = bytes(inline.data)
                break
        if audio_bytes is not None:
            break

    if not audio_bytes:
        raise RuntimeError("Gemini TTS returned no audio data")

    if audio_bytes[:4] == b"RIFF":
        wav_bytes = audio_bytes
        duration_ms = _wav_duration_ms(wav_bytes)
    else:
        wav_bytes, duration_ms = _pcm_to_wav(audio_bytes)

    result = (wav_bytes, duration_ms)
    _cache_put(cache_key, result)
    return result
