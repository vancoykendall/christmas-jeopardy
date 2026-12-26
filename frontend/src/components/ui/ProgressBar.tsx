export type ProgressTone = "gold" | "emerald" | "crimson" | "sky";

export interface ProgressBarProps {
  percent: number;
  tone?: ProgressTone;
  heightClass?: string;
  trackClassName?: string;
  className?: string;
}

const FILL_CLASSES: Record<ProgressTone, string> = {
  gold: "bg-gradient-to-r from-gold-dark via-gold to-gold-light",
  emerald: "bg-gradient-to-r from-emerald-600 to-emerald-400",
  crimson: "bg-gradient-to-r from-crimson-dark via-crimson to-crimson-light",
  sky: "bg-gradient-to-r from-sky-600 to-sky-400",
};

export function ProgressBar({
  percent,
  tone = "gold",
  heightClass = "h-2",
  trackClassName = "bg-pine-deep/90 border border-pine-border/60",
  className = "",
}: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  return (
    <div
      className={`w-full rounded-full overflow-hidden ${heightClass} ${trackClassName} ${className}`}
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={`h-full rounded-full transition-[width] duration-200 ease-out ${FILL_CLASSES[tone]}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
