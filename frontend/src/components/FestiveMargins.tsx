interface FestiveMarginsProps {
  snowEnabled: boolean;
}

function SnowflakeIcon({ x, y, size = 18 }: { x: number; y: number; size?: number }) {
  const r = size / 2;
  return (
    <g transform={`translate(${x}, ${y})`} stroke="#f4f8f5" strokeWidth="1.4" strokeLinecap="round" opacity="0.82">
      <line x1={-r} y1={0} x2={r} y2={0} />
      <line x1={0} y1={-r} x2={0} y2={r} />
      <line x1={-r * 0.72} y1={-r * 0.72} x2={r * 0.72} y2={r * 0.72} />
      <line x1={-r * 0.72} y1={r * 0.72} x2={r * 0.72} y2={-r * 0.72} />
      <circle cx={0} cy={0} r={1.6} fill="#f4f8f5" stroke="none" />
    </g>
  );
}

function GoldSparkle({ x, y, size = 9 }: { x: number; y: number; size?: number }) {
  const s = size;
  const i = s * 0.24;
  return (
    <path
      d={`M ${x} ${y - s} L ${x + i} ${y - i} L ${x + s} ${y} L ${x + i} ${y + i} L ${x} ${y + s} L ${x - i} ${y + i} L ${x - s} ${y} L ${x - i} ${y - i} Z`}
      fill="#eeb42f"
      opacity="0.88"
    />
  );
}

function HollyCorner({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 140 110" className={className}>
      {/* Serrated holly leaves */}
      <path
        d="M 48 30 C 30 16, 12 20, 4 36 C 14 40, 14 48, 8 58 C 20 56, 30 60, 44 46 Z"
        fill="#246e3c"
        stroke="#154726"
        strokeWidth="1.5"
      />
      <path
        d="M 52 24 C 68 8, 92 6, 112 18 C 102 26, 102 36, 108 46 C 90 46, 74 48, 56 36 Z"
        fill="#2e8349"
        stroke="#174d29"
        strokeWidth="1.5"
      />
      <path
        d="M 44 38 C 30 56, 26 78, 36 98 C 46 88, 56 88, 66 94 C 66 76, 66 58, 54 42 Z"
        fill="#1e5f34"
        stroke="#123d20"
        strokeWidth="1.5"
      />
      {/* Leaf veins */}
      <path d="M 44 36 L 16 44" stroke="#45a361" strokeWidth="1.2" opacity="0.6" />
      <path d="M 56 30 L 96 24" stroke="#4eb36b" strokeWidth="1.2" opacity="0.6" />
      <path d="M 48 44 L 46 82" stroke="#3b9455" strokeWidth="1.2" opacity="0.6" />
      {/* Three glossy holly berries */}
      <circle cx="48" cy="30" r="10.5" fill="#c8232c" />
      <circle cx="62" cy="36" r="10" fill="#b31c24" />
      <circle cx="44" cy="45" r="9.5" fill="#a1161d" />
      <circle cx="45" cy="27" r="2.8" fill="#fca5a5" opacity="0.7" />
      <circle cx="59" cy="33" r="2.5" fill="#fca5a5" opacity="0.65" />
      <circle cx="41" cy="42" r="2.3" fill="#fca5a5" opacity="0.6" />
    </svg>
  );
}

/**
 * Original storybook-inspired Christmas decorations strictly locked to the
 * outer screen margins (left rail, right rail, bottom snowbank) so nothing
 * ever overlaps or hides behind the Jeopardy board or Standings cards.
 */
export function FestiveMargins({ snowEnabled }: FestiveMarginsProps) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-10 overflow-hidden select-none"
    >
      {/* Top-Left & Top-Right Holly Corners (strictly inside outer margins) */}
      <HollyCorner className="absolute top-[6px] left-1 hidden h-24 w-28 drop-shadow-[0_4px_8px_rgba(0,0,0,0.4)] lg:block xl:h-28 xl:w-36" />
      <HollyCorner className="absolute top-[6px] right-1 hidden h-24 w-28 -scale-x-100 drop-shadow-[0_4px_8px_rgba(0,0,0,0.4)] lg:block xl:h-28 xl:w-36" />

      {/* Left Margin Sparkles & Snowflakes */}
      <svg
        viewBox="0 0 130 340"
        className="absolute top-28 left-1 hidden h-72 w-[124px] lg:block xl:w-[152px]"
      >
        <SnowflakeIcon x={44} y={48} size={22} />
        <GoldSparkle x={88} y={32} size={8} />
        <GoldSparkle x={26} y={118} size={7} />
        <circle cx={68} cy={142} r={2} fill="#eeb42f" opacity="0.7" />
        <SnowflakeIcon x={58} y={208} size={18} />
        <GoldSparkle x={30} y={272} size={8} />
        <circle cx={82} cy={258} r={2} fill="#f4f8f5" opacity="0.6" />
      </svg>

      {/* Right Margin Sparkles & Snowflakes */}
      <svg
        viewBox="0 0 130 340"
        className="absolute top-28 right-1 hidden h-72 w-[124px] lg:block xl:w-[152px]"
      >
        <GoldSparkle x={42} y={38} size={8} />
        <SnowflakeIcon x={84} y={76} size={22} />
        <circle cx={56} cy={132} r={2} fill="#eeb42f" opacity="0.7" />
        <GoldSparkle x={94} y={168} size={7} />
        <SnowflakeIcon x={72} y={224} size={19} />
        <GoldSparkle x={48} y={280} size={7} />
      </svg>

      {/* Bottom Rolling Creamy Snowbank (stays strictly below board bottom padding) */}
      {snowEnabled && (
        <svg
          viewBox="0 0 1440 84"
          preserveAspectRatio="none"
          className="absolute right-0 bottom-0 left-0 h-[clamp(44px,6vh,68px)] w-full drop-shadow-[0_-4px_10px_rgba(0,0,0,0.3)]"
        >
          <defs>
            <linearGradient id="snowbankGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fdfbf4" />
              <stop offset="65%" stopColor="#f3eee0" />
              <stop offset="100%" stopColor="#e5decb" />
            </linearGradient>
          </defs>
          <path
            d="M 0,34 C 130,10 260,12 410,32 C 560,52 720,16 890,28 C 1060,40 1240,12 1440,26 L 1440,84 L 0,84 Z"
            fill="url(#snowbankGrad)"
          />
          <path
            d="M 0,46 C 180,26 360,44 560,38 C 760,32 980,50 1180,34 C 1300,26 1380,30 1440,38 L 1440,84 L 0,84 Z"
            fill="#ffffff"
            opacity="0.4"
          />
        </svg>
      )}

      {/* Bottom-Left Margin: Waving Storybook Santa (strictly within left margin) */}
      <svg
        viewBox="0 0 155 215"
        className="absolute bottom-[clamp(24px,3.2vh,40px)] left-1 hidden h-48 w-[132px] drop-shadow-[0_10px_18px_rgba(0,0,0,0.45)] lg:block xl:left-2 xl:h-56 xl:w-[160px]"
      >
        {/* Boots */}
        <rect x="46" y="180" width="24" height="16" rx="7" fill="#1c1917" />
        <rect x="82" y="180" width="24" height="16" rx="7" fill="#1c1917" />

        {/* Waving Left Arm */}
        <path
          d="M 46 122 C 26 112, 18 96, 20 82"
          fill="none"
          stroke="#c21f29"
          strokeWidth="20"
          strokeLinecap="round"
        />
        {/* White cuff */}
        <ellipse cx="22" cy="86" rx="11" ry="6" transform="rotate(-20 22 86)" fill="#fdfbf4" />
        {/* Black mitten */}
        <circle cx="17" cy="74" r="11" fill="#1c1917" />
        <circle cx="27" cy="74" r="5" fill="#1c1917" />

        {/* Right Arm on hip */}
        <path
          d="M 106 122 C 126 128, 130 146, 114 152"
          fill="none"
          stroke="#a81922"
          strokeWidth="19"
          strokeLinecap="round"
        />
        <circle cx="110" cy="152" r="10" fill="#1c1917" />

        {/* Red Coat Body */}
        <path
          d="M 38 118 C 34 156, 36 178, 42 182 L 112 182 C 118 178, 120 156, 116 118 Z"
          fill="#c8232c"
        />
        {/* Coat bottom white fur trim */}
        <rect x="34" y="172" width="86" height="13" rx="6.5" fill="#fdfbf4" />
        {/* Black belt & gold buckle */}
        <rect x="36" y="148" width="82" height="12" rx="3" fill="#1c1917" />
        <rect x="65" y="145" width="24" height="18" rx="4" fill="#eeb42f" />
        <rect x="70" y="149" width="14" height="10" rx="2" fill="#1c1917" />

        {/* Santa Head & Rosy Face */}
        <circle cx="77" cy="78" r="28" fill="#fbd1b7" />
        {/* Rosy cheeks */}
        <circle cx="60" cy="84" r="6" fill="#f59e9e" opacity="0.55" />
        <circle cx="94" cy="84" r="6" fill="#f59e9e" opacity="0.55" />
        {/* Happy squinting eyes */}
        <path d="M 62 74 Q 67 68 72 74" fill="none" stroke="#2c1d16" strokeWidth="2.8" strokeLinecap="round" />
        <path d="M 82 74 Q 87 68 92 74" fill="none" stroke="#2c1d16" strokeWidth="2.8" strokeLinecap="round" />
        {/* Cute round nose */}
        <circle cx="77" cy="82" r="4.5" fill="#f29b84" />

        {/* Fluffy Storybook Beard */}
        <path
          d="M 46 84 C 42 108, 52 132, 77 134 C 102 132, 112 108, 108 84 C 98 92, 88 94, 77 92 C 66 94, 56 92, 46 84 Z"
          fill="#fcf8ee"
        />
        {/* Mustache */}
        <path
          d="M 77 88 C 66 84, 56 90, 56 96 C 64 98, 72 95, 77 92 C 82 95, 90 98, 98 96 C 98 90, 88 84, 77 88 Z"
          fill="#ffffff"
        />

        {/* Santa Hat */}
        <path
          d="M 48 64 C 52 34, 88 26, 110 46 C 118 53, 122 62, 118 68 C 106 60, 94 58, 48 64 Z"
          fill="#c8232c"
        />
        {/* Hat pom-pom */}
        <circle cx="121" cy="66" r="8.5" fill="#fdfbf4" />
        {/* Hat white fur brim */}
        <rect x="44" y="56" width="66" height="14" rx="7" fill="#fdfbf4" />
      </svg>

      {/* Bottom-Right Margin: Cheerful Storybook Snowman (strictly within right margin) */}
      <svg
        viewBox="0 0 155 215"
        className="absolute right-1 bottom-[clamp(24px,3.2vh,40px)] hidden h-48 w-[132px] drop-shadow-[0_10px_18px_rgba(0,0,0,0.45)] lg:block xl:right-2 xl:h-56 xl:w-[160px]"
      >
        {/* Twig arms */}
        <path
          d="M 48 124 L 16 98 M 28 108 L 22 92 M 28 108 L 12 110"
          stroke="#6b3a17"
          strokeWidth="4.2"
          strokeLinecap="round"
        />
        <path
          d="M 106 124 L 138 96 M 126 107 L 132 91 M 126 107 L 142 108"
          stroke="#6b3a17"
          strokeWidth="4.2"
          strokeLinecap="round"
        />

        {/* Bottom Snowball */}
        <circle cx="77" cy="154" r="39" fill="#f7f3e8" />
        <path d="M 42 168 A 39 39 0 0 0 112 168 A 42 22 0 0 1 42 168 Z" fill="#e5decb" />

        {/* Head */}
        <circle cx="77" cy="92" r="27" fill="#fcfaf2" />
        {/* Rosy cheeks */}
        <circle cx="59" cy="96" r="4.8" fill="#f59e9e" opacity="0.5" />
        <circle cx="95" cy="96" r="4.8" fill="#f59e9e" opacity="0.5" />

        {/* Coal buttons */}
        <circle cx="77" cy="144" r="4.2" fill="#1c1917" />
        <circle cx="77" cy="162" r="4.2" fill="#1c1917" />

        {/* Cozy Red Scarf */}
        <path
          d="M 50 110 Q 77 121 104 110 L 106 122 Q 77 133 48 122 Z"
          fill="#c8232c"
        />
        {/* Scarf hanging tail with fringe */}
        <path d="M 86 118 L 101 116 L 106 154 L 89 154 Z" fill="#b31c24" />
        <line x1="89" y1="147" x2="105" y2="147" stroke="#eeb42f" strokeWidth="2.4" />
        <path d="M 91 154 L 91 162 M 96 154 L 96 162 M 101 154 L 101 162 M 105 154 L 105 162" stroke="#b31c24" strokeWidth="2" strokeLinecap="round" />

        {/* Eyes */}
        <circle cx="68" cy="86" r="3.4" fill="#1c1917" />
        <circle cx="86" cy="86" r="3.4" fill="#1c1917" />
        {/* Carrot Nose */}
        <polygon points="75,92 75,100 54,96" fill="#ea580c" />
        {/* Coal smile dots */}
        <circle cx="65" cy="103" r="1.9" fill="#1c1917" />
        <circle cx="71" cy="106" r="1.9" fill="#1c1917" />
        <circle cx="77" cy="107" r="1.9" fill="#1c1917" />
        <circle cx="83" cy="106" r="1.9" fill="#1c1917" />
        <circle cx="89" cy="103" r="1.9" fill="#1c1917" />

        {/* Top Hat (slightly tilted) with red band & holly */}
        <g transform="rotate(6 77 66)">
          <rect x="44" y="62" width="66" height="9" rx="4.5" fill="#1c1917" />
          <rect x="54" y="28" width="46" height="36" rx="5" fill="#262321" />
          <rect x="54" y="54" width="46" height="8" fill="#c8232c" />
          {/* Tiny holly sprig on hat */}
          <path d="M 88 55 C 94 48, 102 49, 104 56 C 98 58, 92 58, 88 55 Z" fill="#2e8349" />
          <path d="M 86 52 C 88 44, 94 42, 98 48 C 93 52, 89 53, 86 52 Z" fill="#246e3c" />
          <circle cx="91" cy="56" r="3.2" fill="#dc2626" />
          <circle cx="96" cy="54" r="2.8" fill="#b91c1c" />
        </g>
      </svg>
    </div>
  );
}
