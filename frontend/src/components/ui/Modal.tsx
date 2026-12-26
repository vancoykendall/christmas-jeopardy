import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button, type ButtonVariant } from "./Button";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  showCloseButton?: boolean;
  panelClassName?: string;
  headerClassName?: string;
  bodyClassName?: string;
  footer?: ReactNode;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = "max-w-lg",
  zIndexClass = "z-50",
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = true,
  panelClassName = "",
  headerClassName = "",
  bodyClassName = "",
  footer,
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (closeOnEscape && e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, closeOnEscape, onClose]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-black/75 backdrop-blur-sm p-4`}
      role="dialog"
      aria-modal="true"
      onClick={closeOnBackdrop ? onClose : undefined}
    >
      <div
        className={`relative w-full ${maxWidthClass} max-h-[90vh] flex flex-col rounded-3xl bg-pine-surface border border-gold/40 text-white shadow-modal overflow-hidden ${panelClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || showCloseButton) && (
          <div
            className={`flex items-start justify-between gap-3 px-5 py-4 border-b border-pine-border/60 shrink-0 ${headerClassName}`}
          >
            <div className="min-w-0">
              {title && (
                <div className="font-display text-xl sm:text-2xl font-bold text-gold-light leading-tight">
                  {title}
                </div>
              )}
              {subtitle && (
                <div className="text-xs sm:text-sm text-sage-muted mt-0.5">{subtitle}</div>
              )}
            </div>
            {showCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="shrink-0 w-9 h-9 rounded-full bg-pine-control hover:bg-pine border border-pine-border/70 flex items-center justify-center text-sage hover:text-white transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
        <div className={`flex-1 overflow-y-auto ${bodyClassName}`}>{children}</div>
        {footer && (
          <div className="px-5 py-4 border-t border-pine-border/60 shrink-0">{footer}</div>
        )}
      </div>
    </div>
  );
}

export interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: ButtonVariant;
  busy?: boolean;
  children?: ReactNode;
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  confirmVariant = "crimson",
  busy = false,
  children,
}: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      maxWidthClass="max-w-md"
      bodyClassName="px-5 py-4"
      footer={
        <div className="flex items-center justify-end gap-2.5">
          <Button variant="surface" size="sm" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant={confirmVariant} size="sm" onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      {description && <p className="text-sm text-sage leading-relaxed">{description}</p>}
      {children}
    </Modal>
  );
}
