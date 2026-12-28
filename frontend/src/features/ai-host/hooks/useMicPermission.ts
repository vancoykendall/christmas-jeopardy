import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/utils/api";
import type { MicStatusState, Player } from "@/types";
import type { WarmMicController } from "./useWarmMic";

export type LocalMicPermState =
  | "checking"
  | "insecure"
  | "granted"
  | "denied"
  | "prompt"
  | "unknown";

interface UseMicPermissionOptions {
  aiHostEnabled: boolean;
  connected: boolean;
  playerId: string;
  playerName: string;
  editingProfile: boolean;
  serverMe: Player | null;
  warmMic: WarmMicController;
}

export function useMicPermission({
  aiHostEnabled,
  connected,
  playerId,
  playerName,
  editingProfile,
  serverMe,
  warmMic,
}: UseMicPermissionOptions) {
  const [micPermState, setMicPermState] = useState<LocalMicPermState>("checking");
  const [micRequesting, setMicRequesting] = useState(false);
  const [micTipOpen, setMicTipOpen] = useState(false);
  const [micTipMessage, setMicTipMessage] = useState("");
  const lastMicPostKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!aiHostEnabled) return;
    if (
      typeof window === "undefined" ||
      !window.isSecureContext ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setMicPermState("insecure");
      return;
    }
    let disposed = false;
    let permStatus: PermissionStatus | null = null;
    const syncState = () => {
      if (disposed || !permStatus) return;
      if (permStatus.state === "granted") setMicPermState("granted");
      else if (permStatus.state === "denied") setMicPermState("denied");
      else setMicPermState("prompt");
    };
    const checkEnumerateHint = async () => {
      try {
        const devices = await navigator.mediaDevices?.enumerateDevices?.();
        if (disposed) return;
        if (devices?.some((d) => d.kind === "audioinput" && d.label.trim().length > 0)) {
          setMicPermState("granted");
          return;
        }
      } catch {}
      if (!disposed) setMicPermState("unknown");
    };
    const checkPermission = async () => {
      if (!navigator.permissions?.query) {
        await checkEnumerateHint();
        return;
      }
      try {
        permStatus = await navigator.permissions.query({
          name: "microphone" as PermissionName,
        });
        if (disposed) return;
        syncState();
        permStatus.onchange = syncState;
      } catch {
        if (!disposed) await checkEnumerateHint();
      }
    };
    void checkPermission();
    return () => {
      disposed = true;
      if (permStatus) permStatus.onchange = null;
    };
  }, [aiHostEnabled]);

  useEffect(() => {
    if (!connected || !aiHostEnabled) {
      lastMicPostKeyRef.current = null;
      return;
    }
    if (!playerName || editingProfile || micPermState === "checking") return;
    if (!serverMe) return;

    const micReady = micPermState === "granted";
    const micState: MicStatusState = micPermState;
    if (serverMe.micReady === micReady && serverMe.micState === micState) {
      lastMicPostKeyRef.current = `${playerId}:${micReady}:${micState}`;
      return;
    }
    const postKey = `${playerId}:${micReady}:${micState}:${serverMe.micReady}:${serverMe.micState}`;
    if (lastMicPostKeyRef.current === postKey) return;
    lastMicPostKeyRef.current = postKey;

    api
      .POST("/api/player/mic-status", {
        body: {
          playerId,
          micReady,
          micState,
        },
      })
      .then(({ error }) => {
        if (error && lastMicPostKeyRef.current === postKey) {
          lastMicPostKeyRef.current = null;
        }
      })
      .catch(() => {
        if (lastMicPostKeyRef.current === postKey) {
          lastMicPostKeyRef.current = null;
        }
      });
  }, [connected, aiHostEnabled, playerName, playerId, editingProfile, micPermState, serverMe]);

  const handleEnableMic = useCallback(async () => {
    if (
      typeof window === "undefined" ||
      !window.isSecureContext ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setMicPermState("insecure");
      setMicTipMessage("Voice mic requires HTTPS or localhost. Text input fallback is ready to use!");
      setMicTipOpen(true);
      return;
    }
    if (micRequesting) return;
    setMicRequesting(true);
    setMicTipMessage("");
    try {
      const stream = await warmMic.acquireWarmMicStream();
      warmMic.parkWarmMicStream(stream);
      setMicPermState("granted");
      setMicTipOpen(false);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setMicPermState("denied");
        setMicTipMessage(
          "Mic is blocked. Allow microphone access in your browser site settings, or use the text input fallback.",
        );
      } else {
        setMicTipMessage(
          "Could not access microphone on this device — text input fallback will be used.",
        );
      }
      setMicTipOpen(true);
    } finally {
      setMicRequesting(false);
    }
  }, [micRequesting, warmMic]);

  return {
    micPermState,
    setMicPermState,
    micRequesting,
    micTipOpen,
    setMicTipOpen,
    micTipMessage,
    setMicTipMessage,
    handleEnableMic,
  };
}
