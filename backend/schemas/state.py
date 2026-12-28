"""Persisted session blobs and outgoing GameSnapshot DTOs."""

from __future__ import annotations

from pydantic import BaseModel, Field

from backend.config import DEFAULT_JUDGE_MODEL
from backend.schemas.common import (
    AiHostState,
    BoardCursor,
    BuzzStatus,
    DeckVoiceStatus,
    DisplayFont,
    DisplayTheme,
    EventOutcome,
    FinalAiVerdict,
    FinalScoreStatus,
    FinalStepName,
    ImagePosition,
    LastClueOutcome,
    MicStatusState,
    NetworkInfo,
    PhaseName,
    QuestionMode,
    ViewName,
    WordTiming,
)
from backend.schemas.deck import GamePayload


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
        hide_dd_clue = self.isDailyDouble and not self.ddReady
        return self.model_copy(
            update={
                "clue": "" if hide_dd_clue else self.clue,
                "image": "" if hide_dd_clue else self.image,
                "wordTimings": None if hide_dd_clue else self.wordTimings,
                "ttsDurationMs": None if hide_dd_clue else self.ttsDurationMs,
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


class LocalSttStatus(BaseModel):
    available: bool = False
    ready: bool = False
    downloading: bool = False
    error: str | None = None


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
    displayFont: DisplayFont = "festive"
    displayTheme: DisplayTheme = "christmas"
    buzzDelaySeconds: int = 0
    showBuzzCountdown: bool = True
    questionMode: QuestionMode = "word_by_word"
    wordRevealMs: int = 220
    aiHostEnabled: bool = False
    activeDeckVoice: DeckVoiceStatus | None = None
    aiSttModel: str = "google:gemini-3.5-flash-lite"
    localSttStatus: LocalSttStatus = Field(default_factory=LocalSttStatus)
    aiCardPickModel: str = "google-decisions:gemini-decision-2"
    aiJudgeModel: str = DEFAULT_JUDGE_MODEL
    aiAnswerWindowSeconds: int = 5
    aiGeminiKeyConfigured: bool = False
    aiMicPaused: bool = False
    aiIgnoreMissingMics: bool = False
    aiMissingMicPlayerIds: list[str] = Field(default_factory=list)
    aiState: AiHostState | None = None
    boardCursor: BoardCursor | None = None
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
