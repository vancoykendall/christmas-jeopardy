import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Shield } from "lucide-react";
import { ChristmasQrCode } from "@/components/festive/ChristmasQrCode";
import { Modal } from "@/components/ui";
import type { DisplayThemeId } from "@/styles/themes";

interface HostAccessModalProps {
  open: boolean;
  onClose: () => void;
  hostUrl: string;
  snowEnabled?: boolean;
  theme?: DisplayThemeId;
}

export function HostAccessModal({
  open,
  onClose,
  hostUrl,
  snowEnabled = true,
  theme = "christmas",
}: HostAccessModalProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);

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

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-md"
      panelClassName="no-print select-text rounded-2xl border-gold/45 bg-pine-surface text-cream"
      headerClassName="bg-pine-deep border-white/10 py-3.5"
      bodyClassName="p-6"
      title={
        <span className="inline-flex items-center gap-2">
          <Shield className="h-5 w-5 text-gold" />
          Host Desk Access
        </span>
      }
    >
      <div className="flex flex-col items-center gap-4">
        <ChristmasQrCode
          url={hostUrl}
          target="host"
          snowEnabled={snowEnabled}
          theme={theme}
          className="w-52 sm:w-56"
        />

        <div className="flex w-full items-center gap-2 rounded-xl border border-gold/35 bg-stage-well p-1.5 pl-3.5 shadow-[0_6px_16px_rgba(0,0,0,0.4)]">
          <code className="min-w-0 flex-1 truncate font-mono text-sm font-bold text-gold-light select-all">
            {hostUrl}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold transition cursor-pointer ${
              copied
                ? "bg-[#166534] text-emerald-100"
                : "bg-gold text-gold-ink hover:bg-gold-hover"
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

        <ul className="w-full space-y-2 rounded-xl border border-white/10 bg-pine-deep/80 px-4 py-3.5 text-left text-xs leading-relaxed font-semibold text-sage">
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
            <span>
              Scan on a phone or tablet to control the board, judge answers, and view the private
              Answer Key — keep this screen away from players.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
            <span>
              Connect to the same home Wi-Fi as the TV; no account or login is required.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
            <span>
              Hand off to another host anytime by scanning here or sharing the link above.
            </span>
          </li>
        </ul>
      </div>
    </Modal>
  );
}
