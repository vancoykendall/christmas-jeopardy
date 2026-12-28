import { HelpCircle, Loader2, Mic, MicOff, Pencil, Wifi, WifiOff } from "lucide-react";
import { formatCurrency } from "@/utils/api";
import type { LocalMicPermState } from "@/features/ai-host/hooks/useMicPermission";
import type { SavedPlayer } from "../hooks/usePlayerSession";

interface PlayerHeaderProps {
  player: SavedPlayer;
  score: number;
  currency: string;
  connected: boolean;
  aiHostEnabled: boolean;
  micPermState: LocalMicPermState;
  micRequesting: boolean;
  micTipOpen: boolean;
  micTipMessage: string;
  onEnableMic: () => void;
  onShowMicTip: (msg: string) => void;
  onCloseMicTip: () => void;
  onOpenMicTest: () => void;
  onOpenGuide: () => void;
  onEditProfile: () => void;
}

export function PlayerHeader({
  player,
  score,
  currency,
  connected,
  aiHostEnabled,
  micPermState,
  micRequesting,
  micTipOpen,
  micTipMessage,
  onEnableMic,
  onShowMicTip,
  onCloseMicTip,
  onOpenMicTest,
  onOpenGuide,
  onEditProfile,
}: PlayerHeaderProps) {
  return (
    <>
      <header className="flex items-center justify-between gap-2 rounded-2xl border border-control-border bg-pine-surface/90 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-2xl leading-none">{player.avatar}</span>
          <div className="min-w-0">
            <div className="truncate text-base font-extrabold text-white">{player.name}</div>
            <div className="flex items-center gap-1.5 text-xs font-bold text-sage-muted">
              {connected ? (
                <>
                  <Wifi className="h-3.5 w-3.5 text-control-accent" />
                  <span className={score < 0 ? "text-score-negative" : "text-score-positive"}>
                    {formatCurrency(score, currency)}
                  </span>
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5 text-rose-400" />
                  <span>Reconnecting…</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="Test Mic & STT"
            onClick={onOpenMicTest}
            className="inline-flex items-center gap-1.5 rounded-xl border border-control-border bg-white/8 px-2.5 py-1.5 text-xs font-extrabold text-cream transition hover:border-gold/50 hover:text-gold-light cursor-pointer"
          >
            <Mic className="h-3.5 w-3.5 text-gold" />
            <span className="hidden min-[360px]:inline">Test Mic</span>
          </button>
          <button
            type="button"
            aria-label="How to Play"
            onClick={onOpenGuide}
            className="inline-flex items-center gap-1.5 rounded-xl border border-control-border bg-white/8 px-2.5 py-1.5 text-xs font-extrabold text-sage transition hover:border-gold/50 hover:text-gold-light cursor-pointer"
          >
            <HelpCircle className="h-3.5 w-3.5 text-gold" />
            <span className="hidden min-[440px]:inline">Guide</span>
          </button>
          <button
            type="button"
            aria-label="Edit Profile"
            onClick={onEditProfile}
            className="inline-flex items-center gap-1.5 rounded-xl border border-control-border bg-white/8 px-2.5 py-1.5 text-xs font-extrabold text-cream cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5" />
            <span className="hidden min-[440px]:inline">Edit</span>
          </button>
        </div>
      </header>

      {aiHostEnabled && (
        <div className="-mt-2 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-control-border/85 bg-pine-deep/90 px-3 py-1.5 shadow-[0_4px_12px_rgba(0,0,0,0.3)]">
            <span className="text-[10px] font-extrabold tracking-[0.14em] text-sage-muted uppercase">
              AI Voice Input
            </span>

            {micPermState === "insecure" ? (
              <button
                type="button"
                title="Voice microphone requires HTTPS or localhost. Text input will be used."
                onClick={() =>
                  onShowMicTip(
                    "Voice mic needs HTTPS or localhost. You can type picks and answers anytime!",
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-950/55 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-200 transition hover:bg-amber-900/55 cursor-pointer"
              >
                <MicOff className="h-3 w-3" />
                <span>Mic Needs HTTPS</span>
              </button>
            ) : micPermState === "granted" ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-control-border-active bg-control-accent-soft px-2.5 py-0.5 text-[11px] font-extrabold text-control-accent-text">
                <Mic className="h-3 w-3 text-control-accent" />
                <span>Mic Ready</span>
              </span>
            ) : micPermState === "denied" ? (
              <button
                type="button"
                onClick={() =>
                  onShowMicTip(
                    "Allow microphone access in your browser settings to speak. Text input fallback is active.",
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/50 bg-rose-950/55 px-2.5 py-0.5 text-[11px] font-extrabold text-rose-200 transition hover:bg-rose-900/55 cursor-pointer"
              >
                <MicOff className="h-3 w-3" />
                <span>Mic Blocked</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={micRequesting}
                onClick={onEnableMic}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/55 bg-amber-950/55 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-200 transition hover:bg-amber-900/60 disabled:opacity-60 cursor-pointer"
              >
                {micRequesting ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Mic className="h-3 w-3 text-amber-300" />
                )}
                <span>Enable Mic</span>
              </button>
            )}
          </div>

          {micTipOpen && micTipMessage && (
            <div className="flex items-start justify-between gap-2 rounded-xl border border-amber-400/35 bg-[#261c0a]/95 px-3 py-2 text-[11px] leading-snug font-semibold text-amber-100 shadow-[0_6px_16px_rgba(0,0,0,0.35)]">
              <span>{micTipMessage}</span>
              <button
                type="button"
                onClick={onCloseMicTip}
                className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold text-amber-300 hover:bg-white/10 cursor-pointer"
              >
                OK
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
