import type { components } from "./api/schema";

export type ClueItem = components["schemas"]["CluePayload"];
export type CategoryItem = components["schemas"]["CategoryPayload"];
export type RoundItem = components["schemas"]["RoundPayload"];
export type FinalJeopardyData = components["schemas"]["FinalJeopardyPayload"];
export type GameData = components["schemas"]["GamePayload"];
export type Player = components["schemas"]["PlayerOut"];
export type BuzzEntry = components["schemas"]["QueueItem"];
export type ClueAttempt = components["schemas"]["ClueAttempt"];
export type ActiveClue = components["schemas"]["ActiveClueState"];
export type DailyDoubleSummary = components["schemas"]["DailyDoubleSummary"];
export type FinalState = components["schemas"]["FinalStateOut"];
export type NetworkInfo = components["schemas"]["NetworkInfo"];
export type GameSnapshot = components["schemas"]["GameSnapshot"];
export type LocalSttStatus = components["schemas"]["LocalSttStatus"];
export type GameDeckSummary = components["schemas"]["DeckSummary"];
export type DeckVoiceStatus = components["schemas"]["DeckVoiceStatus"];
export type GameEventItem = components["schemas"]["GameEventOut"];
export type LastClueResult = components["schemas"]["LastClueResult"];
export type AiHostState = components["schemas"]["AiHostState"];
export type WordTiming = components["schemas"]["WordTiming"];
export type SettingsRequest = components["schemas"]["SettingsRequest"];
export type VoicePickResponse = components["schemas"]["VoicePickResponse"];
export type FinalAiVerdict = components["schemas"]["FinalAiVerdict"];
export type MicStatusState = NonNullable<components["schemas"]["PlayerOut"]["micState"]>;

export interface StreamEventMeta {
  type: string;
  event?: Record<string, unknown>;
}
