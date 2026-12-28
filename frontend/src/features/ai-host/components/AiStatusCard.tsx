import { Bot, CheckCircle2, Loader2, Mic, Volume2, XCircle } from "lucide-react";
import type { AiHostState } from "@/types";

export interface AiStatusCardProps {
  aiState: AiHostState;
  windowCountdown?: number | null;
  className?: string;
}

export function AiStatusCard({
  aiState,
  windowCountdown = null,
  className = "",
}: AiStatusCardProps) {
  const aiStatus = aiState.status ?? "idle";
  if (aiStatus === "idle" && !aiState.error) return null;

  const toneClass =
    aiStatus === "verdict"
      ? aiState.verdict === "correct"
        ? "border-emerald-400/55 bg-surface-elevated"
        : "border-rose-400/55 bg-[#2d1216]"
      : aiState.error
        ? "border-amber-400/55 bg-[#2a210f]"
        : "border-gold/45 bg-pine-surface";

  return (
    <div
      className={`flex flex-col gap-1.5 rounded-2xl border px-4 py-3 shadow-[0_6px_18px_rgba(0,0,0,0.35)] ${toneClass} ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-black tracking-wide uppercase">
          {aiStatus === "picking" && (
            <>
              <Mic className="h-4 w-4 animate-pulse text-gold" />
              <span className="text-gold-light">
                {aiState.answeringPlayerName || "Player"} is picking a card by voice…
              </span>
            </>
          )}
          {aiStatus === "reading" && (
            <>
              <Volume2 className="h-4 w-4 text-gold" />
              <span className="text-gold-light">Reading clue aloud…</span>
            </>
          )}
          {aiStatus === "listening" && (
            <>
              <Mic className="h-4 w-4 animate-pulse text-gold" />
              <span className="text-gold-light">
                Listening to {aiState.answeringPlayerName || "player"}
                {windowCountdown != null ? ` (${windowCountdown}s)` : ""}…
              </span>
            </>
          )}
          {aiStatus === "dd_answering" && (
            <>
              <Mic className="h-4 w-4 text-gold" />
              <span className="text-gold-light">
                Daily Double: {aiState.answeringPlayerName || "Player"} is answering (untimed)
              </span>
            </>
          )}
          {aiStatus === "judging" && (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-gold" />
              <span className="text-gold-light">
                Judging {aiState.answeringPlayerName || "answer"}…
              </span>
            </>
          )}
          {aiStatus === "verdict" && (
            <>
              {aiState.verdict === "correct" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-400" />
              )}
              <span
                className={
                  aiState.verdict === "correct" ? "text-emerald-200" : "text-rose-200"
                }
              >
                AI ruled {aiState.verdict === "correct" ? "Correct" : "Incorrect"}
                {aiState.confidence != null
                  ? ` (${Math.round(aiState.confidence * 100)}%)`
                  : ""}
              </span>
            </>
          )}
          {aiStatus === "idle" && aiState.error && (
            <>
              <Bot className="h-4 w-4 text-amber-300" />
              <span className="text-amber-200">AI Host Error</span>
            </>
          )}
        </div>
        {aiState.answeringPlayerName && aiStatus === "verdict" && (
          <span className="text-xs font-extrabold text-sage-bright">
            {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
            {aiState.answeringPlayerName}
          </span>
        )}
      </div>

      {aiState.transcript && (
        <p className="rounded-lg border border-white/10 bg-black/25 px-3 py-1.5 text-sm font-bold text-[#fff8e7]">
          “{aiState.transcript}”
        </p>
      )}
      {aiState.verdict === "correct" && aiState.reason && (
        <p className="text-xs leading-snug font-semibold text-sage-bright">{aiState.reason}</p>
      )}
      {aiState.error && (
        <p className="text-xs leading-snug font-semibold text-amber-200">{aiState.error}</p>
      )}
    </div>
  );
}
