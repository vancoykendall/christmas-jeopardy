import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Shield, X } from "lucide-react";
import { ChristmasQrCode } from "./ChristmasQrCode";

interface HostAccessModalProps {
  open: boolean;
  onClose: () => void;
  hostUrl: string;
  snowEnabled?: boolean;
}

export function HostAccessModal({
  open,
  onClose,
  hostUrl,
  snowEnabled = true,
}: HostAccessModalProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setCopied(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(hostUrl);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = hostUrl;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    }
  }, [hostUrl]);

  if (!open) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm select-text"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="host-access-modal-title"
        className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#eeb42f]/45 bg-[#092417] text-[#f8f6ec] shadow-[0_20px_50px_rgba(0,0,0,0.65)]"
      >
        <div className="flex items-center justify-between border-b border-white/10 bg-[#071c12] px-5 py-3.5">
          <h2
            id="host-access-modal-title"
            className="inline-flex items-center gap-2 font-[var(--font-display)] text-xl font-bold text-[#f9d16b]"
          >
            <Shield className="h-5 w-5 text-[#eeb42f]" />
            Host Desk Access
          </h2>
          <button
            type="button"
            aria-label="Close Host Desk Access"
            onClick={onClose}
            className="rounded-full bg-white/10 p-1.5 text-[#f8f6ec] transition hover:bg-[#b32025]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-4 overflow-y-auto p-6">
          <ChristmasQrCode
            url={hostUrl}
            target="host"
            snowEnabled={snowEnabled}
            className="w-52 sm:w-56"
          />

          <div className="flex w-full items-center gap-2 rounded-xl border border-[#eeb42f]/35 bg-[#06180f] p-1.5 pl-3.5 shadow-[0_6px_16px_rgba(0,0,0,0.4)]">
            <code className="min-w-0 flex-1 truncate font-mono text-sm font-bold text-[#f9d16b] select-all">
              {hostUrl}
            </code>
            <button
              type="button"
              onClick={handleCopy}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                copied
                  ? "bg-[#166534] text-emerald-100"
                  : "bg-[#eeb42f] text-[#1f1300] hover:bg-[#f6c54f]"
              }`}
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Link
                </>
              )}
            </button>
          </div>

          <ul className="w-full space-y-2 rounded-xl border border-white/10 bg-[#071c12]/80 px-4 py-3.5 text-left text-xs leading-relaxed font-semibold text-[#c5d9cc]">
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
              <span>
                Scan on a phone or tablet to control the board, judge answers, and view the private
                Answer Key — keep this screen away from players.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
              <span>
                Connect to the same home Wi-Fi as the TV; no account or login is required.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
              <span>
                Hand off to another host anytime by scanning here or sharing the link above.
              </span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
