import { useEffect, useState } from "react";
import {
  ArrowRightCircle,
  CheckCircle2,
  Eye,
  History,
  Layers,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  X,
  XCircle,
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

function EventIcon({ ev }: { ev: GameEventItem }) {
  if (ev.outcome === "correct") {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-400/35 bg-emerald-950/70 text-emerald-300">
        <CheckCircle2 className="h-4 w-4" />
      </span>
    );
  }
  if (ev.outcome === "wrong") {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-400/35 bg-rose-950/65 text-rose-300">
        <XCircle className="h-4 w-4" />
      </span>
    );
  }
  if (ev.outcome === "no_winner" || ev.outcome === "revealed") {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#eeb42f]/35 bg-[#eeb42f]/12 text-[#f9d16b]">
        <Eye className="h-4 w-4" />
      </span>
    );
  }
  if (ev.outcome === "adjust") {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-950/55 text-sky-300">
        <SlidersHorizontal className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (ev.eventType === "open_clue" || ev.eventType === "close_clue") {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#eeb42f]/30 bg-black/30 text-[#f9d16b]">
        <Layers className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/12 bg-black/25 text-[#c5d9cc]">
      <ArrowRightCircle className="h-3.5 w-3.5" />
    </span>
  );
}

/**
 * Slide-over Event History drawer with 1-by-1 undo and multi-event rollback
 * protected by an explicit confirmation dialog listing every reverted event.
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
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) {
      setConfirmTargetId(null);
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, [open]);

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

  const handleUndoLast = async () => {
    if (busy || events.length === 0) return;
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
          className="flex h-full w-full max-w-md flex-col border-l border-[#eeb42f]/30 bg-[#092417] shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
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

          {/* Undo Bar */}
          <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#071c12]/80 px-4 py-2.5">
            <span className="text-xs font-semibold text-[#9ec0ae]">
              {events.length === 0
                ? "No game events yet"
                : `${events.length} recorded ${events.length === 1 ? "event" : "events"} · newest first`}
            </span>
            <button
              type="button"
              disabled={busy || events.length === 0}
              onClick={handleUndoLast}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#eeb42f]/45 bg-[#eeb42f]/15 px-3 py-1.5 text-xs font-extrabold text-[#f9d16b] shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition hover:bg-[#eeb42f]/25 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo Last
            </button>
          </div>

          {/* Timeline */}
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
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
              <ol className="space-y-2">
                {events.map((ev, idx) => {
                  const isNewest = idx === 0;
                  const hasDelta = ev.scoreDelta != null && ev.scoreDelta !== 0;
                  return (
                    <li
                      key={ev.id}
                      className={`rounded-xl border p-3 transition ${
                        isNewest
                          ? "border-[#eeb42f]/40 bg-[#0d3320]"
                          : "border-white/10 bg-[#071c12]/80 hover:border-white/20"
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <EventIcon ev={ev} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-xs leading-snug font-extrabold text-white">
                              {ev.summary}
                            </p>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#9ec0ae]">
                            {ev.playerName && (
                              <span className="inline-flex items-center gap-1 text-[#d7e6dd]">
                                {ev.playerAvatar && <span>{ev.playerAvatar}</span>}
                                <span>{ev.playerName}</span>
                              </span>
                            )}
                            {ev.playerName && ev.cardLabel && (
                              <span className="text-white/25">·</span>
                            )}
                            {ev.cardLabel && <span className="truncate">{ev.cardLabel}</span>}
                            {(ev.playerName || ev.cardLabel) && (
                              <span className="text-white/25">·</span>
                            )}
                            <span className="tabular-nums">
                              {formatEventTime(ev.createdAtMs, nowMs)}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          {hasDelta && (
                            <span
                              className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-black tabular-nums ${
                                (ev.scoreDelta ?? 0) > 0
                                  ? "border border-emerald-400/35 bg-emerald-950/70 text-emerald-300"
                                  : "border border-rose-400/35 bg-rose-950/65 text-rose-300"
                              }`}
                            >
                              {formatDeltaPill(ev.scoreDelta ?? 0, currency)}
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (isNewest) {
                                handleUndoLast();
                              } else {
                                setConfirmTargetId(ev.id);
                              }
                            }}
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-extrabold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                              isNewest
                                ? "border border-[#eeb42f]/40 bg-[#eeb42f]/15 text-[#f9d16b] hover:bg-[#eeb42f]/25"
                                : "border border-white/12 bg-white/6 text-[#c5d9cc] hover:border-rose-400/45 hover:bg-[#b32025]/45 hover:text-white"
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

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
              <div className="mb-2 text-[10px] font-black tracking-[0.14em] text-[#9ec0ae] uppercase">
                Events being undone (newest first)
              </div>
              <ul className="space-y-1.5">
                {rollbackEvents.map((ev) => {
                  const hasDelta = ev.scoreDelta != null && ev.scoreDelta !== 0;
                  return (
                    <li
                      key={ev.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#071c12]/80 px-3 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <EventIcon ev={ev} />
                        <span className="min-w-0 text-xs leading-snug font-bold text-[#e6efe9]">
                          {ev.summary}
                        </span>
                      </div>
                      {hasDelta && (
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums ${
                            (ev.scoreDelta ?? 0) > 0
                              ? "bg-emerald-950/80 text-emerald-300"
                              : "bg-rose-950/75 text-rose-300"
                          }`}
                        >
                          {formatDeltaPill(ev.scoreDelta ?? 0, currency)}
                        </span>
                      )}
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
                className="inline-flex items-center gap-2 rounded-xl bg-[#b32025] px-4 py-2 text-sm font-extrabold text-white shadow-[0_3px_10px_rgba(0,0,0,0.35)] transition hover:bg-[#c8262c] disabled:opacity-40"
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
