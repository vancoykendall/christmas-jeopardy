import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Hand,
  Loader2,
  Lock,
  Sparkles,
  X,
} from "lucide-react";
import { api, apiErrorMessage, formatCurrency } from "@/utils/api";
import { hapticTap } from "@/utils/haptics";
import type { GameSnapshot } from "@/types";

interface TouchpadPickCardProps {
  snapshot: GameSnapshot;
  playerId: string;
  currency: string;
}

const DRAG_STEP_PX = 38;

export function TouchpadPickCard({
  snapshot,
  playerId,
  currency,
}: TouchpadPickCardProps) {
  const roundIdx = snapshot.activeRoundIdx;
  const round = snapshot.game?.rounds[roundIdx] ?? null;
  const categories = round?.categories ?? [];
  const numCols = categories.length;
  const maxRows = categories.reduce((m, c) => Math.max(m, c.clues.length), 0);

  const serverCat = snapshot.boardCursor?.roundIdx === roundIdx ? snapshot.boardCursor.catIdx : 0;
  const serverClue = snapshot.boardCursor?.roundIdx === roundIdx ? snapshot.boardCursor.clueIdx : 0;

  const [cursor, setCursor] = useState<{ catIdx: number; clueIdx: number }>({
    catIdx: serverCat,
    clueIdx: serverClue,
  });
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const isDraggingRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const accumRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const inFlightRef = useRef(false);
  const queuedCursorRef = useRef<{ catIdx: number; clueIdx: number } | null>(null);

  // Sync local cursor from server when not actively dragging or awaiting an in-flight update
  const prevRoundIdxRef = useRef(roundIdx);
  useEffect(() => {
    const roundChanged = prevRoundIdxRef.current !== roundIdx;
    prevRoundIdxRef.current = roundIdx;
    if (
      !roundChanged &&
      (isDraggingRef.current || inFlightRef.current || queuedCursorRef.current !== null)
    ) {
      return;
    }
    setCursor((prev) =>
      prev.catIdx === serverCat && prev.clueIdx === serverClue
        ? prev
        : { catIdx: serverCat, clueIdx: serverClue },
    );
  }, [serverCat, serverClue, roundIdx]);

  // Reset confirmation if round changes
  useEffect(() => {
    setConfirming(false);
    setErrorMsg("");
  }, [roundIdx]);

  const flushCursorToServer = useCallback(
    async (target: { catIdx: number; clueIdx: number }) => {
      if (inFlightRef.current) {
        queuedCursorRef.current = target;
        return;
      }
      inFlightRef.current = true;
      try {
        await api.POST("/api/player/board-cursor", {
          body: {
            playerId,
            catIdx: target.catIdx,
            clueIdx: target.clueIdx,
          },
        });
      } finally {
        inFlightRef.current = false;
        const next = queuedCursorRef.current;
        if (next) {
          queuedCursorRef.current = null;
          void flushCursorToServer(next);
        }
      }
    },
    [playerId],
  );

  const moveCursorBy = useCallback(
    (dCol: number, dRow: number) => {
      if (numCols === 0 || maxRows === 0) return;
      const cur = cursorRef.current;
      const nextCat = Math.max(0, Math.min(numCols - 1, cur.catIdx + dCol));
      const catClueCount = categories[nextCat]?.clues.length ?? maxRows;
      const nextClue = Math.max(0, Math.min(catClueCount - 1, cur.clueIdx + dRow));
      if (nextCat === cur.catIdx && nextClue === cur.clueIdx) return;
      const next = { catIdx: nextCat, clueIdx: nextClue };
      cursorRef.current = next;
      setCursor(next);
      setConfirming(false);
      setErrorMsg("");
      hapticTap(12);
      void flushCursorToServer(next);
    },
    [categories, flushCursorToServer, maxRows, numCols],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (confirming || submitting) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingRef.current = true;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    accumRef.current = { x: 0, y: 0 };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current || !lastPointerRef.current) return;
    const dx = e.clientX - lastPointerRef.current.x;
    const dy = e.clientY - lastPointerRef.current.y;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };

    accumRef.current.x += dx;
    accumRef.current.y += dy;

    let stepCol = 0;
    let stepRow = 0;
    while (accumRef.current.x >= DRAG_STEP_PX) {
      stepCol += 1;
      accumRef.current.x -= DRAG_STEP_PX;
    }
    while (accumRef.current.x <= -DRAG_STEP_PX) {
      stepCol -= 1;
      accumRef.current.x += DRAG_STEP_PX;
    }
    while (accumRef.current.y >= DRAG_STEP_PX) {
      stepRow += 1;
      accumRef.current.y -= DRAG_STEP_PX;
    }
    while (accumRef.current.y <= -DRAG_STEP_PX) {
      stepRow -= 1;
      accumRef.current.y += DRAG_STEP_PX;
    }
    if (stepCol !== 0 || stepRow !== 0) {
      moveCursorBy(stepCol, stepRow);
    }
  };

  const handlePointerEnd = () => {
    isDraggingRef.current = false;
    lastPointerRef.current = null;
    accumRef.current = { x: 0, y: 0 };
  };

  const selectedCat = categories[cursor.catIdx] ?? null;
  const selectedClue = selectedCat?.clues[cursor.clueIdx] ?? null;
  const selectedKey = `${roundIdx}:${cursor.catIdx}:${cursor.clueIdx}`;
  const isPlayed = Boolean(snapshot.playedClues[selectedKey]);

  // If the currently confirming card becomes played, drop confirmation
  useEffect(() => {
    if (confirming && isPlayed) {
      setConfirming(false);
    }
  }, [confirming, isPlayed]);

  const handleConfirmOpen = async () => {
    if (submitting || isPlayed || !selectedClue) return;
    setSubmitting(true);
    setErrorMsg("");
    hapticTap(28);
    try {
      const { data, error } = await api.POST("/api/player/board-select", {
        body: {
          playerId,
          catIdx: cursor.catIdx,
          clueIdx: cursor.clueIdx,
        },
      });
      if (error || !data?.ok) {
        setErrorMsg(apiErrorMessage(error, "Could not open that card — try another."));
        setConfirming(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!round || !selectedCat || !selectedClue) {
    return null;
  }

  return (
    <div className="flex w-full flex-col gap-3 rounded-3xl border-2 border-gold bg-pine-surface/95 p-4 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
      {/* Compact selected card readout */}
      <div className="flex items-center justify-between gap-2.5 rounded-xl border border-white/12 bg-pine-deep/90 px-3.5 py-2">
        <div className={`min-w-0 flex-1 truncate text-left text-xs font-extrabold ${isPlayed ? "text-sage-dim" : "text-white"}`}>
          {selectedCat.title}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isPlayed && (
            <span className="rounded-full border border-white/12 px-1.5 py-0.5 text-[9px] font-extrabold tracking-[0.12em] text-sage-muted uppercase">
              Played
            </span>
          )}
          <span className={`font-display text-lg leading-none font-bold ${isPlayed ? "text-sage-dim line-through" : "text-gold-light"}`}>
            {formatCurrency(selectedClue.value, currency)}
          </span>
        </div>
      </div>

      {confirming ? (
        /* Step 2: Explicit Confirmation on Buzzer */
        <div className="flex flex-col gap-3 rounded-2xl border-2 border-gold-light/70 bg-pine-card/95 p-4">
          <div className="inline-flex items-center justify-center gap-1.5 text-xs font-extrabold tracking-[0.14em] text-gold-light uppercase">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Confirm Your Choice</span>
          </div>
          <p className="text-sm font-semibold text-sage-bright">
            Open <span className="font-extrabold text-white">{selectedCat.title}</span> for{" "}
            <span className="font-display font-bold text-gold-light">
              {formatCurrency(selectedClue.value, currency)}
            </span>
            ?
          </p>
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                hapticTap(15);
                setConfirming(false);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-pine-control py-3.5 text-sm font-extrabold text-sage-bright transition hover:bg-pine-control-hover disabled:opacity-50"
            >
              <X className="h-4 w-4" />
              <span>Cancel</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirmOpen()}
              className="action-primary-btn inline-flex items-center justify-center gap-1.5 rounded-2xl py-3.5 text-sm font-black transition hover:brightness-105 active:translate-y-0.5 disabled:opacity-45 cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4" strokeWidth={2.8} />
              )}
              <span>{submitting ? "Opening…" : "Confirm"}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Drag Touchpad Surface with Embedded Mini-Board Preview */}
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            className="touchpad-surface relative flex h-44 w-full touch-none flex-col items-center justify-between rounded-2xl border-2 border-dashed border-gold/45 p-3.5 shadow-[inset_0_4px_16px_rgba(0,0,0,0.45)] select-none"
          >
            <div className="pointer-events-none inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-[0.14em] text-sage-muted uppercase">
              <Hand className="h-3.5 w-3.5 text-gold-light" />
              <span>Drag Finger to Move on TV</span>
            </div>

            {/* Mini 5x5 Board Position Preview */}
            <div
              className="pointer-events-none grid w-full max-w-[210px] gap-1.5"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, numCols)}, minmax(0, 1fr))`,
              }}
            >
              {Array.from({ length: maxRows }, (_, rIdx) =>
                categories.map((cat, cIdx) => {
                  const hasClue = Boolean(cat.clues[rIdx]);
                  if (!hasClue) return <div key={`m-${cIdx}-${rIdx}`} className="h-4" />;
                  const cellKey = `${roundIdx}:${cIdx}:${rIdx}`;
                  const cellPlayed = Boolean(snapshot.playedClues[cellKey]);
                  const isFocused = cursor.catIdx === cIdx && cursor.clueIdx === rIdx;
                  return (
                    <div
                      key={cellKey}
                      className={`h-4 rounded transition-all duration-100 ${
                        isFocused
                          ? cellPlayed
                            ? "scale-115 border-2 border-white/50 bg-white/15 shadow-[0_2px_6px_rgba(0,0,0,0.5)]"
                            : "scale-115 border-2 border-white bg-gold-light shadow-[0_2px_6px_rgba(0,0,0,0.5)]"
                          : cellPlayed
                            ? "bg-white/10"
                            : "bg-gold/45"
                      }`}
                    />
                  );
                }),
              )}
            </div>

            <div className="pointer-events-none text-[11px] font-semibold text-sage-dim">
              Column {cursor.catIdx + 1}/{numCols} · Row {cursor.clueIdx + 1}/{maxRows}
            </div>
          </div>

          {/* Quick Fine-Step Directional Buttons */}
          <div className="grid grid-cols-4 gap-2">
            <button
              type="button"
              aria-label="Move left"
              onClick={() => moveCursorBy(-1, 0)}
              disabled={cursor.catIdx <= 0}
              className="flex items-center justify-center rounded-xl border border-white/12 bg-pine-control py-2 text-sage-bright transition hover:bg-pine-control-hover active:scale-95 disabled:opacity-30"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label="Move up"
              onClick={() => moveCursorBy(0, -1)}
              disabled={cursor.clueIdx <= 0}
              className="flex items-center justify-center rounded-xl border border-white/12 bg-pine-control py-2 text-sage-bright transition hover:bg-pine-control-hover active:scale-95 disabled:opacity-30"
            >
              <ChevronUp className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label="Move down"
              onClick={() => moveCursorBy(0, 1)}
              disabled={cursor.clueIdx >= (selectedCat.clues.length || 1) - 1}
              className="flex items-center justify-center rounded-xl border border-white/12 bg-pine-control py-2 text-sage-bright transition hover:bg-pine-control-hover active:scale-95 disabled:opacity-30"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label="Move right"
              onClick={() => moveCursorBy(1, 0)}
              disabled={cursor.catIdx >= numCols - 1}
              className="flex items-center justify-center rounded-xl border border-white/12 bg-pine-control py-2 text-sage-bright transition hover:bg-pine-control-hover active:scale-95 disabled:opacity-30"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          {/* Primary Select Button (disabled if card is already played) */}
          <button
            type="button"
            disabled={isPlayed}
            onClick={() => {
              hapticTap(22);
              setConfirming(true);
            }}
            className={`inline-flex w-full items-center justify-center gap-2 rounded-2xl py-4 text-base font-black transition active:translate-y-0.5 ${
              isPlayed
                ? "cursor-not-allowed border border-white/12 bg-pine-deep/75 text-sage-dim"
                : "border-2 border-gold-light bg-gold text-gold-ink shadow-[0_6px_0_#8c5e08] hover:bg-gold-hover"
            }`}
          >
            {isPlayed ? (
              <>
                <Lock className="h-4 w-4 shrink-0" />
                <span>Already Played — Drag to Another Card</span>
              </>
            ) : (
              <>
                <Check className="h-5 w-5 shrink-0" strokeWidth={2.6} />
                <span>
                  Select {formatCurrency(selectedClue.value, currency)}
                </span>
              </>
            )}
          </button>
        </>
      )}

      {errorMsg && (
        <p className="rounded-xl border border-rose-400/45 bg-rose-950/55 px-3 py-2 text-xs font-bold text-rose-200">
          {errorMsg}
        </p>
      )}
    </div>
  );
}
