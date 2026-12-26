import { Award, Clock, Crown } from "lucide-react";
import { formatCurrency, formatRoundLabel } from "@/utils/api";
import type { GameData, Player, RoundItem } from "@/types";

interface TvRoundTransitionViewProps {
  game: GameData;
  round: RoundItem;
  activeRoundIdx: number;
  players: Player[];
  leaderScore: number | null;
  currency: string;
  transitionCountdown: number;
}

export function TvRoundTransitionView({
  game,
  round,
  activeRoundIdx,
  players,
  leaderScore,
  currency,
  transitionCountdown,
}: TvRoundTransitionViewProps) {
  const nextLabel =
    activeRoundIdx + 1 < game.rounds.length ? "Double Jeopardy" : "Final Jeopardy";

  return (
    <div className="flex flex-1 flex-col items-center justify-center">
      <div className="relative w-full max-w-2xl rounded-3xl border-2 border-gold/60 bg-pine-surface/90 px-10 py-9 text-center shadow-2xl backdrop-blur">
        <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-gold/40 bg-gold/15 px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-gold-light uppercase">
          <Award className="h-3.5 w-3.5" />
          Round Complete
        </div>
        <h2 className="font-display text-4xl font-bold text-white sm:text-5xl">
          {formatRoundLabel(round, activeRoundIdx)} Standings
        </h2>

        <div className="mt-6 flex flex-col gap-3">
          {[...players]
            .sort((a, b) => b.score - a.score)
            .map((p, idx) => {
              const isFirst = leaderScore !== null && p.score === leaderScore;
              return (
                <div
                  key={p.id}
                  className={`flex items-center gap-4 rounded-2xl border px-5 py-3.5 ${
                    isFirst
                      ? "border-gold bg-gradient-to-r from-[#185a3a]/90 to-[#8e171b]/45 shadow-[0_12px_28px_rgba(0,0,0,0.4)]"
                      : "border-white/15 bg-pine-dark/80"
                  }`}
                >
                  <div className="flex w-9 items-center justify-center font-display text-xl font-bold text-gold-light">
                    {isFirst ? <Crown className="h-6 w-6 text-gold" /> : `#${idx + 1}`}
                  </div>
                  <span className="text-2xl">{p.avatar}</span>
                  <span className="flex-1 text-left text-xl font-extrabold text-white">
                    {p.name}
                  </span>
                  <span
                    className={`font-display text-2xl font-bold ${
                      p.score < 0 ? "text-rose-300" : "text-gold-light"
                    }`}
                  >
                    {formatCurrency(p.score, currency)}
                  </span>
                </div>
              );
            })}
        </div>

        <div className="mt-6 flex flex-col items-center gap-2">
          {transitionCountdown > 0 ? (
            <div className="inline-flex items-center gap-2 rounded-full border border-gold/60 bg-pine-deep/90 px-5 py-2 text-sm font-extrabold text-gold-light shadow-[0_6px_16px_rgba(0,0,0,0.35)]">
              <Clock className="h-4 w-4" />
              <span>
                Starting {nextLabel} in {transitionCountdown}s…
              </span>
            </div>
          ) : (
            <p className="text-sm font-bold tracking-wide text-sage-muted uppercase">
              Up next: {nextLabel}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
