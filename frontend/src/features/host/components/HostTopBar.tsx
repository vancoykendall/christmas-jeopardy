import { BookOpen, Check, HelpCircle, History, Undo2, Wifi, WifiOff } from "lucide-react";
import { isFestiveTheme } from "@/styles/themes";
import { formatRoundLabel } from "@/utils/api";
import type { GameEventItem, GameSnapshot } from "@/types";
import { HostSettingsMenu, type NextPhaseInfo } from "./HostSettingsMenu";

interface HostTopBarProps {
  snapshot: GameSnapshot;
  connected: boolean;
  isGameActive: boolean;
  latestEvent: GameEventItem | null;
  eventCount: number;
  menuOpen: boolean;
  nextPhaseInfo: NextPhaseInfo | null;
  onUndoLast: () => void;
  onOpenEvents: () => void;
  onOpenAnswerKey: () => void;
  onOpenGuide: () => void;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onPrepareVoice: (deckId: string) => void;
  onToggleAiHost: () => void;
  onOpenLibrary: () => void;
  onOpenSkipConfirm: () => void;
  onOpenEndGameConfirm: () => void;
}

export function HostTopBar({
  snapshot,
  connected,
  isGameActive,
  latestEvent,
  eventCount,
  menuOpen,
  nextPhaseInfo,
  onUndoLast,
  onOpenEvents,
  onOpenAnswerKey,
  onOpenGuide,
  onToggleMenu,
  onCloseMenu,
  onPrepareVoice,
  onToggleAiHost,
  onOpenLibrary,
  onOpenSkipConfirm,
  onOpenEndGameConfirm,
}: HostTopBarProps) {
  const { game, view, activeRoundIdx, activeClue, network } = snapshot;
  if (!game) return null;
  const deckLabel = game.subtitle || game.title;
  const currentPhaseStep =
    view === "round" || view === "round_transition"
      ? activeRoundIdx
      : view === "final"
        ? game.rounds.length
        : game.rounds.length + (game.finalJeopardy ? 1 : 0);

  return (
    <header className="no-print z-30 flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-pine-surface/95 px-4 backdrop-blur">
      {/* Left: Game Title + Connection Dot */}
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate font-display text-base font-bold text-white sm:text-lg">
          {isFestiveTheme(snapshot.displayTheme) ? (
            <>
              {game.title} <span className="text-gold">{game.titleAccent}</span>
            </>
          ) : (
            <span className="text-gold">Jeopardy!</span>
          )}
        </span>
        <span
          title={
            connected
              ? `Connected · Phones join at ${network.buzzerUrl}`
              : `Disconnected · ${network.buzzerUrl}`
          }
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-black/25 px-2 py-0.5 text-[11px] font-bold"
        >
          {connected ? (
            <Wifi className="h-3.5 w-3.5 text-control-accent" />
          ) : (
            <WifiOff className="h-3.5 w-3.5 text-rose-400" />
          )}
        </span>
        {deckLabel && (
          <span
            title={`Active deck: ${deckLabel}`}
            className="hidden max-w-[160px] truncate rounded-md border border-white/8 bg-black/20 px-2 py-0.5 text-[11px] font-semibold text-sage-muted/80 lg:inline-block xl:max-w-[240px]"
          >
            {deckLabel}
          </span>
        )}
      </div>

      {/* Center: Read-Only Game Phase Stepper */}
      {!isGameActive ? (
        <div className="hidden shrink-0 md:block">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-pine-deep px-3 py-1 text-xs font-bold text-sage">
            Game Setup
          </span>
        </div>
      ) : (
        <div
          aria-label="Game phase"
          className="hidden min-w-0 items-center gap-0.5 overflow-x-auto rounded-xl border border-white/10 bg-pine-deep p-1 select-none md:flex"
        >
          {game.rounds.map((r, idx) => {
            const isCurrent =
              (view === "round" || view === "round_transition") && activeRoundIdx === idx;
            const isPast = idx < currentPhaseStep;
            return (
              <div key={r.id || idx} className="flex shrink-0 items-center gap-0.5">
                {idx > 0 && <span className="text-[10px] text-white/20">›</span>}
                <span
                  aria-current={isCurrent ? "step" : undefined}
                  className={`inline-flex shrink-0 cursor-default items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${
                    isCurrent
                      ? "bg-gold font-extrabold text-gold-ink"
                      : isPast
                        ? "text-sage/75"
                        : "text-sage-muted/55"
                  }`}
                >
                  {isCurrent && activeClue && (
                    <span
                      title={activeClue.isDailyDouble ? "Daily Double open" : "Clue open on TV"}
                      className="h-1.5 w-1.5 rounded-full bg-pine-control"
                    />
                  )}
                  {isPast && <Check className="h-3 w-3 text-control-accent" strokeWidth={2.75} />}
                  <span>{formatRoundLabel(r, idx)}</span>
                  {isCurrent && view === "round_transition" && (
                    <span className="rounded bg-black/15 px-1 text-[9px] font-black uppercase">
                      Done
                    </span>
                  )}
                </span>
              </div>
            );
          })}

          {game.finalJeopardy && (
            <div className="flex shrink-0 items-center gap-0.5">
              <span className="text-[10px] text-white/20">›</span>
              <span
                aria-current={view === "final" ? "step" : undefined}
                className={`inline-flex shrink-0 cursor-default items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${
                  view === "final"
                    ? "bg-board-cat-via font-extrabold text-white"
                    : view === "game_over"
                      ? "text-sage/75"
                      : "text-gold-light/55"
                }`}
              >
                {view === "game_over" && (
                  <Check className="h-3 w-3 text-control-accent" strokeWidth={2.75} />
                )}
                <span>Final Jeopardy</span>
              </span>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-0.5">
            <span className="text-[10px] text-white/20">›</span>
            <span
              aria-current={view === "game_over" ? "step" : undefined}
              className={`inline-flex shrink-0 cursor-default items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${
                view === "game_over"
                  ? "bg-gold font-extrabold text-gold-ink"
                  : "text-gold-light/55"
              }`}
            >
              <span>Results</span>
            </span>
          </div>
        </div>
      )}

      {/* Right: Undo + History + Answer Key + Guide + Menu */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={!latestEvent}
          onClick={onUndoLast}
          title={latestEvent ? `Undo: ${latestEvent.summary}` : "No actions to undo"}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-pine-control px-2.5 py-1.5 text-xs font-bold text-cream shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition hover:bg-pine disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
        >
          <Undo2 className="h-3.5 w-3.5 text-gold" />
          <span className="hidden sm:inline">Undo</span>
        </button>

        <button
          type="button"
          onClick={onOpenEvents}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-pine-control px-2.5 py-1.5 text-xs font-bold text-cream shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition hover:bg-pine cursor-pointer"
        >
          <History className="h-3.5 w-3.5 text-gold" />
          <span className="hidden sm:inline">History</span>
          {eventCount > 0 && (
            <span className="rounded-full bg-gold/20 px-1.5 py-0.5 text-[10px] font-black text-gold-light tabular-nums">
              {eventCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenAnswerKey}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-pine-control px-3 py-1.5 text-xs font-bold text-cream shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition hover:bg-pine cursor-pointer"
        >
          <BookOpen className="h-3.5 w-3.5 text-gold" />
          <span className="hidden sm:inline">Answer Key</span>
        </button>

        <button
          type="button"
          aria-label="Host Guide"
          title="Host Guide"
          onClick={onOpenGuide}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-pine-control px-2.5 py-1.5 text-xs font-bold text-sage shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition hover:bg-pine hover:text-gold-light cursor-pointer"
        >
          <HelpCircle className="h-3.5 w-3.5 text-gold" />
          <span className="hidden lg:inline">Guide</span>
        </button>

        <HostSettingsMenu
          snapshot={snapshot}
          isGameActive={isGameActive}
          open={menuOpen}
          onToggleOpen={onToggleMenu}
          onClose={onCloseMenu}
          nextPhaseInfo={nextPhaseInfo}
          onPrepareVoice={onPrepareVoice}
          onToggleAiHost={onToggleAiHost}
          onOpenLibrary={onOpenLibrary}
          onOpenGuide={onOpenGuide}
          onOpenSkipConfirm={onOpenSkipConfirm}
          onOpenEndGameConfirm={onOpenEndGameConfirm}
        />
      </div>
    </header>
  );
}
