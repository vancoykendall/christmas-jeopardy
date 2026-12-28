"""
Pydantic AI + Gemini LLM operations for AI Host Mode:
  - transcribe_audio(): audio bytes -> TranscriptionResult
  - judge_answer(): clue + expected answer + transcript -> JudgeDecision
  - pick_board_card(): board state + transcript -> CardPickDecision

No import-time side effects (no load_dotenv() at import time).
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from typing import Any, Literal

from google.genai.types import ThinkingLevel
from pydantic import BaseModel, Field, create_model
from pydantic_ai import Agent, BinaryContent
from pydantic_ai.models import Model
from pydantic_ai.models.google import GoogleModelSettings

from backend.config import (
    AI_CALL_TIMEOUT_S,
    DEFAULT_CARD_PICK_MODEL,
    DEFAULT_JUDGE_MODEL,
    DEFAULT_STT_MODEL,
    FALLBACK_CARD_PICK_MODEL,
    JUDGE_MODEL_OPTIONS,
    LOCAL_MLX_WHISPER_MODEL,
    STT_MODEL_OPTIONS,
)

logger = logging.getLogger("jeopardy.ai")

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
    model_used: str | None = None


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
    category: str | None = None,
    model_override: Model | str | None = None,
) -> TranscriptionResult:
    """Transcribe a player's spoken Jeopardy answer using local MLX Whisper or Pydantic AI."""
    if not audio_bytes:
        return TranscriptionResult(transcript="", intelligible=False)

    target_model: Model | str = model_override if model_override is not None else model
    if model_override is None and target_model == LOCAL_MLX_WHISPER_MODEL:
        from backend.ai import local_stt

        if not local_stt.is_mlx_whisper_cached():
            logger.info(
                "MLX Whisper model is not cached locally; falling back immediately to %s",
                DEFAULT_STT_MODEL,
            )
            target_model = DEFAULT_STT_MODEL
        else:
            try:
                mlx_res = await local_stt.transcribe_mlx_whisper(
                    audio_bytes,
                    media_type,
                    category=category,
                )
                if mlx_res.model_used is None:
                    return mlx_res.model_copy(update={"model_used": LOCAL_MLX_WHISPER_MODEL})
                return mlx_res
            except Exception as exc:
                logger.warning(
                    "MLX Whisper STT unavailable or failed (%s: %s); falling back to %s",
                    type(exc).__name__,
                    exc,
                    DEFAULT_STT_MODEL,
                )
                target_model = DEFAULT_STT_MODEL
    elif model_override is None and target_model not in STT_MODEL_OPTIONS:
        logger.info(
            "Retired/unknown STT model %r -> falling back to %s (media_type=%s, bytes=%d)",
            target_model,
            DEFAULT_STT_MODEL,
            media_type,
            len(audio_bytes),
        )
        target_model = DEFAULT_STT_MODEL

    clean_cat = category.strip() if category else ""
    if clean_cat:
        prompt_text = (
            f"The player is answering a Jeopardy clue in the category '{clean_cat}'. "
            "Use the category only to resolve homophones and proper-noun spelling; "
            "transcribe only what the player actually says. "
            "Return empty string and intelligible=False if silent or unintelligible."
        )
    else:
        prompt_text = (
            "Transcribe the player's spoken Jeopardy answer accurately. "
            "Return empty string and intelligible=False if silent or unintelligible."
        )

    t0 = time.monotonic()
    logger.info(
        "STT request -> model=%s media_type=%s bytes=%d category=%r",
        target_model,
        media_type,
        len(audio_bytes),
        clean_cat or None,
    )
    agent: Agent[None, TranscriptionResult] = Agent(
        target_model,
        output_type=TranscriptionResult,
        instructions=_STT_INSTRUCTIONS,
    )
    result = await asyncio.wait_for(
        agent.run(
            [
                prompt_text,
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
    actual_model = (
        target_model
        if isinstance(target_model, str)
        else getattr(target_model, "model_name", None)
    )
    return result.output.model_copy(update={"model_used": actual_model})


def resolve_judge_model(model: str | None) -> str:
    """Coerce any retired or unknown judge model to DEFAULT_JUDGE_MODEL."""
    if model in JUDGE_MODEL_OPTIONS:
        return model
    return DEFAULT_JUDGE_MODEL


def judge_candidate_models(model: str | None) -> list[str]:
    """Return [primary, fallback] across the two supported judge models."""
    primary = resolve_judge_model(model)
    return [primary, *(m for m in JUDGE_MODEL_OPTIONS if m != primary)]


async def _run_judge_once(target_model: Model | str, prompt: str) -> JudgeDecision:
    if _is_decision_model(target_model):
        decision_agent: Agent[None, DecisionJudgeVerdict] = Agent(
            target_model,
            output_type=DecisionJudgeVerdict,
            instructions=_JUDGE_INSTRUCTIONS,
            retries={"output": 2},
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
        retries={"output": 2},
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
    """Judge a transcribed Jeopardy answer using Pydantic AI (with mutual fallback)."""
    candidates: list[Model | str] = (
        [model_override] if model_override is not None else list(judge_candidate_models(model))
    )
    target_model = candidates[0]
    t0 = time.monotonic()
    logger.info("Judge request -> model=%s category=%r transcript=%r", target_model, category, transcript)
    prompt = (
        f"Category: {category}\n"
        f"Clue: {clue}\n"
        f"Expected Answer: {expected_answer}\n"
        f"Player's Spoken Transcript: {transcript}\n\n"
        "Decide whether the player's answer should be judged correct or incorrect."
    )
    last_exc: Exception | None = None
    decision_opt: JudgeDecision | None = None
    for idx, candidate in enumerate(candidates):
        if idx > 0 and last_exc is not None:
            logger.warning(
                "Judge model=%s failed (%s); falling back to %s",
                candidates[idx - 1],
                type(last_exc).__name__,
                candidate,
            )
        try:
            decision_opt = await _run_judge_once(candidate, prompt)
            break
        except Exception as exc:
            last_exc = exc
            if model_override is not None:
                raise
    if decision_opt is None:
        assert last_exc is not None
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


async def _run_card_pick_once(
    target_model: Model | str,
    categories: list[BoardCategoryOption],
    currency: str,
    prompt: str,
) -> CardPickDecision:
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
        return CardPickDecision(
            status=out.status,
            catIdx=out.catIdx,
            clueIdx=out.clueIdx,
            reason=reason,
        )
    agent: Agent[None, CardPickDecision] = Agent(
        target_model,
        output_type=CardPickDecision,
        instructions=_PICK_INSTRUCTIONS,
    )
    result = await asyncio.wait_for(
        agent.run(prompt, model_settings=_fast_google_settings(target_model)),
        timeout=AI_CALL_TIMEOUT_S,
    )
    return result.output


async def pick_board_card(
    categories: list[BoardCategoryOption],
    transcript: str,
    currency: str = "$",
    model: str = DEFAULT_CARD_PICK_MODEL,
    *,
    model_override: Model | str | None = None,
) -> CardPickDecision:
    """Interpret a player's spoken board pick using Pydantic AI (with fallback)."""
    del model
    candidates: list[Model | str] = (
        [model_override]
        if model_override is not None
        else [DEFAULT_CARD_PICK_MODEL, FALLBACK_CARD_PICK_MODEL]
    )
    target_model = candidates[0]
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
    last_exc: Exception | None = None
    decision_opt: CardPickDecision | None = None
    for idx, candidate in enumerate(candidates):
        if idx > 0 and last_exc is not None:
            logger.warning(
                "CardPick model=%s failed (%s); falling back to %s",
                candidates[idx - 1],
                type(last_exc).__name__,
                candidate,
            )
        try:
            decision_opt = await _run_card_pick_once(candidate, categories, currency, prompt)
            break
        except Exception as exc:
            last_exc = exc
            if model_override is not None:
                raise
    if decision_opt is None:
        assert last_exc is not None
        raise last_exc
    decision = decision_opt
    logger.info(
        "CardPick done in %.0fms -> status=%s cat=%s clue=%s reason=%r",
        (time.monotonic() - t0) * 1000,
        decision.status,
        decision.catIdx,
        decision.clueIdx,
        decision.reason,
    )
    return decision
