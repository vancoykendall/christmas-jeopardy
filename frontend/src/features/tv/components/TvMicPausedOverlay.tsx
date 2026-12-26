import { MicOff, PauseCircle, WifiOff } from "lucide-react";
import type { Player } from "@/types";

interface TvMicPausedOverlayProps {
  missingPlayers: Player[];
}

export function TvMicPausedOverlay({ missingPlayers }: TvMicPausedOverlayProps) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#05140c]/88 p-8 backdrop-blur-sm">
      <div className="flex w-full max-w-2xl flex-col items-center gap-6 rounded-3xl border-2 border-gold/80 bg-pine-surface px-10 py-9 text-center shadow-[0_24px_64px_rgba(0,0,0,0.7)]">
        <div className="flex flex-col items-center gap-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/50 bg-amber-950/60 px-4 py-1.5 text-xs font-extrabold tracking-[0.16em] text-amber-200 uppercase">
            <PauseCircle className="h-4 w-4 text-amber-300" />
            <span>Game Paused</span>
          </div>
          <h2 className="font-display text-4xl font-bold text-white sm:text-5xl">
            Waiting for Microphones
          </h2>
          <p className="max-w-lg text-base font-semibold text-sage">
            AI Host Mode resumes automatically as soon as everyone enables their mic.
          </p>
        </div>

        <div className="flex w-full flex-col gap-2.5">
          {missingPlayers.map((p) => {
            const statusHint = !p.online
              ? "Disconnected"
              : p.micState === "denied"
                ? "Mic blocked — allow in browser settings"
                : p.micState === "insecure"
                  ? "Open HTTPS link to enable mic"
                  : 'Tap "Enable Mic" on your phone';
            return (
              <div
                key={p.id}
                className="flex items-center justify-between gap-4 rounded-2xl border border-amber-400/40 bg-[#1a180d]/90 px-5 py-3.5 text-left shadow-[0_6px_16px_rgba(0,0,0,0.35)]"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <span className="text-3xl leading-none">{p.avatar}</span>
                  <span className="truncate font-display text-2xl font-bold text-white">
                    {p.name}
                  </span>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-400/40 bg-black/30 px-3 py-1 text-xs font-extrabold text-amber-200">
                  {!p.online ? (
                    <WifiOff className="h-3.5 w-3.5 text-amber-300" />
                  ) : (
                    <MicOff className="h-3.5 w-3.5 text-amber-300" />
                  )}
                  <span>{statusHint}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
