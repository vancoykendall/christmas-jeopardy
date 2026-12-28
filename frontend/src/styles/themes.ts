import { useEffect } from "react";
import type { GameSnapshot } from "@/types";

export type DisplayThemeId = NonNullable<GameSnapshot["displayTheme"]>;

export interface ThemeOption {
  id: DisplayThemeId;
  label: string;
  subtitle: string;
  /** [backdrop, primary, accent] color swatches for preview chips. */
  swatches: readonly [string, string, string];
  /** Enables festive chrome (snowfall, snowcaps, holly margins, holiday QR). */
  isFestive: boolean;
}

export const DISPLAY_THEMES: readonly ThemeOption[] = [
  {
    id: "christmas",
    label: "Christmas",
    subtitle: "Pine, crimson & gold",
    swatches: ["#0a2417", "#b32025", "#eeb42f"],
    isFestive: true,
  },
  {
    id: "jeopardy",
    label: "Traditional Jeopardy!",
    subtitle: "Studio royal cobalt & warm amber-gold",
    swatches: ["#0e2270", "#122a87", "#e5b869"],
    isFestive: false,
  },
] as const;

export function getThemeOption(id: string | null | undefined): ThemeOption {
  return DISPLAY_THEMES.find((t) => t.id === id) ?? DISPLAY_THEMES[0];
}

export function isFestiveTheme(id: string | null | undefined): boolean {
  return getThemeOption(id).isFestive;
}

export function applyDisplayTheme(themeId: string | null | undefined): void {
  if (typeof document === "undefined") return;
  const opt = getThemeOption(themeId);
  document.documentElement.dataset.theme = opt.id;
  try {
    localStorage.setItem("jeopardy_display_theme", opt.id);
  } catch {
    // Ignore storage errors (private browsing / restricted contexts)
  }
}

/** Keeps document root data-theme attribute synced to the live session's chosen theme. */
export function useDisplayTheme(themeId: string | null | undefined): void {
  useEffect(() => {
    if (themeId == null) return;
    applyDisplayTheme(themeId);
  }, [themeId]);
}
