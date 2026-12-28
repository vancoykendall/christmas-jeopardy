import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { audioFilenameForMime, pickSupportedAudioMimeType } from "../utils/audioMime";
import type { WarmMicController } from "./useWarmMic";
import type { LocalMicPermState } from "./useMicPermission";

export type VoiceRecorderErrorKind = "insecure" | "denied" | "unavailable";

export interface VoiceRecorderOptions {
  baseFilename: string;
  warmMic: WarmMicController;
  requireSecureContext?: boolean;
  onPermissionChange?: (state: LocalMicPermState) => void;
  onCapture: (blob: Blob, filename: string) => void;
  onError?: (kind: VoiceRecorderErrorKind) => void;
  onStart?: () => void;
  onStopTap?: () => void;
}

const SPEECH_AUDIO_BITS_PER_SECOND = 24_000;

function createMediaRecorder(stream: MediaStream, mimeType: string): MediaRecorder {
  const options: MediaRecorderOptions = mimeType
    ? { mimeType, audioBitsPerSecond: SPEECH_AUDIO_BITS_PER_SECOND }
    : { audioBitsPerSecond: SPEECH_AUDIO_BITS_PER_SECOND };
  try {
    return new MediaRecorder(stream, options);
  } catch {
    return mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  }
}

/**
 * Unified MediaRecorder state machine for voice card-picking, timed voice answers,
 * and untimed Daily Double answers — reuses the warm muted mic stream and guarantees
 * clean teardown on unmount or cancel.
 */
export function useVoiceRecorder({
  baseFilename,
  warmMic,
  requireSecureContext = true,
  onPermissionChange,
  onCapture,
  onError,
  onStart,
  onStopTap,
}: VoiceRecorderOptions) {
  const [recording, setRecording] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const autoStopTimerRef = useRef<number | null>(null);
  const discardOnStopRef = useRef(false);
  const startingRef = useRef(false);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);

  const callbacksRef = useRef({
    onPermissionChange,
    onCapture,
    onError,
    onStart,
    onStopTap,
  });
  callbacksRef.current = {
    onPermissionChange,
    onCapture,
    onError,
    onStart,
    onStopTap,
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearAutoStop = useCallback(() => {
    if (autoStopTimerRef.current !== null) {
      window.clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }
  }, []);

  const releaseTracks = useCallback(() => {
    clearAutoStop();
    if (streamRef.current) {
      warmMic.parkWarmMicStream(streamRef.current);
      streamRef.current = null;
    }
  }, [clearAutoStop, warmMic]);

  const cancel = useCallback(() => {
    generationRef.current += 1;
    discardOnStopRef.current = true;
    clearAutoStop();
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {}
    }
    recorderRef.current = null;
    chunksRef.current = [];
    releaseTracks();
    startingRef.current = false;
    if (mountedRef.current) {
      setRecording(false);
    }
  }, [clearAutoStop, releaseTracks]);

  const stop = useCallback(() => {
    clearAutoStop();
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      discardOnStopRef.current = false;
      callbacksRef.current.onStopTap?.();
      try {
        rec.stop();
      } catch {}
    }
  }, [clearAutoStop]);

  const start = useCallback(
    async (opts?: { maxDurationMs?: number; canStart?: () => boolean }) => {
      if (startingRef.current || recorderRef.current) return false;
      if (opts?.canStart && !opts.canStart()) return false;

      const insecure =
        typeof window === "undefined" ||
        (requireSecureContext && !window.isSecureContext) ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === "undefined";

      if (insecure) {
        if (requireSecureContext) {
          callbacksRef.current.onPermissionChange?.("insecure");
        }
        callbacksRef.current.onError?.("insecure");
        return false;
      }

      const myGen = ++generationRef.current;
      chunksRef.current = [];
      discardOnStopRef.current = false;
      startingRef.current = true;
      let createdRecorder: MediaRecorder | null = null;

      try {
        const stream = await warmMic.acquireWarmMicStream();
        if (
          !mountedRef.current ||
          generationRef.current !== myGen ||
          (opts?.canStart && !opts.canStart())
        ) {
          if (stream !== streamRef.current) {
            warmMic.parkWarmMicStream(stream);
          }
          return false;
        }
        callbacksRef.current.onPermissionChange?.("granted");
        streamRef.current = stream;

        const chosenMime = pickSupportedAudioMimeType();
        const recorder = createMediaRecorder(stream, chosenMime);
        createdRecorder = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunksRef.current.push(ev.data);
          }
        };

        recorder.onerror = () => {
          releaseTracks();
          if (recorderRef.current === recorder) {
            recorderRef.current = null;
          }
          chunksRef.current = [];
          if (mountedRef.current) {
            setRecording(false);
          }
          if (generationRef.current === myGen) {
            callbacksRef.current.onError?.("unavailable");
          }
        };

        recorder.onstop = () => {
          releaseTracks();
          if (recorderRef.current === recorder) {
            recorderRef.current = null;
          }
          if (mountedRef.current) {
            setRecording(false);
          }
          if (discardOnStopRef.current || generationRef.current !== myGen) {
            chunksRef.current = [];
            return;
          }
          const effectiveType = chosenMime || recorder.mimeType || "audio/webm";
          const filename = audioFilenameForMime(baseFilename, effectiveType);
          const blob = new Blob(chunksRef.current, { type: effectiveType });
          chunksRef.current = [];
          callbacksRef.current.onCapture(blob, filename);
        };

        recorder.start();
        recorderRef.current = recorder;
        if (mountedRef.current) {
          setRecording(true);
        }
        callbacksRef.current.onStart?.();

        if (opts?.maxDurationMs != null) {
          const delay = Math.max(0, opts.maxDurationMs);
          autoStopTimerRef.current = window.setTimeout(() => {
            if (generationRef.current === myGen && recorderRef.current === recorder) {
              if (recorder.state !== "inactive") {
                discardOnStopRef.current = false;
                try {
                  recorder.stop();
                } catch {}
              }
            }
          }, delay);
        }
        return true;
      } catch (err) {
        if (createdRecorder && recorderRef.current === createdRecorder) {
          recorderRef.current = null;
        }
        releaseTracks();
        if (!mountedRef.current || generationRef.current !== myGen) return false;
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          callbacksRef.current.onPermissionChange?.("denied");
          callbacksRef.current.onError?.("denied");
        } else {
          callbacksRef.current.onError?.("unavailable");
        }
        return false;
      } finally {
        if (generationRef.current === myGen) {
          startingRef.current = false;
        }
      }
    },
    [baseFilename, releaseTracks, requireSecureContext, warmMic],
  );

  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  useEffect(() => () => cancelRef.current(), []);

  return useMemo(
    () => ({
      recording,
      start,
      stop,
      cancel,
    }),
    [recording, start, stop, cancel],
  );
}
