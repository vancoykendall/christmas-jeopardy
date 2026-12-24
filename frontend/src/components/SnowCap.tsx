/**
 * Delicate organic snowdrift cap resting across the top edge of category headers
 * and hero cards when snowfall is enabled. Uses 4 subtle variations so adjacent
 * cards feel hand-crafted rather than identical stamps.
 */
const PATHS = [
  "M0,12 C18,2 44,0 74,7 C104,13 132,3 166,6 C198,9 224,2 256,8 C278,12 292,6 300,10 L300,0 L0,0 Z",
  "M0,9 C26,14 52,3 88,5 C122,7 148,14 184,7 C216,1 248,11 278,6 C290,4 296,8 300,11 L300,0 L0,0 Z",
  "M0,11 C22,4 58,13 92,8 C126,3 162,11 196,5 C228,0 264,12 288,7 C295,6 298,8 300,10 L300,0 L0,0 Z",
  "M0,8 C30,2 62,10 100,6 C138,2 172,13 210,8 C242,4 270,10 300,6 L300,0 L0,0 Z",
];

export function SnowCap({
  enabled,
  variant = 0,
  className = "",
}: {
  enabled: boolean;
  variant?: number;
  className?: string;
}) {
  if (!enabled) return null;
  const d = PATHS[Math.abs(variant) % PATHS.length];
  return (
    <svg
      viewBox="0 0 300 18"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`pointer-events-none absolute -top-[1px] left-0 right-0 h-3.5 w-full rounded-t-[inherit] drop-shadow-[0_2px_3px_rgba(0,0,0,0.22)] ${className}`}
    >
      <path d={d} fill="#f7fafc" fillOpacity="0.95" />
      <path d={d} fill="#dbeafe" fillOpacity="0.35" transform="translate(0, 1.5)" />
    </svg>
  );
}
