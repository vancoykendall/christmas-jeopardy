import { Award, Crown, Medal, Trophy } from "lucide-react";
import { formatCurrency } from "@/utils/api";
import { formatCompactRank, formatPlaceLabel, rankPlayers } from "@/utils/standings";
import type { Player } from "@/types";

interface PlayerGameOverViewProps {
  players: Player[];
  playerId: string;
  currency: string;
}

export function PlayerGameOverView({ players, playerId, currency }: PlayerGameOverViewProps) {
  const ranked = rankPlayers(players);
  const myEntry = ranked.find((r) => r.player.id === playerId) || null;
  const champions = ranked.filter((r) => r.rank === 1);
  const myRank = myEntry?.rank ?? null;
  const isChampion = myRank === 1;
  const isSecond = myRank === 2;
  const isThird = myRank === 3;

  return (
    <div className="flex flex-1 flex-col gap-3.5 pb-2">
      {myEntry && (
        <div
          className={`flex flex-col items-center gap-2 rounded-3xl border-2 px-5 py-6 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)] ${
            isChampion
              ? "border-gold-light bg-gradient-to-b from-[#164f33] to-[#6d1419]"
              : isSecond
                ? "border-slate-300/80 bg-gradient-to-b from-[#1a3a30] to-[#0b2318]"
                : isThird
                  ? "border-amber-600/85 bg-gradient-to-b from-[#2b2619] to-[#0e2017]"
                  : "border-[#255a41] bg-pine-surface/92"
          }`}
        >
          <div
            className={`inline-flex items-center gap-1.5 rounded-full border bg-pine-deep/80 px-3.5 py-1 text-[11px] font-extrabold tracking-[0.16em] uppercase ${
              isChampion
                ? "border-gold-light/65 text-gold-light"
                : isSecond
                  ? "border-slate-300/50 text-slate-200"
                  : isThird
                    ? "border-amber-500/55 text-amber-300"
                    : "border-white/15 text-sage-muted"
            }`}
          >
            {isChampion ? (
              <Crown className="h-3.5 w-3.5" />
            ) : isSecond ? (
              <Medal className="h-3.5 w-3.5" />
            ) : isThird ? (
              <Award className="h-3.5 w-3.5" />
            ) : (
              <Trophy className="h-3.5 w-3.5" />
            )}
            <span>Your Final Finish · {formatPlaceLabel(myEntry.rank, myEntry.isTied)}</span>
          </div>
          <span className="text-5xl leading-none drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)]">
            {myEntry.player.avatar}
          </span>
          <div className="font-display text-2xl font-bold text-white">{myEntry.player.name}</div>
          <div
            className={`font-display text-4xl leading-none font-bold ${
              myEntry.player.score < 0
                ? "text-rose-300"
                : isChampion
                  ? "text-gold-light"
                  : isSecond
                    ? "text-slate-100"
                    : isThird
                      ? "text-amber-300"
                      : "text-gold-light"
            }`}
          >
            {formatCurrency(myEntry.player.score, currency)}
          </div>
        </div>
      )}

      {champions.length > 0 && !(isChampion && champions.length === 1) && (
        <div className="rounded-2xl border border-gold/65 bg-pine-dark/95 px-4 py-3.5 shadow-[0_10px_26px_rgba(0,0,0,0.4)]">
          <div className="mb-2 flex items-center justify-center gap-1.5 text-[11px] font-extrabold tracking-[0.16em] text-gold-light uppercase">
            <Crown className="h-3.5 w-3.5 text-gold" />
            <span>{champions.length > 1 ? "Co-Champions" : "Winner"}</span>
          </div>
          <div className="flex flex-col gap-2">
            {champions.map(({ player: p }) => (
              <div key={p.id} className="flex items-center gap-3">
                <span className="text-2xl leading-none">{p.avatar}</span>
                <span className="min-w-0 flex-1 truncate text-lg font-extrabold text-white">
                  {p.name}
                  {p.id === playerId ? " (You)" : ""}
                </span>
                <span
                  className={`shrink-0 font-display text-xl font-bold ${
                    p.score < 0 ? "text-rose-300" : "text-gold-light"
                  }`}
                >
                  {formatCurrency(p.score, currency)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-[#255a41] bg-pine-surface/92 shadow-[0_10px_26px_rgba(0,0,0,0.4)]">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5 text-[11px] font-extrabold tracking-[0.16em] text-sage-muted uppercase">
          <span className="inline-flex items-center gap-1.5">
            <Trophy className="h-3.5 w-3.5 text-gold" />
            Final Standings
          </span>
          <span>{ranked.length} Players</span>
        </div>
        {ranked.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm font-semibold text-sage-muted">
            No players recorded.
          </div>
        ) : (
          <div className="divide-y divide-white/8">
            {ranked.map(({ player: p, rank, isTied }) => {
              const isMe = p.id === playerId;
              const rowRankCls =
                rank === 1
                  ? "text-gold-light"
                  : rank === 2
                    ? "text-slate-200"
                    : rank === 3
                      ? "text-amber-400"
                      : "text-sage-muted";
              return (
                <div
                  key={p.id}
                  className={`flex items-center gap-3 px-4 py-3 ${isMe ? "bg-[#14472d]/75" : ""}`}
                >
                  <span className={`w-11 shrink-0 font-display text-sm font-bold ${rowRankCls}`}>
                    {formatCompactRank(rank, isTied)}
                  </span>
                  <span className="text-xl leading-none">{p.avatar}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-extrabold text-white">
                    {p.name}
                    {isMe ? " (You)" : ""}
                  </span>
                  <span
                    className={`shrink-0 font-display text-lg font-bold ${
                      p.score < 0 ? "text-rose-300" : "text-gold-light"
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
    </div>
  );
}
