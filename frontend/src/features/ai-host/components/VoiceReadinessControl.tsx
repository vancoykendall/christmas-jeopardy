import { AlertTriangle, Bot, CheckCircle2, Loader2, Volume2 } from "lucide-react";
import { ProgressBar } from "@/components/ui";
import type { DeckVoiceStatus } from "@/types";

export interface VoiceReadinessControlProps {
  status: DeckVoiceStatus | null | undefined;
  deckId: string;
  variant: "compact" | "card" | "inline";
  aiHostEnabled?: boolean;
  isGameActive?: boolean;
  onPrepare: (deckId: string) => void;
  onToggleAiHost?: () => void;
}

export function VoiceReadinessControl({
  status,
  deckId,
  variant,
  aiHostEnabled = false,
  isGameActive = false,
  onPrepare,
  onToggleAiHost,
}: VoiceReadinessControlProps) {
  const ready = Boolean(status?.ready);
  const preparing = Boolean(status?.preparing);
  const preparedCount = status?.preparedCount ?? 0;
  const totalCount = status?.totalCount ?? 0;
  const percent = totalCount > 0 ? Math.min(100, Math.round((preparedCount / totalCount) * 100)) : 0;

  if (variant === "inline") {
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {ready ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-950/60 px-2 py-0.5 text-[10px] font-black text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              Voice Ready ({preparedCount}/{totalCount})
            </span>
          ) : preparing ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-gold/45 bg-gold/15 px-2 py-0.5 text-[10px] font-black text-gold-light tabular-nums">
              <Loader2 className="h-3 w-3 animate-spin" />
              Preparing {preparedCount}/{totalCount}…
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-950/50 px-2 py-0.5 text-[10px] font-black text-amber-200">
                <AlertTriangle className="h-3 w-3" />
                Voice Not Prepared
              </span>
              {!isGameActive && (
                <button
                  type="button"
                  onClick={() => onPrepare(deckId)}
                  className="inline-flex items-center gap-1 rounded-lg bg-gold px-2 py-0.5 text-[10px] font-black text-gold-ink transition hover:bg-gold-hover cursor-pointer"
                >
                  <Volume2 className="h-3 w-3" />
                  Prepare Voice
                </button>
              )}
            </>
          )}
        </div>
        {preparing && totalCount > 0 && <ProgressBar percent={percent} heightClass="h-1.5" />}
        {status?.error && (
          <p className="text-[11px] font-semibold text-rose-300">{status.error}</p>
        )}
      </div>
    );
  }

  if (variant === "compact") {
    return (
      <div className="mb-2 flex flex-col gap-1.5 border-b border-white/10 pb-2">
        <div className="flex items-center justify-between gap-2">
          {ready ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-black text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              Voice Ready ({preparedCount}/{totalCount})
            </span>
          ) : preparing ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-gold/20 px-2 py-0.5 text-[10px] font-black text-gold-light tabular-nums">
              <Loader2 className="h-3 w-3 animate-spin" />
              Preparing {preparedCount}/{totalCount}…
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-black text-amber-200">
              <AlertTriangle className="h-3 w-3" />
              Voice Not Prepared
            </span>
          )}
          {!ready && !preparing && !isGameActive && deckId && (
            <button
              type="button"
              onClick={() => onPrepare(deckId)}
              className="inline-flex items-center gap-1 rounded-lg bg-gold px-2 py-1 text-[10px] font-black text-gold-ink shadow-[0_2px_6px_rgba(0,0,0,0.3)] transition hover:bg-gold-hover cursor-pointer"
            >
              <Volume2 className="h-3 w-3" />
              Prepare Voice
            </button>
          )}
        </div>
        {preparing && totalCount > 0 && <ProgressBar percent={percent} heightClass="h-1.5" />}
        {status?.error && (
          <p className="text-[10px] leading-snug font-semibold text-rose-300">{status.error}</p>
        )}
      </div>
    );
  }

  // variant === "card" (Setup Stage)
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-white/10 bg-pine-deep/75 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Bot className="h-4 w-4 text-gold" />
          <span className="text-xs font-black tracking-wide text-sage-bright uppercase">
            AI Host Voice
          </span>
          {ready ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-950/70 px-2.5 py-0.5 text-[11px] font-black text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Voice Ready ({preparedCount}/{totalCount})
            </span>
          ) : preparing ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/45 bg-pine-control px-2.5 py-0.5 text-[11px] font-black text-gold-light tabular-nums">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Preparing {preparedCount}/{totalCount}…
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-950/60 px-2.5 py-0.5 text-[11px] font-black text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5" />
              Not Prepared
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {ready && onToggleAiHost ? (
            <button
              type="button"
              aria-pressed={aiHostEnabled}
              onClick={onToggleAiHost}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-black transition cursor-pointer ${
                aiHostEnabled
                  ? "border-gold bg-gold text-gold-ink hover:bg-gold-hover"
                  : "border-white/15 bg-pine-control text-sage-bright hover:border-gold/50 hover:text-white"
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              AI Host: {aiHostEnabled ? "ON" : "OFF"}
            </button>
          ) : !preparing && deckId ? (
            <button
              type="button"
              onClick={() => onPrepare(deckId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gold px-3 py-1.5 text-xs font-black text-gold-ink shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition hover:bg-gold-hover active:translate-y-[1px] cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Prepare Voice
            </button>
          ) : null}
        </div>
      </div>

      {preparing && totalCount > 0 && <ProgressBar percent={percent} heightClass="h-1.5" />}

      {status?.error ? (
        <p className="text-xs font-semibold text-rose-300">
          Voice prep failed: {status.error}
        </p>
      ) : !ready && !preparing ? (
        <p className="text-xs font-semibold text-sage-muted">
          Prepare voice + word-reveal assets before starting to enable AI Host Mode.
        </p>
      ) : null}
    </div>
  );
}
