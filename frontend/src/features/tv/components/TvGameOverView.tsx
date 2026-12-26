import { Award, Crown, Medal, Trophy } from "lucide-react";
import { formatCurrency } from "@/utils/api";
import { formatCompactRank, formatPlaceLabel, rankPlayers } from "@/utils/standings";
import type { Player } from "@/types";

interface TvGameOverViewProps {
  players: Player[];
  deckLabel: string;
  currency: string;
}

export function TvGameOverView({ players, deckLabel, currency }: TvGameOverViewProps) {
  const rankedPlayers = rankPlayers(players);
  const champions = rankedPlayers.filter((r) => r.rank === 1);
  const podiumOthers = rankedPlayers.filter((r) => r.rank === 2 || r.rank === 3);
  const remainingPlayers = rankedPlayers.filter((r) => r.rank >= 4);
  const isLargeGroup = rankedPlayers.length >= 6;
  const isTwoColRemaining = remainingPlayers.length >= 3;
  const isThreeColRemaining = remainingPlayers.length >= 7;

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto py-2">
      <div
        className={`my-auto flex w-full max-w-5xl flex-col items-center ${
          isLargeGroup ? "gap-3.5" : "gap-5"
        }`}
      >
        <div className="text-center">
          <div className="mb-1.5 inline-flex items-center gap-2 rounded-full border border-gold/45 bg-pine-deep/85 px-4 py-1 text-xs font-extrabold tracking-[0.2em] text-gold-light uppercase shadow-[0_6px_16px_rgba(0,0,0,0.4)]">
            <Trophy className="h-3.5 w-3.5 text-gold" />
            <span>Final Results</span>
          </div>
          <h2
            className={`font-display font-bold text-white drop-shadow-[0_4px_12px_rgba(0,0,0,0.5)] ${
              isLargeGroup ? "text-3xl sm:text-4xl" : "text-4xl sm:text-5xl"
            }`}
          >
            {champions.length > 1
              ? "We Have Co-Champions!"
              : champions.length === 1
                ? "Game Champion!"
                : "Final Standings"}
          </h2>
          {deckLabel && (
            <p className="mt-1 text-sm font-bold tracking-wide text-sage-muted/90">{deckLabel}</p>
          )}
        </div>

        {rankedPlayers.length === 0 ? (
          <div className="w-full max-w-lg rounded-3xl border border-white/15 bg-pine-surface/88 px-8 py-10 text-center shadow-[0_18px_42px_rgba(0,0,0,0.48)] backdrop-blur">
            <p className="text-lg font-bold text-sage">No players recorded in this game.</p>
          </div>
        ) : (
          <>
            {champions.length === 1 ? (
              <div
                className={`relative flex w-full max-w-3xl flex-col items-center rounded-3xl border-2 border-gold-light bg-gradient-to-br from-[#164f33] via-[#0d3320] to-[#6d1419] text-center shadow-[0_24px_60px_rgba(0,0,0,0.58)] ${
                  isLargeGroup ? "gap-2 px-6 py-4 sm:px-10 sm:py-5" : "gap-3 px-8 py-7 sm:px-12 sm:py-8"
                }`}
              >
                <div className="inline-flex items-center gap-2 rounded-full border border-gold-light/65 bg-pine-deep/80 px-4 py-1 text-xs font-extrabold tracking-[0.18em] text-gold-light uppercase shadow-[0_4px_12px_rgba(0,0,0,0.4)]">
                  <Crown className="h-4 w-4 text-gold" />
                  <span>{formatPlaceLabel(1, false)}</span>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6">
                  <span
                    className={`leading-none drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)] ${
                      isLargeGroup ? "text-5xl sm:text-6xl" : "text-6xl sm:text-7xl"
                    }`}
                  >
                    {champions[0].player.avatar}
                  </span>
                  <div className="text-center sm:text-left">
                    <div
                      className={`font-display leading-tight font-bold text-white drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)] ${
                        isLargeGroup ? "text-3xl sm:text-4xl lg:text-5xl" : "text-4xl sm:text-5xl lg:text-6xl"
                      }`}
                    >
                      {champions[0].player.name}
                    </div>
                    <div
                      className={`font-display leading-none font-bold drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)] ${
                        isLargeGroup ? "text-4xl sm:text-5xl" : "text-5xl sm:text-6xl"
                      } ${champions[0].player.score < 0 ? "text-rose-300" : "text-gold-light"}`}
                    >
                      {formatCurrency(champions[0].player.score, currency)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="w-full max-w-4xl rounded-3xl border-2 border-gold-light bg-gradient-to-br from-[#164f33] via-[#0d3320] to-[#6d1419] px-6 py-6 text-center shadow-[0_24px_60px_rgba(0,0,0,0.58)] sm:px-8 sm:py-7">
                <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-gold-light/65 bg-pine-deep/80 px-4 py-1 text-xs font-extrabold tracking-[0.18em] text-gold-light uppercase shadow-[0_4px_12px_rgba(0,0,0,0.4)]">
                  <Crown className="h-4 w-4 text-gold" />
                  <span>Tied 1st · Co-Champions</span>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
                  {champions.map(({ player: p }) => (
                    <div
                      key={p.id}
                      className="flex flex-col items-center gap-1.5 rounded-2xl border border-gold-light/45 bg-pine-deep/55 px-5 py-4 shadow-[0_10px_24px_rgba(0,0,0,0.38)]"
                    >
                      <span className="text-5xl leading-none drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)]">
                        {p.avatar}
                      </span>
                      <div className="max-w-full truncate font-display text-3xl font-bold text-white">
                        {p.name}
                      </div>
                      <div
                        className={`font-display text-4xl leading-none font-bold ${
                          p.score < 0 ? "text-rose-300" : "text-gold-light"
                        }`}
                      >
                        {formatCurrency(p.score, currency)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {podiumOthers.length > 0 && (
              <div
                className={`grid w-full max-w-4xl gap-4 ${
                  podiumOthers.length === 1
                    ? "max-w-md grid-cols-1"
                    : "grid-cols-1 sm:grid-cols-2"
                }`}
              >
                {podiumOthers.map(({ player: p, rank, isTied }) => {
                  const isSecond = rank === 2;
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center gap-4 rounded-2xl border-2 px-6 py-4 shadow-[0_14px_34px_rgba(0,0,0,0.48)] ${
                        isSecond
                          ? "border-slate-300/75 bg-gradient-to-b from-[#1a3a30] to-[#0b2318]"
                          : "border-amber-600/80 bg-gradient-to-b from-[#2b2619] to-[#0e2017]"
                      }`}
                    >
                      <div
                        className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border bg-pine-deep/80 ${
                          isSecond
                            ? "border-slate-300/50 text-slate-200"
                            : "border-amber-500/55 text-amber-400"
                        }`}
                      >
                        {isSecond ? <Medal className="h-6 w-6" /> : <Award className="h-6 w-6" />}
                      </div>
                      <span className="text-4xl leading-none">{p.avatar}</span>
                      <div className="min-w-0 flex-1 text-left">
                        <div
                          className={`text-[11px] font-extrabold tracking-[0.16em] uppercase ${
                            isSecond ? "text-slate-300" : "text-amber-400"
                          }`}
                        >
                          {formatPlaceLabel(rank, isTied)}
                        </div>
                        <div className="truncate font-display text-2xl font-bold text-white sm:text-3xl">
                          {p.name}
                        </div>
                      </div>
                      <div
                        className={`shrink-0 font-display text-3xl font-bold sm:text-4xl ${
                          p.score < 0
                            ? "text-rose-300"
                            : isSecond
                              ? "text-slate-100"
                              : "text-amber-300"
                        }`}
                      >
                        {formatCurrency(p.score, currency)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {remainingPlayers.length > 0 && (
              <div
                className={`w-full overflow-hidden rounded-2xl border-[1.5px] border-white/15 bg-pine-deep/85 shadow-[0_12px_30px_rgba(0,0,0,0.42)] backdrop-blur-sm ${
                  isTwoColRemaining ? "max-w-4xl" : "max-w-3xl"
                }`}
              >
                <div className="border-b border-white/10 px-5 py-1.5 text-center text-[11px] font-extrabold tracking-[0.18em] text-sage-muted uppercase">
                  Other Finalists
                </div>
                <div
                  className={
                    isThreeColRemaining
                      ? "grid grid-cols-2 gap-1.5 p-2.5 lg:grid-cols-3"
                      : isTwoColRemaining
                        ? "grid grid-cols-1 gap-1.5 p-2.5 sm:grid-cols-2"
                        : "divide-y divide-white/8"
                  }
                >
                  {remainingPlayers.map(({ player: p, rank, isTied }) => (
                    <div
                      key={p.id}
                      className={`flex items-center ${
                        isTwoColRemaining
                          ? "gap-2.5 rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-2"
                          : "gap-4 px-5 py-2.5"
                      }`}
                    >
                      <span
                        className={`shrink-0 font-display font-bold text-sage-muted ${
                          isTwoColRemaining ? "w-10 text-sm" : "w-14 text-lg"
                        }`}
                      >
                        {formatCompactRank(rank, isTied)}
                      </span>
                      <span className={`leading-none ${isTwoColRemaining ? "text-xl" : "text-2xl"}`}>
                        {p.avatar}
                      </span>
                      <span
                        className={`min-w-0 flex-1 truncate font-extrabold text-white ${
                          isTwoColRemaining ? "text-base" : "text-xl"
                        }`}
                      >
                        {p.name}
                      </span>
                      <span
                        className={`shrink-0 font-display font-bold tabular-nums ${
                          isTwoColRemaining ? "text-lg" : "text-2xl"
                        } ${p.score < 0 ? "text-rose-300" : "text-gold-light"}`}
                      >
                        {formatCurrency(p.score, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
