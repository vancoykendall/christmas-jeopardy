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
    subtitle: "Classic blue & gold studio",
    swatches: ["#030628", "#060CE9", "#FFCC00"],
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
}

/** Keeps document root data-theme attribute synced to the live session's chosen theme. */
export function useDisplayTheme(themeId: string | null | undefined): void {
  useEffect(() => {
    applyDisplayTheme(themeId);
  }, [themeId]);
}
