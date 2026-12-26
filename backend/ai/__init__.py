"""AI Host package exports (LLM, Edge-TTS, and on-disk voice cache)."""

from backend.ai.llm import (
    BoardCategoryOption,
    BoardClueOption,
    CardPickDecision,
    DecisionCardPick,
    DecisionCardPickBase,
    DecisionJudgeVerdict,
    JudgeDecision,
    TranscriptionResult,
    build_decision_card_pick_model,
    get_ai_status,
    judge_answer,
    pick_board_card,
    transcribe_audio,
)
from backend.ai.tts import EdgeTtsResult, synthesize_edge_tts
from backend.ai.voice_cache import (
    collect_deck_clues,
    delete_deck_voice_cache,
    get_deck_voice_status,
    load_prepared_clue_tts,
    prepare_deck_voice,
)

__all__ = [
    "BoardCategoryOption",
    "BoardClueOption",
    "CardPickDecision",
    "DecisionCardPick",
    "DecisionCardPickBase",
    "DecisionJudgeVerdict",
    "EdgeTtsResult",
    "JudgeDecision",
    "TranscriptionResult",
    "build_decision_card_pick_model",
    "collect_deck_clues",
    "delete_deck_voice_cache",
    "get_ai_status",
    "get_deck_voice_status",
    "judge_answer",
    "load_prepared_clue_tts",
    "pick_board_card",
    "prepare_deck_voice",
    "synthesize_edge_tts",
    "transcribe_audio",
]
