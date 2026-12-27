import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/api/client";

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  item(index: number): SpeechRecognitionAlternativeLike;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  item(index: number): SpeechRecognitionResultLike;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface SpeechWindow extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

const STOP_FINALIZE_TIMEOUT_MS = 350;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function combineTranscript(finalText: string, interimText: string): string {
  return `${finalText} ${interimText}`.replace(/\s+/g, " ").trim();
}

export interface BrowserSpeechOptions {
  enabled: boolean;
  lang?: string;
}

export interface BrowserSpeechController {
  supported: boolean;
  listening: boolean;
  liveTranscript: string;
  start: () => boolean;
  stop: () => Promise<string>;
  cancel: () => void;
}

/**
 * Wraps the Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) for live
 * streaming transcription alongside `MediaRecorder`. Always returns `""` from `stop()`
 * when unsupported, errored with no transcript, or empty so callers can seamlessly fall
 * back to uploading the recorded audio blob.
 */
export function useBrowserSpeech({
  enabled,
  lang = "en-US",
}: BrowserSpeechOptions): BrowserSpeechController {
  const [listening, setListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");

  const supported = getSpeechRecognitionCtor() !== null;

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const finalTextRef = useRef("");
  const interimTextRef = useRef("");
  const erroredRef = useRef(false);
  const manualAbortRef = useRef(false);
  const mountedRef = useRef(true);
  const stopPromiseRef = useRef<Promise<string> | null>(null);
  const stopResolveRef = useRef<((transcript: string) => void) | null>(null);
  const stopTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearStopTimer = useCallback(() => {
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
  }, []);

  const resolvePendingStop = useCallback(
    (value: string) => {
      clearStopTimer();
      const resolve = stopResolveRef.current;
      stopResolveRef.current = null;
      stopPromiseRef.current = null;
      if (resolve) resolve(value);
    },
    [clearStopTimer],
  );

  const cancel = useCallback(() => {
    manualAbortRef.current = true;
    clearStopTimer();
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {}
    }
    finalTextRef.current = "";
    interimTextRef.current = "";
    erroredRef.current = false;
    resolvePendingStop("");
    if (mountedRef.current) {
      setListening(false);
      setLiveTranscript("");
    }
  }, [clearStopTimer, resolvePendingStop]);

  const stop = useCallback((): Promise<string> => {
    if (stopPromiseRef.current) {
      return stopPromiseRef.current;
    }

    const bestNow = combineTranscript(finalTextRef.current, interimTextRef.current);
    const rec = recognitionRef.current;
    if (!rec) {
      return Promise.resolve(erroredRef.current && !bestNow ? "" : bestNow);
    }

    manualAbortRef.current = false;
    const promise = new Promise<string>((resolve) => {
      stopResolveRef.current = resolve;
      stopTimerRef.current = window.setTimeout(() => {
        const finalBest = combineTranscript(finalTextRef.current, interimTextRef.current);
        recognitionRef.current = null;
        if (mountedRef.current) {
          setListening(false);
        }
        resolvePendingStop(erroredRef.current && !finalBest ? "" : finalBest);
      }, STOP_FINALIZE_TIMEOUT_MS);
    });
    stopPromiseRef.current = promise;

    try {
      rec.stop();
    } catch {
      const finalBest = combineTranscript(finalTextRef.current, interimTextRef.current);
      recognitionRef.current = null;
      if (mountedRef.current) {
        setListening(false);
      }
      resolvePendingStop(erroredRef.current && !finalBest ? "" : finalBest);
    }

    return promise;
  }, [resolvePendingStop]);

  const start = useCallback((): boolean => {
    if (!enabled) return false;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return false;

    cancel();
    manualAbortRef.current = false;
    erroredRef.current = false;
    finalTextRef.current = "";
    interimTextRef.current = "";

    let rec: SpeechRecognitionInstance;
    try {
      rec = new Ctor();
    } catch {
      return false;
    }

    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = lang;
    rec.maxAlternatives = 1;

    rec.onresult = (ev: SpeechRecognitionEventLike) => {
      const finalParts: string[] = [];
      const interimParts: string[] = [];
      for (let i = 0; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const first = res?.[0];
        if (!first?.transcript) continue;
        if (res.isFinal) {
          finalParts.push(first.transcript);
        } else {
          interimParts.push(first.transcript);
        }
      }
      const nextFinal = finalParts.join(" ").replace(/\s+/g, " ").trim();
      const nextInterim = interimParts.join(" ").replace(/\s+/g, " ").trim();
      finalTextRef.current = nextFinal;
      interimTextRef.current = nextInterim;
      const combined = combineTranscript(nextFinal, nextInterim);
      if (mountedRef.current) {
        setLiveTranscript(combined);
      }
    };

    rec.onerror = (ev: SpeechRecognitionErrorEventLike) => {
      if (manualAbortRef.current && ev.error === "aborted") return;
      erroredRef.current = true;
    };

    rec.onend = () => {
      if (recognitionRef.current === rec) {
        recognitionRef.current = null;
      }
      if (mountedRef.current) {
        setListening(false);
      }
      if (stopResolveRef.current) {
        const finalBest = combineTranscript(finalTextRef.current, interimTextRef.current);
        resolvePendingStop(erroredRef.current && !finalBest ? "" : finalBest);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      if (mountedRef.current) {
        setListening(true);
        setLiveTranscript("");
      }
      return true;
    } catch {
      recognitionRef.current = null;
      erroredRef.current = true;
      if (mountedRef.current) {
        setListening(false);
      }
      return false;
    }
  }, [cancel, enabled, lang, resolvePendingStop]);

  useEffect(() => {
    if (!enabled) {
      cancel();
    }
  }, [cancel, enabled]);

  useEffect(() => () => cancel(), [cancel]);

  return {
    supported,
    listening,
    liveTranscript,
    start,
    stop,
    cancel,
  };
}

const LIVE_TRANSCRIPT_THROTTLE_MS = 150;

export interface LiveTranscriptSyncOptions {
  active: boolean;
  sttModel: string;
  playerId: string;
  liveTranscript: string;
}

/**
 * Streams live Web Speech API transcripts to `POST /api/player/live-transcript`
 * with a leading + trailing throttle (~150ms), skipping duplicates and canceling
 * pending timers on stop/unmount.
 */
export function useLiveTranscriptSync({
  active,
  sttModel,
  playerId,
  liveTranscript,
}: LiveTranscriptSyncOptions): void {
  const timerRef = useRef<number | null>(null);
  const lastSentRef = useRef("");
  const lastSentAtRef = useRef(0);
  const latestRef = useRef({ playerId, text: "" });
  const activeRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const sendNow = useCallback((pid: string, text: string) => {
    if (!pid || !text || text === lastSentRef.current) return;
    lastSentRef.current = text;
    lastSentAtRef.current = Date.now();
    void api
      .POST("/api/player/live-transcript", {
        body: { playerId: pid, transcript: text },
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const enabled = active && sttModel === "browser:web-speech" && Boolean(playerId);
    activeRef.current = enabled;

    if (!enabled) {
      clearTimer();
      lastSentRef.current = "";
      lastSentAtRef.current = 0;
      latestRef.current = { playerId, text: "" };
      return;
    }

    const trimmed = liveTranscript.trim();
    latestRef.current = { playerId, text: trimmed };
    if (!trimmed || trimmed === lastSentRef.current) return;

    const elapsed = Date.now() - lastSentAtRef.current;
    if (lastSentAtRef.current === 0 || elapsed >= LIVE_TRANSCRIPT_THROTTLE_MS) {
      clearTimer();
      sendNow(playerId, trimmed);
      return;
    }

    if (timerRef.current === null) {
      const waitMs = Math.max(0, LIVE_TRANSCRIPT_THROTTLE_MS - elapsed);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (!activeRef.current) return;
        const { playerId: latestPid, text: latestText } = latestRef.current;
        sendNow(latestPid, latestText);
      }, waitMs);
    }
  }, [active, sttModel, playerId, liveTranscript, clearTimer, sendNow]);

  useEffect(() => {
    return () => {
      activeRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);
}

export interface LiveAudioChunkSyncOptions {
  active: boolean;
  sttModel: string;
  playerId: string;
}

/**
 * Streams cumulative audio chunks to `POST /api/player/live-audio-chunk` when any
 * server-side STT model (non-`browser:web-speech`) is active. Guarantees at most
 * one upload is in flight at a time, dropping stale intermediate chunks while a
 * transcription is running.
 */
export function useLiveAudioChunkSync({
  active,
  sttModel,
  playerId,
}: LiveAudioChunkSyncOptions): (blob: Blob, filename: string) => void {
  const inFlightRef = useRef(false);
  const genRef = useRef(0);
  const activeRef = useRef(false);
  const playerIdRef = useRef(playerId);
  const enabled = active && sttModel !== "browser:web-speech" && Boolean(playerId);

  activeRef.current = enabled;
  playerIdRef.current = playerId;

  useEffect(() => {
    activeRef.current = enabled;
    if (!enabled) {
      genRef.current += 1;
      inFlightRef.current = false;
    }
  }, [enabled]);

  useEffect(() => {
    return () => {
      activeRef.current = false;
      genRef.current += 1;
      inFlightRef.current = false;
    };
  }, []);

  return useCallback((blob: Blob, filename: string) => {
    const pid = playerIdRef.current;
    if (!activeRef.current || inFlightRef.current || !pid || blob.size === 0) return;
    const myGen = genRef.current;
    inFlightRef.current = true;
    const fd = new FormData();
    fd.append("playerId", pid);
    fd.append("audio", blob, filename);
    void fetch("/api/player/live-audio-chunk", { method: "POST", body: fd })
      .catch(() => {})
      .finally(() => {
        if (genRef.current === myGen) {
          inFlightRef.current = false;
        }
      });
  }, []);
}
