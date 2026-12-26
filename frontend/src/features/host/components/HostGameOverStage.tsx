import { ArrowLeft, Award, Crown, Lock, Medal, RotateCcw, Trophy } from "lucide-react";
import { api, formatCurrency } from "@/utils/api";
import { formatCompactRank, formatPlaceLabel, rankPlayers } from "@/utils/standings";
import type { GameData, Player } from "@/types";

interface HostGameOverStageProps {
  game: GameData;
  players: Player[];
  currency: string;
  onOpenEndGameConfirm: () => void;
}

export function HostGameOverStage({
  game,
  players,
  currency,
  onOpenEndGameConfirm,
}: HostGameOverStageProps) {
  const rankedPlayers = rankPlayers(players);
  const isTwoCol = rankedPlayers.length >= 9;
  const isCompact = rankedPlayers.length >= 5 && !isTwoCol;

  return (
    <div
      className={`mx-auto flex h-full min-h-0 w-full flex-col ${
        isTwoCol ? "max-w-4xl gap-3" : isCompact ? "max-w-3xl gap-3.5" : "max-w-3xl gap-5"
      }`}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="inline-flex items-center gap-2 font-display text-2xl font-bold text-gold-light sm:text-3xl">
            <Trophy className="h-6 w-6 text-gold" />
            Final Results
          </h2>
          <p className="mt-0.5 text-xs font-semibold text-sage-muted">
            TV display and phones are showing final standings. Buzzers are locked.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-pine-surface px-3 py-1 text-xs font-extrabold text-sage">
          <Lock className="h-3.5 w-3.5 text-gold" />
          Buzzers Locked
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto rounded-2xl border-[1.5px] border-gold/50 bg-pine-dark shadow-card">
        {rankedPlayers.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm font-semibold text-sage-muted">
            No players recorded in this game.
          </div>
        ) : (
          <div
            className={
              isTwoCol
                ? "grid grid-cols-1 gap-2 p-2.5 sm:grid-cols-2"
                : "divide-y divide-white/10"
            }
          >
            {rankedPlayers.map(({ player: p, rank, isTied }) => {
              const isFirst = rank === 1;
              const isSecond = rank === 2;
              const isThird = rank === 3;
              return (
                <div
                  key={p.id}
                  className={`flex items-center ${
                    isTwoCol
                      ? "gap-2.5 rounded-xl border border-white/10 px-3.5 py-2"
                      : isCompact
                        ? "gap-3 px-4 py-2"
                        : "gap-4 px-5 py-3.5"
                  } ${
                    isFirst
                      ? "bg-gradient-to-r from-[#164f33] to-[#6d1419]/60"
                      : isSecond
                        ? "bg-[#143528]/70"
                        : isThird
                          ? "bg-[#222219]/60"
                          : "bg-pine-surface/75"
                  }`}
                >
                  <div
                    className={`flex shrink-0 items-center gap-1.5 ${
                      isTwoCol ? "w-12" : isCompact ? "w-14" : "w-16"
                    }`}
                  >
                    {isFirst ? (
                      <Crown className="h-4 w-4 shrink-0 text-gold" />
                    ) : isSecond ? (
                      <Medal className="h-4 w-4 shrink-0 text-slate-200" />
                    ) : isThird ? (
                      <Award className="h-4 w-4 shrink-0 text-amber-400" />
                    ) : null}
                    <span
                      className={`font-display text-sm font-bold ${
                        isFirst
                          ? "text-gold-light"
                          : isSecond
                            ? "text-slate-200"
                            : isThird
                              ? "text-amber-300"
                              : "text-sage-muted"
                      }`}
                    >
                      {formatCompactRank(rank, isTied)}
                    </span>
                  </div>
                  <span
                    className={`leading-none ${
                      isTwoCol ? "text-xl" : isCompact ? "text-xl" : "text-2xl"
                    }`}
                  >
                    {p.avatar}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate font-extrabold text-white ${
                        isTwoCol
                          ? "text-sm sm:text-base"
                          : isCompact
                            ? "text-base"
                            : "text-base sm:text-lg"
                      }`}
                    >
                      {p.name}
                    </div>
                    {!isCompact && !isTwoCol && (
                      <div className="text-[11px] font-bold text-sage-muted">
                        {formatPlaceLabel(rank, isTied)}
                      </div>
                    )}
                  </div>
                  <span
                    className={`shrink-0 font-display font-bold tabular-nums ${
                      isTwoCol ? "text-lg" : isCompact ? "text-xl" : "text-2xl"
                    } ${
                      p.score < 0
                        ? "text-rose-300"
                        : isFirst
                          ? "text-gold-light"
                          : isSecond
                            ? "text-slate-100"
                            : isThird
                              ? "text-amber-300"
                              : "text-gold-light"
                    }`}
                  >
                    {formatCurrency(p.score, currency)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 pt-0.5">
        {game.finalJeopardy ? (
          <button
            type="button"
            onClick={() => api.POST("/api/host/view", { body: { view: "final" } })}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-pine-control px-4 py-2.5 text-sm font-bold text-cream shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition hover:bg-pine cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4 text-gold" />
            Back to Final Jeopardy
          </button>
        ) : (
          <div />
        )}

        <button
          type="button"
          onClick={onOpenEndGameConfirm}
          className="inline-flex items-center gap-2 rounded-xl bg-gold px-6 py-3 text-sm font-black text-gold-ink shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition hover:bg-gold-hover active:translate-y-[1px] cursor-pointer"
        >
          <RotateCcw className="h-4 w-4" />
          New Game / Back to Setup
        </button>
      </div>
    </div>
  );
}
