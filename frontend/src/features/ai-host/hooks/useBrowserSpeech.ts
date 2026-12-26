import { useCallback, useEffect, useRef, useState } from "react";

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
