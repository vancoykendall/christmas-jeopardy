import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Mic, MicOff, Send } from "lucide-react";
import {
  useBrowserSpeech,
  useLiveAudioChunkSync,
  useLiveTranscriptSync,
} from "@/features/ai-host/hooks/useBrowserSpeech";
import { useVoiceRecorder } from "@/features/ai-host/hooks/useVoiceRecorder";
import type { WarmMicController } from "@/features/ai-host/hooks/useWarmMic";
import type { LocalMicPermState } from "@/features/ai-host/hooks/useMicPermission";
import { hapticTap } from "@/utils/haptics";
import type { AiHostState } from "@/types";

interface VoiceAnswerCardProps {
  playerId: string;
  windowKey: string;
  windowEndsAtMs: number;
  windowSeconds: number;
  warmMic: WarmMicController;
  onPermissionChange: (state: LocalMicPermState) => void;
  sttModel: string;
  aiState: AiHostState | null;
}

export function VoiceAnswerCard({
  playerId,
  windowKey,
  windowEndsAtMs,
  windowSeconds,
  warmMic,
  onPermissionChange,
  sttModel,
  aiState,
}: VoiceAnswerCardProps) {
  const browserSttEnabled = sttModel === "browser:web-speech";
  const mlxSttEnabled = sttModel === "local:mlx-whisper";
  const liveCaptionsEnabled = browserSttEnabled || mlxSttEnabled;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [micUnavailable, setMicUnavailable] = useState(false);
  const [micNote, setMicNote] = useState("");
  const [textDraft, setTextDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const submittedKeyRef = useRef<string | null>(null);
  const activeWindowKeyRef = useRef<string>(windowKey);
  const pendingSpeechStopRef = useRef<Promise<string> | null>(null);
  const speechStartedKeyRef = useRef<string | null>(null);
  const liveTranscriptRef = useRef("");
  const fallbackSubmitTimerRef = useRef<number | null>(null);
  const submitFromBrowserSpeechRef = useRef<(capturedKey: string) => Promise<void>>(
    async () => {},
  );
  activeWindowKeyRef.current = windowKey;

  const speech = useBrowserSpeech({ enabled: browserSttEnabled });
  liveTranscriptRef.current = speech.liveTranscript;
  const sendLiveChunkRef = useRef<(blob: Blob, filename: string) => void>(() => {});

  const clearFallbackSubmitTimer = useCallback(() => {
    if (fallbackSubmitTimerRef.current !== null) {
      window.clearTimeout(fallbackSubmitTimerRef.current);
      fallbackSubmitTimerRef.current = null;
    }
  }, []);

  const uploadForm = useCallback(async (key: string, formData: FormData) => {
    if (submittedKeyRef.current === key) return;
    submittedKeyRef.current = key;
    clearFallbackSubmitTimer();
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
        }
      }
    } catch {
      if (submittedKeyRef.current === key) submittedKeyRef.current = null;
      setSubmitError("Network error while sending answer");
    } finally {
      setSubmitting(false);
    }
  }, [clearFallbackSubmitTimer]);

  const submitFromBrowserSpeech = useCallback(
    async (capturedKey: string) => {
      if (
        activeWindowKeyRef.current !== capturedKey ||
        submittedKeyRef.current === capturedKey
      ) {
        return;
      }
      clearFallbackSubmitTimer();
      let transcript = "";
      if (pendingSpeechStopRef.current) {
        transcript = (await pendingSpeechStopRef.current).trim();
        pendingSpeechStopRef.current = null;
      } else {
        const stopPromise = speech.stop();
        pendingSpeechStopRef.current = stopPromise;
        transcript = (await stopPromise).trim();
        pendingSpeechStopRef.current = null;
      }
      if (!transcript) {
        transcript = liveTranscriptRef.current.trim();
      }
      if (
        activeWindowKeyRef.current !== capturedKey ||
        submittedKeyRef.current === capturedKey
      ) {
        return;
      }
      const fd = new FormData();
      fd.append("playerId", playerId);
      fd.append("textAnswer", transcript);
      void uploadForm(capturedKey, fd);
    },
    [clearFallbackSubmitTimer, playerId, speech, uploadForm],
  );
  submitFromBrowserSpeechRef.current = submitFromBrowserSpeech;

  const recorder = useVoiceRecorder({
    baseFilename: "answer",
    warmMic,
    requireSecureContext: false,
    onPermissionChange,
    onStart: () => {
      hapticTap(35);
      if (browserSttEnabled && speechStartedKeyRef.current !== windowKey) {
        pendingSpeechStopRef.current = null;
        if (speech.start()) {
          speechStartedKeyRef.current = windowKey;
        }
      }
    },
    onStopTap: () => {
      hapticTap(25);
      if (browserSttEnabled && !pendingSpeechStopRef.current) {
        pendingSpeechStopRef.current = speech.stop();
      }
    },
    onChunkUpdate: (blob, filename) => {
      if (mlxSttEnabled) {
        sendLiveChunkRef.current(blob, filename);
      }
    },
    onCapture: (blob, filename) => {
      const capturedKey = windowKey;
      clearFallbackSubmitTimer();
      const finalize = async () => {
        if (submittedKeyRef.current === capturedKey) return;
        let transcript = "";
        if (browserSttEnabled) {
          const stopPromise = pendingSpeechStopRef.current ?? speech.stop();
          pendingSpeechStopRef.current = null;
          transcript = (await stopPromise).trim();
          if (!transcript) {
            transcript = liveTranscriptRef.current.trim();
          }
        }
        if (
          activeWindowKeyRef.current !== capturedKey ||
          submittedKeyRef.current === capturedKey
        ) {
          return;
        }
        const fd = new FormData();
        fd.append("playerId", playerId);
        if (transcript) {
          fd.append("textAnswer", transcript);
        } else if (blob.size > 0) {
          fd.append("audio", blob, filename);
        } else {
          fd.append("textAnswer", "");
        }
        void uploadForm(capturedKey, fd);
      };
      void finalize();
    },
    onError: (kind) => {
      if (
        kind === "unavailable" &&
        browserSttEnabled &&
        speech.supported &&
        speechStartedKeyRef.current === windowKey
      ) {
        return;
      }
      clearFallbackSubmitTimer();
      pendingSpeechStopRef.current = null;
      speechStartedKeyRef.current = null;
      speech.cancel();
      setMicUnavailable(true);
      setMicNote("Microphone unavailable on this connection — type your answer below!");
    },
  });

  useLiveTranscriptSync({
    active: (recorder.recording || speech.listening) && !micUnavailable,
    sttModel,
    playerId,
    liveTranscript: speech.liveTranscript,
  });

  const sendLiveChunk = useLiveAudioChunkSync({
    active: recorder.recording && !micUnavailable,
    sttModel,
    playerId,
  });
  sendLiveChunkRef.current = sendLiveChunk;

  useEffect(() => {
    setMicUnavailable(false);
    setMicNote("");
    setTextDraft("");
    setSubmitError("");
    setSubmitting(false);
    setNowMs(Date.now());
    pendingSpeechStopRef.current = null;
    speechStartedKeyRef.current = null;
    clearFallbackSubmitTimer();

    if (browserSttEnabled && speech.supported) {
      if (speech.start()) {
        speechStartedKeyRef.current = windowKey;
      }
    }

    const countdownId = window.setInterval(() => setNowMs(Date.now()), 100);
    const remainingMs = Math.max(0, windowEndsAtMs - Date.now());
    void recorder.start({
      maxDurationMs: remainingMs,
      timesliceMs: mlxSttEnabled ? 850 : undefined,
    });

    const expiryFallbackId = browserSttEnabled
      ? window.setTimeout(() => {
          if (
            activeWindowKeyRef.current === windowKey &&
            submittedKeyRef.current !== windowKey
          ) {
            void submitFromBrowserSpeechRef.current(windowKey);
          }
        }, remainingMs + 250)
      : null;

    return () => {
      window.clearInterval(countdownId);
      if (expiryFallbackId !== null) {
        window.clearTimeout(expiryFallbackId);
      }
      clearFallbackSubmitTimer();
      pendingSpeechStopRef.current = null;
      speechStartedKeyRef.current = null;
      speech.cancel();
      recorder.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowKey, windowEndsAtMs]);

  const totalMs = Math.max(1000, windowSeconds * 1000);
  const remainingMs = Math.max(0, windowEndsAtMs - nowMs);
  const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
  const canFinishSpeaking =
    recorder.recording || speech.listening || Boolean(speech.liveTranscript.trim());
  const liveCaptionText = browserSttEnabled
    ? speech.liveTranscript
    : mlxSttEnabled
      ? (aiState?.transcript ?? "")
      : "";

  const handleDoneSpeaking = () => {
    if (submittedKeyRef.current === windowKey) return;
    if (browserSttEnabled && speech.supported) {
      hapticTap(25);
      if (!pendingSpeechStopRef.current) {
        pendingSpeechStopRef.current = speech.stop();
      }
      const wasRecording = recorder.recording;
      recorder.stop();
      if (!wasRecording) {
        void submitFromBrowserSpeech(windowKey);
        return;
      }
      clearFallbackSubmitTimer();
      const capturedKey = windowKey;
      fallbackSubmitTimerRef.current = window.setTimeout(() => {
        fallbackSubmitTimerRef.current = null;
        if (
          activeWindowKeyRef.current === capturedKey &&
          submittedKeyRef.current !== capturedKey
        ) {
          void submitFromBrowserSpeechRef.current(capturedKey);
        }
      }, 250);
      return;
    }
    recorder.stop();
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
      <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-gold/50 bg-[#12452b] px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-gold-light uppercase">
        {micUnavailable ? (
          <MicOff className="h-3.5 w-3.5" />
        ) : (
          <Mic className="h-3.5 w-3.5 animate-pulse" />
        )}
        <span>{micUnavailable ? "Type Your Answer" : "You're Live!"}</span>
      </div>

      <div className="flex flex-col items-center gap-2">
        {!micUnavailable && (
          <div className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-gold bg-[#166534] text-gold-light shadow-[0_8px_20px_rgba(0,0,0,0.45)]">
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

      {!micUnavailable &&
        liveCaptionsEnabled &&
        (recorder.recording || speech.listening || Boolean(liveCaptionText)) && (
        <div
          aria-live="polite"
          className="flex min-h-[3.25rem] items-center justify-center rounded-2xl border border-gold/45 bg-black/35 px-4 py-3 text-center text-lg leading-snug font-bold text-[#fff8e7]"
        >
          {liveCaptionText ? (
            <>“{liveCaptionText}”</>
          ) : (
            <span className="text-sm font-semibold text-sage-muted">
              {browserSttEnabled ? (speech.supported ? "Listening…" : "Recording audio…") : "Listening…"}
            </span>
          )}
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
            className="w-full rounded-2xl border-2 border-[#255a41] bg-pine-deep px-4 py-3.5 text-base font-bold text-white outline-none focus:border-gold"
          />
          <button
            type="submit"
            disabled={submitting || !textDraft.trim()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gold py-4 text-lg font-black text-gold-ink shadow-[0_6px_0_#8c5e08] transition active:translate-y-0.5 disabled:opacity-45 cursor-pointer"
          >
            {submitting ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
            <span>{submitting ? "Submitting…" : "Submit Answer"}</span>
          </button>
        </form>
      ) : (
        <button
          type="button"
          disabled={submitting || !canFinishSpeaking}
          onClick={handleDoneSpeaking}
          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gold py-4 text-lg font-black text-gold-ink shadow-[0_6px_0_#8c5e08] transition hover:bg-gold-hover active:translate-y-0.5 disabled:opacity-50 cursor-pointer"
        >
          {submitting ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <CheckCircle2 className="h-5 w-5" />
          )}
          <span>
            {submitting ? "Uploading…" : canFinishSpeaking ? "Done Speaking" : "Starting Mic…"}
          </span>
        </button>
      )}

      {submitError && <p className="text-xs font-bold text-rose-300">{submitError}</p>}
    </div>
  );
}
