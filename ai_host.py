"""
Pydantic AI + Gemini + Microsoft Neural edge-tts helper module for AI Host Mode.

AI operations:
  - transcribe_audio(): audio bytes -> TranscriptionResult (Gemini via Pydantic AI)
  - judge_answer(): clue + expected answer + transcript -> JudgeDecision (Gemini via Pydantic AI)
  - pick_board_card(): board state + transcript -> CardPickDecision (Gemini via Pydantic AI)
  - prepare_deck_voice(): synthesize & persist per-deck MP3 + exact WordBoundary timestamps on disk
  - load_prepared_clue_tts(): 0ms disk load of prepared MP3 bytes + WordBoundary timings

API keys are loaded from `.env` (gitignored) or the shell environment and are
never logged or returned to callers.
"""

from __future__ import annotations

import asyncio
import hashlib
import inspect
import json
import logging
import os
import re
import shutil
import time
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import edge_tts
from dotenv import load_dotenv
from google.genai.types import ThinkingLevel
from pydantic import BaseModel, Field, create_model
from pydantic_ai import Agent, BinaryContent
from pydantic_ai.models import Model
from pydantic_ai.models.google import GoogleModelSettings

from models import GameData, WordTiming

load_dotenv()
os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")
# Pydantic AI's google-decisions:* provider reads GOOGLE_API_KEY; mirror GEMINI_API_KEY if set.
if os.environ.get("GEMINI_API_KEY") and not os.environ.get("GOOGLE_API_KEY"):
    os.environ["GOOGLE_API_KEY"] = os.environ["GEMINI_API_KEY"]

logger = logging.getLogger("jeopardy.ai")

BASE_DIR = Path(__file__).resolve().parent
TTS_CACHE_DIR = BASE_DIR / "tts_cache"

DEFAULT_STT_MODEL = "google:gemini-3.5-flash-lite"
DEFAULT_JUDGE_MODEL = "google:gemini-3.8-flash"
FALLBACK_JUDGE_MODEL = "google:gemini-3.5-flash-lite"
DEFAULT_CARD_PICK_MODEL = "google-decisions:gemini-decision-2"
DEFAULT_EDGE_VOICE = "en-US-GuyNeural"
AI_CALL_TIMEOUT_S = 10.0
EDGE_VOICE_OPTIONS: tuple[str, ...] = (
    "en-US-GuyNeural",
    "en-US-JennyNeural",
    "en-US-AriaNeural",
)

_STT_INSTRUCTIONS = (
    "You transcribe a player's spoken Jeopardy answer from a short audio clip. "
    "Output the spoken words accurately without extra commentary. "
    "If the clip is silent, contains only background noise, or is completely unintelligible, "
    "return an empty transcript string and set intelligible=False."
)

_JUDGE_INSTRUCTIONS = (
    "You are an official Jeopardy! game show judge evaluating a player's spoken (STT-transcribed) "
    "or written Final Jeopardy response.\n"
    "Follow official Jeopardy! judging rules:\n"
    "1. Question Phrasing: Any interrogative form ('What is', 'Who is', 'Where is', etc.) is acceptable "
    "regardless of whether the subject is a person or thing. For casual home play, also accept a direct "
    "core answer without 'What is/Who is' unless the category specifically requires phrasing.\n"
    "2. Last Names & Extra Info: A last name alone is CORRECT whenever it unambiguously identifies the "
    "person (unless the category explicitly asks for full/first names or multiple famous figures share "
    "that surname in the same context, e.g., Roosevelt, Adams, Johnson). However, if the player "
    "volunteers a first name or extra detail that is WRONG, the entire response is INCORRECT.\n"
    "3. Articles & Titles: Omitting or swapping a leading article ('The', 'A', 'An') at the start of a "
    "title or proper noun is CORRECT (e.g., 'Grapes of Wrath' for 'The Grapes of Wrath'). Internal/core "
    "words of a title must be accurate—do not accept a different title or missing essential words unless "
    "unambiguously the exact same work.\n"
    "4. Phonetic & STT Rule: Follow Jeopardy!'s phonetic standard—if a spelling or speech-to-text "
    "transcription sounds phonetically identical to the right answer (homophones, minor STT quirks, "
    "filler words), rule it CORRECT. Reject responses that alter core consonant sounds into a different "
    "word, name, or entity.\n"
    "5. Self-Correction: If the player stumbles and immediately corrects themselves in the same response "
    "(e.g., 'Dasher—no, Rudolph!'), judge their final corrected answer.\n"
    "6. Output: Reject empty, vague, or factually wrong responses. Return a concise 1-sentence host-friendly "
    "reason. When verdict is 'incorrect', NEVER reveal the expected answer in the reason so rebound "
    "players can still guess."
)

_PICK_INSTRUCTIONS = (
    "You are a friendly Jeopardy game show host interpreting a player's spoken request "
    "to pick a clue card from the board.\n"
    "You are given the current round's categories (with catIdx and title) and clues "
    "(with clueIdx and value), plus the player's spoken transcript.\n"
    "Your ONLY job is to map the spoken request to the matching card on the board.\n"
    "Rules:\n"
    "- Match natural or fuzzy spoken Jeopardy picks (e.g. 'Movies for 400', 'Space 200', "
    "'top clue in Animals', 'bottom of History', 'give me the 600 dollar science one').\n"
    "- Ignore minor speech-to-text quirks, homophones, filler words, or currency symbols.\n"
    "- If the spoken request uniquely identifies a card on the board, return "
    "status='matched' with the exact catIdx and clueIdx and a short host line "
    "(e.g. 'Selected Test: Space for $200.').\n"
    "- If the category or amount is missing, vague, or could match multiple clues, "
    "return status='ambiguous' with catIdx=None, clueIdx=None and ask the player to clarify.\n"
    "- If nothing on the board matches the spoken request, return status='not_found' with "
    "catIdx=None, clueIdx=None and a polite 1-sentence host reason."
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
    status: Literal["matched", "ambiguous", "not_found"]
    catIdx: int | None = None
    clueIdx: int | None = None


def build_decision_card_pick_model(
    categories: list[BoardCategoryOption],
) -> type[DecisionCardPickBase]:
    """Build a DecisionCardPick Pydantic model whose Literal bounds match the live board."""
    num_cats = max(2, len(categories))
    max_clues = max(2, max((len(cat.clues) for cat in categories), default=0))

    literal_factory: Any = Literal
    cat_type: Any = literal_factory[tuple(range(num_cats))] | None
    clue_type: Any = literal_factory[tuple(range(max_clues))] | None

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
            Literal["matched", "ambiguous", "not_found"],
            Field(
                description=(
                    "'matched' if the spoken pick uniquely identifies a card on the board; "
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
            clues=[BoardClueOption(clueIdx=j, value=0) for j in range(5)],
        )
        for i in range(5)
    ]
)


def _is_decision_model(model: Model | str) -> bool:
    return isinstance(model, str) and model.startswith("google-decisions:")


def _fast_google_settings(model: Model | str) -> GoogleModelSettings | None:
    """Keep thinking models (helium, 3.8-flash, etc.) fast with LOW thinking effort."""
    if not isinstance(model, str) or not model.startswith("google:"):
        return None
    if any(k in model for k in ("hydrogen", "helium", "3.8-flash", "3.5-flash", "2.5-pro", "3.1-pro")):
        return GoogleModelSettings(google_thinking_config={"thinking_level": ThinkingLevel.LOW})
    return None


def _format_decision_pick_reason(
    categories: list[BoardCategoryOption],
    currency: str,
    status: Literal["matched", "ambiguous", "not_found"],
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
    if status == "matched":
        return f"Opening {label}!" if label else "Opening your selected card!"
    if status == "ambiguous":
        return "Could you clarify both the category and dollar amount?"
    return "Couldn't match that to a card on the board — try naming the category and amount."


class CardPickDecision(BaseModel):
    status: Literal["matched", "ambiguous", "not_found"]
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
    result = await asyncio.wait_for(
        agent.run(
            [
                "Transcribe the player's spoken Jeopardy answer accurately. "
                "Return empty string and intelligible=False if silent or unintelligible.",
                BinaryContent(data=audio_bytes, media_type=media_type or "audio/webm"),
            ]
        ),
        timeout=AI_CALL_TIMEOUT_S,
    )
    logger.info(
        "STT done in %.0fms -> intelligible=%s transcript=%r",
        (time.monotonic() - t0) * 1000,
        result.output.intelligible,
        result.output.transcript,
    )
    return result.output


async def _run_judge_once(target_model: Model | str, prompt: str) -> JudgeDecision:
    if _is_decision_model(target_model):
        decision_agent: Agent[None, DecisionJudgeVerdict] = Agent(
            target_model,
            output_type=DecisionJudgeVerdict,
            instructions=_JUDGE_INSTRUCTIONS,
        )
        decision_res = await asyncio.wait_for(decision_agent.run(prompt), timeout=AI_CALL_TIMEOUT_S)
        out = decision_res.output
        pct = round(out.confidence * 100)
        reason = (
            f"Accepted ({pct}% confidence)."
            if out.verdict == "correct"
            else f"Ruled incorrect ({pct}% confidence)."
        )
        return JudgeDecision(verdict=out.verdict, confidence=out.confidence, reason=reason)
    agent: Agent[None, JudgeDecision] = Agent(
        target_model,
        output_type=JudgeDecision,
        instructions=_JUDGE_INSTRUCTIONS,
    )
    result = await asyncio.wait_for(
        agent.run(prompt, model_settings=_fast_google_settings(target_model)),
        timeout=AI_CALL_TIMEOUT_S,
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
    """Judge a transcribed Jeopardy answer using Pydantic AI (with fallback to gemini-3.8-flash)."""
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
    try:
        decision = await _run_judge_once(target_model, prompt)
    except Exception as exc:
        if model_override is not None:
            raise
        fallbacks = [
            m
            for m in (FALLBACK_JUDGE_MODEL, DEFAULT_CARD_PICK_MODEL)
            if m != target_model
        ]
        last_exc: Exception = exc
        decision_opt: JudgeDecision | None = None
        for fb in fallbacks:
            logger.warning(
                "Judge model=%s failed (%s); falling back to %s",
                target_model,
                type(last_exc).__name__,
                fb,
            )
            try:
                decision_opt = await _run_judge_once(fb, prompt)
                break
            except Exception as fb_exc:
                last_exc = fb_exc
        if decision_opt is None:
            raise last_exc
        decision = decision_opt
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
    model: str = DEFAULT_CARD_PICK_MODEL,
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
        decision_res = await asyncio.wait_for(decision_agent.run(prompt), timeout=AI_CALL_TIMEOUT_S)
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
        result = await asyncio.wait_for(
            agent.run(prompt, model_settings=_fast_google_settings(target_model)),
            timeout=AI_CALL_TIMEOUT_S,
        )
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


def _safe_deck_id(deck_id: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", deck_id.strip()).strip("-")
    return slug[:64] or "default"


def _deck_cache_dir(deck_id: str) -> Path:
    return TTS_CACHE_DIR / _safe_deck_id(deck_id)


def _clue_text_hash(clue_text: str) -> str:
    return hashlib.sha256(clue_text.strip().encode("utf-8")).hexdigest()


def collect_deck_clues(game_data: GameData | Mapping[str, Any]) -> list[tuple[str, str]]:
    """Return all (key, clue_text) pairs across rounds plus ('final', clue) if Final Jeopardy exists."""
    clues: list[tuple[str, str]] = []
    rounds = game_data.get("rounds")
    if isinstance(rounds, list):
        for r_idx, rnd in enumerate(rounds):
            if not isinstance(rnd, Mapping):
                continue
            categories = rnd.get("categories")
            if not isinstance(categories, list):
                continue
            for c_idx, cat in enumerate(categories):
                if not isinstance(cat, Mapping):
                    continue
                cat_clues = cat.get("clues")
                if not isinstance(cat_clues, list):
                    continue
                for cl_idx, clue in enumerate(cat_clues):
                    if not isinstance(clue, Mapping):
                        continue
                    text = str(clue.get("clue", "")).strip()
                    if text:
                        clues.append((f"{r_idx}:{c_idx}:{cl_idx}", text))
    fj = game_data.get("finalJeopardy")
    if isinstance(fj, Mapping):
        fj_text = str(fj.get("clue", "")).strip()
        if fj_text:
            clues.append(("final", fj_text))
    return clues


def _load_manifest(deck_dir: Path) -> dict[str, Any] | None:
    manifest_path = deck_dir / "manifest.json"
    if not manifest_path.is_file():
        return None
    try:
        raw: Any = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(raw, dict):
        return None
    entries = raw.get("entries")
    if not isinstance(entries, dict):
        return None
    return raw


def _write_manifest_atomic(deck_dir: Path, manifest: dict[str, Any]) -> None:
    deck_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = deck_dir / "manifest.json"
    tmp_path = deck_dir / f".manifest.{os.getpid()}.{time.monotonic_ns()}.tmp"
    try:
        tmp_path.write_text(
            json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        os.replace(tmp_path, manifest_path)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def _is_valid_manifest_entry(deck_dir: Path, entry: Any, expected_hash: str) -> bool:
    if not isinstance(entry, dict):
        return False
    if entry.get("textHash") != expected_hash:
        return False
    file_name = entry.get("file")
    if not isinstance(file_name, str) or not file_name or Path(file_name).name != file_name:
        return False
    duration_ms = entry.get("durationMs")
    if not isinstance(duration_ms, int) or isinstance(duration_ms, bool) or duration_ms <= 0:
        return False
    word_timings = entry.get("wordTimings")
    if not isinstance(word_timings, list):
        return False
    mp3_path = deck_dir / file_name
    try:
        return mp3_path.is_file() and mp3_path.stat().st_size > 0
    except OSError:
        return False


def get_deck_voice_status(
    deck_id: str,
    game_data: GameData | Mapping[str, Any],
    voice: str = DEFAULT_EDGE_VOICE,
) -> tuple[bool, int, int]:
    """Check manifest.json + .mp3 existence + textHash match for every clue in game_data."""
    clues = collect_deck_clues(game_data)
    total_count = len(clues)
    if total_count == 0:
        return False, 0, 0

    deck_dir = _deck_cache_dir(deck_id)
    manifest = _load_manifest(deck_dir)
    if manifest is None or manifest.get("voice") != voice:
        return False, 0, total_count

    entries = manifest.get("entries")
    if not isinstance(entries, dict):
        return False, 0, total_count

    prepared_count = 0
    for key, clue_text in clues:
        expected_hash = _clue_text_hash(clue_text)
        if _is_valid_manifest_entry(deck_dir, entries.get(key), expected_hash):
            prepared_count += 1

    return prepared_count == total_count, prepared_count, total_count


def load_prepared_clue_tts(
    deck_id: str,
    key: str,
    clue_text: str,
    voice: str = DEFAULT_EDGE_VOICE,
) -> EdgeTtsResult | None:
    """Load prepared MP3 bytes + duration_ms + word_timings directly from disk (0ms, zero network)."""
    clean_text = clue_text.strip()
    if not clean_text:
        return None
    deck_dir = _deck_cache_dir(deck_id)
    manifest = _load_manifest(deck_dir)
    if manifest is None or manifest.get("voice") != voice:
        return None
    entries = manifest.get("entries")
    if not isinstance(entries, dict):
        return None
    expected_hash = _clue_text_hash(clean_text)
    entry = entries.get(key)
    if not _is_valid_manifest_entry(deck_dir, entry, expected_hash):
        return None
    assert isinstance(entry, dict)
    mp3_path = deck_dir / str(entry["file"])
    try:
        audio_bytes = mp3_path.read_bytes()
    except OSError:
        return None
    if not audio_bytes:
        return None
    try:
        word_timings = [WordTiming.model_validate(wt) for wt in entry["wordTimings"]]
    except Exception:
        return None
    duration_ms = int(entry["durationMs"])
    return EdgeTtsResult(
        audio_bytes=audio_bytes,
        duration_ms=duration_ms,
        word_timings=word_timings,
        media_type="audio/mpeg",
    )


def delete_deck_voice_cache(deck_id: str) -> None:
    """Remove persisted TTS assets for a deleted deck."""
    deck_dir = _deck_cache_dir(deck_id)
    if deck_dir.is_dir():
        shutil.rmtree(deck_dir, ignore_errors=True)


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


async def prepare_deck_voice(
    deck_id: str,
    game_data: GameData | Mapping[str, Any],
    voice: str = DEFAULT_EDGE_VOICE,
    on_progress: Callable[[int, int], Awaitable[None] | None] | None = None,
) -> tuple[bool, int, int]:
    """Synthesize only missing/changed clues for a deck into persistent disk storage."""
    clues = collect_deck_clues(game_data)
    total_count = len(clues)
    if total_count == 0:
        return False, 0, 0

    t_start = time.monotonic()
    deck_dir = _deck_cache_dir(deck_id)
    deck_dir.mkdir(parents=True, exist_ok=True)

    existing_manifest = _load_manifest(deck_dir)
    existing_entries: dict[str, Any] = {}
    if existing_manifest is not None and existing_manifest.get("voice") == voice:
        raw_entries = existing_manifest.get("entries")
        if isinstance(raw_entries, dict):
            existing_entries = dict(raw_entries)

    entries: dict[str, Any] = {}
    missing: list[tuple[str, str, str]] = []
    for key, clue_text in clues:
        text_hash = _clue_text_hash(clue_text)
        prev = existing_entries.get(key)
        if _is_valid_manifest_entry(deck_dir, prev, text_hash):
            entries[key] = prev
        else:
            missing.append((key, clue_text, text_hash))

    cached_count = len(entries)
    prepared_count = cached_count

    async def _emit_progress(done: int, total: int) -> None:
        if on_progress is None:
            return
        maybe_awaitable = on_progress(done, total)
        if inspect.isawaitable(maybe_awaitable):
            await maybe_awaitable

    await _emit_progress(prepared_count, total_count)

    if missing:
        sem = asyncio.Semaphore(4)
        manifest_lock = asyncio.Lock()

        async def _synth_one(key: str, clue_text: str, text_hash: str) -> None:
            nonlocal prepared_count
            async with sem:
                t_clue = time.monotonic()
                res = await synthesize_edge_tts(clue_text, voice=voice)
                file_name = f"{text_hash[:16]}.mp3"
                mp3_path = deck_dir / file_name
                tmp_mp3 = deck_dir / f".{file_name}.{key.replace(':', '_')}.{time.monotonic_ns()}.tmp"
                try:
                    tmp_mp3.write_bytes(res.audio_bytes)
                    os.replace(tmp_mp3, mp3_path)
                finally:
                    if tmp_mp3.exists():
                        try:
                            tmp_mp3.unlink()
                        except OSError:
                            pass

                async with manifest_lock:
                    entries[key] = {
                        "file": file_name,
                        "textHash": text_hash,
                        "durationMs": res.duration_ms,
                        "wordTimings": [wt.model_dump() for wt in res.word_timings],
                    }
                    _write_manifest_atomic(deck_dir, {"voice": voice, "entries": entries})
                    prepared_count += 1
                    current_done = prepared_count

                logger.info(
                    "Prepared voice [%s] %s (%d/%d) in %.0fms -> %s (%d bytes, %d words, %dms)",
                    deck_id,
                    key,
                    current_done,
                    total_count,
                    (time.monotonic() - t_clue) * 1000,
                    file_name,
                    len(res.audio_bytes),
                    len(res.word_timings),
                    res.duration_ms,
                )
                await _emit_progress(current_done, total_count)

        await asyncio.gather(*(_synth_one(k, txt, h) for k, txt, h in missing))
    else:
        _write_manifest_atomic(deck_dir, {"voice": voice, "entries": entries})

    # Prune stale .mp3 files no longer referenced by manifest.json
    referenced_files = {
        str(e["file"]) for e in entries.values() if isinstance(e, dict) and isinstance(e.get("file"), str)
    }
    for mp3_file in deck_dir.glob("*.mp3"):
        if mp3_file.name not in referenced_files:
            try:
                mp3_file.unlink()
            except OSError:
                pass

    ready, final_prepared, final_total = get_deck_voice_status(deck_id, game_data, voice=voice)
    logger.info(
        "Voice preparation complete for deck [%s]: %d/%d ready (%d synthesized, %d cached) in %.2fs",
        deck_id,
        final_prepared,
        final_total,
        len(missing),
        cached_count,
        time.monotonic() - t_start,
    )
    return ready, final_prepared, final_total
