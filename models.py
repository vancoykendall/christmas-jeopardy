"""
Shared strict Pydantic models, TypedDicts, and Literal types for the Christmas Jeopardy backend.
Checked statically with `uv run ty check`.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field
from typing_extensions import NotRequired, TypedDict

ViewName = Literal["title", "lobby", "round", "round_transition", "final", "game_over"]
PhaseName = Literal["buzzer", "daily_double_wager", "final_wager", "final_clue", "final_answer"]
FinalStepName = Literal["category", "clue", "answer"]
BuzzStatus = Literal["active", "waiting", "wrong"]
ImagePosition = Literal["left", "right"]
FinalScoreStatus = Literal["correct", "wrong"]
EventOutcome = Literal["correct", "wrong", "revealed", "no_winner", "adjust", "info"]
LastClueOutcome = Literal["correct", "no_winner"]
QuestionMode = Literal["standard", "word_by_word"]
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


# ---- Internal Persisted Session Blobs ----
class ClueAttempt(BaseModel):
    playerId: str
    playerName: str
    delta: int
    correct: bool
    prevActivePlayerId: str | None = None


class ActiveClueState(BaseModel):
    roundIdx: int
    catIdx: int
    clueIdx: int
    key: str
    category: str
    value: int
    wager: int
    clue: str
    answer: str | None = None
    image: str = ""
    imagePosition: ImagePosition = "right"
    isDailyDouble: bool = False
    ddPlayerId: str | None
    ddMaxWager: int
    ddWager: int | None
    ddSubmitted: bool
    ddReady: bool
    ddIntroPlaying: bool
    answerRevealed: bool
    buzzUnlockAtMs: int | None = None
    noBuzzEndsAtMs: int | None = None
    wordRevealStartAtMs: int | None = None
    wordRevealMs: int | None = None
    wordTimings: list[WordTiming] | None = None
    ttsDurationMs: int | None = None
    aiState: AiHostState | None = None
    attempts: list[ClueAttempt]
    beforeScores: dict[str, int] = Field(default_factory=dict)
    beforeActivePlayerId: str | None = None
    wasPlayed: bool

    def redacted_for_public(self) -> ActiveClueState:
        """Returns a copy safe for TV/phones, omitting unrevealed answers and host undo metadata."""
        return self.model_copy(
            update={
                "answer": self.answer if self.answerRevealed else None,
                "beforeScores": {},
                "beforeActivePlayerId": None,
            }
        )


class UndoSnapshot(BaseModel):
    label: str
    view: ViewName
    activeRoundIdx: int
    activePlayerId: str | None = None
    playedClues: dict[str, bool] = Field(default_factory=dict)
    scores: dict[str, int] = Field(default_factory=dict)


class BuzzSnapshotItem(BaseModel):
    player_id: str
    name: str
    avatar: str = "🎅"
    timestamp_ms: int
    delta_ms: int = 0
    status: BuzzStatus = "waiting"


class EventSnapshotState(BaseModel):
    view: ViewName
    active_round_idx: int
    active_player_id: str | None = None
    armed: bool = False
    round_seq: int = 1
    phase: PhaseName = "buzzer"
    played_clues_json: str = "{}"
    active_clue_json: str | None = None
    final_step: FinalStepName = "category"
    final_wagers_json: str = "{}"
    final_answers_json: str = "{}"
    final_scored_json: str = "{}"
    undo_stack_json: str = "[]"
    scores: dict[str, int] = Field(default_factory=dict)
    buzzes: list[BuzzSnapshotItem] = Field(default_factory=list)


class GameEventOut(BaseModel):
    id: int
    createdAtMs: int
    eventType: str
    summary: str
    cardLabel: str | None = None
    playerId: str | None = None
    playerName: str | None = None
    playerAvatar: str | None = None
    scoreDelta: int | None = None
    outcome: EventOutcome | None = None
    isClueResult: bool = False


class LastClueResult(BaseModel):
    cardLabel: str
    playerName: str | None = None
    playerAvatar: str | None = None
    outcome: LastClueOutcome
    scoreDelta: int | None = None


# ---- API Snapshot & Outgoing DTOs ----
class DailyDoubleSummary(BaseModel):
    key: str
    playerId: str
    playerName: str
    category: str
    maxWager: int
    minWager: int
    wager: int | None
    submitted: bool
    introPlaying: bool


class QueueItem(BaseModel):
    order: int
    playerId: str
    name: str
    avatar: str
    timestamp: int
    deltaMs: int
    status: BuzzStatus


class PlayerOut(BaseModel):
    id: str
    name: str
    avatar: str
    score: int
    fromPhone: bool
    online: bool = True
    micReady: bool = False
    micState: MicStatusState = "unknown"


class FinalStateOut(BaseModel):
    step: FinalStepName
    category: str
    prompt: str
    clue: str
    answer: str
    maxWagers: dict[str, int]
    wagerSubmittedIds: list[str]
    answerSubmittedIds: list[str]
    wagers: dict[str, int]
    answers: dict[str, str]
    scored: dict[str, FinalScoreStatus]
    aiFinalResults: dict[str, FinalAiVerdict] | None = None
    wordRevealStartAtMs: int | None = None
    wordTimings: list[WordTiming] | None = None
    ttsDurationMs: int | None = None


class NetworkInfo(BaseModel):
    wifiIp: str
    wifiIface: str
    port: int
    boardUrl: str
    hostUrl: str
    buzzerUrl: str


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


class GameSnapshot(BaseModel):
    gameId: str
    game: GamePayload | None
    view: ViewName
    activeRoundIdx: int
    activePlayerId: str | None
    armed: bool
    roundSeq: int
    phase: PhaseName
    snowEnabled: bool
    soundEnabled: bool
    buzzDelaySeconds: int = 0
    showBuzzCountdown: bool = True
    questionMode: QuestionMode = "standard"
    wordRevealMs: int = 220
    aiHostEnabled: bool = False
    activeDeckVoice: DeckVoiceStatus | None = None
    aiSttModel: str = "google:gemini-3.5-flash-lite"
    aiCardPickModel: str = "google-decisions:gemini-decision-2"
    aiJudgeModel: str = "google:gemini-3.8-flash"
    aiAnswerWindowSeconds: int = 5
    aiGeminiKeyConfigured: bool = False
    aiMicPaused: bool = False
    aiIgnoreMissingMics: bool = False
    aiMissingMicPlayerIds: list[str] = Field(default_factory=list)
    aiState: AiHostState | None = None
    transitionEndsAtMs: int | None = None
    buzzUnlockAtMs: int | None = None
    playedClues: dict[str, bool]
    activeClue: ActiveClueState | None
    dailyDouble: DailyDoubleSummary | None
    queue: list[QueueItem]
    players: list[PlayerOut]
    final: FinalStateOut
    undoCount: int
    lastUndoLabel: str
    hostEvents: list[GameEventOut] = Field(default_factory=list)
    lastClueResult: LastClueResult | None = None
    network: NetworkInfo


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


class PlayerIdRequest(BaseModel):
    playerId: str


class MicStatusRequest(BaseModel):
    playerId: str
    micReady: bool
    micState: MicStatusState = "unknown"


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
