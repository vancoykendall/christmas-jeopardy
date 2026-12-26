import type { ReactNode } from "react";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  title?: string;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  size?: "xs" | "sm" | "md";
  fullWidth?: boolean;
  className?: string;
}

const SIZE_CLASSES = {
  xs: "px-2.5 py-1 text-[11px]",
  sm: "px-3 py-1.5 text-xs",
  md: "px-3.5 py-2 text-xs sm:text-sm",
};

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  size = "sm",
  fullWidth = false,
  className = "",
}: SegmentedControlProps<T>) {
  return (
    <div
      className={`inline-flex items-center gap-1 p-1 rounded-xl bg-pine-deep/85 border border-pine-border/75 ${
        fullWidth ? "w-full" : ""
      } ${className}`}
      role="tablist"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-bold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              fullWidth ? "flex-1" : ""
            } ${SIZE_CLASSES[size]} ${
              active
                ? "bg-gold text-gold-ink shadow-sm"
                : "text-sage-muted hover:text-white hover:bg-white/5"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
