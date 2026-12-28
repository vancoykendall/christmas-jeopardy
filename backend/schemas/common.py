"""Common Literal types and shared small Pydantic value models."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

ViewName = Literal["title", "lobby", "round", "round_transition", "final", "game_over"]
PhaseName = Literal["buzzer", "daily_double_wager", "final_wager", "final_clue", "final_answer"]
FinalStepName = Literal["category", "clue", "answer"]
BuzzStatus = Literal["active", "waiting", "wrong"]
ImagePosition = Literal["left", "right"]
FinalScoreStatus = Literal["correct", "wrong"]
EventOutcome = Literal["correct", "wrong", "revealed", "no_winner", "adjust", "info"]
LastClueOutcome = Literal["correct", "no_winner"]
QuestionMode = Literal["standard", "word_by_word"]
DisplayFont = Literal["festive", "classic", "broadcast", "modern", "cozy", "retro"]
DisplayTheme = Literal["christmas", "jeopardy"]
AiPhaseStatus = Literal["idle", "picking", "reading", "listening", "dd_answering", "judging", "verdict"]
AiVerdict = Literal["correct", "incorrect"]
MicStatusState = Literal["granted", "prompt", "denied", "insecure", "unknown"]


class WordTiming(BaseModel):
    text: str
    offsetMs: int
    durationMs: int


class DeckVoiceStatus(BaseModel):
    deckId: str
    ready: bool
    preparedCount: int
    totalCount: int
    preparing: bool = False
    error: str | None = None


class FinalAiVerdict(BaseModel):
    verdict: AiVerdict
    confidence: float
    reason: str


class AiHostState(BaseModel):
    status: AiPhaseStatus = "idle"
    answeringPlayerId: str | None = None
    answeringPlayerName: str | None = None
    answeringPlayerAvatar: str | None = None
    answerWindowEndsAtMs: int | None = None
    transcript: str | None = None
    verdict: AiVerdict | None = None
    confidence: float | None = None
    reason: str | None = None
    error: str | None = None


class BoardCursor(BaseModel):
    roundIdx: int
    catIdx: int
    clueIdx: int


class NetworkInfo(BaseModel):
    wifiIp: str
    wifiIface: str
    port: int
    boardUrl: str
    hostUrl: str
    buzzerUrl: str
