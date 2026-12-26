import type { WordTiming } from "@/types";

export interface WordToken {
  word: string;
  start: number;
}

export function tokenizeWords(text: string): WordToken[] {
  const tokens: WordToken[] = [];
  const regex = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    tokens.push({ word: m[0], start: m.index });
  }
  return tokens;
}

export function mapWordTimingsToDisplayCounts(
  displayWords: string[],
  timings: WordTiming[],
): number[] {
  const totalDisplay = displayWords.length;
  const totalTimings = timings.length;
  if (totalDisplay === 0 || totalTimings === 0) return [];
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const remaining = displayWords.map(norm);
  const mapped: number[] = [];
  let dispIdx = 0;
  let prevCount = 0;

  for (let i = 0; i < totalTimings; i++) {
    const tNorm = norm(timings[i].text);
    let matchedCount: number | null = null;
    if (tNorm && dispIdx < totalDisplay) {
      const maxLookahead = Math.min(totalDisplay - 1, dispIdx + 3);
      for (let k = dispIdx; k <= maxLookahead; k++) {
        const rem = remaining[k];
        if (!rem) continue;
        if (rem === tNorm) {
          remaining[k] = "";
          dispIdx = k + 1;
          matchedCount = k + 1;
          break;
        }
        if (rem.startsWith(tNorm)) {
          remaining[k] = rem.slice(tNorm.length);
          dispIdx = remaining[k].length === 0 ? k + 1 : k;
          matchedCount = k + 1;
          break;
        }
        if (tNorm.startsWith(rem)) {
          remaining[k] = "";
          dispIdx = k + 1;
          matchedCount = k + 1;
          break;
        }
      }
    }
    if (matchedCount === null) {
      const proportional = Math.round(((i + 1) / totalTimings) * totalDisplay);
      const cap = Math.min(totalDisplay, dispIdx + 1);
      matchedCount = Math.max(prevCount, Math.min(cap, Math.max(1, proportional)));
    }
    prevCount = Math.max(prevCount, Math.min(totalDisplay, matchedCount));
    mapped.push(prevCount);
  }
  if (mapped.length > 0) {
    mapped[mapped.length - 1] = totalDisplay;
  }
  return mapped;
}
