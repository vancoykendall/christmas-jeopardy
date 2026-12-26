import type { HTMLAttributes, ReactNode } from "react";

export type BadgeTone =
  | "gold"
  | "emerald"
  | "amber"
  | "rose"
  | "crimson"
  | "sky"
  | "neutral";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  children: ReactNode;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  gold: "bg-gold/15 border-gold/45 text-gold-light",
  emerald: "bg-emerald-950/75 border-emerald-400/40 text-emerald-200",
  amber: "bg-amber-950/75 border-amber-400/45 text-amber-200",
  rose: "bg-rose-950/75 border-rose-400/45 text-rose-200",
  crimson: "bg-crimson/90 border-rose-400/45 text-white",
  sky: "bg-sky-950/75 border-sky-400/45 text-sky-200",
  neutral: "bg-pine-deep/80 border-pine-border/75 text-sage",
};

export function Badge({
  tone = "neutral",
  className = "",
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-bold tracking-wide ${TONE_CLASSES[tone]} ${className}`}
      {...rest}
    >
      {children}
    </span>
  );
}
