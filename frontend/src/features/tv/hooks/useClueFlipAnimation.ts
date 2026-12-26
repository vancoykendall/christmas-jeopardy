import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatCurrency } from "@/utils/api";
import type { GameSnapshot } from "@/types";

export interface ClueFlipAnim {
  key: string;
  roundIdx: number;
  catIdx: number;
  clueIdx: number;
  phase: "flipping" | "handoff";
  targetW: number;
  targetH: number;
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  tileFontPx: number;
  frontRadiusPx: number;
  valueLabel: string;
  category: string;
  clue: string;
  image: string;
  imagePosition: "left" | "right";
  isDailyDouble: boolean;
  isDailyDoubleCover: boolean;
  hideClueOnBackFace: boolean;
  metaLabel: string;
}

export const CLUE_FLIP_BLEED_PX = 36;
export const CLUE_FLIP_BORDER_PX = 6;
const CLUE_FLIP_MS = 600;
const CLUE_HANDOFF_MS = 110;

export function useClueFlipAnimation(snapshot: GameSnapshot | null) {
  const [flipAnim, setFlipAnim] = useState<ClueFlipAnim | null>(null);
  const [ddNoSpinKey, setDdNoSpinKey] = useState<string | null>(null);

  const tileRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const hasInitSnapshotRef = useRef(false);
  const prevActiveClueKeyRef = useRef<string | null>(null);
  const flipTimerRef = useRef<number | null>(null);
  const handoffTimerRef = useRef<number | null>(null);

  const clearFlipTimers = useCallback(() => {
    if (flipTimerRef.current !== null) {
      window.clearTimeout(flipTimerRef.current);
      flipTimerRef.current = null;
    }
    if (handoffTimerRef.current !== null) {
      window.clearTimeout(handoffTimerRef.current);
      handoffTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearFlipTimers(), [clearFlipTimers]);

  useLayoutEffect(() => {
    if (!snapshot || !snapshot.game) return;
    const nextClue = snapshot.activeClue;
    const nextKey = nextClue?.key ?? null;

    if (!hasInitSnapshotRef.current) {
      hasInitSnapshotRef.current = true;
      prevActiveClueKeyRef.current = nextKey;
      return;
    }

    const prevKey = prevActiveClueKeyRef.current;
    if (nextKey === prevKey) return;
    prevActiveClueKeyRef.current = nextKey;

    clearFlipTimers();

    if (!nextClue) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    if (
      prevKey !== null ||
      snapshot.view !== "round" ||
      nextClue.roundIdx !== snapshot.activeRoundIdx
    ) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    const tileEl = tileRefs.current.get(`${nextClue.catIdx}-${nextClue.clueIdx}`);
    if (!tileEl) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    const rect = tileEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isDdCover = Boolean(nextClue.isDailyDouble && !nextClue.ddReady);
    const targetW = vw + CLUE_FLIP_BLEED_PX * 2;
    const targetH = vh + CLUE_FLIP_BLEED_PX * 2;
    const dx = rect.left + rect.width / 2 - vw / 2;
    const dy = rect.top + rect.height / 2 - vh / 2;
    const sx = rect.width / targetW;
    const sy = rect.height / targetH;
    const valueSpan = tileEl.querySelector("span");
    const tileFontPx = valueSpan
      ? parseFloat(window.getComputedStyle(valueSpan).fontSize) || 44
      : 44;
    const tileRadiusPx = parseFloat(window.getComputedStyle(tileEl).borderTopLeftRadius) || 16;
    const frontRadiusPx = Math.min(220, tileRadiusPx / Math.max(Math.min(sx, sy), 0.08));
    const cur = snapshot.game.currency || "$";

    setDdNoSpinKey(isDdCover ? nextClue.key : null);

    const animKey = nextClue.key;
    setFlipAnim({
      key: animKey,
      roundIdx: nextClue.roundIdx,
      catIdx: nextClue.catIdx,
      clueIdx: nextClue.clueIdx,
      phase: "flipping",
      targetW,
      targetH,
      dx,
      dy,
      sx,
      sy,
      tileFontPx,
      frontRadiusPx,
      valueLabel: formatCurrency(nextClue.value, cur),
      category: nextClue.category,
      clue: nextClue.clue,
      image: nextClue.image || "",
      imagePosition: nextClue.imagePosition || "right",
      isDailyDouble: Boolean(nextClue.isDailyDouble),
      isDailyDoubleCover: isDdCover,
      hideClueOnBackFace: Boolean(
        !nextClue.isDailyDouble &&
          (nextClue.wordRevealStartAtMs != null || nextClue.aiState?.status === "reading"),
      ),
      metaLabel: nextClue.isDailyDouble
        ? `Daily Double · ${formatCurrency(nextClue.wager, cur)}`
        : formatCurrency(nextClue.value, cur),
    });

    flipTimerRef.current = window.setTimeout(() => {
      flipTimerRef.current = null;
      setFlipAnim((curAnim) =>
        curAnim && curAnim.key === animKey ? { ...curAnim, phase: "handoff" } : curAnim,
      );
      handoffTimerRef.current = window.setTimeout(() => {
        handoffTimerRef.current = null;
        setFlipAnim((curAnim) => (curAnim && curAnim.key === animKey ? null : curAnim));
      }, CLUE_HANDOFF_MS);
    }, CLUE_FLIP_MS);
  }, [snapshot, clearFlipTimers]);

  const setTileRef = useCallback((tileKey: string, el: HTMLDivElement | null) => {
    if (el) tileRefs.current.set(tileKey, el);
    else tileRefs.current.delete(tileKey);
  }, []);

  return {
    flipAnim,
    ddNoSpinKey,
    setTileRef,
  };
}
