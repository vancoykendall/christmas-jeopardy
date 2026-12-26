import { useEffect, useRef, useState } from "react";
import type { GameSnapshot } from "@/types";

export interface BuzzBannerData {
  key: string;
  name: string;
  avatar: string;
  order: number;
  deltaMs: number;
}

export function useBuzzCallout(snapshot: GameSnapshot | null): BuzzBannerData | null {
  const [buzzBanner, setBuzzBanner] = useState<BuzzBannerData | null>(null);
  const lastAnnouncedBuzzRef = useRef<string | null>(null);
  const buzzTimerRef = useRef<number | null>(null);

  const activeBuzzEntry =
    snapshot?.activeClue && !snapshot.activeClue.isDailyDouble
      ? snapshot.queue.find((b) => b.status === "active") || null
      : null;
  const activeBuzzSig =
    activeBuzzEntry && snapshot
      ? `${snapshot.roundSeq}:${activeBuzzEntry.playerId}:${activeBuzzEntry.order}`
      : null;

  useEffect(() => {
    if (!activeBuzzSig || !activeBuzzEntry) {
      lastAnnouncedBuzzRef.current = null;
      setBuzzBanner(null);
      if (buzzTimerRef.current) {
        window.clearTimeout(buzzTimerRef.current);
        buzzTimerRef.current = null;
      }
      return;
    }
    if (activeBuzzSig === lastAnnouncedBuzzRef.current) return;
    lastAnnouncedBuzzRef.current = activeBuzzSig;

    setBuzzBanner({
      key: activeBuzzSig,
      name: activeBuzzEntry.name,
      avatar: activeBuzzEntry.avatar,
      order: activeBuzzEntry.order,
      deltaMs: activeBuzzEntry.deltaMs,
    });
    if (buzzTimerRef.current) window.clearTimeout(buzzTimerRef.current);
    buzzTimerRef.current = window.setTimeout(() => {
      setBuzzBanner(null);
      buzzTimerRef.current = null;
    }, 2450);
  }, [activeBuzzSig, activeBuzzEntry]);

  useEffect(() => {
    return () => {
      if (buzzTimerRef.current) window.clearTimeout(buzzTimerRef.current);
    };
  }, []);

  return buzzBanner;
}
