import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Mic, MicOff, RotateCcw, Send } from "lucide-react";
import { useVoiceRecorder } from "@/features/ai-host/hooks/useVoiceRecorder";
import type { WarmMicController } from "@/features/ai-host/hooks/useWarmMic";
import type { LocalMicPermState } from "@/features/ai-host/hooks/useMicPermission";
import { hapticTap } from "@/utils/haptics";
import type { AiHostState } from "@/types";

interface CapturedClip {
  blob: Blob;
  filename: string;
}

interface VoiceAnswerCardProps {
  playerId: string;
  windowKey: string;
  windowEndsAtMs: number;
  windowSeconds: number;
  warmMic: WarmMicController;
  onPermissionChange: (state: LocalMicPermState) => void;
  sttModel?: string;
  aiState: AiHostState | null;
}

export function VoiceAnswerCard({
  playerId,
  windowKey,
  windowEndsAtMs,
  windowSeconds,
  warmMic,
  onPermissionChange,
  aiState,
}: VoiceAnswerCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [micUnavailable, setMicUnavailable] = useState(false);
  const [micNote, setMicNote] = useState("");
  const [textDraft, setTextDraft] = useState("");
  const [startingMic, setStartingMic] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [lastCapture, setLastCapture] = useState<CapturedClip | null>(null);
  const submittedKeyRef = useRef<string | null>(null);
  const activeWindowKeyRef = useRef<string>(windowKey);
  activeWindowKeyRef.current = windowKey;

  const uploadForm = useCallback(async (key: string, formData: FormData) => {
    if (submittedKeyRef.current === key) return;
    submittedKeyRef.current = key;
    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await fetch("/api/player/voice-answer", { method: "POST", body: formData });
      if (!res.ok) {
        let detail = "Could not submit answer";
        try {
          const payload = (await res.json()) as { detail?: unknown };
          if (typeof payload.detail === "string" && payload.detail) detail = payload.detail;
        } catch {}
        setSubmitError(detail);
        if (res.status !== 409 && submittedKeyRef.current === key) {
          submittedKeyRef.current = null;
        } else if (res.status === 409 && activeWindowKeyRef.current === key) {
          setSubmitted(true);
          setLastCapture(null);
        }
      } else if (activeWindowKeyRef.current === key) {
        setSubmitted(true);
        setLastCapture(null);
      }
    } catch {
      if (submittedKeyRef.current === key) submittedKeyRef.current = null;
      setSubmitError("Network error while sending answer");
    } finally {
      setSubmitting(false);
    }
  }, []);

  const uploadCapture = useCallback(
    (key: string, clip: CapturedClip) => {
      const fd = new FormData();
      fd.append("playerId", playerId);
      if (clip.blob.size > 0) {
        fd.append("audio", clip.blob, clip.filename);
      } else {
        fd.append("textAnswer", "");
      }
      void uploadForm(key, fd);
    },
    [playerId, uploadForm],
  );

  const recorder = useVoiceRecorder({
    baseFilename: "answer",
    warmMic,
    requireSecureContext: false,
    onPermissionChange,
    onStart: () => {
      setStartingMic(false);
      hapticTap(35);
    },
    onStopTap: () => {
      hapticTap(25);
    },
    onCapture: (blob, filename) => {
      const capturedKey = windowKey;
      if (
        activeWindowKeyRef.current !== capturedKey ||
        submittedKeyRef.current === capturedKey
      ) {
        return;
      }
      const clip: CapturedClip = { blob, filename };
      setLastCapture(clip);
      uploadCapture(capturedKey, clip);
    },
    onError: () => {
      setStartingMic(false);
      setMicUnavailable(true);
      setMicNote("Microphone unavailable on this connection — type your answer below!");
    },
  });

  useEffect(() => {
    setMicUnavailable(false);
    setMicNote("");
    setTextDraft("");
    setStartingMic(true);
    setSubmitError("");
    setSubmitting(false);
    setSubmitted(false);
    setLastCapture(null);
    setNowMs(Date.now());

    const countdownId = window.setInterval(() => setNowMs(Date.now()), 100);
    const remainingMs = Math.max(0, windowEndsAtMs - Date.now());
    void recorder
      .start({
        maxDurationMs: remainingMs,
      })
      .finally(() => {
        if (activeWindowKeyRef.current === windowKey) {
          setStartingMic(false);
        }
      });

    return () => {
      window.clearInterval(countdownId);
      recorder.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowKey, windowEndsAtMs]);

  const totalMs = Math.max(1000, windowSeconds * 1000);
  const remainingMs = Math.max(0, windowEndsAtMs - nowMs);
  const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
  const canFinishSpeaking = recorder.recording;
  const showRecoveryActions =
    !micUnavailable &&
    (Boolean(submitError) || (!recorder.recording && !submitting && !submitted && !startingMic));

  const handleDoneSpeaking = () => {
    if (submittedKeyRef.current === windowKey) return;
    recorder.stop();
  };

  const handleRetryUpload = () => {
    if (!lastCapture || submitting || submittedKeyRef.current === windowKey) return;
    hapticTap(25);
    uploadCapture(windowKey, lastCapture);
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submittedKeyRef.current === windowKey) return;
    const trimmed = textDraft.trim();
    if (!trimmed) return;
    hapticTap(25);
    const fd = new FormData();
    fd.append("playerId", playerId);
    fd.append("textAnswer", trimmed);
    void uploadForm(windowKey, fd);
  };

  return (
    <div className="flex w-full flex-col gap-4 rounded-3xl border-2 border-gold bg-pine-surface/95 p-6 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
      <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-gold/50 bg-surface-active px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-gold-light uppercase">
        {micUnavailable ? (
          <MicOff className="h-3.5 w-3.5" />
        ) : (
          <Mic className="h-3.5 w-3.5 animate-pulse" />
        )}
        <span>{micUnavailable ? "Type Your Answer" : "You're Live!"}</span>
      </div>

      <div className="flex flex-col items-center gap-2">
        {!micUnavailable && (
          <div className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-gold bg-surface-active text-gold-light shadow-[0_8px_20px_rgba(0,0,0,0.45)]">
            <Mic className="h-9 w-9 animate-pulse" strokeWidth={2.4} />
          </div>
        )}
        <h2 className="font-display text-3xl font-bold tracking-wide text-white uppercase">
          Speak Your Answer!
        </h2>
        <div className="font-mono text-4xl font-black text-gold-light tabular-nums">
          {(remainingMs / 1000).toFixed(1)}s
        </div>
      </div>

      {aiState?.error && (
        <p className="rounded-xl border border-amber-400/50 bg-amber-950/60 px-3.5 py-2 text-sm font-extrabold text-amber-200">
          {aiState.error}
        </p>
      )}

      <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/40">
        <div
          className="h-full bg-gold transition-[width] duration-100 ease-linear"
          style={{ width: `${pct}%` }}
        />
      </div>

      {!micUnavailable && recorder.recording && (
        <div
          aria-live="polite"
          className="flex min-h-[3.25rem] items-center justify-center rounded-2xl border border-gold/45 bg-black/35 px-4 py-3 text-center text-lg leading-snug font-bold text-[#fff8e7]"
        >
          <span className="text-sm font-semibold text-sage-muted">Listening…</span>
        </div>
      )}

      {micUnavailable ? (
        <form onSubmit={handleTextSubmit} className="flex flex-col gap-3 text-left">
          <p className="rounded-xl border border-amber-400/40 bg-amber-950/45 px-3 py-2 text-center text-xs font-bold text-amber-200">
            {micNote || "Microphone unavailable on this connection — type your answer below!"}
          </p>
          <input
            type="text"
            autoFocus
            maxLength={160}
            autoComplete="off"
            placeholder="Type your answer…"
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            className="w-full rounded-2xl border-2 border-control-border bg-pine-deep px-4 py-3.5 text-base font-bold text-white outline-none focus:border-gold"
          />
          <button
            type="submit"
            disabled={submitting || submitted || !textDraft.trim()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gold py-4 text-lg font-black text-gold-ink shadow-[0_6px_0_#8c5e08] transition active:translate-y-0.5 disabled:opacity-45 cursor-pointer"
          >
            {submitting ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
            <span>{submitting ? "Submitting…" : submitted ? "Submitted" : "Submit Answer"}</span>
          </button>
        </form>
      ) : showRecoveryActions ? (
        <div className="flex flex-col gap-2.5">
          {lastCapture && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleRetryUpload}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gold py-4 text-lg font-black text-gold-ink shadow-[0_6px_0_#8c5e08] transition hover:bg-gold-hover active:translate-y-0.5 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <RotateCcw className="h-5 w-5" />
              )}
              <span>{submitting ? "Uploading…" : "Retry Upload"}</span>
            </button>
          )}
          <button
            type="button"
            disabled={submitting}
            onClick={() => setMicUnavailable(true)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-control-border bg-pine-control py-3.5 text-sm font-extrabold text-sage-bright transition hover:bg-pine-light disabled:opacity-50 cursor-pointer"
          >
            <MicOff className="h-4 w-4" />
            <span>Type Answer Instead</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={submitting || submitted || !canFinishSpeaking}
          onClick={handleDoneSpeaking}
          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gold py-4 text-lg font-black text-gold-ink shadow-[0_6px_0_#8c5e08] transition hover:bg-gold-hover active:translate-y-0.5 disabled:opacity-50 cursor-pointer"
        >
          {submitting ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <CheckCircle2 className="h-5 w-5" />
          )}
          <span>
            {submitting
              ? "Uploading…"
              : submitted
                ? "Submitted"
                : canFinishSpeaking
                  ? "Done Speaking"
                  : "Starting Mic…"}
          </span>
        </button>
      )}

      {submitError && <p className="text-xs font-bold text-rose-300">{submitError}</p>}
    </div>
  );
}
