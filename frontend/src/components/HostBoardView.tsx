import { Sparkles } from "lucide-react";
import { SnowCap } from "./SnowCap";
import { formatCurrency } from "../utils/api";
import type { GameData, Player } from "../types";

interface HostBoardViewProps {
  game: GameData;
  roundIdx: number;
  tvRoundIdx?: number;
  onRoundChange: (idx: number) => void;
  playedClues: Record<string, boolean>;
  liveKey: string | null;
  activePlayer?: Player | null;
  currency: string;
  snowEnabled: boolean;
  onOpen: (roundIdx: number, catIdx: number, clueIdx: number) => void;
  onTogglePlayed: (roundIdx: number, catIdx: number, clueIdx: number) => void;
}

/**
 * Full-stage host mirror of the TV board.
 * Shows private answers and Daily Double markers inline with tactile gold tiles.
 */
export function HostBoardView({
  game,
  roundIdx,
  tvRoundIdx = roundIdx,
  onRoundChange,
  playedClues,
  liveKey,
  activePlayer = null,
  currency,
  snowEnabled,
  onOpen,
  onTogglePlayed,
}: HostBoardViewProps) {
  const round = game.rounds[roundIdx] ?? game.rounds[0];
  if (!round) return null;
  const rows = Math.max(...round.categories.map((c) => c.clues.length), 0);
  const isPreviewingOtherRound = roundIdx !== tvRoundIdx;

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-3">
      {/* Top Bar: Round switcher & Board Control status */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {game.rounds.length > 1 && (
            <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-black/25 p-1">
              {game.rounds.map((r, idx) => (
                <button
                  key={r.id || idx}
                  type="button"
                  onClick={() => onRoundChange(idx)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                    idx === roundIdx
                      ? "bg-[#eeb42f] text-[#241500]"
                      : "text-[#c5d9cc] hover:bg-white/10"
                  }`}
                >
                  {r.accentPrefix || r.name || `Round ${idx + 1}`}
                </button>
              ))}
            </div>
          )}

          {isPreviewingOtherRound && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/45 bg-amber-950/60 px-3 py-1 text-[11px] font-extrabold text-amber-200">
              Previewing · TV is on Round {tvRoundIdx + 1}
            </span>
          )}
        </div>

        {activePlayer && (
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-950/45 px-3 py-1.5 text-xs font-bold text-[#d9f7e5]">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span className="text-[#9ec0ae]">Board control:</span>
            <span className="text-sm leading-none">{activePlayer.avatar}</span>
            <span className="font-extrabold text-white">{activePlayer.name} picks</span>
          </div>
        )}
      </div>

      {/* Category Headers & Tactile Clue Grid */}
      <div
        className="grid min-h-0 flex-1 gap-2.5"
        style={{
          gridTemplateColumns: `repeat(${round.categories.length}, minmax(0, 1fr))`,
          gridTemplateRows: `auto repeat(${rows}, minmax(82px, 1fr))`,
        }}
      >
        {round.categories.map((cat, cIdx) => (
          <div
            key={`cat-${cIdx}`}
            className="relative flex min-h-[64px] items-center justify-center rounded-xl border border-[#eeb42f]/40 bg-gradient-to-b from-[#c9282e] via-[#b32025] to-[#8a1418] px-2.5 py-2.5 text-center shadow-[0_4px_0_#660c10]"
          >
            <SnowCap enabled={snowEnabled} variant={cIdx} className="-top-[8px] h-[19px]" />
            <span className="relative z-10 text-xs leading-tight font-extrabold tracking-wide text-[#fff9ea] uppercase drop-shadow sm:text-sm">
              {cat.title}
            </span>
          </div>
        ))}

        {Array.from({ length: rows }, (_, rowIdx) =>
          round.categories.map((cat, cIdx) => {
            const clue = cat.clues[rowIdx];
            if (!clue) return <div key={`e-${cIdx}-${rowIdx}`} />;
            const key = `${roundIdx}:${cIdx}:${rowIdx}`;
            const isPlayed = Boolean(playedClues[key]);
            const isLive = liveKey === key;

            return (
              <button
                key={key}
                type="button"
                title={clue.answer ? `Answer: ${clue.answer}` : undefined}
                onClick={() => onOpen(roundIdx, cIdx, rowIdx)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onTogglePlayed(roundIdx, cIdx, rowIdx);
                }}
                className={`relative flex min-h-[82px] flex-col items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center font-[var(--font-display)] transition active:scale-[0.98] ${
                  isLive
                    ? "border-2 border-emerald-300 bg-gradient-to-b from-[#1f7a4a] to-[#0f4a2b] text-white shadow-[0_5px_0_#073218]"
                    : isPlayed
                      ? "border border-white/10 bg-[#071c12]/65 text-[#eeb42f]/25"
                      : "border border-[#f9d16b]/45 bg-gradient-to-b from-[#f7c854] via-[#eeb42f] to-[#d69614] text-[#281600] shadow-[0_5px_0_#8c5e08] hover:brightness-105"
                }`}
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span
                    className={`text-xl leading-none font-bold sm:text-2xl lg:text-[26px] ${
                      isPlayed && !isLive ? "line-through" : ""
                    }`}
                  >
                    {formatCurrency(clue.value, currency)}
                  </span>
                  {clue.dailyDouble && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#b32025] px-1.5 py-0.5 text-[9px] leading-none font-black tracking-wider text-white uppercase">
                      <Sparkles className="h-2.5 w-2.5" />
                      DD
                    </span>
                  )}
                </div>

                {clue.answer && (
                  <span
                    className={`line-clamp-2 max-w-full text-[11px] leading-tight font-bold ${
                      isLive
                        ? "text-[#d9f7e5]"
                        : isPlayed
                          ? "text-[#9ec0ae]/55"
                          : "text-[#4a2e00]"
                    }`}
                  >
                    {clue.answer}
                  </span>
                )}

                {isLive && (
                  <span className="rounded-full bg-black/25 px-2 py-0.5 text-[9px] font-black tracking-widest text-emerald-200 uppercase">
                    Open on TV
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      <p className="shrink-0 text-center text-xs font-semibold text-[#9ec0ae]">
        Click a card to open it on the TV · Right-click to toggle played
      </p>
    </div>
  );
}
