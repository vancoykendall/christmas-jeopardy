import { useId } from "react";

interface SnowVariant {
  /** Closed puffy snowbank silhouette: rises above top edge (y=2..14) and drapes over front (y=14..30). */
  body: string;
  /** Upper sunlit ridge highlight curve. */
  ridge: string;
  /** Subtle cool-blue underside shading lip along the overhanging front edge. */
  underside: string;
}

const VARIANTS: SnowVariant[] = [
  {
    body:
      "M 6,16 C 6,10 18,5 36,5 C 52,5 64,8 80,4 C 98,0 120,1 138,6 C 154,10 168,4 190,3 C 212,2 228,8 246,6 C 266,4 282,6 292,11 C 295,13 295,18 292,21 C 284,24 274,17 262,21 C 250,25 244,30 232,27 C 220,24 212,18 196,21 C 180,24 172,29 158,25 C 144,21 134,17 118,22 C 102,27 92,29 78,23 C 64,17 52,25 38,24 C 24,23 16,18 9,21 C 6,22 6,19 6,16 Z",
    ridge:
      "M 14,10 C 26,6 46,6 64,7 C 86,5 108,2 132,6 C 156,8 176,4 202,4 C 228,5 256,5 284,10",
    underside:
      "M 9,20 C 16,17 24,22 38,23 C 52,24 64,16 78,22 C 92,28 102,26 118,21 C 134,16 144,20 158,24 C 172,28 180,23 196,20 C 212,17 220,23 232,26 C 244,29 250,24 262,20 C 274,16 284,23 292,20",
  },
  {
    body:
      "M 6,16 C 6,10 20,4 42,3 C 66,2 82,8 102,6 C 122,4 138,1 162,4 C 184,7 200,9 220,4 C 242,-1 264,3 282,8 C 291,10 295,14 294,19 C 286,23 276,28 264,23 C 252,18 240,18 226,23 C 212,28 200,26 186,21 C 172,16 158,24 142,27 C 126,30 116,22 100,20 C 84,18 72,27 56,26 C 40,25 30,18 16,21 C 9,23 6,20 6,16 Z",
    ridge:
      "M 16,9 C 34,4 58,4 82,7 C 108,7 132,3 158,5 C 184,8 210,7 238,3 C 260,2 276,6 288,11",
    underside:
      "M 10,20 C 24,18 38,24 56,25 C 72,26 84,17 100,19 C 116,21 126,29 142,26 C 158,23 172,15 186,20 C 200,25 212,27 226,22 C 240,17 252,17 264,22 C 276,27 286,22 293,18",
  },
  {
    body:
      "M 6,17 C 7,10 18,6 34,6 C 52,6 68,1 92,3 C 114,5 128,9 148,5 C 170,1 192,2 212,7 C 230,11 246,4 268,5 C 282,6 293,10 294,16 C 294,20 288,23 280,21 C 268,18 256,26 242,26 C 228,26 218,19 202,21 C 186,23 174,30 160,26 C 146,22 134,17 118,21 C 102,25 88,28 74,23 C 60,18 46,24 32,27 C 18,30 12,22 8,21 C 6,20 6,19 6,17 Z",
    ridge:
      "M 15,10 C 34,7 58,3 86,4 C 112,5 130,8 152,5 C 176,2 198,4 222,8 C 246,8 268,5 286,10",
    underside:
      "M 9,20 C 16,23 22,28 32,26 C 46,23 60,17 74,22 C 88,27 102,24 118,20 C 134,16 146,21 160,25 C 174,29 186,22 202,20 C 218,18 228,25 242,25 C 256,25 268,17 280,20 C 287,22 292,20 293,17",
  },
  {
    body:
      "M 6,16 C 7,9 22,3 46,4 C 68,5 84,9 106,5 C 128,1 150,2 172,7 C 192,11 210,3 234,3 C 258,3 278,6 292,12 C 295,14 295,19 291,22 C 282,26 270,19 256,22 C 242,25 232,29 218,24 C 204,19 190,19 174,24 C 158,29 144,24 130,20 C 116,16 102,24 86,27 C 70,30 58,21 44,20 C 30,19 18,24 10,22 C 6,21 6,19 6,16 Z",
    ridge:
      "M 16,9 C 34,4 58,5 84,7 C 110,6 136,2 164,6 C 190,10 212,4 238,4 C 262,4 278,7 288,12",
    underside:
      "M 10,21 C 18,23 30,18 44,19 C 58,20 70,29 86,26 C 102,23 116,15 130,19 C 144,23 158,28 174,23 C 190,18 204,18 218,23 C 232,28 242,24 256,21 C 270,18 282,25 291,21",
  },
];

/**
 * Pillowy 3D-shaded snowbank resting ON TOP of a card (rising above the top
 * border and draping over the front edge with soft underside shading and a
 * cast shadow). Parent card must NOT use `overflow-hidden`.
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
      viewBox="0 0 300 34"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`pointer-events-none absolute -top-[10px] -right-[2px] -left-[2px] z-20 h-[24px] w-[calc(100%+4px)] drop-shadow-[0_4px_4px_rgba(0,0,0,0.42)] ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="52%" stopColor="#f2f7fb" />
          <stop offset="86%" stopColor="#d3e4ef" />
          <stop offset="100%" stopColor="#b5cfe0" />
        </linearGradient>
      </defs>

      {/* Main pillowy snowbank body */}
      <path d={v.body} fill={`url(#${gradId})`} />

      {/* Subtle cool-blue underside rim along the overhanging lip */}
      <path
        d={v.underside}
        fill="none"
        stroke="#9bbbd0"
        strokeWidth="2.2"
        strokeLinecap="round"
        opacity="0.55"
      />

      {/* Crisp bright sunlit snow ridge along the upper crest */}
      <path
        d={v.ridge}
        fill="none"
        stroke="#ffffff"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.95"
      />
    </svg>
  );
}
