import { Sparkles } from "lucide-react";
import { SnowCap } from "./SnowCap";
import { formatCurrency } from "../utils/api";
import type { GameData } from "../types";

interface HostBoardViewProps {
  game: GameData;
  roundIdx: number;
  onRoundChange: (idx: number) => void;
  playedClues: Record<string, boolean>;
  liveKey: string | null;
  currency: string;
  snowEnabled: boolean;
  onOpen: (roundIdx: number, catIdx: number, clueIdx: number) => void;
  onTogglePlayed: (roundIdx: number, catIdx: number, clueIdx: number) => void;
}

/** Host-side mirror of the TV board. Tiles reveal the private answer and Daily Double markers. */
export function HostBoardView({
  game,
  roundIdx,
  onRoundChange,
  playedClues,
  liveKey,
  currency,
  snowEnabled,
  onOpen,
  onTogglePlayed,
}: HostBoardViewProps) {
  const round = game.rounds[roundIdx] ?? game.rounds[0];
  if (!round) return null;
  const rows = Math.max(...round.categories.map((c) => c.clues.length), 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      {game.rounds.length > 1 && (
        <div className="flex flex-wrap gap-1 rounded-xl border border-white/10 bg-black/25 p-1">
          {game.rounds.map((r, idx) => (
            <button
              key={r.id || idx}
              onClick={() => onRoundChange(idx)}
              className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                idx === roundIdx ? "bg-[#eeb42f] text-[#241500]" : "text-[#c5d9cc] hover:bg-white/10"
              }`}
            >
              {r.accentPrefix || r.name || `Round ${idx + 1}`}
            </button>
          ))}
        </div>
      )}

      <div
        className="grid gap-2"
        style={{
          gridTemplateColumns: `repeat(${round.categories.length}, minmax(0, 1fr))`,
        }}
      >
        {round.categories.map((cat, cIdx) => (
          <div
            key={`cat-${cIdx}`}
            className="relative flex min-h-16 items-center justify-center overflow-hidden rounded-xl border border-[#eeb42f]/40 bg-gradient-to-b from-[#c9282e] via-[#b32025] to-[#8a1418] px-2 py-2 text-center shadow-[0_4px_0_#660c10]"
          >
            <SnowCap enabled={snowEnabled} variant={cIdx} />
            <span className="relative z-10 text-[11px] leading-tight font-extrabold tracking-wide text-[#fff9ea] uppercase drop-shadow sm:text-xs">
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
                title={clue.answer ? `Answer: ${clue.answer}` : undefined}
                onClick={() => onOpen(roundIdx, cIdx, rowIdx)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onTogglePlayed(roundIdx, cIdx, rowIdx);
                }}
                className={`relative flex min-h-[84px] flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-2 text-center font-[var(--font-display)] transition active:scale-95 ${
                  isLive
                    ? "border-2 border-emerald-300 bg-gradient-to-b from-[#1f7a4a] to-[#0f4a2b] text-white shadow-[0_5px_0_#073218]"
                    : isPlayed
                      ? "border border-white/10 bg-[#071c12]/70 text-[#eeb42f]/30"
                      : "border border-[#f9d16b]/45 bg-gradient-to-b from-[#f7c854] via-[#eeb42f] to-[#d69614] text-[#281600] shadow-[0_5px_0_#8c5e08] hover:brightness-110"
                }`}
              >
                {clue.dailyDouble && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-[#b32025] px-1.5 py-0.5 text-[9px] font-black tracking-wider text-white uppercase">
                    <Sparkles className="h-2.5 w-2.5" />
                    DD
                  </span>
                )}
                <span className={`text-xl leading-none font-bold sm:text-2xl ${isPlayed && !isLive ? "line-through" : ""}`}>
                  {formatCurrency(clue.value, currency)}
                </span>
                {clue.answer && (
                  <span
                    className={`line-clamp-2 text-[10px] leading-tight font-bold ${
                      isLive ? "text-[#d9f7e5]" : isPlayed ? "text-[#9ec0ae]/70" : "text-[#4a2e00]"
                    }`}
                  >
                    {clue.answer}
                  </span>
                )}
                {isLive && (
                  <span className="mt-0.5 rounded-full bg-black/25 px-1.5 py-0.5 text-[9px] font-black tracking-widest text-emerald-200 uppercase">
                    Open on TV
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      <p className="text-center text-xs font-semibold text-[#9ec0ae]">
        Click a card to open it on the TV and see its controls · Right-click to toggle played
      </p>
    </div>
  );
}
