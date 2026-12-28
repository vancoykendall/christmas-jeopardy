import { useState } from "react";
import { Check, CheckCircle2, Crown, Eye, QrCode, Target, Trophy, X } from "lucide-react";
import { ChristmasQrCode } from "@/components/festive/ChristmasQrCode";
import { SnowCap } from "@/components/festive/SnowCap";
import { isFestiveTheme } from "@/styles/themes";
import { formatCurrency, formatRoundLabel } from "@/utils/api";
import type { AiHostState, GameSnapshot, Player, RoundItem } from "@/types";
import type { ClueFlipAnim } from "../hooks/useClueFlipAnimation";

interface TvBoardViewProps {
  snapshot: GameSnapshot;
  round: RoundItem;
  activePlayer: Player | null;
  leaderScore: number | null;
  deckLabel: string;
  currency: string;
  aiHostEnabled: boolean;
  aiState: AiHostState | null;
  flipAnim: ClueFlipAnim | null;
  setTileRef: (tileKey: string, el: HTMLDivElement | null) => void;
}

export function TvBoardView({
  snapshot,
  round,
  activePlayer,
  leaderScore,
  deckLabel,
  currency,
  aiHostEnabled,
  aiState,
  flipAnim,
  setTileRef,
}: TvBoardViewProps) {
  const { activeRoundIdx, activePlayerId, playedClues, players, snowEnabled, displayTheme, network } = snapshot;
  const [showBoardQr, setShowBoardQr] = useState(false);
  const effectiveSnow = isFestiveTheme(displayTheme) && snowEnabled;
  const aiStatus = aiState?.status ?? "idle";
  const shortBuzzerUrl = network.buzzerUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {/* Clean broadcast header */}
      <header className="flex shrink-0 items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <h2 className="shrink-0 font-display text-3xl font-bold text-gold-light drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] sm:text-4xl">
            {formatRoundLabel(round, activeRoundIdx)}
          </h2>
          {deckLabel && (
            <span className="truncate rounded-full border border-white/10 bg-pine-deep/60 px-3 py-1 text-xs font-bold tracking-wide text-sage-muted/85">
              {deckLabel}
            </span>
          )}
        </div>

        {(activePlayer || (aiHostEnabled && aiStatus === "picking" && aiState)) && (() => {
          const isAiPicking = Boolean(aiHostEnabled && aiStatus === "picking" && aiState);
          const pickerAvatar = isAiPicking
            ? (aiState?.answeringPlayerAvatar ?? activePlayer?.avatar ?? "")
            : (activePlayer?.avatar ?? "");
          const pickerName = isAiPicking
            ? (aiState?.answeringPlayerName || activePlayer?.name || "Player")
            : (activePlayer?.name || "Player");
          return (
            <div
              className={`relative inline-flex items-center gap-3 overflow-hidden rounded-full border px-5 py-2 text-base font-extrabold shadow-[0_8px_22px_rgba(0,0,0,0.4)] transition-all duration-200 ${
                isAiPicking
                  ? "border-gold-light bg-surface-active/95 text-white"
                  : "border-control-border-active bg-pine-surface/85 text-white"
              }`}
            >
              <span
                aria-hidden="true"
                className="animate-board-control-shimmer pointer-events-none absolute inset-0"
              />
              {isAiPicking ? (
                <span aria-hidden="true" className="relative z-10 inline-flex h-4 items-end gap-[3px]">
                  <span
                    className="animate-ai-eq-bar h-full w-[3px] rounded-full bg-gold-light"
                    style={{ animationDelay: "0ms" }}
                  />
                  <span
                    className="animate-ai-eq-bar h-full w-[3px] rounded-full bg-gold-light"
                    style={{ animationDelay: "180ms" }}
                  />
                  <span
                    className="animate-ai-eq-bar h-full w-[3px] rounded-full bg-gold-light"
                    style={{ animationDelay: "360ms" }}
                  />
                </span>
              ) : (
                <Target className="relative z-10 h-4 w-4 text-control-accent" />
              )}
              <span
                className={`relative z-10 ${
                  isAiPicking ? "font-extrabold text-gold-light" : "font-bold text-sage-muted"
                }`}
              >
                {isAiPicking ? "Finding card" : "Board Control:"}
              </span>
              <span className="relative z-10 text-white">
                {pickerAvatar ? `${pickerAvatar} ` : ""}
                {pickerName}
              </span>
            </div>
          );
        })()}
      </header>

      {/* Board Grid + Right-Side Scoreboard */}
      <div className="flex min-h-0 flex-1 gap-5">
        <div
          className="board-grid-frame grid min-h-0 flex-1 gap-3"
          style={{
            gridTemplateColumns: `repeat(${round.categories.length}, minmax(0, 1fr))`,
            gridTemplateRows: `minmax(72px, 0.95fr) repeat(${Math.max(
              ...round.categories.map((c) => c.clues.length),
              1,
            )}, minmax(0, 1fr))`,
          }}
        >
          {round.categories.map((cat, cIdx) => (
            <div
              key={`cat-${cIdx}`}
              className="board-cat-tile relative flex items-center justify-center rounded-2xl px-3 py-3 text-center"
            >
              <SnowCap enabled={effectiveSnow} variant={cIdx} />
              <span className="board-cat-text relative z-10 font-display text-base leading-tight font-bold tracking-wide uppercase sm:text-lg lg:text-xl">
                {cat.title}
              </span>
            </div>
          ))}

          {Array.from(
            { length: Math.max(...round.categories.map((c) => c.clues.length), 0) },
            (_, rowIdx) =>
              round.categories.map((cat, cIdx) => {
                const clue = cat.clues[rowIdx];
                if (!clue) return <div key={`empty-${cIdx}-${rowIdx}`} />;
                const key = `${activeRoundIdx}:${cIdx}:${rowIdx}`;
                const tileKey = `${cIdx}-${rowIdx}`;
                const isPlayed = Boolean(playedClues[key]);
                const isLifting =
                  flipAnim !== null &&
                  flipAnim.roundIdx === activeRoundIdx &&
                  flipAnim.catIdx === cIdx &&
                  flipAnim.clueIdx === rowIdx;
                const isCursorTarget = Boolean(
                  aiHostEnabled &&
                    !isLifting &&
                    snapshot.boardCursor &&
                    snapshot.boardCursor.roundIdx === activeRoundIdx &&
                    snapshot.boardCursor.catIdx === cIdx &&
                    snapshot.boardCursor.clueIdx === rowIdx,
                );
                const isAiPickingBoard = Boolean(aiHostEnabled && aiStatus === "picking");
                return (
                  <div
                    key={key}
                    ref={(el) => setTileRef(tileKey, el)}
                    style={
                      isAiPickingBoard && !isPlayed && !isLifting
                        ? { animationDelay: `${cIdx * 90 + rowIdx * 45}ms` }
                        : undefined
                    }
                    className={`relative flex items-center justify-center rounded-2xl font-display font-bold ${
                      isLifting
                        ? "board-value-tile-lifting"
                        : isPlayed
                          ? isCursorTarget
                            ? "board-value-tile-played z-20 scale-[1.04] border-2 border-white/45 ring-4 ring-white/40 shadow-[0_12px_28px_rgba(0,0,0,0.6)] transition-all duration-150"
                            : "board-value-tile-played shadow-inner transition-all duration-300"
                          : isCursorTarget
                            ? "board-value-tile-cursor z-20 scale-[1.04] transition-all duration-150"
                            : `board-value-tile transition-all duration-300 ${
                                isAiPickingBoard ? "animate-board-tile-scan" : ""
                              }`
                    }`}
                  >
                    <span
                      className={`text-3xl tracking-tight sm:text-4xl lg:text-5xl ${
                        isLifting
                          ? "opacity-0"
                          : isPlayed
                            ? isFestiveTheme(displayTheme)
                              ? "line-through"
                              : "opacity-0"
                            : "board-value-text"
                      }`}
                    >
                      {formatCurrency(clue.value, currency)}
                    </span>
                    {isPlayed && !isLifting && isFestiveTheme(displayTheme) && (
                      <Check className="absolute right-3 bottom-2.5 h-5 w-5 text-gold/35" />
                    )}
                  </div>
                );
              }),
          )}
        </div>

        {/* Right-Side Scoreboard Sidebar (progressively shrinks through 3 single-col tiers before splitting to 2 cols) */}
        {(() => {
          const isTwoCol = players.length >= 11;
          const isUltraCompact = players.length >= 8 && !isTwoCol;
          const isCompact = players.length >= 5 && !isUltraCompact && !isTwoCol;
          return (
            <aside
              className={`relative flex shrink-0 flex-col rounded-2xl border-[1.5px] border-gold/45 bg-pine-deep/80 shadow-[0_16px_36px_rgba(0,0,0,0.45)] backdrop-blur-sm ${
                isTwoCol
                  ? "w-80 gap-2 p-3 xl:w-96"
                  : isUltraCompact
                    ? "w-68 gap-2 p-3 xl:w-80"
                    : isCompact
                      ? "w-68 gap-2.5 p-3.5 xl:w-80"
                      : "w-68 gap-3 p-4 xl:w-80"
              }`}
            >
              <div className="flex shrink-0 items-center justify-center gap-2 border-b border-white/10 pb-2 text-sm font-extrabold tracking-[0.16em] text-gold-light uppercase">
                <Trophy className="h-4 w-4 text-gold" />
                <span>Standings</span>
              </div>

              <div
                className={`min-h-0 flex-1 overflow-y-auto ${
                  players.length === 0
                    ? "flex flex-col"
                    : isTwoCol
                      ? "grid auto-rows-min grid-cols-2 gap-1.5"
                      : isUltraCompact
                        ? "flex flex-col gap-1.5"
                        : isCompact
                          ? "flex flex-col gap-2"
                          : "flex flex-col gap-3"
                }`}
              >
                {players.length === 0 ? (
                  <div className="py-6 text-center text-sm font-semibold text-sage-muted">
                    Join at
                    <br />
                    {network.buzzerUrl}
                  </div>
                ) : (
                  players.map((p) => {
                    const isLeader = leaderScore !== null && p.score === leaderScore;
                    const isPicking = p.id === activePlayerId;
                    if (isUltraCompact) {
                      return (
                        <div
                          key={p.id}
                          className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 transition-all ${
                            isPicking
                              ? "border-control-border-active bg-surface-active/90 shadow-[0_4px_12px_rgba(0,0,0,0.35)]"
                              : isLeader
                                ? "border-gold/70 bg-pine-dark/90 shadow-[0_4px_12px_rgba(0,0,0,0.35)]"
                                : "border-white/10 bg-pine-card/80"
                          }`}
                        >
                          <span className="text-xl leading-none">{p.avatar}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <span className="truncate text-sm font-extrabold text-cream xl:text-base">
                                {p.name}
                              </span>
                              {isLeader && <Crown className="h-3.5 w-3.5 shrink-0 text-gold" />}
                              {isPicking && <Target className="h-3.5 w-3.5 shrink-0 text-control-accent" />}
                              {!p.online && (
                                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" title="Offline" />
                              )}
                            </div>
                          </div>
                          <div
                            className={`shrink-0 font-display text-xl leading-none font-bold tabular-nums xl:text-2xl ${
                              p.score < 0 ? "text-score-negative" : "text-score-positive"
                            }`}
                          >
                            {formatCurrency(p.score, currency)}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div
                        key={p.id}
                        className={`flex flex-col rounded-xl border transition-all ${
                          isTwoCol
                            ? "gap-0.5 px-2.5 py-1.5"
                            : isCompact
                              ? "gap-1 px-3 py-2"
                              : "gap-1.5 px-4 py-3"
                        } ${
                          isPicking
                            ? "border-control-border-active bg-surface-active/90 shadow-[0_6px_16px_rgba(0,0,0,0.35)]"
                            : isLeader
                              ? "border-gold/70 bg-pine-dark/90 shadow-[0_6px_16px_rgba(0,0,0,0.35)]"
                              : "border-white/10 bg-pine-card/80"
                        }`}
                      >
                        <div className={`flex items-center ${isTwoCol ? "gap-1.5" : "gap-2.5"}`}>
                          <span
                            className={`leading-none ${
                              isTwoCol ? "text-lg" : isCompact ? "text-2xl" : "text-3xl"
                            }`}
                          >
                            {p.avatar}
                          </span>
                          <span
                            className={`flex-1 truncate font-extrabold text-cream ${
                              isTwoCol
                                ? "text-sm"
                                : isCompact
                                  ? "text-base xl:text-lg"
                                  : "text-xl xl:text-2xl"
                            }`}
                          >
                            {p.name}
                          </span>
                          {isLeader && (
                            <Crown
                              className={`shrink-0 text-gold ${isTwoCol ? "h-3.5 w-3.5" : "h-5 w-5"}`}
                            />
                          )}
                          {isPicking && (
                            <Target
                              className={`shrink-0 text-control-accent ${
                                isTwoCol ? "h-3.5 w-3.5" : "h-5 w-5"
                              }`}
                            />
                          )}
                        </div>
                        <div className="flex items-baseline justify-between gap-1.5">
                          <div
                            className={`font-display leading-none font-bold tabular-nums ${
                              isTwoCol
                                ? "text-lg xl:text-xl"
                                : isCompact
                                  ? "text-2xl xl:text-3xl"
                                  : "text-3xl xl:text-4xl"
                            } ${p.score < 0 ? "text-score-negative" : "text-score-positive"}`}
                          >
                            {formatCurrency(p.score, currency)}
                          </div>
                          <div className="flex items-center gap-1">
                            {!p.online && (
                              <span
                                className={`rounded-full border border-amber-400/35 bg-amber-950/65 font-black tracking-wider text-amber-200 uppercase ${
                                  isTwoCol ? "px-1.5 py-0.5 text-[8px]" : "px-2 py-0.5 text-[10px]"
                                }`}
                              >
                                Offline
                              </span>
                            )}
                            {isPicking && !isTwoCol && (
                              <span className="rounded-full bg-control-accent-soft px-2 py-0.5 text-[10px] font-extrabold tracking-wider text-control-accent-text uppercase">
                                Picking
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

          {snapshot.lastClueResult && (
            <div className="shrink-0 border-t border-white/10 pt-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-extrabold tracking-[0.16em] text-sage-muted uppercase">
                {snapshot.lastClueResult.outcome === "correct" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-control-accent" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-sage-muted" />
                )}
                <span>Last Card</span>
              </div>
              <div
                className={`rounded-xl border px-3 py-2 shadow-[0_4px_12px_rgba(0,0,0,0.3)] ${
                  snapshot.lastClueResult.outcome === "correct"
                    ? "border-gold/40 bg-pine-dark/90"
                    : "border-white/12 bg-pine-card/80"
                }`}
              >
                {snapshot.lastClueResult.outcome === "correct" ? (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                        {snapshot.lastClueResult.playerAvatar && (
                          <span className="text-base leading-none">
                            {snapshot.lastClueResult.playerAvatar}
                          </span>
                        )}
                        <span className="truncate">{snapshot.lastClueResult.playerName}</span>
                      </div>
                      <div className="mt-0.5 text-xs leading-snug font-semibold text-sage">
                        {snapshot.lastClueResult.cardLabel}
                      </div>
                    </div>
                    {snapshot.lastClueResult.scoreDelta != null && (
                      <span className="shrink-0 rounded-md border border-gold/45 bg-gold/12 px-1.5 py-0.5 font-display text-xs font-bold text-score-positive tabular-nums">
                        +{formatCurrency(Math.abs(snapshot.lastClueResult.scoreDelta), currency)}
                      </span>
                    )}
                  </div>
                ) : (
                  <div>
                    <div className="text-sm font-extrabold text-sage-bright">No winner</div>
                    <div className="mt-0.5 text-xs leading-snug font-semibold text-sage-muted">
                      {snapshot.lastClueResult.cardLabel}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="shrink-0 border-t border-white/10 pt-2.5">
            {showBoardQr ? (
              <div className="flex items-center gap-2.5 rounded-xl border border-white/12 bg-pine-surface/80 p-2 shadow-[0_6px_16px_rgba(0,0,0,0.35)]">
                <ChristmasQrCode
                  url={network.buzzerUrl}
                  target="buzzer"
                  snowEnabled={false}
                  theme={displayTheme}
                  compact
                  className="h-[88px] w-[88px] shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="truncate text-xs font-extrabold tracking-wide text-gold-light">
                      Rejoin Buzzer
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowBoardQr(false)}
                      aria-label="Hide Rejoin QR"
                      className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-md border border-white/12 bg-pine-deep/80 px-1.5 py-0.5 text-[10px] font-bold text-sage-muted transition hover:border-white/25 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                      <span>Hide</span>
                    </button>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug font-semibold text-sage-muted">
                    Scan if you lost your tab
                  </p>
                  <div className="mt-1.5 break-all font-mono text-[10px] leading-tight font-semibold text-cream/70">
                    {shortBuzzerUrl}
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowBoardQr(true)}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/12 bg-pine-surface/80 px-3 py-2 text-xs font-bold text-sage-muted transition hover:border-white/25 hover:text-white cursor-pointer"
              >
                <QrCode className="h-3.5 w-3.5 shrink-0" />
                <span>Show Rejoin QR</span>
              </button>
            )}
          </div>
        </aside>
          );
        })()}
      </div>
    </div>
  );
}
