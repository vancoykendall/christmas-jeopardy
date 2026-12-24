import { useId } from "react";

interface SnowVariant {
  /** Closed snowbank silhouette: rises softly above top border, drapes over left/right outer corners. */
  body: string;
  /** Delicate bright upper crest highlight. */
  ridge: string;
  /** Subtle cool-blue underside rim along the overhanging lip. */
  underside: string;
}

/**
 * 5 noticeably distinct, slender 3D snowdrifts that overhang the left & right
 * corners of each category card (so all 5 Jeopardy columns look hand-crafted).
 */
const VARIANTS: SnowVariant[] = [
  // 0: Left-heavy windblown drift with a soft drip near left-center, tapering thin on the right
  {
    body:
      "M 2,17 C 1,11 10,6 26,5 C 48,3 68,2 92,6 C 118,10 142,10 172,9 C 204,8 232,11 260,9 C 278,8 294,10 298,15 C 300,18 297,22 292,21 C 282,19 272,15 258,16 C 240,17 224,20 206,18 C 184,15 166,15 144,19 C 124,22 108,21 90,18 C 72,15 62,25 48,24 C 34,23 26,17 12,21 C 6,23 2,21 2,17 Z",
    ridge:
      "M 10,9 C 34,4 66,4 94,7 C 132,11 174,10 218,10 C 250,10 276,9 292,13",
    underside:
      "M 5,20 C 16,18 28,17 48,23 C 62,24 72,14 90,17 C 108,20 124,21 144,18 C 166,14 184,14 206,17 C 224,19 240,16 258,15 C 272,14 282,18 293,20",
  },
  // 1: Right-leaning twin mounds with a playful curl hanging off the right corner
  {
    body:
      "M 2,16 C 2,11 16,9 36,9 C 62,9 88,11 118,8 C 148,5 170,3 196,6 C 218,9 236,3 262,5 C 282,6 296,10 299,17 C 300,22 295,25 289,23 C 278,19 266,24 250,23 C 232,22 222,16 202,18 C 182,20 170,25 154,21 C 138,17 120,16 98,19 C 78,22 64,17 44,17 C 26,17 14,22 6,20 C 2,19 2,18 2,16 Z",
    ridge:
      "M 12,11 C 44,10 82,11 120,8 C 154,5 182,5 212,7 C 242,4 274,6 293,13",
    underside:
      "M 5,19 C 16,21 28,16 44,16 C 64,16 78,21 98,18 C 120,15 138,16 154,20 C 170,24 182,19 202,17 C 222,15 232,21 250,22 C 266,23 278,18 291,22",
  },
  // 2: Sleek thin center dusting with fuller snow pillows perched on both outer corners
  {
    body:
      "M 1,18 C 1,10 14,4 36,5 C 58,6 72,11 102,11 C 134,11 166,11 198,11 C 228,11 244,5 268,5 C 286,5 298,10 299,18 C 299,23 293,25 287,22 C 276,17 264,23 248,21 C 230,19 216,16 192,18 C 168,20 144,17 118,18 C 92,19 74,16 54,21 C 38,25 24,18 11,22 C 5,24 1,22 1,18 Z",
    ridge:
      "M 9,9 C 28,5 52,7 78,11 C 124,12 176,12 222,11 C 248,7 272,5 291,11",
    underside:
      "M 4,21 C 16,19 32,23 54,20 C 74,15 92,18 118,17 C 144,16 168,19 192,17 C 216,15 230,18 248,20 C 264,22 276,16 290,21",
  },
  // 3: Gentle center swell with a single soft icicle-like snow drip near right-center
  {
    body:
      "M 2,16 C 3,10 18,7 42,8 C 72,9 102,3 136,4 C 168,5 192,9 224,8 C 254,7 282,7 296,13 C 299,15 299,20 294,21 C 282,23 270,16 252,18 C 234,20 226,27 212,25 C 198,23 190,16 170,18 C 148,20 130,16 106,19 C 82,22 64,17 42,18 C 24,19 14,23 6,21 C 2,20 2,18 2,16 Z",
    ridge:
      "M 12,10 C 44,9 84,6 126,5 C 166,5 202,9 242,8 C 268,8 284,9 293,14",
    underside:
      "M 6,20 C 18,22 28,18 42,17 C 64,16 82,21 106,18 C 130,15 148,19 170,17 C 190,15 198,22 212,24 C 226,26 234,19 252,17 C 270,15 282,22 295,20",
  },
  // 4: Asymmetric left-corner curl with a slender sweeping ridge across the right
  {
    body:
      "M 1,19 C 1,11 12,5 30,4 C 52,3 70,8 96,9 C 124,10 148,6 178,7 C 208,8 238,10 268,8 C 284,7 296,10 298,16 C 299,20 294,22 288,20 C 274,16 258,21 238,19 C 216,17 196,19 174,17 C 152,15 136,23 118,22 C 100,21 88,16 68,18 C 48,20 34,25 18,22 C 9,20 5,24 2,22 C 1,21 1,20 1,19 Z",
    ridge:
      "M 9,8 C 30,4 58,6 92,9 C 132,10 166,7 204,8 C 242,10 274,8 292,13",
    underside:
      "M 4,21 C 12,20 22,22 38,22 C 52,22 60,17 68,17 C 88,15 100,20 118,21 C 136,22 152,14 174,16 C 196,18 216,16 238,18 C 258,20 274,15 290,19",
  },
];

/**
 * Slender 3D-shaded snowdrift resting ON TOP of a card, overhanging the left
 * and right corners with 5 distinct organic variations. Parent card must NOT
 * use `overflow-hidden`.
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
      className={`pointer-events-none absolute -top-[7px] -right-[6px] -left-[6px] z-20 h-[18px] w-[calc(100%+12px)] drop-shadow-[0_3px_4px_rgba(0,0,0,0.42)] ${className}`}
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
