import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Lock, Mic, Sparkles, Square } from "lucide-react";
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

interface DailyDoubleCapture {
  blob: Blob | null;
  filename: string;
  transcript: string;
}

interface DailyDoubleVoiceCardProps {
  playerId: string;
  warmMic: WarmMicController;
  onPermissionChange: (state: LocalMicPermState) => void;
  sttModel: string;
  aiState: AiHostState | null;
}

export function DailyDoubleVoiceCard({
  playerId,
  warmMic,
  onPermissionChange,
  sttModel,
  aiState,
}: DailyDoubleVoiceCardProps) {
  const browserSttEnabled = sttModel === "browser:web-speech";
  const mlxSttEnabled = sttModel === "local:mlx-whisper";
  const liveCaptionsEnabled = browserSttEnabled || mlxSttEnabled;
  const [capture, setCapture] = useState<DailyDoubleCapture | null>(null);
  const [textDraft, setTextDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [micUnavailable, setMicUnavailable] = useState(false);
  const pendingSpeechStopRef = useRef<Promise<string> | null>(null);
  const mountedRef = useRef(true);

  const speech = useBrowserSpeech({ enabled: browserSttEnabled });
  const sendLiveChunkRef = useRef<(blob: Blob, filename: string) => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const recorder = useVoiceRecorder({
    baseFilename: "dd-answer",
    warmMic,
    onPermissionChange,
    onStart: () => {
      hapticTap(35);
      pendingSpeechStopRef.current = null;
      if (browserSttEnabled) {
        speech.start();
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
      const finalize = async () => {
        let transcript = "";
        if (browserSttEnabled) {
          const stopPromise = pendingSpeechStopRef.current ?? speech.stop();
          pendingSpeechStopRef.current = null;
          transcript = (await stopPromise).trim();
        }
        if (!mountedRef.current) return;
        if (transcript || blob.size > 0) {
          setCapture({
            blob: blob.size > 0 ? blob : null,
            filename,
            transcript,
          });
        } else {
          setErrorMsg("No audio captured — try recording again or type your answer.");
        }
      };
      void finalize();
    },
    onError: (kind) => {
      pendingSpeechStopRef.current = null;
      speech.cancel();
      setMicUnavailable(true);
      setErrorMsg(
        kind === "insecure"
          ? "Microphone unavailable on this connection — type your answer below."
          : "Microphone unavailable — type your answer below.",
      );
    },
  });

  useLiveTranscriptSync({
    active: recorder.recording && !micUnavailable,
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

  const liveCaptionText = browserSttEnabled
    ? speech.liveTranscript
    : mlxSttEnabled
      ? (aiState?.transcript ?? "")
      : "";

  const handleToggle = () => {
    if (submitting) return;
    if (recorder.recording) {
      recorder.stop();
      return;
    }
    setErrorMsg("");
    setMicUnavailable(false);
    setCapture(null);
    void recorder.start({ timesliceMs: mlxSttEnabled ? 850 : undefined });
  };

  const handleSubmit = async () => {
    if (submitting || recorder.recording) return;
    const trimmed = textDraft.trim();
    if (!capture && !trimmed) return;

    setSubmitting(true);
    setErrorMsg("");
    hapticTap(35);
    const fd = new FormData();
    fd.append("playerId", playerId);
    if (capture?.transcript) fd.append("textAnswer", capture.transcript);
    else if (capture?.blob) fd.append("audio", capture.blob, capture.filename);
    else fd.append("textAnswer", trimmed);

    try {
      const res = await fetch("/api/player/voice-answer", { method: "POST", body: fd });
      if (!res.ok) {
        let detail = "Could not submit Daily Double answer";
        try {
          const payload = (await res.json()) as { detail?: unknown };
          if (typeof payload.detail === "string" && payload.detail) detail = payload.detail;
        } catch {}
        setErrorMsg(detail);
      } else {
        setCapture(null);
        setTextDraft("");
        speech.cancel();
      }
    } catch {
      setErrorMsg("Network error while sending answer");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex w-full flex-col gap-4 rounded-3xl border-2 border-gold bg-pine-surface/95 p-6 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
      <div className="mx-auto inline-flex items-center gap-1.5 rounded-full border border-gold/55 bg-[#12452b] px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-gold-light uppercase">
        <Sparkles className="h-3.5 w-3.5" />
        <span>Daily Double · Untimed</span>
      </div>

      <div>
        <h2 className="font-display text-2xl leading-tight font-bold text-white sm:text-3xl">
          Answer When Ready
        </h2>
        <p className="mt-1 text-xs font-semibold text-sage">
          No timer — record your voice answer or type it below, then lock it in.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={handleToggle}
          className={`inline-flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-base font-black shadow-[0_5px_0_rgba(0,0,0,0.35)] transition active:translate-y-0.5 disabled:opacity-50 cursor-pointer ${
            recorder.recording
              ? "border-2 border-rose-300 bg-crimson text-white"
              : "border-2 border-[#255a41] bg-pine-control text-gold-light hover:border-gold/60"
          }`}
        >
          {recorder.recording ? (
            <>
              <Square className="h-4 w-4 fill-current" />
              <span>Stop Recording</span>
            </>
          ) : (
            <>
              <Mic className="h-5 w-5" />
              <span>{capture ? "Re-record Voice Answer" : "Record Voice Answer"}</span>
            </>
          )}
        </button>

        {liveCaptionsEnabled && recorder.recording && (
          <div
            aria-live="polite"
            className="flex min-h-[3rem] items-center justify-center rounded-2xl border border-gold/45 bg-black/35 px-4 py-2.5 text-center text-base leading-snug font-bold text-[#fff8e7]"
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

        {capture && !recorder.recording && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-400/45 bg-emerald-950/55 px-3 py-2 text-xs font-extrabold text-emerald-200">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-left">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span className="truncate">
                {capture.transcript ? `“${capture.transcript}”` : "Voice answer recorded"}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setCapture(null);
                speech.cancel();
              }}
              className="shrink-0 text-[11px] font-bold text-sage underline hover:text-white cursor-pointer"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5 text-left">
        <label className="text-[10px] font-extrabold tracking-[0.14em] text-sage-muted uppercase">
          {capture ? "Or clear recording to type instead" : "Or type your answer"}
        </label>
        <input
          type="text"
          maxLength={160}
          autoComplete="off"
          disabled={recorder.recording || Boolean(capture)}
          placeholder={
            micUnavailable ? "Type your Daily Double answer…" : "Type answer fallback…"
          }
          value={textDraft}
          onChange={(e) => setTextDraft(e.target.value)}
          className="w-full rounded-2xl border-2 border-[#255a41] bg-pine-deep px-4 py-3 text-base font-bold text-white outline-none focus:border-gold disabled:opacity-45"
        />
      </div>

      {(errorMsg || aiState?.error) && (
        <p className="rounded-xl border border-amber-400/40 bg-amber-950/45 px-3 py-2 text-xs font-bold text-amber-200">
          {errorMsg || aiState?.error}
        </p>
      )}

      <button
        type="button"
        disabled={submitting || recorder.recording || (!capture && !textDraft.trim())}
        onClick={() => void handleSubmit()}
        className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#d82634] to-[#a71923] py-4 text-lg font-black text-white shadow-lg transition hover:brightness-105 active:translate-y-0.5 disabled:opacity-45 cursor-pointer"
      >
        {submitting ? <Loader2 className="h-5 w-5 animate-spin" /> : <Lock className="h-5 w-5" />}
        <span>{submitting ? "Submitting…" : "Lock In & Submit Answer"}</span>
      </button>
    </div>
  );
}
