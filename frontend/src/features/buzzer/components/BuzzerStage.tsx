import {
  Bell,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  Lock,
  Mic,
  PauseCircle,
  Sparkles,
  Volume2,
  XCircle,
} from "lucide-react";
import { formatCurrency } from "@/utils/api";
import type { AiHostState, GameSnapshot, Player } from "@/types";
import type { WarmMicController } from "@/features/ai-host/hooks/useWarmMic";
import type { LocalMicPermState } from "@/features/ai-host/hooks/useMicPermission";
import { CardPickStage } from "./CardPickStage";
import { VoiceAnswerCard } from "./VoiceAnswerCard";
import { DailyDoubleVoiceCard } from "./DailyDoubleVoiceCard";

interface BuzzerStageProps {
  snapshot: GameSnapshot | null;
  playerId: string;
  currency: string;
  warmMic: WarmMicController;
  micPermState: LocalMicPermState;
  onPermissionChange: (state: LocalMicPermState) => void;
  aiHostEnabled: boolean;
  aiSttModel: string;
  aiState: AiHostState | null;
  aiAnswerWindowSeconds: number;
  aiWindowKey: string | null;
  aiWindowEndsAtMs: number | null;
  isVoicePickTurn: boolean;
  isAiDdAnsweringMe: boolean;
  isAiDdAnsweringOther: boolean;
  isAiListeningMe: boolean;
  isAiListeningOther: boolean;
  isAiReading: boolean;
  isAiJudging: boolean;
  isAiVerdict: boolean;
  isWordByWordClue: boolean;
  showBuzzCountdown: boolean;
  buzzCountdown: number;
  noBuzzCountdown: number | null;
  transitionCountdown: number;
  boardControlPlayer: Player | null;
  onBuzz: (e: React.PointerEvent) => void;
}

export function BuzzerStage({
  snapshot,
  playerId,
  currency,
  warmMic,
  micPermState,
  onPermissionChange,
  aiHostEnabled,
  aiSttModel,
  aiState,
  aiAnswerWindowSeconds,
  aiWindowKey,
  aiWindowEndsAtMs,
  isVoicePickTurn,
  isAiDdAnsweringMe,
  isAiDdAnsweringOther,
  isAiListeningMe,
  isAiListeningOther,
  isAiReading,
  isAiJudging,
  isAiVerdict,
  isWordByWordClue,
  showBuzzCountdown,
  buzzCountdown,
  noBuzzCountdown,
  transitionCountdown,
  boardControlPlayer,
  onBuzz,
}: BuzzerStageProps) {
  const aiStatus = aiState?.status ?? "idle";
  const myQueueEntry = snapshot?.queue.find((q) => q.playerId === playerId) || null;
  const activeBuzz = snapshot?.queue.find((q) => q.status === "active") || null;
  const isReboundOpen = Boolean(
    isAiVerdict &&
      aiState?.verdict === "incorrect" &&
      !snapshot?.activeClue?.isDailyDouble &&
      !snapshot?.activeClue?.answerRevealed &&
      snapshot?.armed &&
      myQueueEntry?.status !== "wrong",
  );

  const renderMainBuzzer = () => {
    let stateCls =
      "border-gold bg-[radial-gradient(circle_at_35%_28%,#ff4757_0%,#c81e32_55%,#84101d_100%)] text-white shadow-[0_14px_0_#5b0912,0_20px_44px_rgba(0,0,0,0.55)] active:translate-y-2.5 cursor-pointer";
    let IconComp = Bell;
    let mainLabel = "BUZZ IN!";
    let subLabel = activeBuzz
      ? `Still open (#${(snapshot?.queue.length || 0) + 1} next)`
      : "Tap as fast as you can";
    let disabled = false;

    if (myQueueEntry) {
      disabled = true;
      if (myQueueEntry.status === "active") {
        stateCls =
          "border-[#fde68a] bg-[radial-gradient(circle_at_35%_28%,#34d399_0%,#15803d_60%,#0d4f26_100%)] text-white shadow-[0_10px_0_#073218,0_18px_38px_rgba(0,0,0,0.55)]";
        IconComp = Sparkles;
        mainLabel = "YOU'RE UP!";
        subLabel =
          myQueueEntry.order === 1 ? "1st to buzz!" : `Promoted from #${myQueueEntry.order}`;
      } else if (myQueueEntry.status === "waiting") {
        stateCls =
          "border-gold-light bg-[radial-gradient(circle_at_35%_28%,#fbbf24_0%,#b45309_65%,#78350f_100%)] text-white shadow-[0_10px_0_#4a2007]";
        IconComp = Clock;
        mainLabel = `#${myQueueEntry.order} IN LINE`;
        const delayStr = `+${(myQueueEntry.deltaMs / 1000).toFixed(2)}s`;
        subLabel = activeBuzz
          ? `${delayStr} behind #1 · ${activeBuzz.name} is up`
          : `${delayStr} behind #1`;
      } else {
        stateCls =
          "border-[#466b59] bg-[radial-gradient(circle_at_35%_28%,#334e42_0%,#1b3026_70%,#0f1d17_100%)] text-[#b7d0c3] shadow-[0_8px_0_#0a140f] cursor-not-allowed";
        IconComp = Lock;
        mainLabel = "MISSED";
        subLabel = "Wait for the next clue";
      }
    } else if (isAiListeningOther && aiState) {
      disabled = true;
      stateCls =
        "border-gold/75 bg-[radial-gradient(circle_at_35%_28%,#1c5236_0%,#0f3522_70%,#081f13_100%)] text-[#fde68a] shadow-[0_8px_0_#06160e] cursor-not-allowed";
      IconComp = Mic;
      mainLabel = "STANDBY";
      subLabel = `${aiState.answeringPlayerName || "Player"} is speaking…`;
    } else if (isAiDdAnsweringOther && aiState) {
      disabled = true;
      stateCls =
        "border-gold/75 bg-[radial-gradient(circle_at_35%_28%,#1c5236_0%,#0f3522_70%,#081f13_100%)] text-[#fde68a] shadow-[0_8px_0_#06160e] cursor-not-allowed";
      IconComp = Sparkles;
      mainLabel = "STANDBY";
      subLabel = `${aiState.answeringPlayerName || "Player"} is answering the Daily Double…`;
    } else if (!snapshot?.armed || !snapshot?.activeClue) {
      disabled = true;
      if (snapshot?.activeClue?.answerRevealed) {
        stateCls =
          "border-[#466b59] bg-[radial-gradient(circle_at_35%_28%,#334e42_0%,#1b3026_70%,#0f1d17_100%)] text-[#c8ded2] shadow-[0_8px_0_#0a140f] cursor-not-allowed";
        IconComp = Eye;
        mainLabel = "STANDBY";
        subLabel = "Answer revealed · next card soon";
      } else if (isAiReading) {
        stateCls =
          "border-[#d99b26]/70 bg-[radial-gradient(circle_at_35%_28%,#5c3a0e_0%,#332008_70%,#1d1204_100%)] text-[#fde68a] shadow-[0_8px_0_#140c02] cursor-not-allowed";
        IconComp = Volume2;
        mainLabel = "STANDBY";
        subLabel = snapshot?.activeClue?.isDailyDouble
          ? "AI Host is reading the Daily Double"
          : "AI Host is reading — wait for the final word";
      } else if (snapshot?.activeClue && isWordByWordClue) {
        stateCls =
          "border-[#d99b26]/70 bg-[radial-gradient(circle_at_35%_28%,#5c3a0e_0%,#332008_70%,#1d1204_100%)] text-[#fde68a] shadow-[0_8px_0_#140c02] cursor-not-allowed";
        IconComp = BookOpen;
        mainLabel = "STANDBY";
        subLabel = "Wait for the final word on TV";
      } else if (snapshot?.activeClue && showBuzzCountdown && buzzCountdown > 0) {
        stateCls =
          "border-gold-light/70 bg-[radial-gradient(circle_at_35%_28%,#92400e_0%,#451a03_70%,#271002_100%)] text-[#fde68a] shadow-[0_8px_0_#1a0a01] cursor-not-allowed";
        IconComp = Clock;
        mainLabel = "GET READY";
        subLabel = `Opens in ${buzzCountdown}s`;
      } else if (snapshot?.activeClue) {
        stateCls =
          "border-[#466b59] bg-[radial-gradient(circle_at_35%_28%,#334e42_0%,#1b3026_70%,#0f1d17_100%)] text-[#d4e7dc] shadow-[0_8px_0_#0a140f] cursor-not-allowed";
        IconComp = showBuzzCountdown ? PauseCircle : BookOpen;
        mainLabel = showBuzzCountdown ? "PAUSED" : "STANDBY";
        subLabel = showBuzzCountdown ? "Host paused buzzers" : "Listen — opens after the clue";
      } else {
        stateCls =
          "border-[#466b59] bg-[radial-gradient(circle_at_35%_28%,#334e42_0%,#1b3026_70%,#0f1d17_100%)] text-[#c8ded2] shadow-[0_8px_0_#0a140f] cursor-not-allowed";
        IconComp = Clock;
        mainLabel = "STANDBY";
        subLabel =
          snapshot?.view === "lobby" || snapshot?.view === "title"
            ? "Waiting for game to start"
            : snapshot?.view === "round_transition"
              ? transitionCountdown > 0
                ? `Next round in ${transitionCountdown}s…`
                : "Next round starting soon"
              : aiHostEnabled && aiStatus === "picking" && aiState
                ? `AI Host is selecting ${aiState.answeringPlayerName || boardControlPlayer?.name || "player"}’s card…`
                : aiHostEnabled && boardControlPlayer && boardControlPlayer.id !== playerId
                  ? `Waiting for ${boardControlPlayer.name} to pick a card`
                  : "Waiting for a card to be picked";
      }
    }

    return (
      <>
        {noBuzzCountdown !== null && noBuzzCountdown <= 10 && (
          <div
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-sm font-extrabold tabular-nums shadow-[0_6px_18px_rgba(0,0,0,0.4)] ${
              noBuzzCountdown <= 3
                ? "border-rose-400/80 bg-[#5a1218]/95 text-rose-100"
                : "border-gold/70 bg-pine-deep/90 text-gold-light"
            }`}
          >
            <Clock className="h-4 w-4 shrink-0" />
            <span>{noBuzzCountdown}s left to buzz</span>
          </div>
        )}
        {isReboundOpen && aiState && (
          <div className="flex w-full items-center gap-2.5 rounded-2xl border border-rose-400/60 bg-[#2d1216]/95 px-4 py-2.5 text-left shadow-[0_10px_24px_rgba(0,0,0,0.45)]">
            <XCircle className="h-5 w-5 shrink-0 text-rose-400" />
            <div className="min-w-0 flex-1 text-xs leading-snug font-extrabold text-rose-100">
              {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
              {aiState.answeringPlayerName || "Player"} missed — buzzers open for rebound!
            </div>
          </div>
        )}
        <button
          type="button"
          disabled={disabled}
          onPointerDown={onBuzz}
          className={`flex h-64 w-64 flex-col items-center justify-center gap-2.5 rounded-full border-[6px] p-6 text-center transition-transform select-none sm:h-72 sm:w-72 ${stateCls}`}
        >
          <IconComp className="h-11 w-11 shrink-0" strokeWidth={2.4} />
          <span className="font-display text-3xl leading-none font-bold tracking-wide uppercase">
            {mainLabel}
          </span>
          <span className="max-w-[13rem] text-sm leading-snug font-bold opacity-95">
            {subLabel}
          </span>
        </button>
      </>
    );
  };

  return (
    <>
      {snapshot?.activeClue && (
        <div className="rounded-2xl border border-gold/40 bg-gold/12 px-4 py-2 text-center text-sm font-extrabold text-gold-light">
          {snapshot.activeClue.category} · {formatCurrency(snapshot.activeClue.value, currency)}
        </div>
      )}

      <div
        className={`flex flex-1 flex-col items-center gap-4 ${isVoicePickTurn ? "justify-start pt-1" : "justify-center"}`}
      >
        {isVoicePickTurn && snapshot ? (
          <CardPickStage
            snapshot={snapshot}
            playerId={playerId}
            currency={currency}
            warmMic={warmMic}
            micPermState={micPermState}
            onPermissionChange={onPermissionChange}
            aiSttModel={aiSttModel}
            aiState={aiState}
          />
        ) : isAiDdAnsweringMe ? (
          <DailyDoubleVoiceCard
            playerId={playerId}
            warmMic={warmMic}
            onPermissionChange={onPermissionChange}
            sttModel={aiSttModel}
            aiState={aiState}
          />
        ) : isAiListeningMe && aiWindowKey && aiWindowEndsAtMs ? (
          <VoiceAnswerCard
            playerId={playerId}
            windowKey={aiWindowKey}
            windowEndsAtMs={aiWindowEndsAtMs}
            windowSeconds={aiAnswerWindowSeconds}
            warmMic={warmMic}
            onPermissionChange={onPermissionChange}
            sttModel={aiSttModel}
            aiState={aiState}
          />
        ) : isAiJudging && aiState ? (
          <div className="flex w-full flex-col items-center gap-3 rounded-3xl border-2 border-gold/70 bg-pine-surface/95 px-6 py-8 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
            <Loader2 className="h-12 w-12 animate-spin text-gold-light" />
            <h2 className="font-display text-2xl font-bold text-gold-light">
              AI Host is judging…
            </h2>
            {aiState.answeringPlayerName && (
              <p className="text-sm font-bold text-sage">
                {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
                {aiState.answeringPlayerName}
              </p>
            )}
            {aiState.transcript && (
              <p className="w-full rounded-2xl border border-white/10 bg-black/30 px-4 py-2.5 text-base font-bold text-white">
                “{aiState.transcript}”
              </p>
            )}
          </div>
        ) : isAiVerdict && aiState && !isReboundOpen ? (
          <div
            className={`flex w-full flex-col items-center gap-3 rounded-3xl border-2 px-6 py-7 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)] ${
              aiState.verdict === "correct"
                ? "border-emerald-400 bg-[#092d1e]/95"
                : "border-rose-400 bg-[#2d1216]/95"
            }`}
          >
            {aiState.verdict === "correct" ? (
              <CheckCircle2 className="h-12 w-12 text-emerald-400" />
            ) : (
              <XCircle className="h-12 w-12 text-rose-400" />
            )}
            <h2
              className={`font-display text-3xl font-bold ${
                aiState.verdict === "correct" ? "text-emerald-200" : "text-rose-200"
              }`}
            >
              {aiState.verdict === "correct" ? "Correct!" : "Incorrect"}
            </h2>
            {aiState.answeringPlayerName && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-3.5 py-1 text-sm font-extrabold text-white">
                {aiState.answeringPlayerAvatar && (
                  <span className="text-base leading-none">{aiState.answeringPlayerAvatar}</span>
                )}
                <span>{aiState.answeringPlayerName}</span>
              </div>
            )}
            {aiState.transcript && (
              <p className="w-full rounded-2xl border border-white/10 bg-black/25 px-4 py-2.5 text-base font-bold text-[#fff8e7]">
                “{aiState.transcript}”
              </p>
            )}
            {aiState.verdict === "correct" && aiState.reason && (
              <p className="text-sm leading-snug font-semibold text-sage-bright/95">
                {aiState.reason}
              </p>
            )}
          </div>
        ) : (
          renderMainBuzzer()
        )}
      </div>

      {/* Live Mini Queue */}
      <div className="rounded-2xl border border-[#255a41] bg-pine-surface/88 p-3.5">
        <div className="mb-2 text-[11px] font-extrabold tracking-widest text-sage-muted uppercase">
          Press Order This Clue
        </div>
        {!snapshot?.queue.length ? (
          <div className="text-xs font-semibold text-sage-muted">No one has buzzed in yet</div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {snapshot.queue.map((item) => {
              const isMe = item.playerId === playerId;
              const timeTag = item.order === 1 ? "1st" : `+${(item.deltaMs / 1000).toFixed(2)}s`;
              return (
                <div
                  key={item.playerId}
                  className={`flex items-center gap-2 rounded-xl px-3 py-1.5 text-sm ${
                    item.status === "active"
                      ? "border border-gold bg-emerald-900/50 font-extrabold text-white"
                      : item.status === "wrong"
                        ? "bg-black/20 text-white/40 line-through"
                        : "bg-white/5 text-cream"
                  }`}
                >
                  <span className="w-6 font-black text-gold-light">#{item.order}</span>
                  <span>{item.avatar}</span>
                  <span className="flex-1 truncate">
                    {item.name}
                    {isMe ? " (You)" : ""}
                  </span>
                  <span className="rounded-md bg-black/25 px-1.5 py-0.5 font-mono text-[11px] font-bold text-gold-light">
                    {timeTag}
                  </span>
                  <span className="text-xs font-bold text-sage">
                    {item.status === "active"
                      ? "UP NOW"
                      : item.status === "wrong"
                        ? "Missed"
                        : "In line"}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
