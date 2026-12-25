import { useEffect, useState } from "react";

/**
 * Returns whole seconds remaining (rounded up) until `unlockAtMs`,
 * ticking every 200ms while locked and in the future. Returns 0 otherwise.
 */
export function useBuzzCountdown(
  unlockAtMs: number | null | undefined,
  armed: boolean | undefined,
): number {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (armed || !unlockAtMs) return;
    setNowMs(Date.now());
    if (unlockAtMs <= Date.now()) return;
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= unlockAtMs) {
        window.clearInterval(id);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [unlockAtMs, armed]);

  if (armed || !unlockAtMs) return 0;
  const remainingMs = unlockAtMs - nowMs;
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
}
