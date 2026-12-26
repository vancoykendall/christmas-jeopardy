import type { HTMLAttributes, ReactNode } from "react";

export type CardVariant = "surface" | "elevated" | "inset" | "gold" | "hero";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<CardVariant, string> = {
  surface: "bg-pine-card/90 border-[1.5px] border-pine-border/80 rounded-2xl shadow-card",
  elevated: "bg-pine-surface/95 border-[1.5px] border-pine-border rounded-3xl shadow-elevated",
  inset: "bg-pine-deep/75 border-[1.5px] border-pine-border/65 rounded-xl",
  gold: "bg-pine-card/95 border-2 border-gold/60 rounded-2xl shadow-card",
  hero: "bg-gradient-to-b from-pine/95 to-pine-deep/95 border-2 border-gold/65 rounded-3xl shadow-elevated",
};

export function Card({
  variant = "surface",
  className = "",
  children,
  ...rest
}: CardProps) {
  return (
    <div className={`${VARIANT_CLASSES[variant]} ${className}`} {...rest}>
      {children}
    </div>
  );
}
