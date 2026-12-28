import { useEffect } from "react";
import type { GameSnapshot } from "@/types";

export type DisplayFontId = NonNullable<GameSnapshot["displayFont"]>;

export interface FontOption {
  id: DisplayFontId;
  name: string;
  tagline: string;
  displayFamily: string;
  sansFamily: string;
  sample: string;
}

export const FONT_LIBRARY: readonly FontOption[] = [
  {
    id: "festive",
    name: "Festive",
    tagline: "Fredoka · Rounded",
    displayFamily: '"Fredoka", "Nunito", "SF Pro Rounded", ui-rounded, system-ui, sans-serif',
    sansFamily: '"Nunito", "Avenir Next", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    sample: "$500",
  },
  {
    id: "classic",
    name: "Classic",
    tagline: "Playfair · Editorial",
    displayFamily: '"Playfair Display", Georgia, "Times New Roman", serif',
    sansFamily: '"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    sample: "$500",
  },
  {
    id: "broadcast",
    name: "Broadcast",
    tagline: "Oswald · Studio",
    displayFamily: '"Oswald", "Arial Narrow", Impact, sans-serif',
    sansFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    sample: "$500",
  },
  {
    id: "modern",
    name: "Modern",
    tagline: "Space Grotesk",
    displayFamily: '"Space Grotesk", -apple-system, BlinkMacSystemFont, sans-serif',
    sansFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    sample: "$500",
  },
  {
    id: "cozy",
    name: "Storybook",
    tagline: "Lora · Warm Serif",
    displayFamily: '"Lora", Georgia, serif',
    sansFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    sample: "$500",
  },
  {
    id: "retro",
    name: "Arcade",
    tagline: "Bungee · Marquee",
    displayFamily: '"Bungee", Impact, "Arial Black", sans-serif',
    sansFamily: '"Work Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    sample: "$500",
  },
] as const;

export function getFontOption(id: string | null | undefined): FontOption {
  return FONT_LIBRARY.find((f) => f.id === id) ?? FONT_LIBRARY[0];
}

const FONT_STORAGE_KEY = "jeopardy_display_font";

export function applyDisplayFont(fontId: string | null | undefined): void {
  if (typeof document === "undefined") return;
  const opt = getFontOption(fontId);
  const root = document.documentElement;
  root.style.setProperty("--font-display", opt.displayFamily);
  root.style.setProperty("--font-sans", opt.sansFamily);
  try {
    localStorage.setItem(FONT_STORAGE_KEY, opt.id);
  } catch {
    // Ignore storage errors (private browsing / restricted contexts)
  }
}

// Hydrate persisted font synchronously on module load before React renders.
if (typeof window !== "undefined") {
  try {
    const saved = localStorage.getItem(FONT_STORAGE_KEY);
    if (saved) applyDisplayFont(saved);
  } catch {
    // Ignore storage errors
  }
}

/** Keeps document root font variables synced to the live session's chosen display font. */
export function useDisplayFont(fontId: string | null | undefined): void {
  useEffect(() => {
    if (fontId == null) return;
    applyDisplayFont(fontId);
  }, [fontId]);
}
