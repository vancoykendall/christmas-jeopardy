import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Mic, MicOff, Square } from "lucide-react";
import { Modal } from "@/components/ui";
import { useVoiceRecorder } from "@/features/ai-host/hooks/useVoiceRecorder";
import type { WarmMicController } from "@/features/ai-host/hooks/useWarmMic";
import type { LocalMicPermState } from "@/features/ai-host/hooks/useMicPermission";
import { hapticTap } from "@/utils/haptics";

interface TestSttApiResponse {
  ok: boolean;
  model: string;
  transcript?: string;
  intelligible?: boolean;
  latencyMs?: number;
  error?: string | null;
  detail?: string;
}

interface FinalTestResult {
  ok: boolean;
  model: string;
  transcript: string;
  intelligible: boolean;
  latencyMs: number;
  error: string | null;
  sizeBytes: number;
  mimeType: string;
}

interface MicTestModalProps {
  open: boolean;
  onClose: () => void;
  warmMic: WarmMicController;
  aiHostEnabled: boolean;
  sttModel: string;
  onPermissionChange: (state: LocalMicPermState) => void;
}

function formatDuration(ms: number): string {
  const totalTenths = Math.max(0, Math.floor(ms / 100));
  const secs = Math.floor(totalTenths / 10);
  const tenths = totalTenths % 10;
  return `${secs}.${tenths}s`;
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function MicTestModal({
  open,
  onClose,
  warmMic,
  aiHostEnabled,
  sttModel,
  onPermissionChange,
}: MicTestModalProps) {
  const [starting, setStarting] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [activeModel, setActiveModel] = useState(sttModel);
  const [micError, setMicError] = useState<string | null>(null);
  const [finalResult, setFinalResult] = useState<FinalTestResult | null>(null);

  const testGenRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const timerIdRef = useRef<number | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    setActiveModel(sttModel);
  }, [sttModel]);

  const stopTimer = useCallback(() => {
    if (timerIdRef.current !== null) {
      window.clearInterval(timerIdRef.current);
      timerIdRef.current = null;
    }
  }, []);

  const parseErrorDetail = async (res: Response): Promise<string> => {
    try {
      const payload = (await res.json()) as { detail?: unknown; error?: unknown };
      if (typeof payload.error === "string" && payload.error) return payload.error;
      if (typeof payload.detail === "string" && payload.detail) return payload.detail;
    } catch {}
    return `HTTP ${res.status} ${res.statusText || "Request failed"}`.trim();
  };

  const uploadFinalClip = useCallback(
    async (blob: Blob, filename: string, gen: number) => {
      const mimeType = blob.type || "audio/webm";
      if (blob.size === 0) {
        setFinalizing(false);
        setFinalResult({
          ok: false,
          model: activeModel,
          transcript: "",
          intelligible: false,
          latencyMs: 0,
          error: "Recorded audio clip was empty — check your microphone input.",
          sizeBytes: 0,
          mimeType,
        });
        return;
      }

      setFinalizing(true);
      const fd = new FormData();
      fd.append("audio", blob, filename);
      try {
        const res = await fetch("/api/player/test-stt", { method: "POST", body: fd });
        if (testGenRef.current !== gen || !openRef.current) return;
        if (!res.ok) {
          const detail = await parseErrorDetail(res);
          setFinalResult({
            ok: false,
            model: activeModel,
            transcript: "",
            intelligible: false,
            latencyMs: 0,
            error: detail,
            sizeBytes: blob.size,
            mimeType,
          });
          return;
        }
        const data = (await res.json()) as TestSttApiResponse;
        if (testGenRef.current !== gen || !openRef.current) return;
        if (data.model) setActiveModel(data.model);
        setFinalResult({
          ok: Boolean(data.ok),
          model: data.model || activeModel,
          transcript: (data.transcript ?? "").trim(),
          intelligible: Boolean(data.intelligible),
          latencyMs: typeof data.latencyMs === "number" ? data.latencyMs : 0,
          error: data.error ?? null,
          sizeBytes: blob.size,
          mimeType,
        });
      } catch (err) {
        if (testGenRef.current !== gen || !openRef.current) return;
        setFinalResult({
          ok: false,
          model: activeModel,
          transcript: "",
          intelligible: false,
          latencyMs: 0,
          error: err instanceof Error ? err.message : "Network error while transcribing clip",
          sizeBytes: blob.size,
          mimeType,
        });
      } finally {
        if (testGenRef.current === gen) {
          setFinalizing(false);
        }
      }
    },
    [activeModel],
  );

  const recorder = useVoiceRecorder({
    baseFilename: "mic-test",
    warmMic,
    requireSecureContext: false,
    onPermissionChange,
    onStart: () => {
      hapticTap(30);
      setStarting(false);
      startedAtRef.current = Date.now();
      setElapsedMs(0);
      stopTimer();
      timerIdRef.current = window.setInterval(() => {
        if (startedAtRef.current !== null) {
          setElapsedMs(Date.now() - startedAtRef.current);
        }
      }, 100);
    },
    onStopTap: () => {
      hapticTap(20);
      stopTimer();
    },
    onCapture: (blob, filename) => {
      stopTimer();
      const capturedGen = testGenRef.current;
      if (!openRef.current) return;
      void uploadFinalClip(blob, filename, capturedGen);
    },
    onError: (kind) => {
      setStarting(false);
      stopTimer();
      if (kind === "insecure") {
        setMicError("Microphone access requires HTTPS or localhost in this browser.");
      } else if (kind === "denied") {
        setMicError(
          "Microphone permission was denied. Allow mic access in your browser settings and try again.",
        );
      } else {
        setMicError("Could not access a microphone on this device.");
      }
    },
  });

  const { cancel: cancelRecorder } = recorder;

  const cancelActiveTest = useCallback(() => {
    testGenRef.current += 1;
    startedAtRef.current = null;
    stopTimer();
    cancelRecorder();
    setStarting(false);
    setFinalizing(false);
    if (!aiHostEnabled) {
      warmMic.releaseWarmMicStream();
    }
  }, [aiHostEnabled, cancelRecorder, stopTimer, warmMic]);

  useEffect(() => {
    if (!open) {
      cancelActiveTest();
    }
  }, [open, cancelActiveTest]);

  useEffect(() => {
    return () => {
      stopTimer();
      if (!aiHostEnabled) {
        warmMic.releaseWarmMicStream();
      }
    };
  }, [aiHostEnabled, stopTimer, warmMic]);

  const handleClose = () => {
    cancelActiveTest();
    onClose();
  };

  const handleStart = async () => {
    testGenRef.current += 1;
    setMicError(null);
    setFinalResult(null);
    setElapsedMs(0);
    setStarting(true);

    const ok = await recorder.start({
      canStart: () => openRef.current,
    });
    if (!ok && openRef.current) {
      setStarting(false);
    }
  };

  const handleStop = () => {
    if (!recorder.recording) return;
    recorder.stop();
  };

  const isBusy = starting || finalizing;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      maxWidthClass="max-w-md"
      zIndexClass="no-print z-50"
      panelClassName="rounded-2xl border-control-border bg-pine-surface text-cream"
      headerClassName="border-control-border/70 bg-pine-deep py-3.5"
      bodyClassName="space-y-4 px-4 py-4 sm:px-5"
      title={
        <span className="inline-flex items-center gap-2 text-lg sm:text-xl">
          <Mic className="h-5 w-5 shrink-0 text-gold" />
          <span>Test Mic &amp; STT</span>
        </span>
      }
      subtitle="Record a quick clip to verify your microphone and speech-to-text without affecting the game"
      footer={
        <button
          type="button"
          onClick={handleClose}
          className="w-full rounded-xl border border-control-border bg-pine-deep py-2.5 text-sm font-extrabold text-cream transition hover:bg-white/10 cursor-pointer"
        >
          Close
        </button>
      }
    >
      {/* Active STT Model Badge */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-control-border/80 bg-pine-deep/85 px-3 py-2">
        <span className="text-[11px] font-extrabold tracking-[0.12em] text-sage-muted uppercase">
          Active STT Model
        </span>
        <span className="truncate rounded-md border border-gold/40 bg-pine-surface px-2 py-0.5 font-mono text-[11px] font-bold text-gold-light">
          {activeModel}
        </span>
      </div>

      {/* Start / Stop Test Control */}
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-control-border/80 bg-pine-deep/60 px-4 py-4">
        <div className="flex items-center gap-2.5">
          {recorder.recording ? (
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-rose-400 animate-pulse" />
          ) : (
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-sage-muted/50" />
          )}
          <span className="font-mono text-2xl font-black text-white tabular-nums">
            {formatDuration(elapsedMs)}
          </span>
          <span className="text-xs font-bold text-sage-muted uppercase tracking-wider">
            {recorder.recording
              ? "Recording"
              : starting
                ? "Starting Mic…"
                : finalizing
                  ? "Transcribing…"
                  : "Ready"}
          </span>
        </div>

        {recorder.recording ? (
          <button
            type="button"
            onClick={handleStop}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rose-400/50 bg-rose-950/70 py-3 text-sm font-black text-rose-100 transition hover:bg-rose-900/75 cursor-pointer"
          >
            <Square className="h-4 w-4 fill-current" />
            <span>Stop Test</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleStart()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gold py-3 text-sm font-black text-gold-ink transition hover:bg-gold-hover active:translate-y-[1px] disabled:opacity-55 cursor-pointer"
          >
            {isBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
            <span>
              {starting
                ? "Opening Mic…"
                : finalizing
                  ? "Transcribing Clip…"
                  : finalResult
                    ? "Run Another Test"
                    : "Start Test"}
            </span>
          </button>
        )}

        <p className="text-center text-[11px] font-semibold text-sage-muted">
          Tap Start Test, speak a phrase, then tap Stop Test to send the clip once.
        </p>
      </div>

      {/* Microphone Error */}
      {micError && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-400/45 bg-rose-950/45 px-3 py-2.5 text-xs leading-snug font-semibold text-rose-100">
          <MicOff className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{micError}</span>
        </div>
      )}

      {/* Transcription Result */}
      {finalResult && (
        <div className="space-y-3 rounded-2xl border border-control-border bg-pine-deep/90 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-[0.12em] text-sage-muted uppercase">
              {finalResult.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
              )}
              <span>Transcription Result</span>
            </span>
            <span className="rounded-md border border-control-border bg-pine-surface px-2 py-0.5 font-mono text-[10px] font-bold text-sage-bright">
              {finalResult.model}
            </span>
          </div>

          {finalResult.ok ? (
            <div className="rounded-xl border border-control-border/80 bg-black/30 px-3 py-2.5 text-center text-base leading-snug font-bold text-white">
              {finalResult.intelligible && finalResult.transcript ? (
                <>“{finalResult.transcript}”</>
              ) : (
                <span className="text-sm font-semibold text-sage-muted italic">
                  No speech detected / unintelligible
                </span>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-rose-400/45 bg-rose-950/45 px-3 py-2.5 text-xs leading-snug font-semibold text-rose-100 break-words">
              {finalResult.error || "Transcription failed"}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-control-border/70 bg-pine-surface/65 px-2.5 py-2">
              <div className="text-[10px] font-extrabold tracking-[0.1em] text-sage-muted uppercase">
                Latency
              </div>
              <div className="font-mono text-sm font-black text-gold-light tabular-nums">
                {finalResult.latencyMs} ms
              </div>
            </div>
            <div className="rounded-xl border border-control-border/70 bg-pine-surface/65 px-2.5 py-2">
              <div className="text-[10px] font-extrabold tracking-[0.1em] text-sage-muted uppercase">
                Audio Info
              </div>
              <div className="truncate font-mono text-xs font-bold text-cream">
                {formatKb(finalResult.sizeBytes)} · {finalResult.mimeType}
              </div>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
