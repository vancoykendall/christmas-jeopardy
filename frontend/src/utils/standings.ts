import type { Player } from "../types";

export interface RankedPlayer {
  player: Player;
  rank: number;
  isTied: boolean;
}

/**
 * Ranks players by score descending using standard competition ranking (1, 1, 3, ...),
 * breaking display order ties alphabetically by name for deterministic UI rendering.
 */
export function rankPlayers(players: Player[]): RankedPlayer[] {
  const sorted = [...players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  const ranked: RankedPlayer[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const prev = ranked[i - 1];
    const isSameAsPrev = prev !== undefined && sorted[i].score === prev.player.score;
    const rank = isSameAsPrev ? prev.rank : i + 1;
    ranked.push({
      player: sorted[i],
      rank,
      isTied: false,
    });
  }

  const rankCounts = new Map<number, number>();
  for (const entry of ranked) {
    rankCounts.set(entry.rank, (rankCounts.get(entry.rank) ?? 0) + 1);
  }
  for (const entry of ranked) {
    entry.isTied = (rankCounts.get(entry.rank) ?? 0) > 1;
  }

  return ranked;
}

export function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function formatPlaceLabel(rank: number, isTied: boolean): string {
  const ordinal = formatOrdinal(rank);
  if (rank === 1) {
    return isTied ? "Tied 1st · Co-Champion" : "1st Place · Champion";
  }
  return isTied ? `Tied ${ordinal}` : `${ordinal} Place`;
}

export function formatCompactRank(rank: number, isTied: boolean): string {
  const ordinal = formatOrdinal(rank);
  return isTied ? `T-${ordinal}` : ordinal;
}
