import { useEffect } from "react";
import { api } from "@/utils/api";
import type { GameSnapshot } from "@/types";

interface UseHostShortcutsOptions {
  snapshot: GameSnapshot | null;
  anyModalOpen: boolean;
  menuOpen: boolean;
  onCloseMenu: () => void;
}

/**
 * Host keyboard shortcuts:
 * - B: Lock/unlock buzzers (or open early)
 * - N: Advance to next player in buzz queue
 * - R: Clear buzz queue & re-arm
 * - Enter: Return to board after answer is revealed
 * - Escape: Close settings menu (modals/drawers handle their own Escape)
 */
export function useHostShortcuts({
  snapshot,
  anyModalOpen,
  menuOpen,
  onCloseMenu,
}: UseHostShortcutsOptions) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (menuOpen) {
          onCloseMenu();
        }
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (!snapshot || anyModalOpen || menuOpen) return;

      if (snapshot.activeClue) {
        const keyLower = e.key.toLowerCase();
        if (!snapshot.activeClue.isDailyDouble) {
          if (keyLower === "n") api.POST("/api/host/buzzer/next").catch(() => {});
          else if (keyLower === "r")
            api.POST("/api/host/buzzer/reset", { body: { armed: true } }).catch(() => {});
          else if (keyLower === "b") api.POST("/api/host/buzzer/toggle-lock").catch(() => {});
        }
        if (e.key === "Enter" && snapshot.activeClue.answerRevealed) {
          e.preventDefault();
          api.POST("/api/host/close-clue", { body: { markPlayed: true } }).catch(() => {});
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [snapshot, anyModalOpen, menuOpen, onCloseMenu]);
}
