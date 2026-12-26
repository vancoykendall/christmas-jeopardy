import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  headerActions?: ReactNode;
  widthClass?: string;
  zIndexClass?: string;
  panelClassName?: string;
  bodyClassName?: string;
  children: ReactNode;
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  headerActions,
  widthClass = "max-w-2xl",
  zIndexClass = "z-50",
  panelClassName = "",
  bodyClassName = "",
  children,
}: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex justify-end bg-black/70 backdrop-blur-xs`}
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className={`relative w-full ${widthClass} h-full flex flex-col bg-pine-surface border-l border-gold/35 text-white shadow-modal ${panelClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="no-print flex items-center justify-between gap-3 px-5 py-4 border-b border-pine-border/70 shrink-0">
          <div className="min-w-0">
            {title && (
              <div className="font-display text-xl font-bold text-gold-light truncate">
                {title}
              </div>
            )}
            {subtitle && (
              <div className="text-xs text-sage-muted truncate mt-0.5">{subtitle}</div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="w-9 h-9 rounded-full bg-pine-control hover:bg-pine border border-pine-border/70 flex items-center justify-center text-sage hover:text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className={`flex-1 overflow-y-auto ${bodyClassName}`}>{children}</div>
      </div>
    </div>
  );
}
