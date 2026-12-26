import type { ReactNode } from "react";
import { Minus, Plus } from "lucide-react";

export interface StepperControlProps {
  label: ReactNode;
  description?: ReactNode;
  valueDisplay: ReactNode;
  onDecrement: () => void;
  onIncrement: () => void;
  canDecrement?: boolean;
  canIncrement?: boolean;
  disabled?: boolean;
  className?: string;
}

export function StepperControl({
  label,
  description,
  valueDisplay,
  onDecrement,
  onIncrement,
  canDecrement = true,
  canIncrement = true,
  disabled = false,
  className = "",
}: StepperControlProps) {
  return (
    <div className={`flex items-center justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <div className="text-xs font-bold text-sage-bright leading-tight">{label}</div>
        {description && (
          <div className="text-[11px] text-sage-muted leading-snug mt-0.5">{description}</div>
        )}
      </div>
      <div className="inline-flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onDecrement}
          disabled={disabled || !canDecrement}
          aria-label="Decrease"
          className="w-7 h-7 rounded-lg bg-pine-control hover:bg-pine border border-pine-border flex items-center justify-center text-sage-bright disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="min-w-[3.4rem] text-center text-xs font-extrabold tabular-nums text-gold-light">
          {valueDisplay}
        </span>
        <button
          type="button"
          onClick={onIncrement}
          disabled={disabled || !canIncrement}
          aria-label="Increase"
          className="w-7 h-7 rounded-lg bg-pine-control hover:bg-pine border border-pine-border flex items-center justify-center text-sage-bright disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
