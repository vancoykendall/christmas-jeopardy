import { CheckCircle2, Loader2, Mic, MicOff, PauseCircle } from "lucide-react";
import type { LocalMicPermState } from "@/features/ai-host/hooks/useMicPermission";
import type { Player } from "@/types";

interface PlayerMicPausedViewProps {
  micPermState: LocalMicPermState;
  micRequesting: boolean;
  missingMicPlayers: Player[];
  onEnableMic: () => void;
}

export function PlayerMicPausedView({
  micPermState,
  micRequesting,
  missingMicPlayers,
  onEnableMic,
}: PlayerMicPausedViewProps) {
  return (
    <div className="my-auto flex flex-col gap-4">
      {micPermState !== "granted" ? (
        <div className="flex flex-col items-center gap-4 rounded-3xl border-2 border-amber-400/80 bg-[#241b0a]/95 px-6 py-8 text-center shadow-[0_18px_40px_rgba(0,0,0,0.55)]">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/55 bg-amber-950/70 text-amber-300">
            <MicOff className="h-8 w-8" />
          </div>
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/45 bg-black/30 px-3 py-0.5 text-[11px] font-extrabold tracking-[0.14em] text-amber-200 uppercase">
              <PauseCircle className="h-3.5 w-3.5" />
              <span>Game Paused</span>
            </div>
            <h2 className="font-display text-3xl font-bold text-white">Microphone Required</h2>
            <p className="text-sm leading-snug font-semibold text-amber-100/90">
              {micPermState === "denied"
                ? "Microphone access is blocked. Allow it in your browser site settings, then tap below to retry."
                : micPermState === "insecure"
                  ? "Voice input requires HTTPS. Ask the host for the HTTPS join link or to continue without your mic."
                  : "AI Host Mode needs every player’s microphone enabled before play resumes."}
            </p>
          </div>

          <button
            type="button"
            disabled={micRequesting}
            onClick={onEnableMic}
            className="inline-flex w-full items-center justify-center gap-2.5 rounded-2xl bg-gold px-5 py-4 text-lg font-black text-gold-ink shadow-[0_6px_0_#8c5e08] transition hover:bg-gold-hover active:translate-y-0.5 disabled:opacity-60 cursor-pointer"
          >
            {micRequesting ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Mic className="h-5 w-5" />
            )}
            <span>{micRequesting ? "Requesting Mic…" : "Enable My Microphone"}</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4 rounded-3xl border-2 border-gold/65 bg-pine-surface/95 px-6 py-8 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-control-border-active bg-control-accent-soft text-control-accent-text">
            <PauseCircle className="h-7 w-7" />
          </div>
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-control-border-active bg-control-accent-soft px-3 py-1 text-xs font-extrabold text-control-accent-text">
              <CheckCircle2 className="h-3.5 w-3.5 text-control-accent" />
              <span>Mic Ready</span>
            </span>
            <h2 className="font-display text-3xl font-bold text-white">Game Paused</h2>
            <p className="text-sm leading-relaxed font-semibold text-sage">
              {missingMicPlayers.length > 0 ? (
                <>
                  Waiting on{" "}
                  <strong className="text-gold-light">
                    {missingMicPlayers.map((p) => `${p.avatar} ${p.name}`).join(", ")}
                  </strong>{" "}
                  to enable their mic…
                </>
              ) : (
                "Waiting for all players to enable their microphone…"
              )}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
