export function ClueIllustration({ src }: { src: string }) {
  if (src === "svg:starry-sky") {
    return (
      <svg viewBox="0 0 320 240" className="h-full w-full rounded-2xl">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#081a2b" />
            <stop offset="100%" stopColor="#143a52" />
          </linearGradient>
        </defs>
        <rect width="320" height="240" fill="url(#sky)" />
        <circle cx="160" cy="118" r="44" fill="#e8b85a" />
        <ellipse cx="160" cy="122" rx="92" ry="22" fill="none" stroke="#ffe49c" strokeWidth="8" opacity="0.85" />
        <circle cx="52" cy="48" r="2.5" fill="#fff" />
        <circle cx="268" cy="56" r="3" fill="#ffe49c" />
        <circle cx="90" cy="190" r="2" fill="#fff" />
        <circle cx="242" cy="186" r="2.5" fill="#fff" />
      </svg>
    );
  }
  if (src === "svg:gift-card") {
    return (
      <svg viewBox="0 0 320 240" className="h-full w-full rounded-2xl">
        <rect width="320" height="240" fill="#103622" />
        <rect x="92" y="88" width="136" height="104" rx="14" fill="#b32025" />
        <rect x="82" y="68" width="156" height="28" rx="8" fill="#cf2a30" />
        <rect x="148" y="68" width="24" height="124" fill="#eeb42f" />
        <rect x="92" y="128" width="136" height="22" fill="#eeb42f" />
        <circle cx="144" cy="58" r="16" fill="none" stroke="#f9d16b" strokeWidth="8" />
        <circle cx="176" cy="58" r="16" fill="none" stroke="#f9d16b" strokeWidth="8" />
      </svg>
    );
  }
  if (src === "svg:winter-window") {
    return (
      <svg viewBox="0 0 320 240" className="h-full w-full rounded-2xl">
        <rect width="320" height="240" fill="#153c56" />
        <path d="M0 175 Q90 150 180 175 T320 165 L320 240 L0 240 Z" fill="#f2f6f8" />
        <rect x="10" y="10" width="300" height="220" rx="12" fill="none" stroke="#7c3e26" strokeWidth="14" />
        <line x1="160" y1="10" x2="160" y2="230" stroke="#7c3e26" strokeWidth="10" />
        <line x1="10" y1="120" x2="310" y2="120" stroke="#7c3e26" strokeWidth="10" />
      </svg>
    );
  }
  const normalized = src.startsWith("http") || src.startsWith("/") || src.startsWith("data:") ? src : `/${src}`;
  return (
    <img
      src={normalized}
      alt="Clue visual"
      className="max-h-[42vh] w-full rounded-2xl object-contain shadow-2xl"
    />
  );
}
