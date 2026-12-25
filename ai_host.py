"""
Pydantic AI + Gemini + Microsoft Neural edge-tts helper module for AI Host Mode.

AI operations:
  - transcribe_audio(): audio bytes -> TranscriptionResult (Gemini via Pydantic AI)
  - judge_answer(): clue + expected answer + transcript -> JudgeDecision (Gemini via Pydantic AI)
  - pick_board_card(): board state + transcript -> CardPickDecision (Gemini via Pydantic AI)
  - synthesize_edge_tts(): clue text -> cached MP3 bytes + exact WordBoundary timestamps + duration_ms

API keys are loaded from `.env` (gitignored) or the shell environment and are
never logged or returned to callers.
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import os
import time
import wave
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Literal

import edge_tts
from dotenv import load_dotenv
from google import genai
from google.genai import types as genai_types
from pydantic import BaseModel, Field, create_model
from pydantic_ai import Agent, BinaryContent
from pydantic_ai.models import Model

from models import WordTiming

load_dotenv()
os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")
# Pydantic AI's google-decisions:* provider reads GOOGLE_API_KEY; mirror GEMINI_API_KEY if set.
if os.environ.get("GEMINI_API_KEY") and not os.environ.get("GOOGLE_API_KEY"):
    os.environ["GOOGLE_API_KEY"] = os.environ["GEMINI_API_KEY"]

logger = logging.getLogger("jeopardy.ai")

DEFAULT_STT_MODEL = "google:gemini-3.5-flash-lite"
DEFAULT_JUDGE_MODEL = "google:gemini-3.5-flash-lite"
DEFAULT_EDGE_VOICE = "en-US-GuyNeural"
EDGE_VOICE_OPTIONS: tuple[str, ...] = (
    "en-US-GuyNeural",
    "en-US-JennyNeural",
    "en-US-AriaNeural",
)
DEFAULT_TTS_MODEL = "gemini-omni-1.2-flash"
DEFAULT_TTS_VOICE = "Kore"
TTS_SAMPLE_RATE = 24000
TTS_CHANNELS = 1
TTS_SAMPLE_WIDTH = 2
TTS_CACHE_MAX_ENTRIES = 64
EDGE_TTS_CACHE_MAX_ENTRIES = 128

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

_PICK_INSTRUCTIONS = (
    "You are a friendly Jeopardy game show host interpreting a player's spoken request "
    "to pick a clue card from the board.\n"
    "You are given the current round's categories (with catIdx and title) and clues "
    "(with clueIdx, value, and played flag), plus the player's spoken transcript.\n"
    "Rules:\n"
    "- Match natural or fuzzy spoken Jeopardy picks (e.g. 'Movies for 400', 'Space 200', "
    "'top clue in Animals', 'bottom of History', 'give me the 600 dollar science one').\n"
    "- Ignore minor speech-to-text quirks, homophones, filler words, or currency symbols.\n"
    "- If the requested card matches a single clue and played=true, return "
    "status='already_played' with its catIdx and clueIdx and a polite 1-sentence host reason "
    "(e.g. 'Test: Space for $200 has already been played — please choose another card.').\n"
    "- If the category or amount is missing, vague, or could match multiple unplayed clues, "
    "return status='ambiguous' with catIdx=None, clueIdx=None and ask the player to clarify.\n"
    "- If nothing on the board matches the spoken request, return status='not_found' with "
    "catIdx=None, clueIdx=None and a polite 1-sentence host reason.\n"
    "- When valid and unplayed, return status='valid' with the exact catIdx and clueIdx and "
    "an upbeat 1-sentence host line (e.g. 'Opening Test: Space for $200!')."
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


class BoardClueOption(BaseModel):
    clueIdx: int
    value: int
    played: bool


class BoardCategoryOption(BaseModel):
    catIdx: int
    title: str
    clues: list[BoardClueOption]


class DecisionJudgeVerdict(BaseModel):
    verdict: Literal["correct", "incorrect"] = Field(
        description=(
            "Return 'correct' if the player's spoken answer matches the expected Jeopardy answer "
            "(accepting core answers without 'What is/Who is' and minor STT quirks), otherwise 'incorrect'."
        )
    )
    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Confidence in the verdict from 0.0 (unsure) to 1.0 (certain).",
    )


class DecisionCardPickBase(BaseModel):
    status: Literal["valid", "already_played", "ambiguous", "not_found"]
    catIdx: int | None = None
    clueIdx: int | None = None


def build_decision_card_pick_model(
    categories: list[BoardCategoryOption],
) -> type[DecisionCardPickBase]:
    """Build a DecisionCardPick Pydantic model whose Literal bounds match the live board."""
    num_cats = len(categories)
    max_clues = max((len(cat.clues) for cat in categories), default=0)

    literal_factory: Any = Literal
    cat_type: Any = literal_factory[tuple(range(num_cats))] | None if num_cats > 0 else None
    clue_type: Any = literal_factory[tuple(range(max_clues))] | None if max_clues > 0 else None

    cat_desc = (
        f"0-based category index (0-{num_cats - 1}) of the matched clue, or None if ambiguous/not_found."
        if num_cats > 0
        else "Always None when the board has no categories."
    )
    clue_desc = (
        f"0-based clue row index (0-{max_clues - 1}) of the matched clue, or None if ambiguous/not_found."
        if max_clues > 0
        else "Always None when the board has no clues."
    )

    return create_model(
        "DecisionCardPick",
        __base__=DecisionCardPickBase,
        status=(
            Literal["valid", "already_played", "ambiguous", "not_found"],
            Field(
                description=(
                    "'valid' if the spoken pick uniquely identifies an unplayed clue (played=false); "
                    "'already_played' if it matches a clue with played=true; "
                    "'ambiguous' if category or dollar amount is unclear/missing; "
                    "'not_found' if nothing on the board matches."
                )
            ),
        ),
        catIdx=(cat_type, Field(default=None, description=cat_desc)),
        clueIdx=(clue_type, Field(default=None, description=clue_desc)),
    )


DecisionCardPick = build_decision_card_pick_model(
    [
        BoardCategoryOption(
            catIdx=i,
            title="",
            clues=[BoardClueOption(clueIdx=j, value=0, played=False) for j in range(5)],
        )
        for i in range(5)
    ]
)


def _is_decision_model(model: Model | str) -> bool:
    return isinstance(model, str) and model.startswith("google-decisions:")


def _format_decision_pick_reason(
    categories: list[BoardCategoryOption],
    currency: str,
    status: Literal["valid", "already_played", "ambiguous", "not_found"],
    cat_idx: int | None,
    clue_idx: int | None,
) -> str:
    label: str | None = None
    if cat_idx is not None and clue_idx is not None:
        cat = next((c for c in categories if c.catIdx == cat_idx), None)
        if cat is not None:
            clue = next((cl for cl in cat.clues if cl.clueIdx == clue_idx), None)
            if clue is not None:
                label = f"{cat.title} for {currency}{clue.value}"
    if status == "valid":
        return f"Opening {label}!" if label else "Opening your selected card!"
    if status == "already_played":
        return (
            f"{label} has already been played — please pick another card."
            if label
            else "That card has already been played — please pick another."
        )
    if status == "ambiguous":
        return "Could you clarify both the category and dollar amount?"
    return "Couldn't match that to a card on the board — try naming the category and amount."


class CardPickDecision(BaseModel):
    status: Literal["valid", "already_played", "ambiguous", "not_found"]
    catIdx: int | None = None
    clueIdx: int | None = None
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
    t0 = time.monotonic()
    logger.info("STT request -> model=%s media_type=%s bytes=%d", target_model, media_type, len(audio_bytes))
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
    logger.info(
        "STT done in %.0fms -> intelligible=%s transcript=%r",
        (time.monotonic() - t0) * 1000,
        result.output.intelligible,
        result.output.transcript,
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
    t0 = time.monotonic()
    logger.info("Judge request -> model=%s category=%r transcript=%r", target_model, category, transcript)
    prompt = (
        f"Category: {category}\n"
        f"Clue: {clue}\n"
        f"Expected Answer: {expected_answer}\n"
        f"Player's Spoken Transcript: {transcript}\n\n"
        "Decide whether the player's answer should be judged correct or incorrect."
    )
    if _is_decision_model(target_model):
        decision_agent: Agent[None, DecisionJudgeVerdict] = Agent(
            target_model,
            output_type=DecisionJudgeVerdict,
            instructions=_JUDGE_INSTRUCTIONS,
        )
        decision_res = await decision_agent.run(prompt)
        out = decision_res.output
        pct = round(out.confidence * 100)
        reason = (
            f"Accepted ({pct}% confidence)."
            if out.verdict == "correct"
            else f"Ruled incorrect ({pct}% confidence)."
        )
        decision = JudgeDecision(verdict=out.verdict, confidence=out.confidence, reason=reason)
    else:
        agent: Agent[None, JudgeDecision] = Agent(
            target_model,
            output_type=JudgeDecision,
            instructions=_JUDGE_INSTRUCTIONS,
        )
        result = await agent.run(prompt)
        decision = result.output
    logger.info(
        "Judge done in %.0fms -> verdict=%s confidence=%.2f reason=%r",
        (time.monotonic() - t0) * 1000,
        decision.verdict,
        decision.confidence,
        decision.reason,
    )
    return decision


async def pick_board_card(
    categories: list[BoardCategoryOption],
    transcript: str,
    currency: str = "$",
    model: str = DEFAULT_JUDGE_MODEL,
    *,
    model_override: Model | str | None = None,
) -> CardPickDecision:
    """Interpret a player's spoken board pick using Pydantic AI."""
    target_model: Model | str = model_override if model_override is not None else model
    t0 = time.monotonic()
    logger.info("CardPick request -> model=%s transcript=%r", target_model, transcript)
    board_json = json.dumps(
        [cat.model_dump() for cat in categories],
        ensure_ascii=False,
    )
    prompt = (
        f"Currency: {currency}\n"
        f"Board State (JSON): {board_json}\n"
        f"Player's Spoken Pick: {transcript}\n\n"
        "Choose the matching clue card or explain why it cannot be opened."
    )
    if _is_decision_model(target_model):
        decision_model = build_decision_card_pick_model(categories)
        decision_agent: Agent[None, DecisionCardPickBase] = Agent(
            target_model,
            output_type=decision_model,
            instructions=_PICK_INSTRUCTIONS,
        )
        decision_res = await decision_agent.run(prompt)
        out = decision_res.output
        reason = _format_decision_pick_reason(
            categories, currency, out.status, out.catIdx, out.clueIdx
        )
        decision = CardPickDecision(
            status=out.status,
            catIdx=out.catIdx,
            clueIdx=out.clueIdx,
            reason=reason,
        )
    else:
        agent: Agent[None, CardPickDecision] = Agent(
            target_model,
            output_type=CardPickDecision,
            instructions=_PICK_INSTRUCTIONS,
        )
        result = await agent.run(prompt)
        decision = result.output
    logger.info(
        "CardPick done in %.0fms -> status=%s cat=%s clue=%s reason=%r",
        (time.monotonic() - t0) * 1000,
        decision.status,
        decision.catIdx,
        decision.clueIdx,
        decision.reason,
    )
    return decision


@dataclass(frozen=True)
class EdgeTtsResult:
    audio_bytes: bytes
    duration_ms: int
    word_timings: list[WordTiming]
    media_type: str = "audio/mpeg"


_edge_tts_cache: OrderedDict[tuple[str, str], EdgeTtsResult] = OrderedDict()
_edge_tts_inflight: dict[tuple[str, str], asyncio.Task[EdgeTtsResult]] = {}
_tts_cache: OrderedDict[tuple[str, str, str], tuple[bytes, int]] = OrderedDict()
_genai_clients: dict[str, genai.Client] = {}


def _edge_cache_put(key: tuple[str, str], value: EdgeTtsResult) -> None:
    _edge_tts_cache[key] = value
    _edge_tts_cache.move_to_end(key)
    while len(_edge_tts_cache) > EDGE_TTS_CACHE_MAX_ENTRIES:
        _edge_tts_cache.popitem(last=False)


async def _synthesize_edge_tts_uncached(clean_text: str, voice: str) -> EdgeTtsResult:
    t0 = time.monotonic()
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

    result = EdgeTtsResult(
        audio_bytes=audio_bytes,
        duration_ms=duration_ms,
        word_timings=word_timings,
        media_type="audio/mpeg",
    )
    _edge_cache_put((voice, clean_text), result)
    logger.info(
        "Edge TTS synthesized in %.0fms -> voice=%s bytes=%d words=%d duration_ms=%d",
        (time.monotonic() - t0) * 1000,
        voice,
        len(audio_bytes),
        len(word_timings),
        duration_ms,
    )
    return result


async def synthesize_edge_tts(
    text: str,
    voice: str = DEFAULT_EDGE_VOICE,
) -> EdgeTtsResult:
    """Synthesize clue audio via Microsoft Neural edge-tts with exact WordBoundary timestamps."""
    clean_text = text.strip()
    if not clean_text:
        raise RuntimeError("TTS text cannot be empty")

    cache_key = (voice, clean_text)
    cached = _edge_tts_cache.get(cache_key)
    if cached is not None:
        _edge_tts_cache.move_to_end(cache_key)
        return cached

    loop = asyncio.get_running_loop()
    existing = _edge_tts_inflight.get(cache_key)
    if existing is not None and not existing.done() and existing.get_loop() is loop:
        return await asyncio.shield(existing)

    task = asyncio.create_task(_synthesize_edge_tts_uncached(clean_text, voice))
    _edge_tts_inflight[cache_key] = task

    def _clear_inflight(done_task: asyncio.Task[EdgeTtsResult]) -> None:
        if _edge_tts_inflight.get(cache_key) is done_task:
            _edge_tts_inflight.pop(cache_key, None)
        if not done_task.cancelled():
            done_task.exception()

    task.add_done_callback(_clear_inflight)
    return await asyncio.shield(task)


def _get_genai_client(api_key: str) -> genai.Client:
    """Reuse a cached google-genai Client per API key."""
    client = _genai_clients.get(api_key)
    if client is None:
        client = genai.Client(api_key=api_key)
        _genai_clients[api_key] = client
    return client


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
        client = _get_genai_client(api_key)
        response = await client.aio.models.generate_content(
            model=model,
            contents=(
                "Read this Jeopardy clue clearly and naturally like a game show host, "
                f"without adding extra commentary:\n\n{clean_text}"
            ),
            config=genai_types.GenerateContentConfig(
                response_modalities=["AUDIO"],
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
