import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Eye,
  Flag,
  History,
  Layers,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  X,
} from "lucide-react";
import { formatCurrency } from "../utils/api";
import type { GameEventItem } from "../types";

interface HostEventsDrawerProps {
  open: boolean;
  onClose: () => void;
  events: GameEventItem[];
  currency: string;
  onUndoLast: () => Promise<void>;
  onRollbackTo: (eventId: number, count: number) => Promise<void>;
}

function formatEventTime(createdAtMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((nowMs - createdAtMs) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return new Date(createdAtMs).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDeltaPill(delta: number, currency: string): string {
  const absFormatted = formatCurrency(Math.abs(delta), currency);
  return delta >= 0 ? `+${absFormatted}` : `−${absFormatted}`;
}

/**
 * Strip trailing parenthetical score deltas like "(+$200)" or "(-$400)"
 * when the structured scoreDelta pill is already rendered beside the summary.
 */
function getCleanSummary(ev: GameEventItem): string {
  if (ev.scoreDelta == null || ev.scoreDelta === 0) return ev.summary;
  return ev.summary.replace(/\s*\([+\-−][^)]*\)\s*$/, "");
}

function getExtraCardLabel(ev: GameEventItem): string | null {
  if (!ev.cardLabel) return null;
  if (ev.summary.toLowerCase().includes(ev.cardLabel.toLowerCase())) {
    return null;
  }
  return ev.cardLabel;
}

function getExtraPlayerName(ev: GameEventItem): string | null {
  if (!ev.playerName) return null;
  if (ev.summary.toLowerCase().includes(ev.playerName.toLowerCase())) {
    return null;
  }
  return ev.playerName;
}

function TimelineNode({
  ev,
  isNewest,
  isInRollbackPreview,
  compact = false,
}: {
  ev: GameEventItem;
  isNewest?: boolean;
  isInRollbackPreview?: boolean;
  compact?: boolean;
}) {
  const sizeClass = compact ? "h-6 w-6" : "h-7 w-7";
  const iconClass = compact ? "h-3 w-3" : "h-3.5 w-3.5";

  const isWrongDd = ev.eventType === "dd_score" && (ev.scoreDelta ?? 0) < 0;

  let toneClass = "border-white/25 bg-[#0c2a1b] text-[#c5d9cc]";
  let icon = <ArrowRight className={iconClass} />;

  if (ev.outcome === "correct") {
    toneClass = "border-emerald-400/55 bg-[#0a2b1c] text-emerald-300";
    icon = <Check className={iconClass} strokeWidth={2.75} />;
  } else if (ev.outcome === "wrong" || isWrongDd) {
    toneClass = "border-rose-400/55 bg-[#291114] text-rose-300";
    icon = <X className={iconClass} strokeWidth={2.75} />;
  } else if (ev.outcome === "no_winner" || ev.outcome === "revealed") {
    toneClass = "border-[#eeb42f]/55 bg-[#241c0a] text-[#f9d16b]";
    icon = <Eye className={iconClass} />;
  } else if (ev.outcome === "adjust") {
    toneClass = "border-[#eeb42f]/50 bg-[#211a0b] text-[#f9d16b]";
    icon = <SlidersHorizontal className={iconClass} />;
  } else if (ev.eventType === "open_clue" || ev.eventType === "close_clue") {
    toneClass = "border-[#eeb42f]/35 bg-[#0f2c1d] text-[#f9d16b]";
    icon = <Layers className={iconClass} />;
  } else if (ev.eventType === "next_round") {
    toneClass = "border-[#eeb42f]/45 bg-[#123120] text-[#f9d16b]";
    icon = <Flag className={iconClass} />;
  } else if (ev.eventType === "game_started") {
    toneClass = "border-[#eeb42f]/55 bg-[#123825] text-[#f9d16b]";
    icon = <Play className={`${iconClass} fill-current`} />;
  }

  if (isInRollbackPreview) {
    toneClass = "border-2 border-rose-400 bg-[#471a22] text-rose-100";
  } else if (isNewest) {
    toneClass = `${toneClass} border-2`;
  }

  return (
    <span
      className={`relative z-10 flex shrink-0 items-center justify-center rounded-full border shadow-[0_2px_6px_rgba(0,0,0,0.4)] transition-colors ${sizeClass} ${toneClass}`}
    >
      {icon}
    </span>
  );
}

/**
 * Slide-over Event History drawer featuring a vertical connected node-and-rail
 * timeline with hover rollback range preview, 1-by-1 undo, and multi-event
 * rollback protected by an explicit confirmation modal.
 */
export function HostEventsDrawer({
  open,
  onClose,
  events,
  currency,
  onUndoLast,
  onRollbackTo,
}: HostEventsDrawerProps) {
  const [confirmTargetId, setConfirmTargetId] = useState<number | null>(null);
  const [hoveredRollbackIdx, setHoveredRollbackIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) {
      setConfirmTargetId(null);
      setHoveredRollbackIdx(null);
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, [open]);

  // Clear preview if event list changes out from under pointer
  useEffect(() => {
    setHoveredRollbackIdx(null);
  }, [events.length]);

  // Escape closes rollback confirm modal first, otherwise closes drawer
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        if (confirmTargetId !== null) {
          setConfirmTargetId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, confirmTargetId, onClose]);

  const confirmIdx =
    confirmTargetId === null ? -1 : events.findIndex((ev) => ev.id === confirmTargetId);
  const rollbackEvents = confirmIdx >= 0 ? events.slice(0, confirmIdx + 1) : [];
  const canUndoLast = events.length > 0 && events[0].eventType !== "game_started";
  const undoableCount = events.filter((ev) => ev.eventType !== "game_started").length;

  const handleUndoLast = async () => {
    if (busy || !canUndoLast) return;
    setBusy(true);
    try {
      await onUndoLast();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRollback = async () => {
    if (busy || confirmTargetId === null || rollbackEvents.length === 0) return;
    setBusy(true);
    try {
      await onRollbackTo(confirmTargetId, rollbackEvents.length);
      setConfirmTargetId(null);
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const previewCount = hoveredRollbackIdx !== null ? hoveredRollbackIdx + 1 : 0;

  return (
    <>
      <div
        className="no-print fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-[2px]"
        onClick={(e) => {
          if (e.target === e.currentTarget && confirmTargetId === null) onClose();
        }}
      >
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Event History"
          className="flex h-full w-full max-w-md flex-col border-l border-[#eeb42f]/30 bg-[#092417] shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-white/10 bg-[#071c12] px-4 py-3">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[#eeb42f]" />
              <h2 className="font-[var(--font-display)] text-lg font-bold text-[#f9d16b]">
                Event History
              </h2>
              <span className="rounded-full border border-white/12 bg-black/30 px-2 py-0.5 text-[11px] font-extrabold text-[#c5d9cc] tabular-nums">
                {events.length}
              </span>
            </div>
            <button
              type="button"
              aria-label="Close Event History"
              onClick={onClose}
              className="rounded-lg bg-white/10 p-1.5 text-[#c5d9cc] transition hover:bg-white/20 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Undo Bar / Live Rollback Preview Status */}
          <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#071c12]/80 px-4 py-2.5">
            {previewCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-200">
                <RotateCcw className="h-3.5 w-3.5 shrink-0 text-rose-300" />
                {previewCount === 1
                  ? "Will undo newest event"
                  : `Will undo ${previewCount} highlighted events`}
              </span>
            ) : (
              <span className="text-xs font-semibold text-[#9ec0ae]">
                {events.length === 0
                  ? "No game events yet"
                  : undoableCount === 0
                    ? "Game started · nothing to undo yet"
                    : `${events.length} recorded ${events.length === 1 ? "event" : "events"} · newest first`}
              </span>
            )}
            <button
              type="button"
              disabled={busy || !canUndoLast}
              onClick={handleUndoLast}
              onMouseEnter={() => {
                if (canUndoLast && !busy) setHoveredRollbackIdx(0);
              }}
              onMouseLeave={() => setHoveredRollbackIdx(null)}
              onFocus={() => {
                if (canUndoLast && !busy) setHoveredRollbackIdx(0);
              }}
              onBlur={() => setHoveredRollbackIdx(null)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#eeb42f]/45 bg-[#eeb42f]/15 px-3 py-1.5 text-xs font-extrabold text-[#f9d16b] shadow-[0_2px_6px_rgba(0,0,0,0.3)] transition hover:border-rose-400/75 hover:bg-[#b32025]/75 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo Last
            </button>
          </div>

          {/* Connected Vertical Node-and-Rail Timeline */}
          <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-4">
            {events.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                <History className="h-8 w-8 text-[#9ec0ae]/40" />
                <p className="text-sm font-bold text-[#c5d9cc]">No actions recorded yet</p>
                <p className="text-xs leading-relaxed font-medium text-[#9ec0ae]">
                  Opened cards, scores, reveals, manual score adjustments, and round changes appear
                  here so you can undo mistakes cleanly.
                </p>
              </div>
            ) : (
              <ol className="relative">
                {events.map((ev, idx) => {
                  const isNewest = idx === 0;
                  const isLast = idx === events.length - 1;
                  const isAnchor = ev.eventType === "game_started";
                  const hasDelta = ev.scoreDelta != null && ev.scoreDelta !== 0;
                  const isInPreview =
                    hoveredRollbackIdx !== null && idx <= hoveredRollbackIdx;
                  const isPreviewBoundary =
                    hoveredRollbackIdx !== null && idx === hoveredRollbackIdx;
                  const isRailInPreview =
                    hoveredRollbackIdx !== null && idx < hoveredRollbackIdx;

                  const cleanSummary = getCleanSummary(ev);
                  const extraCardLabel = getExtraCardLabel(ev);
                  const extraPlayerName = getExtraPlayerName(ev);
                  const inlineAvatar =
                    ev.playerAvatar && ev.playerName && !extraPlayerName
                      ? ev.playerAvatar
                      : null;

                  return (
                    <li
                      key={ev.id}
                      className={`relative flex items-start gap-3 ${isLast ? "pb-0" : "pb-2.5"}`}
                    >
                      {/* Vertical rail segment connecting this node center to the next */}
                      {!isLast && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-6 -bottom-6 left-[13px] w-[2px] transition-colors ${
                            isRailInPreview ? "bg-rose-400/80" : "bg-white/14"
                          }`}
                        />
                      )}

                      {/* Circular timeline node aligned with the first line of row content */}
                      <div className="mt-[10px] flex shrink-0 items-center justify-center">
                        <TimelineNode
                          ev={ev}
                          isNewest={isNewest}
                          isInRollbackPreview={isInPreview}
                        />
                      </div>

                      {/* Event row surface */}
                      <div
                        className={`min-w-0 flex-1 rounded-xl border px-3 py-2.5 shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition-colors ${
                          isInPreview
                            ? isPreviewBoundary
                              ? "border-rose-400/75 border-b-2 border-b-rose-400 bg-rose-500/20"
                              : "border-rose-400/75 bg-rose-500/20"
                            : isNewest
                              ? "border-[#eeb42f]/40 bg-[#0e3521]"
                              : "border-white/10 bg-[#071c12]/85 hover:border-white/20"
                        }`}
                      >
                        {/* Top line: summary + delta pill */}
                        <div className="flex items-start justify-between gap-2">
                          <p
                            className={`min-w-0 text-xs leading-snug font-extrabold ${
                              isInPreview ? "text-rose-100" : "text-white"
                            }`}
                          >
                            {inlineAvatar && (
                              <span className="mr-1" aria-hidden="true">
                                {inlineAvatar}
                              </span>
                            )}
                            {cleanSummary}
                          </p>
                          {hasDelta && (
                            <span
                              className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-black tabular-nums ${
                                isInPreview
                                  ? "border border-rose-400/45 bg-rose-950/75 text-rose-200 line-through decoration-rose-300/75"
                                  : (ev.scoreDelta ?? 0) > 0
                                    ? "border border-emerald-400/35 bg-emerald-950/70 text-emerald-300"
                                    : "border border-rose-400/35 bg-rose-950/65 text-rose-300"
                              }`}
                            >
                              {formatDeltaPill(ev.scoreDelta ?? 0, currency)}
                            </span>
                          )}
                        </div>

                        {/* Bottom line: non-redundant metadata + timestamp + rollback action */}
                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#9ec0ae]">
                            {isNewest && (
                              <>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9px] font-black tracking-wider uppercase ${
                                    isInPreview
                                      ? "bg-rose-500/30 text-rose-100"
                                      : "bg-[#eeb42f]/20 text-[#f9d16b]"
                                  }`}
                                >
                                  Now
                                </span>
                                <span className="text-white/20">·</span>
                              </>
                            )}
                            {extraPlayerName && (
                              <>
                                <span className="inline-flex items-center gap-1 text-[#d7e6dd]">
                                  {ev.playerAvatar && (
                                    <span aria-hidden="true">{ev.playerAvatar}</span>
                                  )}
                                  <span>{extraPlayerName}</span>
                                </span>
                                <span className="text-white/20">·</span>
                              </>
                            )}
                            {extraCardLabel && (
                              <>
                                <span className="truncate">{extraCardLabel}</span>
                                <span className="text-white/20">·</span>
                              </>
                            )}
                            <span className="tabular-nums">
                              {formatEventTime(ev.createdAtMs, nowMs)}
                            </span>
                          </div>

                          {!isAnchor && (
                            <button
                              type="button"
                              disabled={busy}
                              onMouseEnter={() => {
                                if (!busy) setHoveredRollbackIdx(idx);
                              }}
                              onMouseLeave={() => setHoveredRollbackIdx(null)}
                              onFocus={() => {
                                if (!busy) setHoveredRollbackIdx(idx);
                              }}
                              onBlur={() => setHoveredRollbackIdx(null)}
                              onClick={() => {
                                if (isNewest) {
                                  handleUndoLast();
                                } else {
                                  setHoveredRollbackIdx(null);
                                  setConfirmTargetId(ev.id);
                                }
                              }}
                              className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-extrabold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                                isNewest
                                  ? isInPreview
                                    ? "border border-rose-400/80 bg-[#b32025]/80 text-white hover:bg-[#c8262c]"
                                    : "border border-[#eeb42f]/40 bg-[#eeb42f]/15 text-[#f9d16b] hover:bg-[#eeb42f]/25"
                                  : isPreviewBoundary
                                    ? "border border-rose-400/80 bg-[#b32025]/80 text-white"
                                    : "border border-white/12 bg-white/6 text-[#c5d9cc] hover:border-rose-400/55 hover:bg-[#b32025]/60 hover:text-white"
                              }`}
                            >
                              {isNewest ? (
                                <>
                                  <Undo2 className="h-3 w-3" />
                                  Undo
                                </>
                              ) : (
                                <>
                                  <RotateCcw className="h-3 w-3" />
                                  Undo to here
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </aside>
      </div>

      {/* Multi-Event Rollback Confirmation Modal */}
      {confirmTargetId !== null && rollbackEvents.length > 0 && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setConfirmTargetId(null);
          }}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="rollback-confirm-title"
            className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#eeb42f]/40 bg-[#0c311f] shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
          >
            <div className="border-b border-white/10 bg-[#071c12] px-5 py-4">
              <h3
                id="rollback-confirm-title"
                className="font-[var(--font-display)] text-xl font-bold text-white"
              >
                Undo {rollbackEvents.length} {rollbackEvents.length === 1 ? "event" : "events"}?
              </h3>
              <p className="mt-1 text-xs leading-relaxed font-semibold text-[#c5d9cc]">
                The game will return to right before the oldest event listed below, restoring all
                scores, played cards, and the TV last-card banner.
              </p>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3.5">
              <div className="mb-2.5 text-[10px] font-black tracking-[0.14em] text-[#9ec0ae] uppercase">
                Events being undone (newest first)
              </div>
              <ul className="relative">
                {rollbackEvents.map((ev, idx) => {
                  const hasDelta = ev.scoreDelta != null && ev.scoreDelta !== 0;
                  const isLast = idx === rollbackEvents.length - 1;
                  const cleanSummary = getCleanSummary(ev);
                  const inlineAvatar =
                    ev.playerAvatar && ev.playerName && !getExtraPlayerName(ev)
                      ? ev.playerAvatar
                      : null;

                  return (
                    <li
                      key={ev.id}
                      className={`relative flex items-start gap-2.5 ${isLast ? "pb-0" : "pb-2"}`}
                    >
                      {!isLast && (
                        <span
                          aria-hidden="true"
                          className="absolute top-[18px] -bottom-[18px] left-[11px] w-[2px] bg-rose-400/50"
                        />
                      )}
                      <div className="mt-1.5 flex shrink-0 items-center justify-center">
                        <TimelineNode ev={ev} isInRollbackPreview compact />
                      </div>
                      <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-rose-400/25 bg-[#1b1113]/85 px-3 py-2">
                        <span className="min-w-0 text-xs leading-snug font-bold text-[#f3e6e7]">
                          {inlineAvatar && (
                            <span className="mr-1" aria-hidden="true">
                              {inlineAvatar}
                            </span>
                          )}
                          {cleanSummary}
                        </span>
                        {hasDelta && (
                          <span className="shrink-0 rounded border border-rose-400/35 bg-rose-950/75 px-1.5 py-0.5 font-mono text-[10px] font-black text-rose-200 tabular-nums line-through decoration-rose-300/75">
                            {formatDeltaPill(ev.scoreDelta ?? 0, currency)}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-white/10 bg-[#071c12]/85 px-5 py-3.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmTargetId(null)}
                className="rounded-xl px-4 py-2 text-sm font-bold text-[#c5d9cc] transition hover:bg-white/8 hover:text-white disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmRollback}
                className="inline-flex items-center gap-2 rounded-xl bg-[#b32025] px-4 py-2 text-sm font-extrabold text-white shadow-[0_3px_10px_rgba(0,0,0,0.38)] transition hover:bg-[#c8262c] disabled:opacity-40"
              >
                <RotateCcw className="h-4 w-4" />
                Undo {rollbackEvents.length} {rollbackEvents.length === 1 ? "Event" : "Events"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
