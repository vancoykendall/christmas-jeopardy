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
  const isTwoCol = players.length >= 6;
  const isCompact = players.length >= 9;

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto py-2">
      <div
        className={`relative w-full rounded-3xl border-2 border-gold/60 bg-pine-surface/90 text-center shadow-2xl backdrop-blur ${
          isTwoCol ? "max-w-4xl px-8 py-6" : "max-w-2xl px-10 py-9"
        }`}
      >
        <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-gold/40 bg-gold/15 px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-gold-light uppercase">
          <Award className="h-3.5 w-3.5" />
          Round Complete
        </div>
        <h2
          className={`font-display font-bold text-white ${
            isCompact ? "text-3xl sm:text-4xl" : "text-4xl sm:text-5xl"
          }`}
        >
          {formatRoundLabel(round, activeRoundIdx)} Standings
        </h2>

        <div
          className={`mt-5 ${
            isTwoCol
              ? "grid grid-cols-1 gap-2.5 sm:grid-cols-2"
              : "flex flex-col gap-3"
          }`}
        >
          {[...players]
            .sort((a, b) => b.score - a.score)
            .map((p, idx) => {
              const isFirst = leaderScore !== null && p.score === leaderScore;
              return (
                <div
                  key={p.id}
                  className={`flex items-center rounded-2xl border-[1.5px] ${
                    isCompact ? "gap-3 px-4 py-2" : isTwoCol ? "gap-3 px-4 py-2.5" : "gap-4 px-5 py-3.5"
                  } ${
                    isFirst
                      ? "border-gold bg-gradient-to-r from-[#185a3a]/90 to-[#8e171b]/45 shadow-[0_10px_24px_rgba(0,0,0,0.4)]"
                      : "border-white/15 bg-pine-dark/80"
                  }`}
                >
                  <div
                    className={`flex shrink-0 items-center justify-center font-display font-bold text-gold-light ${
                      isTwoCol ? "w-7 text-base" : "w-9 text-xl"
                    }`}
                  >
                    {isFirst ? (
                      <Crown className={isTwoCol ? "h-5 w-5 text-gold" : "h-6 w-6 text-gold"} />
                    ) : (
                      `#${idx + 1}`
                    )}
                  </div>
                  <span className={isCompact ? "text-xl" : "text-2xl"}>{p.avatar}</span>
                  <span
                    className={`min-w-0 flex-1 truncate text-left font-extrabold text-white ${
                      isCompact ? "text-base" : isTwoCol ? "text-lg" : "text-xl"
                    }`}
                  >
                    {p.name}
                  </span>
                  <span
                    className={`shrink-0 font-display font-bold tabular-nums ${
                      isCompact ? "text-lg" : isTwoCol ? "text-xl" : "text-2xl"
                    } ${p.score < 0 ? "text-rose-300" : "text-gold-light"}`}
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
