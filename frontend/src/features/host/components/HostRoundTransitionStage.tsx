import { ArrowRight, Award, Clock } from "lucide-react";
import { api, formatRoundLabel } from "@/utils/api";
import type { GameData } from "@/types";

interface HostRoundTransitionStageProps {
  game: GameData;
  activeRoundIdx: number;
  transitionCountdown: number;
}

export function HostRoundTransitionStage({
  game,
  activeRoundIdx,
  transitionCountdown,
}: HostRoundTransitionStageProps) {
  const round = game.rounds[activeRoundIdx] || game.rounds[0];

  return (
    <div className="flex min-h-full items-center justify-center">
      <div className="flex w-full max-w-lg flex-col items-center gap-5 rounded-2xl border-2 border-gold/55 bg-pine-dark p-8 text-center shadow-card">
        <Award className="h-12 w-12 text-gold" />
        <div>
          <h2 className="font-display text-3xl font-bold text-white">
            {formatRoundLabel(round, activeRoundIdx)} Complete!
          </h2>
          <p className="mt-2 text-sm font-semibold text-sage">
            TV is displaying current standings. Ready for the next round?
          </p>
          {transitionCountdown > 0 && (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-gold/50 bg-pine-deep px-3.5 py-1 text-xs font-extrabold text-gold-light">
              <Clock className="h-3.5 w-3.5" />
              <span>Auto-advancing in {transitionCountdown}s…</span>
            </div>
          )}
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => api.POST("/api/host/next-round")}
            className="inline-flex items-center gap-2 rounded-xl bg-gold px-6 py-3 text-base font-black text-gold-ink shadow-[0_5px_0_#8c5e08] transition hover:bg-gold-light active:translate-y-[1px] cursor-pointer"
          >
            Start{" "}
            {activeRoundIdx + 1 < game.rounds.length ? "Double Jeopardy" : "Final Jeopardy"}
            <ArrowRight className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() =>
              api.POST("/api/host/view", {
                body: { view: "round", roundIdx: activeRoundIdx },
              })
            }
            className="rounded-xl border border-white/20 bg-white/8 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-white/15 cursor-pointer"
          >
            View Completed Board
          </button>
        </div>
      </div>
    </div>
  );
}
