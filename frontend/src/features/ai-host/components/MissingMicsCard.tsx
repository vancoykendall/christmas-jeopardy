import { AlertTriangle, Mic, MicOff, PauseCircle, WifiOff } from "lucide-react";
import type { Player } from "@/types";

export interface MissingMicsCardProps {
  players: Player[];
  isPaused?: boolean;
  isOverridden?: boolean;
  onSetOverride?: (ignoreMissingMics: boolean) => void;
  className?: string;
  compact?: boolean;
}

export function MissingMicsCard({
  players,
  isPaused = false,
  isOverridden = false,
  onSetOverride,
  className = "",
  compact = false,
}: MissingMicsCardProps) {
  if (players.length === 0) return null;

  if (onSetOverride) {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/55 bg-[#2a1f0a]/95 px-4 py-3 text-amber-100 shadow-[0_8px_20px_rgba(0,0,0,0.4)] ${className}`}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <div className="inline-flex shrink-0 items-center gap-2 text-xs font-black tracking-wide text-amber-200 uppercase">
            {isPaused ? (
              <PauseCircle className="h-4 w-4 text-amber-300" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-300" />
            )}
            <span>
              {isPaused
                ? "Game Paused — Waiting for Mics"
                : isOverridden
                  ? "Mic Check Overridden"
                  : "Waiting for Player Mics"}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {players.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-black/30 px-2.5 py-0.5 text-xs font-bold text-white"
              >
                <span>{p.avatar}</span>
                <span>{p.name}</span>
                {!p.online ? (
                  <>
                    <WifiOff className="h-3 w-3 text-amber-300" />
                    <span className="text-[10px] font-extrabold text-amber-200">Disconnected</span>
                  </>
                ) : (
                  <>
                    <MicOff className="h-3 w-3 text-amber-300" />
                    {p.micState === "denied" && (
                      <span className="text-[10px] font-extrabold text-rose-300">Blocked</span>
                    )}
                    {p.micState === "insecure" && (
                      <span className="text-[10px] font-extrabold text-amber-300">HTTP</span>
                    )}
                  </>
                )}
              </span>
            ))}
          </div>
        </div>

        {isOverridden ? (
          <button
            type="button"
            onClick={() => onSetOverride(false)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-amber-300/60 bg-amber-950/70 px-3.5 py-1.5 text-xs font-extrabold text-amber-100 transition hover:bg-amber-900/70 cursor-pointer"
          >
            <Mic className="h-3.5 w-3.5" />
            <span>Re-enable Mic Check</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onSetOverride(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gold px-3.5 py-1.5 text-xs font-black text-gold-ink shadow-[0_3px_0_#8c5e08] transition hover:bg-gold-hover active:translate-y-[1px] cursor-pointer"
          >
            <span>Continue Anyway</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border border-amber-400/40 bg-pine-deep/85 ${
        compact ? "p-3" : "p-4"
      } ${className}`}
    >
      <div className="mb-2 flex items-center gap-2 text-xs font-black tracking-wider text-amber-200 uppercase">
        <MicOff className="h-3.5 w-3.5 shrink-0 text-amber-300" />
        <span>
          Waiting on {players.length} {players.length === 1 ? "player" : "players"} to enable mic
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {players.map((p) => (
          <span
            key={p.id}
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-950/50 px-2.5 py-1 text-xs font-bold text-amber-100"
          >
            <span>{p.avatar}</span>
            <span>{p.name}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
