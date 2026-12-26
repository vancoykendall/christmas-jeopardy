export { api, apiErrorMessage } from "../api/client";

export function formatCurrency(amount: number, currency = "$"): string {
  const n = Math.round(Number(amount) || 0);
  if (n < 0) return `−${currency}${Math.abs(n).toLocaleString()}`;
  return `${currency}${n.toLocaleString()}`;
}

export function formatRoundLabel(
  round: { accentPrefix?: string; name?: string } | undefined,
  idx: number
): string {
  const prefix = (round?.accentPrefix || "").trim();
  if (prefix) return prefix;
  const name = (round?.name || "").trim();
  if (!name || /^(the\s+)?board$/i.test(name)) {
    if (idx === 0) return "Jeopardy";
    if (idx === 1) return "Double Jeopardy";
    return `Round ${idx + 1}`;
  }
  return name;
}

/**
 * Expands single fill-in-the-blank underscores (kept as `_` in deck JSON so
 * Edge TTS says "blank" only once) into a wider visual blank for display.
 */
export function formatClueText(text: string): string {
  return text.replace(/_+/g, "_____");
}
