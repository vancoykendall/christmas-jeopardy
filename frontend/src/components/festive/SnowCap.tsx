import { useId } from "react";

interface SnowVariant {
  /** Closed organic snowdrift silhouette with gentle curved mounds (no flat shelves). */
  body: string;
  /** Subtle bright sunlit ridge along the upper crest. */
  ridge: string;
  /** Soft cool-blue underside rim along the overhanging bottom edge. */
  underside: string;
}

/**
 * 5 natural, softly mounded 3D snowdrifts that sit cleanly across the top
 * edge of each card, hugging the rounded corners with a subtle overhang.
 */
const VARIANTS: SnowVariant[] = [
  // 0: Fuller left mound tapering softly across a gentle right hill
  {
    body:
      "M 3,17 C 3,10 15,4 38,3 C 62,2 84,8 112,7 C 142,6 168,2 198,5 C 226,8 250,4 274,7 C 288,9 296,12 297,17 C 298,21 293,23 287,21 C 274,17 258,22 240,21 C 220,20 206,15 186,18 C 166,21 150,23 130,19 C 110,15 92,16 72,21 C 54,25 40,21 24,19 C 13,18 6,22 3,17 Z",
    ridge:
      "M 12,8 C 36,3 66,6 98,7 C 136,7 170,3 206,6 C 238,8 268,6 290,12",
    underside:
      "M 6,19 C 20,18 38,22 58,22 C 78,22 96,15 118,17 C 142,20 162,22 186,17 C 208,14 222,20 242,20 C 260,20 274,16 290,20",
  },
  // 1: Center-right rise with a soft secondary crest on the left
  {
    body:
      "M 3,17 C 4,11 18,6 42,6 C 68,6 92,9 124,6 C 156,3 184,2 214,6 C 240,9 262,5 282,8 C 292,10 297,13 297,17 C 297,21 292,23 285,21 C 270,17 256,24 236,22 C 216,20 198,15 176,19 C 154,23 138,22 118,18 C 98,14 82,21 62,22 C 44,23 28,17 14,20 C 7,21 3,20 3,17 Z",
    ridge:
      "M 14,9 C 42,6 76,8 114,7 C 152,4 186,3 222,7 C 250,8 272,7 290,12",
    underside:
      "M 6,19 C 20,17 42,22 64,21 C 84,20 98,14 118,17 C 138,21 154,22 176,18 C 198,14 216,19 236,21 C 256,23 270,16 289,20",
  },
  // 2: Gentle rolling twin-peak wave (soft left crest + soft right crest, curved dip between)
  {
    body:
      "M 3,17 C 3,10 16,5 44,4 C 72,3 96,9 128,8 C 158,7 182,3 216,4 C 246,5 272,6 289,10 C 295,12 298,15 297,18 C 295,22 289,22 282,20 C 266,16 248,22 228,22 C 208,22 192,16 170,18 C 148,20 132,24 112,21 C 92,18 76,15 56,20 C 38,24 24,18 11,21 C 5,22 3,20 3,17 Z",
    ridge:
      "M 12,8 C 38,4 70,5 106,8 C 142,9 178,4 216,5 C 248,6 274,7 290,13",
    underside:
      "M 6,20 C 18,18 36,23 56,19 C 76,14 92,17 112,20 C 132,23 148,19 170,17 C 192,15 208,21 228,21 C 248,21 266,15 286,20",
  },
  // 3: Soft central snow pillow sloping gently toward both corners
  {
    body:
      "M 3,17 C 4,11 18,7 44,7 C 74,7 104,2 142,3 C 178,4 206,8 238,7 C 264,6 284,8 294,13 C 298,15 298,19 293,21 C 282,23 266,16 246,19 C 226,22 212,24 194,20 C 174,16 154,17 132,21 C 110,25 94,19 72,18 C 50,17 34,22 16,20 C 8,19 3,20 3,17 Z",
    ridge:
      "M 14,10 C 44,8 88,5 136,4 C 176,4 212,8 248,8 C 270,8 284,10 292,14",
    underside:
      "M 6,19 C 22,20 46,16 72,17 C 94,18 110,24 132,20 C 154,16 174,15 194,19 C 212,23 226,21 246,18 C 266,15 282,22 293,20",
  },
  // 4: Breezy right-heavy drift with a gentle scoop on the left-center
  {
    body:
      "M 3,17 C 3,10 16,5 38,5 C 62,5 84,10 116,9 C 148,8 178,5 212,4 C 244,3 272,5 290,11 C 296,13 298,17 296,20 C 292,23 284,20 274,19 C 254,17 238,24 216,22 C 194,20 176,15 154,18 C 132,21 114,23 94,19 C 74,15 58,18 40,22 C 24,25 14,19 6,20 C 3,20 3,19 3,17 Z",
    ridge:
      "M 12,8 C 36,5 68,8 106,9 C 148,9 186,5 224,4 C 254,4 276,7 291,13",
    underside:
      "M 6,19 C 18,19 28,24 44,21 C 62,17 76,15 94,18 C 114,22 132,20 154,17 C 176,14 194,19 216,21 C 238,23 254,16 274,18 C 284,19 291,21 295,19",
  },
];

/**
 * Slender, organically curved 3D-shaded snowdrift resting ON TOP of a card
 * with a subtle corner overhang and 5 distinct natural shapes.
 * Parent card must NOT use `overflow-hidden`.
 */
export function SnowCap({
  enabled,
  variant = 0,
  className = "",
}: {
  enabled: boolean;
  variant?: number;
  className?: string;
}) {
  const gradId = useId();
  if (!enabled) return null;
  const v = VARIANTS[Math.abs(variant) % VARIANTS.length];

  return (
    <svg
      viewBox="0 0 300 28"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`pointer-events-none absolute -top-[8px] -right-[2px] -left-[2px] z-20 h-[19px] w-[calc(100%+4px)] drop-shadow-[0_3px_4px_rgba(0,0,0,0.42)] ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="55%" stopColor="#f2f7fb" />
          <stop offset="88%" stopColor="#d3e4ef" />
          <stop offset="100%" stopColor="#b5cfe0" />
        </linearGradient>
      </defs>

      <path d={v.body} fill={`url(#${gradId})`} />

      <path
        d={v.underside}
        fill="none"
        stroke="#9bbbd0"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.55"
      />

      <path
        d={v.ridge}
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.95"
      />
    </svg>
  );
}
