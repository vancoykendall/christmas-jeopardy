"""HTTP API Request and Response DTOs."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from backend.schemas.common import (
    BuzzStatus,
    DeckVoiceStatus,
    DisplayFont,
    DisplayTheme,
    FinalStepName,
    MicStatusState,
    QuestionMode,
    ViewName,
)
from backend.schemas.deck import DeckSummary
from backend.schemas.state import GameSnapshot


# ---- API Request Models ----
class JoinRequest(BaseModel):
    playerId: str
    name: str
    avatar: str = "🎅"


class BuzzRequest(BaseModel):
    playerId: str
    name: str = "Player"
    avatar: str = "🎅"


class PlayerWagerRequest(BaseModel):
    playerId: str
    wager: int


class PlayerAnswerRequest(BaseModel):
    playerId: str
    answer: str


class LiveTranscriptRequest(BaseModel):
    playerId: str
    transcript: str


class PlayerIdRequest(BaseModel):
    playerId: str


class MicStatusRequest(BaseModel):
    playerId: str
    micReady: bool
    micState: MicStatusState = "unknown"


class BoardCursorRequest(BaseModel):
    playerId: str
    catIdx: int
    clueIdx: int


class BoardSelectRequest(BaseModel):
    playerId: str
    catIdx: int
    clueIdx: int


class AiMicOverrideRequest(BaseModel):
    ignoreMissingMics: bool


class ViewRequest(BaseModel):
    view: ViewName
    roundIdx: int | None = None
    finalStep: FinalStepName | None = None


class OpenClueRequest(BaseModel):
    roundIdx: int
    catIdx: int
    clueIdx: int


class DailyDoubleConfirmRequest(BaseModel):
    wager: int | None = None
    playerId: str | None = None


class DailyDoublePlayerRequest(BaseModel):
    playerId: str


class JudgeRequest(BaseModel):
    playerId: str
    correct: bool


class CloseClueRequest(BaseModel):
    markPlayed: bool = True


class TogglePlayedRequest(BaseModel):
    roundIdx: int
    catIdx: int
    clueIdx: int


class ToggleLockRequest(BaseModel):
    armed: bool | None = None


class AddLocalPlayerRequest(BaseModel):
    name: str
    avatar: str = "🎄"


class UpdatePlayerRequest(BaseModel):
    name: str | None = None
    score: int | None = None
    scoreDelta: int | None = None
    setActive: bool | None = None


class FinalScoreRequest(BaseModel):
    playerId: str
    correct: bool


class SettingsRequest(BaseModel):
    snowEnabled: bool | None = None
    soundEnabled: bool | None = None
    displayFont: DisplayFont | None = None
    displayTheme: DisplayTheme | None = None
    buzzDelaySeconds: int | None = None
    showBuzzCountdown: bool | None = None
    questionMode: QuestionMode | None = None
    wordRevealMs: int | None = None
    aiHostEnabled: bool | None = None
    aiSttModel: str | None = None
    aiCardPickModel: str | None = None
    aiJudgeModel: str | None = None
    aiAnswerWindowSeconds: int | None = None


class SaveGameRequest(BaseModel):
    filename: str | None = None
    gameData: dict[str, object]
    loadImmediately: bool = True


class RollbackEventRequest(BaseModel):
    eventId: int


# ---- API Response Models ----
class StateResponse(BaseModel):
    ok: bool
    state: GameSnapshot
    reason: str | None = None


class BuzzResponse(BaseModel):
    ok: bool
    state: GameSnapshot
    reason: str | None = None
    order: int | None = None
    status: BuzzStatus | None = None


class WagerResponse(BaseModel):
    ok: bool
    state: GameSnapshot
    wager: int | None = None
    reason: str | None = None


class FinalAnswerResponse(BaseModel):
    ok: bool
    state: GameSnapshot
    answer: str | None = None
    reason: str | None = None


class VoicePickResponse(BaseModel):
    ok: bool
    status: Literal["valid", "already_played", "ambiguous", "not_found", "error"]
    transcript: str = ""
    reason: str = ""
    cardLabel: str | None = None


class TestSttResponse(BaseModel):
    ok: bool
    model: str
    transcript: str = ""
    intelligible: bool = False
    latencyMs: int = 0
    error: str | None = None


class ToggleLockResponse(BaseModel):
    ok: bool
    armed: bool
    state: GameSnapshot


class GameListResponse(BaseModel):
    schemaVersion: int
    games: list[DeckSummary]


class SaveGameResponse(BaseModel):
    ok: bool
    id: str
    filename: str
    warnings: list[str]
    summary: DeckSummary
    state: GameSnapshot


class LoadGameResponse(BaseModel):
    ok: bool
    summary: DeckSummary
    state: GameSnapshot


class DeleteGameResponse(BaseModel):
    ok: bool
    id: str


class PrepareVoiceResponse(BaseModel):
    ok: bool
    status: DeckVoiceStatus
    state: GameSnapshot


class SchemaResponse(BaseModel):
    schemaVersion: int
    schema_definition: dict[str, object] = Field(serialization_alias="schema")


class QrMatrixResponse(BaseModel):
    url: str
    size: int
    matrix: list[list[bool]]
