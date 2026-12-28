import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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

interface ListboxCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

export function ThemedSelect({
  value,
  options,
  onChange,
  ariaLabel,
  className = "",
}: ThemedSelectProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<ListboxCoords | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const findEnabledIndices = useCallback(
    () =>
      options.reduce<number[]>((acc, opt, idx) => {
        if (!opt.disabled) acc.push(idx);
        return acc;
      }, []),
    [options],
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setOpen(false);
      return;
    }
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < 220;
    const availableSpace = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(120, Math.min(240, availableSpace - 12));
    const width = rect.width;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setCoords({
      left,
      width,
      top: openUp ? undefined : rect.bottom + 4,
      bottom: openUp ? window.innerHeight - rect.top + 4 : undefined,
      maxHeight,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updatePosition();
    const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled);
    const enabled = findEnabledIndices();
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : (enabled[0] ?? -1));
  }, [open, options, value, updatePosition, findEnabledIndices]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (containerRef.current?.contains(target)) return;
      if (listboxRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onResize = () => updatePosition();
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && listboxRef.current?.contains(target)) return;
      updatePosition();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }

      const enabled = findEnabledIndices();
      if (enabled.length === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((prev) => {
          const pos = enabled.indexOf(prev);
          return enabled[(pos + 1) % enabled.length];
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((prev) => {
          const pos = enabled.indexOf(prev);
          if (pos <= 0) return enabled[enabled.length - 1];
          return enabled[pos - 1];
        });
      } else if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(enabled[0]);
      } else if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(enabled[enabled.length - 1]);
      } else if (e.key === "Enter" || e.key === " ") {
        if (activeIndex >= 0 && options[activeIndex] && !options[activeIndex].disabled) {
          e.preventDefault();
          e.stopPropagation();
          onChange(options[activeIndex].value);
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, activeIndex, options, onChange, updatePosition, findEnabledIndices]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const selected = options.find((o) => o.value === value) ?? options[0];

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (open) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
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

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={listboxRef}
            data-themed-select-portal="true"
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: "fixed",
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              top: coords.top !== undefined ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
              maxHeight: `${coords.maxHeight}px`,
            }}
            className="z-[90] overflow-y-auto rounded-xl border border-gold/35 bg-pine-card p-1 shadow-[0_12px_28px_rgba(0,0,0,0.55)]"
          >
            {options.map((opt, idx) => {
              const selectedOpt = opt.value === value;
              const isHighlighted = idx === activeIndex && !opt.disabled;
              return (
                <button
                  key={opt.value}
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={selectedOpt}
                  disabled={opt.disabled}
                  onMouseEnter={() => {
                    if (!opt.disabled) setActiveIndex(idx);
                  }}
                  onClick={() => {
                    if (opt.disabled) return;
                    onChange(opt.value);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                    opt.disabled
                      ? "cursor-not-allowed text-sage-muted opacity-45"
                      : selectedOpt
                        ? isHighlighted
                          ? "bg-gold/25 text-gold-light ring-1 ring-gold/45 cursor-pointer"
                          : "bg-gold/18 text-gold-light cursor-pointer"
                        : isHighlighted
                          ? "bg-pine-control/90 text-cream cursor-pointer"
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
                          selectedOpt ? "text-gold-light/80" : "text-sage-muted"
                        }`}
                      >
                        {opt.sublabel}
                      </span>
                    )}
                  </span>
                  {selectedOpt && <Check className="h-3.5 w-3.5 shrink-0 text-gold-light" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
