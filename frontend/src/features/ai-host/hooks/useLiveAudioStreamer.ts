import { useCallback, useEffect, useRef } from "react";

export interface LiveAudioChunkSyncOptions {
  active: boolean;
  playerId: string;
}

/**
 * Streams cumulative audio chunks to `POST /api/player/live-audio-chunk` for
 * server-side STT live captions (MLX Whisper or Gemini STT). Guarantees at most
 * one upload is in flight at a time, dropping stale intermediate chunks while a
 * transcription is running.
 */
export function useLiveAudioChunkSync({
  active,
  playerId,
}: LiveAudioChunkSyncOptions): (blob: Blob, filename: string) => void {
  const inFlightRef = useRef(false);
  const genRef = useRef(0);
  const activeRef = useRef(false);
  const playerIdRef = useRef(playerId);
  const enabled = active && Boolean(playerId);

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
