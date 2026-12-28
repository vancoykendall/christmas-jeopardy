import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface ThemedSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  disabled?: boolean;
  fontFamily?: string;
}

export interface ThemedSelectProps {
  value: string;
  options: ThemedSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function ThemedSelect({
  value,
  options,
  onChange,
  ariaLabel,
  className = "",
}: ThemedSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const selected = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border bg-pine-surface/90 px-2.5 py-1.5 text-left text-[11px] font-bold text-cream transition hover:border-gold/60 focus:border-gold focus:outline-none cursor-pointer ${
          open ? "border-gold/75" : "border-control-border"
        }`}
      >
        <span className="flex min-w-0 flex-col">
          <span
            className="truncate leading-tight"
            style={selected?.fontFamily ? { fontFamily: selected.fontFamily } : undefined}
          >
            {selected?.label ?? value}
          </span>
          {selected?.sublabel && (
            <span className="truncate text-[10px] leading-tight font-semibold text-sage-muted">
              {selected.sublabel}
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-sage-muted transition-transform duration-150 ${
            open ? "rotate-180 text-gold-light" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute right-0 left-0 z-[70] mt-1 max-h-60 overflow-y-auto rounded-xl border border-gold/35 bg-pine-card p-1 shadow-[0_12px_28px_rgba(0,0,0,0.55)]"
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                disabled={opt.disabled}
                onClick={() => {
                  if (opt.disabled) return;
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                  opt.disabled
                    ? "cursor-not-allowed text-sage-muted opacity-45"
                    : active
                      ? "bg-gold/18 text-gold-light cursor-pointer"
                      : "text-cream hover:bg-pine-control/80 cursor-pointer"
                }`}
              >
                <span className="flex min-w-0 flex-col">
                  <span
                    className="truncate text-[11px] leading-tight font-bold"
                    style={opt.fontFamily ? { fontFamily: opt.fontFamily } : undefined}
                  >
                    {opt.label}
                  </span>
                  {opt.sublabel && (
                    <span
                      className={`truncate text-[10px] leading-tight font-semibold ${
                        active ? "text-gold-light/80" : "text-sage-muted"
                      }`}
                    >
                      {opt.sublabel}
                    </span>
                  )}
                </span>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-gold-light" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
