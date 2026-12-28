import { useCallback, useEffect, useMemo, useRef } from "react";

export interface WarmMicController {
  acquireWarmMicStream: () => Promise<MediaStream>;
  parkWarmMicStream: (stream: MediaStream | null) => void;
  releaseWarmMicStream: () => void;
}

/**
 * Maintains a single warm, muted microphone MediaStream while AI Host Mode is active.
 * Parking mutes tracks (`track.enabled = false`) instead of stopping them so subsequent
 * recordings start instantaneously with zero re-prompt or warm-up delay on mobile Safari/Chrome.
 */
export function useWarmMic(aiHostEnabled: boolean): WarmMicController {
  const warmMicStreamRef = useRef<MediaStream | null>(null);
  const pendingAcquireRef = useRef<Promise<MediaStream> | null>(null);
  const generationRef = useRef(0);

  const releaseWarmMicStream = useCallback(() => {
    generationRef.current += 1;
    pendingAcquireRef.current = null;
    const warm = warmMicStreamRef.current;
    if (!warm) return;
    warmMicStreamRef.current = null;
    warm.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
  }, []);

  const parkWarmMicStream = useCallback((stream: MediaStream | null) => {
    if (!stream) return;
    if (stream === warmMicStreamRef.current) {
      stream.getTracks().forEach((t) => {
        t.enabled = false;
      });
      return;
    }
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
  }, []);

  const acquireWarmMicStream = useCallback(async (): Promise<MediaStream> => {
    const existing = warmMicStreamRef.current;
    if (existing) {
      const audioTracks = existing.getAudioTracks();
      if (audioTracks.length > 0 && audioTracks.every((t) => t.readyState === "live")) {
        audioTracks.forEach((t) => {
          t.enabled = true;
        });
        return existing;
      }
      releaseWarmMicStream();
    }
    if (pendingAcquireRef.current) {
      return pendingAcquireRef.current;
    }
    const acquireGen = generationRef.current;
    const promise = navigator.mediaDevices.getUserMedia({ audio: true }).then((fresh) => {
      if (acquireGen !== generationRef.current) {
        fresh.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
        throw new DOMException("Warm microphone stream released during acquisition", "AbortError");
      }
      warmMicStreamRef.current = fresh;
      fresh.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      return fresh;
    });
    pendingAcquireRef.current = promise;
    promise.finally(() => {
      if (pendingAcquireRef.current === promise) {
        pendingAcquireRef.current = null;
      }
    }).catch(() => {});
    return promise;
  }, [releaseWarmMicStream]);

  useEffect(() => {
    if (!aiHostEnabled) {
      releaseWarmMicStream();
    }
  }, [aiHostEnabled, releaseWarmMicStream]);

  useEffect(() => () => releaseWarmMicStream(), [releaseWarmMicStream]);

  return useMemo(
    () => ({
      acquireWarmMicStream,
      parkWarmMicStream,
      releaseWarmMicStream,
    }),
    [acquireWarmMicStream, parkWarmMicStream, releaseWarmMicStream],
  );
}
