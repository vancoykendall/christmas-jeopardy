import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Bot, Check, Copy, FolderOpen, QrCode, Smartphone, X } from "lucide-react";
import { VoiceReadinessControl } from "@/features/ai-host/components/VoiceReadinessControl";
import { api, apiErrorMessage } from "@/utils/api";
import type { GameSnapshot } from "@/types";

interface HostSetupStageProps {
  snapshot: GameSnapshot;
  onOpenHostModal: () => void;
  onOpenLibrary: () => void;
  onPrepareVoice: (deckId: string) => void;
  onToggleAiHost: () => void;
  flashToast: (msg: string) => void;
}

export function HostSetupStage({
  snapshot,
  onOpenHostModal,
  onOpenLibrary,
  onPrepareVoice,
  onToggleAiHost,
  flashToast,
}: HostSetupStageProps) {
  const { game, players, network, activeDeckVoice, aiHostEnabled, aiGeminiKeyConfigured } = snapshot;
  const aiToggleDisabled = !aiHostEnabled && !aiGeminiKeyConfigured;
  const onlineCount = players.filter((p) => p.online).length;
  const hasOffline = onlineCount < players.length;
  const [copiedUrl, setCopiedUrl] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyBuzzerUrl = useCallback(async () => {
    const text = network.buzzerUrl;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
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
      setCopiedUrl(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedUrl(false);
        copyTimerRef.current = null;
      }, 1800);
    }
  }, [network.buzzerUrl]);

  return (
    <div className="flex min-h-full items-center justify-center">
      <div className="flex w-full max-w-2xl flex-col gap-4 rounded-2xl border border-gold/40 bg-pine-dark p-6 shadow-card sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl font-bold text-white sm:text-3xl">Game Setup</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenHostModal}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-pine-deep/60 px-3 py-1 text-xs font-bold text-sage-muted/80 transition hover:border-gold/45 hover:bg-pine-control hover:text-gold-light cursor-pointer"
            >
              <QrCode className="h-3.5 w-3.5" />
              <span>Host Link</span>
            </button>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-black ${
                hasOffline
                  ? "border-amber-400/45 bg-amber-950/60 text-amber-200"
                  : "border-emerald-400/45 bg-emerald-950/60 text-emerald-200"
              }`}
            >
              {hasOffline ? `${onlineCount}/${players.length} Online` : `${players.length} Connected`}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-black/30 px-3.5 py-2">
          <Smartphone className="h-4 w-4 shrink-0 text-gold" />
          <span className="shrink-0 whitespace-nowrap text-xs font-bold text-sage-muted">
            Phones connect at:
          </span>
          <code
            title={network.buzzerUrl}
            className="min-w-0 flex-1 truncate font-mono text-xs font-bold text-gold-light sm:text-sm"
          >
            {network.buzzerUrl}
          </code>
          <button
            type="button"
            onClick={handleCopyBuzzerUrl}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
              copiedUrl
                ? "border-emerald-400/45 bg-emerald-950/60 text-emerald-200"
                : "border-white/10 bg-pine-control text-cream hover:border-gold/45 hover:text-gold-light"
            }`}
          >
            {copiedUrl ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>

        <div className="flex min-h-[84px] flex-wrap content-start gap-2 rounded-xl border border-white/10 bg-pine-deep/75 p-4">
          {players.length === 0 ? (
            <span className="text-sm font-semibold text-sage-muted italic">
              Waiting for phones to join…
            </span>
          ) : (
            players.map((p) => (
              <span
                key={p.id}
                className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-extrabold shadow-[0_2px_6px_rgba(0,0,0,0.3)] ${
                  p.online
                    ? "border-gold/45 bg-pine-dark text-white"
                    : "border-amber-400/35 bg-pine-card text-sage/85"
                }`}
              >
                <span
                  title={p.online ? "Connected" : "Offline"}
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    p.online ? "bg-emerald-400" : "bg-amber-400/75"
                  }`}
                />
                <span>{p.avatar}</span>
                <span>{p.name}</span>
                {!p.online && (
                  <span className="rounded-full border border-amber-400/35 bg-amber-950/60 px-2 py-0.5 text-[10px] font-black tracking-wide text-amber-200 uppercase">
                    Offline
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${p.name}`}
                  onClick={() =>
                    api.DELETE("/api/host/players/{player_id}", {
                      params: { path: { player_id: p.id } },
                    })
                  }
                  className="text-white/40 transition hover:text-rose-400 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))
          )}
        </div>

        <VoiceReadinessControl
          status={activeDeckVoice}
          deckId={snapshot.gameId}
          variant="card"
          onPrepare={onPrepareVoice}
          leading={
            <button
              type="button"
              onClick={onOpenLibrary}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-pine-control px-3.5 py-2 text-sm font-bold text-cream shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition hover:bg-pine cursor-pointer"
            >
              <FolderOpen className="h-4 w-4 text-gold" />
              <span>Deck: {game?.subtitle || game?.title}</span>
            </button>
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-pine-deep/75 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gold/30 bg-pine-control">
              <Bot className="h-4 w-4 text-gold" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black tracking-wide text-sage-bright uppercase">
                  AI Host
                </span>
                {!aiGeminiKeyConfigured && (
                  <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-black text-amber-200">
                    Needs GEMINI_API_KEY
                  </span>
                )}
              </div>
              <p className="text-xs font-semibold text-sage-muted">
                AI judging &amp; voice/touchpad card selection
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-pressed={Boolean(aiHostEnabled)}
            disabled={aiToggleDisabled}
            title={
              aiToggleDisabled
                ? "Set GEMINI_API_KEY in .env to enable AI Host Mode"
                : undefined
            }
            onClick={onToggleAiHost}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-black transition disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer ${
              aiHostEnabled
                ? "border-gold bg-gold text-gold-ink hover:bg-gold-hover"
                : "border-white/15 bg-pine-control text-sage-bright hover:border-gold/50 hover:text-white"
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            AI Host: {aiHostEnabled ? "ON" : "OFF"}
          </button>
        </div>

        <div className="flex items-center justify-end">
          <button
            type="button"
            disabled={Boolean(activeDeckVoice?.preparing)}
            title={
              activeDeckVoice?.preparing
                ? "Wait for voice preparation to finish before starting"
                : undefined
            }
            onClick={async () => {
              const { error } = await api.POST("/api/host/view", {
                body: { view: "round", roundIdx: 0 },
              });
              if (error) {
                flashToast(apiErrorMessage(error, "Could not start game"));
              }
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-gold px-6 py-3 text-base font-black text-gold-ink shadow-[0_3px_12px_rgba(0,0,0,0.32)] transition hover:bg-gold-hover active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            Start Game
            <ArrowRight className="h-5 w-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
