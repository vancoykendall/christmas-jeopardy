import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Send, Sparkles, Square } from "lucide-react";
import { useBrowserSpeech } from "@/features/ai-host/hooks/useBrowserSpeech";
import { useVoiceRecorder } from "@/features/ai-host/hooks/useVoiceRecorder";
import type { WarmMicController } from "@/features/ai-host/hooks/useWarmMic";
import type { LocalMicPermState } from "@/features/ai-host/hooks/useMicPermission";
import { hapticTap } from "@/utils/haptics";
import type { AiHostState, VoicePickResponse } from "@/types";

interface VoicePickCardProps {
  playerId: string;
  warmMic: WarmMicController;
  micPermState: LocalMicPermState;
  onPermissionChange: (state: LocalMicPermState) => void;
  sttModel: string;
  aiState: AiHostState | null;
}

export function VoicePickCard({
  playerId,
  warmMic,
  micPermState,
  onPermissionChange,
  sttModel,
  aiState,
}: VoicePickCardProps) {
  const browserSttEnabled = sttModel === "browser:web-speech";
  const [submitting, setSubmitting] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [feedback, setFeedback] = useState<VoicePickResponse | null>(null);
  const [micError, setMicError] = useState("");
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSpeechStopRef = useRef<Promise<string> | null>(null);
  const attemptIdRef = useRef(0);
  const submittedAttemptRef = useRef<number | null>(null);
  const speechStartedAttemptRef = useRef<number | null>(null);
  const liveTranscriptRef = useRef("");
  const fallbackSubmitTimerRef = useRef<number | null>(null);
  const expiryFallbackTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const speech = useBrowserSpeech({ enabled: browserSttEnabled });
  liveTranscriptRef.current = speech.liveTranscript;

  const clearFallbackSubmitTimer = useCallback(() => {
    if (fallbackSubmitTimerRef.current !== null) {
      window.clearTimeout(fallbackSubmitTimerRef.current);
      fallbackSubmitTimerRef.current = null;
    }
  }, []);

  const clearExpiryFallbackTimer = useCallback(() => {
    if (expiryFallbackTimerRef.current !== null) {
      window.clearTimeout(expiryFallbackTimerRef.current);
      expiryFallbackTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearFallbackSubmitTimer();
      clearExpiryFallbackTimer();
    };
  }, [clearExpiryFallbackTimer, clearFallbackSubmitTimer]);

  const submitVoicePick = useCallback(async (formData: FormData) => {
    setSubmitting(true);
    setFeedback(null);
    setMicError("");
    try {
      const res = await fetch("/api/player/voice-pick", { method: "POST", body: formData });
      if (!res.ok) {
        let detail = "Could not submit card pick";
        try {
          const payload = (await res.json()) as { detail?: unknown };
          if (typeof payload.detail === "string" && payload.detail) detail = payload.detail;
        } catch {}
        setFeedback({ ok: false, status: "error", transcript: "", reason: detail });
        return;
      }
      const data = (await res.json()) as VoicePickResponse;
      if (data.ok) {
        setTextDraft("");
        setFeedback(null);
      } else {
        setFeedback(data);
      }
    } catch {
      setFeedback({
        ok: false,
        status: "error",
        transcript: "",
        reason: "Network error while sending your pick.",
      });
    } finally {
      setSubmitting(false);
    }
  }, []);

  const submitFromBrowserSpeech = useCallback(
    async (capturedAttempt: number) => {
      if (
        !mountedRef.current ||
        attemptIdRef.current !== capturedAttempt ||
        submittedAttemptRef.current === capturedAttempt
      ) {
        return;
      }
      clearFallbackSubmitTimer();
      clearExpiryFallbackTimer();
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
        !mountedRef.current ||
        attemptIdRef.current !== capturedAttempt ||
        submittedAttemptRef.current === capturedAttempt
      ) {
        return;
      }
      submittedAttemptRef.current = capturedAttempt;
      speechStartedAttemptRef.current = null;
      if (!transcript) {
        setFeedback({
          ok: false,
          status: "not_found",
          transcript: "",
          reason: "No audio captured — tap again or type your pick.",
        });
        return;
      }
      const fd = new FormData();
      fd.append("playerId", playerId);
      fd.append("textPick", transcript);
      void submitVoicePick(fd);
    },
    [clearExpiryFallbackTimer, clearFallbackSubmitTimer, playerId, speech, submitVoicePick],
  );

  const recorder = useVoiceRecorder({
    baseFilename: "pick",
    warmMic,
    onPermissionChange,
    onStart: () => {
      hapticTap(35);
      const currentAttempt = attemptIdRef.current;
      if (browserSttEnabled && speechStartedAttemptRef.current !== currentAttempt) {
        pendingSpeechStopRef.current = null;
        if (speech.start()) {
          speechStartedAttemptRef.current = currentAttempt;
        }
      }
    },
    onStopTap: () => {
      hapticTap(25);
      if (browserSttEnabled && !pendingSpeechStopRef.current) {
        pendingSpeechStopRef.current = speech.stop();
      }
    },
    onCapture: (blob, filename) => {
      const capturedAttempt = attemptIdRef.current;
      clearFallbackSubmitTimer();
      clearExpiryFallbackTimer();
      const finalize = async () => {
        if (submittedAttemptRef.current === capturedAttempt) return;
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
          !mountedRef.current ||
          attemptIdRef.current !== capturedAttempt ||
          submittedAttemptRef.current === capturedAttempt
        ) {
          return;
        }
        submittedAttemptRef.current = capturedAttempt;
        speechStartedAttemptRef.current = null;
        const fd = new FormData();
        fd.append("playerId", playerId);
        if (transcript) {
          fd.append("textPick", transcript);
          void submitVoicePick(fd);
          return;
        }
        if (blob.size === 0) {
          setFeedback({
            ok: false,
            status: "not_found",
            transcript: "",
            reason: "No audio captured — tap again or type your pick.",
          });
          return;
        }
        fd.append("audio", blob, filename);
        void submitVoicePick(fd);
      };
      void finalize();
    },
    onError: (kind) => {
      if (
        kind === "unavailable" &&
        browserSttEnabled &&
        speech.supported &&
        speechStartedAttemptRef.current === attemptIdRef.current
      ) {
        return;
      }
      clearFallbackSubmitTimer();
      clearExpiryFallbackTimer();
      pendingSpeechStopRef.current = null;
      speechStartedAttemptRef.current = null;
      speech.cancel();
      if (kind === "insecure") setMicError("Mic needs HTTPS — type your card pick below.");
      else if (kind === "denied") setMicError("Mic blocked — type your card pick below.");
      else setMicError("Microphone unavailable — type your card pick below.");
      textInputRef.current?.focus();
    },
  });

  useEffect(() => {
    if ((micPermState === "insecure" || micPermState === "denied") && textInputRef.current) {
      textInputRef.current.focus();
    }
  }, [micPermState]);

  const isListening = recorder.recording || speech.listening;

  const handleToggle = () => {
    if (submitting) return;
    if (isListening || (browserSttEnabled && Boolean(speech.liveTranscript.trim()))) {
      const currentAttempt = attemptIdRef.current;
      if (browserSttEnabled && speech.supported) {
        hapticTap(25);
        clearExpiryFallbackTimer();
        if (!pendingSpeechStopRef.current) {
          pendingSpeechStopRef.current = speech.stop();
        }
        const wasRecording = recorder.recording;
        recorder.stop();
        if (!wasRecording) {
          void submitFromBrowserSpeech(currentAttempt);
          return;
        }
        clearFallbackSubmitTimer();
        fallbackSubmitTimerRef.current = window.setTimeout(() => {
          fallbackSubmitTimerRef.current = null;
          if (
            mountedRef.current &&
            attemptIdRef.current === currentAttempt &&
            submittedAttemptRef.current !== currentAttempt
          ) {
            void submitFromBrowserSpeech(currentAttempt);
          }
        }, 250);
        return;
      }
      recorder.stop();
      return;
    }
    const nextAttempt = ++attemptIdRef.current;
    submittedAttemptRef.current = null;
    speechStartedAttemptRef.current = null;
    pendingSpeechStopRef.current = null;
    clearFallbackSubmitTimer();
    clearExpiryFallbackTimer();
    setFeedback(null);
    setMicError("");
    if (browserSttEnabled && speech.supported) {
      if (speech.start()) {
        speechStartedAttemptRef.current = nextAttempt;
      }
      expiryFallbackTimerRef.current = window.setTimeout(() => {
        expiryFallbackTimerRef.current = null;
        if (
          mountedRef.current &&
          attemptIdRef.current === nextAttempt &&
          submittedAttemptRef.current !== nextAttempt
        ) {
          recorder.stop();
          void submitFromBrowserSpeech(nextAttempt);
        }
      }, 6250);
    }
    void recorder.start({ maxDurationMs: 6000 });
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || isListening) return;
    const trimmed = textDraft.trim();
    if (!trimmed) return;
    hapticTap(25);
    const fd = new FormData();
    fd.append("playerId", playerId);
    fd.append("textPick", trimmed);
    void submitVoicePick(fd);
  };

  return (
    <div className="flex w-full flex-col gap-4 rounded-3xl border-2 border-gold bg-pine-surface/95 p-4 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
      <div className="mx-auto inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-[#12452b] px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-emerald-200 uppercase">
        <Sparkles className="h-3.5 w-3.5 text-gold-light" />
        <span>Your Pick</span>
      </div>

      <div>
        <h2 className="font-display text-3xl leading-tight font-bold text-white">Speak Next Card</h2>
        <p className="mt-1 text-xs font-semibold text-sage">
          Say a category and value, e.g. “Holiday Movies for 200”.
        </p>
      </div>

      {(() => {
        const isPickingMe =
          submitting || (aiState?.status === "picking" && aiState?.answeringPlayerId === playerId);
        return (
          <button
            type="button"
            disabled={isPickingMe}
            onClick={handleToggle}
            className={`inline-flex w-full items-center justify-center gap-3 rounded-2xl py-4 text-lg font-black shadow-[0_6px_0_rgba(0,0,0,0.35)] transition active:translate-y-0.5 cursor-pointer disabled:cursor-default ${
              isPickingMe
                ? "border-2 border-gold-light/80 bg-[#133b27] text-gold-light shadow-[0_6px_18px_rgba(0,0,0,0.4)]"
                : isListening || (browserSttEnabled && Boolean(speech.liveTranscript.trim()))
                  ? "border-2 border-rose-300 bg-crimson text-white"
                  : "border-2 border-gold-light bg-gold text-gold-ink hover:bg-gold-hover"
            }`}
          >
            {isPickingMe ? (
              <>
                <span aria-hidden="true" className="inline-flex h-5 items-end gap-[3px]">
                  <span
                    className="animate-ai-eq-bar h-full w-[3px] rounded-full bg-gold-light"
                    style={{ animationDelay: "0ms" }}
                  />
                  <span
                    className="animate-ai-eq-bar h-full w-[3px] rounded-full bg-gold-light"
                    style={{ animationDelay: "180ms" }}
                  />
                  <span
                    className="animate-ai-eq-bar h-full w-[3px] rounded-full bg-gold-light"
                    style={{ animationDelay: "360ms" }}
                  />
                </span>
                <span>Heard you — finding card…</span>
              </>
            ) : isListening || (browserSttEnabled && Boolean(speech.liveTranscript.trim())) ? (
              <>
                <Square className="h-4 w-4 fill-current" />
                <span>Stop &amp; Pick Card (6s max)</span>
              </>
            ) : (
              <>
                <Mic className="h-5 w-5" />
                <span>Tap to Speak Card</span>
              </>
            )}
          </button>
        );
      })()}

      {browserSttEnabled && (recorder.recording || speech.listening || speech.liveTranscript) && (
        <div
          aria-live="polite"
          className="min-h-[2.5rem] rounded-2xl border border-gold/40 bg-black/30 px-3.5 py-2 text-center text-sm font-bold text-[#fff8e7]"
        >
          {speech.liveTranscript ? (
            <>“{speech.liveTranscript}”</>
          ) : (
            <span className="font-semibold text-sage-muted">
              {speech.supported ? "Listening live…" : "Recording audio…"}
            </span>
          )}
        </div>
      )}

      {micError && (
        <p className="rounded-xl border border-amber-400/40 bg-amber-950/45 px-3 py-2 text-xs font-bold text-amber-200">
          {micError}
        </p>
      )}

      {feedback && !feedback.ok && (
        <div
          className={`rounded-2xl border px-3.5 py-2.5 text-left text-xs font-semibold ${
            feedback.status === "error"
              ? "border-rose-400/50 bg-rose-950/55 text-rose-100"
              : "border-amber-400/50 bg-amber-950/55 text-amber-100"
          }`}
        >
          {feedback.transcript && (
            <div className="mb-1 font-bold text-white">Heard: “{feedback.transcript}”</div>
          )}
          <div>{feedback.reason || "Could not match that card — try another!"}</div>
        </div>
      )}

      <form
        onSubmit={handleTextSubmit}
        className="flex flex-col gap-2 border-t border-white/10 pt-3 text-left"
      >
        <label className="text-[10px] font-extrabold tracking-[0.14em] text-sage-muted uppercase">
          Or type card pick
        </label>
        <div className="flex gap-2">
          <input
            ref={textInputRef}
            type="text"
            maxLength={120}
            autoComplete="off"
            placeholder="Holiday Movies for 200"
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            className="min-w-0 flex-1 rounded-xl border-2 border-[#255a41] bg-pine-deep px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-gold"
          />
          <button
            type="submit"
            disabled={submitting || isListening || !textDraft.trim()}
            className="inline-flex shrink-0 items-center justify-center rounded-xl bg-[#166534] px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-[#1a7a40] disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
