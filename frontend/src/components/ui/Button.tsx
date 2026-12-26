import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant =
  | "gold"
  | "gold3d"
  | "crimson"
  | "emerald"
  | "surface"
  | "ghost"
  | "danger";

export type ButtonSize = "xs" | "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  gold: "bg-gold text-gold-ink hover:bg-gold-hover font-extrabold shadow-sm",
  gold3d:
    "bg-gradient-to-b from-gold-light via-gold to-gold-dark text-gold-ink font-black border-b-4 border-[#8c5e08] hover:brightness-105 active:border-b-0 active:translate-y-0.5 shadow-card",
  crimson:
    "bg-gradient-to-b from-[#d82634] to-[#a71923] text-white font-bold shadow-lg hover:brightness-105 active:translate-y-0.5",
  emerald:
    "bg-emerald-700 hover:bg-emerald-600 text-white font-bold border border-emerald-400/35 shadow-sm",
  surface:
    "bg-pine-control hover:bg-pine text-sage-bright font-bold border border-pine-border",
  ghost:
    "bg-transparent hover:bg-white/10 text-sage hover:text-white font-semibold",
  danger:
    "bg-rose-950/75 hover:bg-rose-900/80 text-rose-200 font-bold border border-rose-500/40",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: "px-2.5 py-1 text-xs rounded-lg gap-1",
  sm: "px-3 py-1.5 text-xs sm:text-sm rounded-xl gap-1.5",
  md: "px-4 py-2 text-sm rounded-xl gap-2",
  lg: "px-5 py-3 text-base rounded-2xl gap-2",
};

export function Button({
  variant = "surface",
  size = "md",
  fullWidth = false,
  className = "",
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${fullWidth ? "w-full" : ""} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
