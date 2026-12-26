import { Clock } from "lucide-react";

export interface CountdownBadgeProps {
  seconds: number;
  label?: string;
  urgentAt?: number;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES = {
  sm: "px-2.5 py-1 text-xs gap-1.5",
  md: "px-3.5 py-1.5 text-sm gap-2",
  lg: "px-4 py-2 text-base gap-2",
};

export function CountdownBadge({
  seconds,
  label,
  urgentAt = 3,
  size = "md",
  className = "",
}: CountdownBadgeProps) {
  const isUrgent = seconds <= urgentAt;
  return (
    <span
      className={`inline-flex items-center rounded-full border font-extrabold tabular-nums transition-colors ${
        SIZE_CLASSES[size]
      } ${
        isUrgent
          ? "bg-rose-950/90 border-rose-400/75 text-rose-100"
          : "bg-pine-deep/90 border-gold/55 text-gold-light"
      } ${className}`}
    >
      <Clock className={size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4"} />
      {label && <span className="font-bold opacity-85">{label}</span>}
      <span>{seconds}s</span>
    </span>
  );
}
