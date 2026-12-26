"""Game deck TypedDicts, DeckSummary, and GamePayload models."""

from __future__ import annotations

from pydantic import BaseModel
from typing_extensions import NotRequired, TypedDict

from backend.schemas.common import DeckVoiceStatus, ImagePosition


# ---- Game Deck TypedDicts (versioned JSON schema v1) ----
class ClueData(TypedDict):
    value: int
    clue: str
    answer: str
    dailyDouble: NotRequired[bool]
    image: NotRequired[str]
    imagePosition: NotRequired[ImagePosition]


class CategoryData(TypedDict):
    title: str
    clues: list[ClueData]


class RoundData(TypedDict):
    id: str
    accentPrefix: str
    name: str
    categories: list[CategoryData]


class FinalJeopardyData(TypedDict):
    category: str
    prompt: str
    clue: str
    answer: str


class GameData(TypedDict):
    schemaVersion: int
    title: str
    titleAccent: str
    subtitle: str
    currency: str
    timerSeconds: int
    teams: list[str]
    rounds: list[RoundData]
    finalJeopardy: NotRequired[FinalJeopardyData]


class PublicClueData(TypedDict):
    value: int


class PublicCategoryData(TypedDict):
    title: str
    clues: list[PublicClueData]


class PublicRoundData(TypedDict):
    id: str
    accentPrefix: str
    name: str
    categories: list[PublicCategoryData]


class PublicGameData(TypedDict):
    schemaVersion: int
    title: str
    titleAccent: str
    subtitle: str
    currency: str
    timerSeconds: int
    rounds: list[PublicRoundData]
    finalJeopardy: FinalJeopardyData | None


class DeckSummary(BaseModel):
    id: str
    filename: str
    title: str
    subtitle: str
    rounds: int
    clues: int
    hasFinal: bool
    schemaVersion: int
    originalSchemaVersion: int
    migrated: bool
    warnings: list[str]
    valid: bool = True
    voiceReady: bool = False
    voiceStatus: DeckVoiceStatus | None = None


class CluePayload(BaseModel):
    value: int
    clue: str | None = None
    answer: str | None = None
    dailyDouble: bool | None = None
    image: str | None = None
    imagePosition: ImagePosition | None = None


class CategoryPayload(BaseModel):
    title: str
    clues: list[CluePayload]


class RoundPayload(BaseModel):
    id: str
    accentPrefix: str
    name: str
    categories: list[CategoryPayload]


class FinalJeopardyPayload(BaseModel):
    category: str
    prompt: str
    clue: str
    answer: str


class GamePayload(BaseModel):
    schemaVersion: int
    title: str
    titleAccent: str
    subtitle: str
    currency: str
    timerSeconds: int
    rounds: list[RoundPayload]
    finalJeopardy: FinalJeopardyPayload | None = None
