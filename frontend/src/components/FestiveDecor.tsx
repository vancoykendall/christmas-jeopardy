interface FestiveDecorProps {
  snowEnabled: boolean;
}

/**
 * Pure-vector Christmas edge decorations framing the TV display margins:
 * - Top-left & top-right evergreen holly corner swags with hanging baubles
 * - Bottom-left snow-dusted Christmas tree with star & wrapped presents
 * - Bottom-right cheerful snowman with top hat, holly sprig & crimson scarf
 * Positioned in the outer margin above the TV bottom safe-area buffer so
 * nothing ever overlaps the board or gets cut off by the bottom TV edge.
 */
export function FestiveDecor({ snowEnabled }: FestiveDecorProps) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-10 overflow-hidden select-none"
    >
      {/* Top-Left Evergreen & Hanging Ornament Swag */}
      <svg
        viewBox="0 0 180 140"
        className="absolute top-[5px] left-0 h-28 w-36 opacity-90 drop-shadow-[0_6px_12px_rgba(0,0,0,0.45)] lg:h-32 lg:w-44"
      >
        {/* Evergreen bough arcs */}
        <path
          d="M -6 0 C 30 34, 88 30, 152 0 L -6 0 Z"
          fill="#0c3a22"
        />
        <path
          d="M -6 0 C 20 56, 36 82, 16 122 C 0 92, -6 50, -6 0 Z"
          fill="#0f472a"
        />
        <path
          d="M 10 4 C 44 26, 86 24, 130 4"
          fill="none"
          stroke="#19663d"
          strokeWidth="6"
          strokeLinecap="round"
        />
        {/* Holly berries */}
        <circle cx="34" cy="20" r="4.5" fill="#b32025" />
        <circle cx="43" cy="17" r="4" fill="#d82634" />
        <circle cx="39" cy="26" r="3.8" fill="#8f1419" />
        {/* Hanging gold ornament */}
        <line x1="78" y1="18" x2="78" y2="56" stroke="#eeb42f" strokeWidth="1.6" />
        <rect x="73.5" y="53" width="9" height="5" rx="1.5" fill="#eeb42f" />
        <circle cx="78" cy="70" r="14" fill="#b32025" />
        <path d="M 67 66 Q 78 73 89 66" fill="none" stroke="#f9d16b" strokeWidth="2.4" />
        <circle cx="73" cy="64" r="3" fill="#ffffff" opacity="0.28" />
        {/* Smaller hanging gold bauble */}
        <line x1="118" y1="12" x2="118" y2="38" stroke="#eeb42f" strokeWidth="1.4" />
        <rect x="114.5" y="36" width="7" height="4" rx="1" fill="#f9d16b" />
        <circle cx="118" cy="49" r="10" fill="#d99b1a" />
        <circle cx="114.5" cy="45" r="2.2" fill="#fff8e7" opacity="0.4" />
      </svg>

      {/* Top-Right Evergreen & Hanging Ornament Swag (mirrored) */}
      <svg
        viewBox="0 0 180 140"
        className="absolute top-[5px] right-0 h-28 w-36 -scale-x-100 opacity-90 drop-shadow-[0_6px_12px_rgba(0,0,0,0.45)] lg:h-32 lg:w-44"
      >
        <path
          d="M -6 0 C 30 34, 88 30, 152 0 L -6 0 Z"
          fill="#0c3a22"
        />
        <path
          d="M -6 0 C 20 56, 36 82, 16 122 C 0 92, -6 50, -6 0 Z"
          fill="#0f472a"
        />
        <path
          d="M 10 4 C 44 26, 86 24, 130 4"
          fill="none"
          stroke="#19663d"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <circle cx="34" cy="20" r="4.5" fill="#b32025" />
        <circle cx="43" cy="17" r="4" fill="#d82634" />
        <circle cx="39" cy="26" r="3.8" fill="#8f1419" />
        <line x1="78" y1="18" x2="78" y2="56" stroke="#eeb42f" strokeWidth="1.6" />
        <rect x="73.5" y="53" width="9" height="5" rx="1.5" fill="#eeb42f" />
        <circle cx="78" cy="70" r="14" fill="#b32025" />
        <path d="M 67 66 Q 78 73 89 66" fill="none" stroke="#f9d16b" strokeWidth="2.4" />
        <circle cx="73" cy="64" r="3" fill="#ffffff" opacity="0.28" />
        <line x1="118" y1="12" x2="118" y2="38" stroke="#eeb42f" strokeWidth="1.4" />
        <rect x="114.5" y="36" width="7" height="4" rx="1" fill="#f9d16b" />
        <circle cx="118" cy="49" r="10" fill="#d99b1a" />
        <circle cx="114.5" cy="45" r="2.2" fill="#fff8e7" opacity="0.4" />
      </svg>

      {/* Bottom-Left Festive Christmas Tree & Presents */}
      <svg
        viewBox="0 0 130 190"
        className="absolute bottom-[clamp(62px,8vh,96px)] left-2 hidden h-36 w-24 opacity-90 drop-shadow-[0_10px_18px_rgba(0,0,0,0.5)] lg:block xl:h-44 xl:w-30 2xl:left-4 2xl:h-52 2xl:w-36"
      >
        {/* Soft snow ground mound */}
        {snowEnabled && (
          <ellipse cx="62" cy="178" rx="52" ry="10" fill="#e8f3ee" opacity="0.22" />
        )}
        {/* Trunk */}
        <rect x="52" y="146" width="18" height="28" rx="3" fill="#6b3410" />
        {/* Bottom tree tier */}
        <polygon points="61,88 12,152 110,152" fill="#0d4a29" />
        {/* Middle tree tier */}
        <polygon points="61,56 20,114 102,114" fill="#125e35" />
        {/* Top tree tier */}
        <polygon points="61,26 29,76 93,76" fill="#177341" />

        {/* Subtle snow dusting on branches when snow is on */}
        {snowEnabled && (
          <g fill="#f1f8f5" opacity="0.88">
            <path d="M 61 26 L 48 46 Q 55 43 61 47 Q 67 43 74 46 Z" />
            <path d="M 32 76 Q 44 71 54 76 Q 66 71 78 76 Q 86 72 93 76 L 88 70 Q 61 73 36 70 Z" />
            <path d="M 22 114 Q 36 108 50 114 Q 64 109 80 114 Q 92 109 102 114 L 96 107 Q 61 111 28 107 Z" />
          </g>
        )}

        {/* Garland swags */}
        <path d="M 41 68 Q 61 78 81 68" fill="none" stroke="#f5c556" strokeWidth="2.2" opacity="0.85" />
        <path d="M 31 104 Q 61 116 91 104" fill="none" stroke="#f5c556" strokeWidth="2.4" opacity="0.85" />
        <path d="M 22 140 Q 61 154 100 140" fill="none" stroke="#f5c556" strokeWidth="2.6" opacity="0.85" />

        {/* Ornaments */}
        <circle cx="52" cy="60" r="4.5" fill="#d82634" />
        <circle cx="72" cy="66" r="4" fill="#f5c556" />
        <circle cx="44" cy="96" r="4.8" fill="#f5c556" />
        <circle cx="64" cy="90" r="4.5" fill="#d82634" />
        <circle cx="80" cy="100" r="4.2" fill="#e8f3ee" />
        <circle cx="36" cy="134" r="5" fill="#d82634" />
        <circle cx="58" cy="128" r="4.5" fill="#f5c556" />
        <circle cx="82" cy="134" r="5" fill="#d82634" />

        {/* Golden star topper */}
        <polygon
          points="61,6 65,17 77,17 67,24 71,35 61,28 51,35 55,24 45,17 57,17"
          fill="#eeb42f"
        />

        {/* Wrapped presents at base */}
        <g transform="translate(18, 152)">
          <rect x="0" y="0" width="24" height="22" rx="3" fill="#b32025" />
          <rect x="10" y="0" width="4" height="22" fill="#f5c556" />
          <rect x="0" y="9" width="24" height="4" fill="#f5c556" />
        </g>
        <g transform="translate(76, 156)">
          <rect x="0" y="0" width="26" height="18" rx="3" fill="#d99b1a" />
          <rect x="11" y="0" width="4" height="18" fill="#b32025" />
          <rect x="0" y="7" width="26" height="4" fill="#b32025" />
        </g>
      </svg>

      {/* Bottom-Right Cheerful Snowman */}
      <svg
        viewBox="0 0 130 185"
        className="absolute right-2 bottom-[clamp(62px,8vh,96px)] hidden h-34 w-24 opacity-90 drop-shadow-[0_10px_18px_rgba(0,0,0,0.5)] lg:block xl:h-42 xl:w-28 2xl:right-4 2xl:h-48 2xl:w-32"
      >
        {snowEnabled && (
          <ellipse cx="66" cy="174" rx="46" ry="9" fill="#e8f3ee" opacity="0.22" />
        )}
        {/* Twig arms */}
        <path
          d="M 42 100 L 14 82 M 24 89 L 18 76 M 24 89 L 12 91"
          stroke="#6b3410"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <path
          d="M 90 100 L 116 80 M 106 88 L 112 75 M 106 88 L 118 89"
          stroke="#6b3410"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        {/* Bottom snowball */}
        <circle cx="66" cy="142" r="32" fill="#edf4f1" />
        <path d="M 38 154 A 32 32 0 0 0 94 154 A 34 20 0 0 1 38 154 Z" fill="#d3e3dc" />
        {/* Middle snowball */}
        <circle cx="66" cy="100" r="24" fill="#f3f8f6" />
        {/* Head */}
        <circle cx="66" cy="64" r="18" fill="#f7fbf9" />

        {/* Coal buttons */}
        <circle cx="66" cy="96" r="2.8" fill="#182720" />
        <circle cx="66" cy="107" r="2.8" fill="#182720" />
        <circle cx="66" cy="134" r="2.8" fill="#182720" />

        {/* Crimson scarf */}
        <path
          d="M 48 77 Q 66 85 84 77 L 86 85 Q 66 93 46 85 Z"
          fill="#b32025"
        />
        <path
          d="M 74 82 L 84 82 L 88 108 L 76 108 Z"
          fill="#99181d"
        />
        <line x1="76" y1="104" x2="87" y2="104" stroke="#f5c556" strokeWidth="2.5" />

        {/* Face */}
        <circle cx="60" cy="60" r="2.3" fill="#182720" />
        <circle cx="72" cy="60" r="2.3" fill="#182720" />
        {/* Carrot nose */}
        <polygon points="66,64 66,70 81,67" fill="#ea580c" />
        {/* Smile dots */}
        <circle cx="59" cy="71" r="1.4" fill="#182720" />
        <circle cx="63" cy="73" r="1.4" fill="#182720" />
        <circle cx="68" cy="73" r="1.4" fill="#182720" />
        <circle cx="72" cy="71" r="1.4" fill="#182720" />

        {/* Classic Top Hat with crimson band & holly */}
        <rect x="44" y="45" width="44" height="6" rx="3" fill="#14221c" />
        <rect x="51" y="20" width="30" height="27" rx="3" fill="#1b2e26" />
        <rect x="51" y="39" width="30" height="6" fill="#b32025" />
        <circle cx="76" cy="42" r="2.6" fill="#d82634" />
        <circle cx="79" cy="40" r="2.2" fill="#15803d" />
      </svg>
    </div>
  );
}
