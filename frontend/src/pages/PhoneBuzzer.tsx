import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Award,
  Bell,
  BookOpen,
  CheckCircle2,
  Clock,
  Crown,
  Eye,
  HelpCircle,
  Loader2,
  Lock,
  Medal,
  Mic,
  MicOff,
  PauseCircle,
  Pencil,
  Send,
  Sparkles,
  Square,
  Trophy,
  Unlock,
  Volume2,
  Wifi,
  WifiOff,
  XCircle,
} from "lucide-react";
import { useGameStream } from "../hooks/useGameStream";
import { useBuzzCountdown, useCountdownSeconds } from "../hooks/useBuzzCountdown";
import { api, formatCurrency } from "../utils/api";
import {
  hapticCorrect,
  hapticQueueBuzz,
  hapticTap,
  hapticWinBuzz,
  hapticWrong,
  vibratePattern,
} from "../utils/haptics";
import { formatCompactRank, formatPlaceLabel, rankPlayers } from "../utils/standings";
import { PlayerGuideModal } from "../components/PlayerGuideModal";
import type { MicStatusState, VoicePickResponse } from "../types";

const STORAGE_KEY = "xmas_jeopardy_player_v2";

const ICON_CATEGORIES: Record<string, string[]> = {
  Holiday: ["🎅", "🤶", "🦌", "⛄", "🎄", "🎁", "⭐", "🔔", "🍪", "🧦", "❄️", "🕯️"],
  Faces: ["😎", "🤠", "🥳", "🤓", "😈", "👻", "🤖", "👽", "🧙", "🥷", "👑", "🔥"],
  Animals: ["🦊", "🐻‍❄️", "🐧", "🦉", "🐶", "🐱", "🦄", "🦖", "🐙", "🐝", "🐸", "🦁"],
  Food: ["🍕", "🌮", "🍩", "🧁", "☕", "🍷", "🥨", "🧀", "🍫", "🥧", "🍗", "🌶️"],
  Fun: ["🚀", "🎸", "🎮", "⚡", "💎", "🎯", "🏆", "🎲", "🌈", "🪩", "🎩", "🪄"],
};

interface SavedPlayer {
  playerId: string;
  name: string;
  avatar: string;
}

function loadSavedPlayer(): SavedPlayer {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedPlayer;
      if (parsed && parsed.playerId) return parsed;
    }
  } catch {}
  return {
    playerId: "p_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
    name: "",
    avatar: "🎅",
  };
}

function vibrate(pattern: number | number[]) {
  if (typeof pattern === "number") {
    hapticTap(pattern);
  } else {
    vibratePattern(pattern);
  }
}

function pickSupportedAudioMimeType(): string {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  ) {
    return "";
  }
  for (const candidate of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {}
  }
  return "";
}

export function PhoneBuzzer() {
  const [player, setPlayer] = useState<SavedPlayer>(loadSavedPlayer);
  const [editingProfile, setEditingProfile] = useState(() => !loadSavedPlayer().name);
  const [nameDraft, setNameDraft] = useState(() => loadSavedPlayer().name);
  const [avatarDraft, setAvatarDraft] = useState(() => loadSavedPlayer().avatar);
  const [iconTab, setIconTab] = useState<string>("Holiday");
  const [customEmoji, setCustomEmoji] = useState("");
  const [buzzBusy, setBuzzBusy] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  // Local form state for Daily Double & Final Jeopardy (preserved across SSE ticks!)
  const [ddWagerInput, setDdWagerInput] = useState("200");
  const [ddLockedMsg, setDdLockedMsg] = useState("");
  const [fjWagerInput, setFjWagerInput] = useState("0");
  const [fjWagerMsg, setFjWagerMsg] = useState("");
  const [fjAnswerInput, setFjAnswerInput] = useState("");
  const [fjAnswerMsg, setFjAnswerMsg] = useState("");
  const [lastPhaseKey, setLastPhaseKey] = useState("");

  // Live mic permission status (AI Host Mode)
  const [micPermState, setMicPermState] = useState<
    "checking" | "insecure" | "granted" | "denied" | "prompt" | "unknown"
  >("checking");
  const [micRequesting, setMicRequesting] = useState(false);
  const [micTipOpen, setMicTipOpen] = useState(false);
  const [micTipMessage, setMicTipMessage] = useState("");

  // Voice answer recorder state (AI Host Mode)
  const [aiNowMs, setAiNowMs] = useState(() => Date.now());
  const [micUnavailable, setMicUnavailable] = useState(false);
  const [micNote, setMicNote] = useState("");
  const [voiceTextDraft, setVoiceTextDraft] = useState("");
  const [voiceSubmitting, setVoiceSubmitting] = useState(false);
  const [voiceSubmitError, setVoiceSubmitError] = useState("");
  const [recorderReady, setRecorderReady] = useState(false);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const submittedWindowKeyRef = useRef<string | null>(null);
  const discardOnStopRef = useRef(false);
  const lastMicPostKeyRef = useRef<string | null>(null);

  // Voice board-pick state (AI Host Mode)
  const [pickRecording, setPickRecording] = useState(false);
  const [pickSubmitting, setPickSubmitting] = useState(false);
  const [pickTextDraft, setPickTextDraft] = useState("");
  const [pickFeedback, setPickFeedback] = useState<VoicePickResponse | null>(null);
  const [pickMicError, setPickMicError] = useState("");
  const pickStreamRef = useRef<MediaStream | null>(null);
  const pickRecorderRef = useRef<MediaRecorder | null>(null);
  const pickChunksRef = useRef<BlobPart[]>([]);
  const pickAutoStopRef = useRef<number | null>(null);
  const pickDiscardRef = useRef(false);
  const pickStartingRef = useRef(false);
  const pickTextInputRef = useRef<HTMLInputElement | null>(null);

  // Untimed Daily Double answer state (AI Host Mode)
  const [ddRecording, setDdRecording] = useState(false);
  const [ddAudioCapture, setDdAudioCapture] = useState<{ blob: Blob; filename: string } | null>(null);
  const [ddTextDraft, setDdTextDraft] = useState("");
  const [ddAnswerSubmitting, setDdAnswerSubmitting] = useState(false);
  const [ddAnswerError, setDdAnswerError] = useState("");
  const [ddMicUnavailable, setDdMicUnavailable] = useState(false);
  const ddStreamRef = useRef<MediaStream | null>(null);
  const ddRecorderRef = useRef<MediaRecorder | null>(null);
  const ddChunksRef = useRef<BlobPart[]>([]);
  const ddDiscardRef = useRef(false);
  const ddStartingRef = useRef(false);
  const isVoicePickTurnRef = useRef(false);
  const isAiDdAnsweringMeRef = useRef(false);
  const mountedRef = useRef(true);
  const wasInLobbySnapshotRef = useRef(false);
  const autoRejoinAttemptedRef = useRef(false);

  const streamPlayerId = player.name && !editingProfile ? player.playerId : undefined;
  const { snapshot, connected } = useGameStream("public", undefined, streamPlayerId);
  const showBuzzCountdown = snapshot?.showBuzzCountdown ?? true;
  const transitionCountdown = useBuzzCountdown(snapshot?.transitionEndsAtMs, false);
  const aiHostEnabled = Boolean(snapshot?.aiHostEnabled);
  const aiMicPaused = Boolean(aiHostEnabled && snapshot?.aiMicPaused);
  const aiAnswerWindowSeconds = snapshot?.aiAnswerWindowSeconds ?? 5;
  const aiState = snapshot?.aiState ?? snapshot?.activeClue?.aiState ?? null;
  const aiStatus = aiState?.status ?? "idle";
  const isAiReading = Boolean(
    aiHostEnabled &&
      snapshot?.activeClue &&
      !snapshot.activeClue.answerRevealed &&
      (!snapshot.activeClue.isDailyDouble || snapshot.activeClue.ddReady) &&
      aiStatus === "reading",
  );
  const isAiListeningMe = Boolean(
    aiHostEnabled &&
      !aiMicPaused &&
      snapshot?.phase === "buzzer" &&
      snapshot?.activeClue &&
      !snapshot.activeClue.isDailyDouble &&
      !snapshot.activeClue.answerRevealed &&
      aiStatus === "listening" &&
      aiState?.answeringPlayerId === player.playerId,
  );
  const isAiListeningOther = Boolean(
    aiHostEnabled &&
      snapshot?.phase === "buzzer" &&
      snapshot?.activeClue &&
      !snapshot.activeClue.isDailyDouble &&
      !snapshot.activeClue.answerRevealed &&
      aiStatus === "listening" &&
      aiState?.answeringPlayerId &&
      aiState.answeringPlayerId !== player.playerId,
  );
  const isAiDdAnsweringMe = Boolean(
    aiHostEnabled &&
      !aiMicPaused &&
      snapshot?.phase === "buzzer" &&
      snapshot?.activeClue?.isDailyDouble &&
      !snapshot.activeClue.answerRevealed &&
      aiStatus === "dd_answering" &&
      aiState?.answeringPlayerId === player.playerId,
  );
  const isAiDdAnsweringOther = Boolean(
    aiHostEnabled &&
      snapshot?.phase === "buzzer" &&
      snapshot?.activeClue?.isDailyDouble &&
      !snapshot.activeClue.answerRevealed &&
      aiStatus === "dd_answering" &&
      aiState?.answeringPlayerId &&
      aiState.answeringPlayerId !== player.playerId,
  );
  const isAiJudging = Boolean(
    aiHostEnabled &&
      snapshot?.phase === "buzzer" &&
      snapshot?.activeClue &&
      aiStatus === "judging",
  );
  const isAiVerdict = Boolean(
    aiHostEnabled &&
      snapshot?.phase === "buzzer" &&
      snapshot?.activeClue &&
      aiStatus === "verdict",
  );
  const isVoicePickTurn = Boolean(
    aiHostEnabled &&
      !aiMicPaused &&
      snapshot?.phase === "buzzer" &&
      snapshot?.view === "round" &&
      !snapshot?.activeClue &&
      snapshot?.activePlayerId === player.playerId,
  );
  isVoicePickTurnRef.current = isVoicePickTurn;
  isAiDdAnsweringMeRef.current = isAiDdAnsweringMe;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const boardControlPlayer = useMemo(() => {
    if (!snapshot?.activePlayerId) return null;
    return snapshot.players.find((p) => p.id === snapshot.activePlayerId) ?? null;
  }, [snapshot?.activePlayerId, snapshot?.players]);
  const aiWindowEndsAtMs = aiState?.answerWindowEndsAtMs ?? null;
  const aiWindowKey =
    isAiListeningMe && snapshot && aiWindowEndsAtMs
      ? `${snapshot.roundSeq}:${aiWindowEndsAtMs}`
      : null;

  const isWordByWordClue = Boolean(
    snapshot?.activeClue &&
      !snapshot.activeClue.isDailyDouble &&
      snapshot.activeClue.wordRevealStartAtMs != null,
  );
  const buzzCountdown = useBuzzCountdown(
    showBuzzCountdown && !isWordByWordClue && !isAiReading ? snapshot?.buzzUnlockAtMs : null,
    snapshot?.armed,
  );
  const noBuzzCountdown = useCountdownSeconds(
    aiHostEnabled &&
      snapshot?.armed &&
      snapshot.activeClue &&
      !snapshot.activeClue.isDailyDouble &&
      !snapshot.activeClue.answerRevealed
      ? snapshot.activeClue.noBuzzEndsAtMs
      : null,
  );

  const warmMicStreamRef = useRef<MediaStream | null>(null);

  const releaseWarmMicStream = useCallback(() => {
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
    const fresh = await navigator.mediaDevices.getUserMedia({ audio: true });
    warmMicStreamRef.current = fresh;
    fresh.getAudioTracks().forEach((t) => {
      t.enabled = true;
    });
    return fresh;
  }, [releaseWarmMicStream]);

  useEffect(() => {
    if (!aiHostEnabled) {
      releaseWarmMicStream();
    }
  }, [aiHostEnabled, releaseWarmMicStream]);

  useEffect(() => () => releaseWarmMicStream(), [releaseWarmMicStream]);

  const stopMicTracks = useCallback(() => {
    if (mediaStreamRef.current) {
      parkWarmMicStream(mediaStreamRef.current);
      mediaStreamRef.current = null;
    }
  }, [parkWarmMicStream]);

  const stopPickMicTracks = useCallback(() => {
    if (pickAutoStopRef.current !== null) {
      window.clearTimeout(pickAutoStopRef.current);
      pickAutoStopRef.current = null;
    }
    if (pickStreamRef.current) {
      parkWarmMicStream(pickStreamRef.current);
      pickStreamRef.current = null;
    }
  }, [parkWarmMicStream]);

  const stopDdMicTracks = useCallback(() => {
    if (ddStreamRef.current) {
      parkWarmMicStream(ddStreamRef.current);
      ddStreamRef.current = null;
    }
  }, [parkWarmMicStream]);

  // Track browser microphone permission state for live status pill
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

  // Automatically report mic readiness to server while AI Host Mode is enabled
  const serverMe = useMemo(() => {
    if (!snapshot) return null;
    return snapshot.players.find((p) => p.id === player.playerId) ?? null;
  }, [snapshot, player.playerId]);

  useEffect(() => {
    if (!connected || !aiHostEnabled) {
      lastMicPostKeyRef.current = null;
      return;
    }
    if (!player.name || editingProfile || micPermState === "checking") return;
    if (!serverMe) return;

    const micReady = micPermState === "granted";
    const micState: MicStatusState = micPermState;
    if (serverMe.micReady === micReady && serverMe.micState === micState) {
      lastMicPostKeyRef.current = `${player.playerId}:${micReady}:${micState}`;
      return;
    }
    const postKey = `${player.playerId}:${micReady}:${micState}:${serverMe.micReady}:${serverMe.micState}`;
    if (lastMicPostKeyRef.current === postKey) return;
    lastMicPostKeyRef.current = postKey;

    api
      .POST("/api/player/mic-status", {
        body: {
          playerId: player.playerId,
          micReady,
          micState,
        },
      })
      .catch(() => {
        if (lastMicPostKeyRef.current === postKey) {
          lastMicPostKeyRef.current = null;
        }
      });
  }, [connected, aiHostEnabled, player.name, player.playerId, editingProfile, micPermState, serverMe]);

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
      const stream = await acquireWarmMicStream();
      parkWarmMicStream(stream);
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
        setMicTipMessage("Could not access microphone on this device — text input fallback will be used.");
      }
      setMicTipOpen(true);
    } finally {
      setMicRequesting(false);
    }
  }, [micRequesting]);

  // Clean up voice-pick recorder when leaving board-pick turn or unmounting
  useEffect(() => {
    if (!isVoicePickTurn) {
      pickDiscardRef.current = true;
      const rec = pickRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {}
      }
      pickRecorderRef.current = null;
      stopPickMicTracks();
      setPickRecording(false);
      setPickSubmitting(false);
      setPickTextDraft("");
      setPickFeedback(null);
      setPickMicError("");
      return;
    }
    return () => {
      pickDiscardRef.current = true;
      const rec = pickRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {}
      }
      pickRecorderRef.current = null;
      stopPickMicTracks();
    };
  }, [isVoicePickTurn, stopPickMicTracks]);

  // Focus pick text input automatically if mic is unavailable/blocked
  useEffect(() => {
    if (
      isVoicePickTurn &&
      (micPermState === "insecure" || micPermState === "denied") &&
      pickTextInputRef.current
    ) {
      pickTextInputRef.current.focus();
    }
  }, [isVoicePickTurn, micPermState]);

  const submitVoicePick = useCallback(async (formData: FormData) => {
    setPickSubmitting(true);
    setPickFeedback(null);
    setPickMicError("");
    try {
      const res = await fetch("/api/player/voice-pick", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        let detail = "Could not submit card pick";
        try {
          const payload = (await res.json()) as { detail?: unknown };
          if (typeof payload.detail === "string" && payload.detail) detail = payload.detail;
        } catch {}
        setPickFeedback({ ok: false, status: "error", transcript: "", reason: detail });
        return;
      }
      const data = (await res.json()) as VoicePickResponse;
      if (data.ok) {
        setPickTextDraft("");
        setPickFeedback(null);
      } else {
        setPickFeedback(data);
      }
    } catch {
      setPickFeedback({
        ok: false,
        status: "error",
        transcript: "",
        reason: "Network error while sending your pick.",
      });
    } finally {
      setPickSubmitting(false);
    }
  }, []);

  const handleTogglePickRecording = useCallback(async () => {
    if (pickSubmitting || pickStartingRef.current) return;
    if (pickRecording) {
      const rec = pickRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        pickDiscardRef.current = false;
        vibrate(25);
        try {
          rec.stop();
        } catch {}
      }
      return;
    }
    if (!isVoicePickTurnRef.current) return;

    if (
      typeof window === "undefined" ||
      !window.isSecureContext ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setMicPermState("insecure");
      setPickMicError("Mic needs HTTPS — type your card pick below.");
      pickTextInputRef.current?.focus();
      return;
    }

    setPickFeedback(null);
    setPickMicError("");
    pickChunksRef.current = [];
    pickDiscardRef.current = false;
    pickStartingRef.current = true;

    try {
      const stream = await acquireWarmMicStream();
      if (!mountedRef.current || !isVoicePickTurnRef.current) {
        parkWarmMicStream(stream);
        return;
      }
      setMicPermState("granted");
      pickStreamRef.current = stream;

      const chosenMime = pickSupportedAudioMimeType();
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      pickRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          pickChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stopPickMicTracks();
        pickRecorderRef.current = null;
        setPickRecording(false);
        if (pickDiscardRef.current) return;

        const effectiveType = chosenMime || recorder.mimeType || "audio/webm";
        const isMp4 = effectiveType.toLowerCase().includes("mp4");
        const filename = isMp4 ? "pick.m4a" : "pick.webm";
        const blob = new Blob(pickChunksRef.current, { type: effectiveType });
        pickChunksRef.current = [];

        if (blob.size === 0) {
          setPickFeedback({
            ok: false,
            status: "not_found",
            transcript: "",
            reason: "No audio captured — tap again or type your pick.",
          });
          return;
        }
        const fd = new FormData();
        fd.append("playerId", player.playerId);
        fd.append("audio", blob, filename);
        void submitVoicePick(fd);
      };

      recorder.start();
      setPickRecording(true);
      vibrate(35);
      pickAutoStopRef.current = window.setTimeout(() => {
        const rec = pickRecorderRef.current;
        if (rec && rec.state !== "inactive") {
          pickDiscardRef.current = false;
          try {
            rec.stop();
          } catch {}
        }
      }, 6000);
    } catch (err) {
      stopPickMicTracks();
      if (!mountedRef.current || !isVoicePickTurnRef.current) return;
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setMicPermState("denied");
        setPickMicError("Mic blocked — type your card pick below.");
      } else {
        setPickMicError("Microphone unavailable — type your card pick below.");
      }
      pickTextInputRef.current?.focus();
    } finally {
      pickStartingRef.current = false;
    }
  }, [pickRecording, pickSubmitting, player.playerId, stopPickMicTracks, submitVoicePick]);

  const handlePickTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pickSubmitting || pickRecording) return;
    const trimmed = pickTextDraft.trim();
    if (!trimmed) return;
    vibrate(25);
    const fd = new FormData();
    fd.append("playerId", player.playerId);
    fd.append("textPick", trimmed);
    void submitVoicePick(fd);
  };

  // Clean up Daily Double recorder when leaving dd_answering or unmounting
  useEffect(() => {
    if (!isAiDdAnsweringMe) {
      ddDiscardRef.current = true;
      const rec = ddRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {}
      }
      ddRecorderRef.current = null;
      stopDdMicTracks();
      setDdRecording(false);
      setDdAudioCapture(null);
      setDdTextDraft("");
      setDdAnswerSubmitting(false);
      setDdAnswerError("");
      setDdMicUnavailable(false);
      return;
    }
    return () => {
      ddDiscardRef.current = true;
      const rec = ddRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {}
      }
      ddRecorderRef.current = null;
      stopDdMicTracks();
    };
  }, [isAiDdAnsweringMe, stopDdMicTracks]);

  const handleToggleDdRecording = useCallback(async () => {
    if (ddAnswerSubmitting || ddStartingRef.current) return;
    if (ddRecording) {
      const rec = ddRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        ddDiscardRef.current = false;
        vibrate(25);
        try {
          rec.stop();
        } catch {}
      }
      return;
    }
    if (!isAiDdAnsweringMeRef.current) return;

    if (
      typeof window === "undefined" ||
      !window.isSecureContext ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setMicPermState("insecure");
      setDdMicUnavailable(true);
      setDdAnswerError("Microphone unavailable on this connection — type your answer below.");
      return;
    }

    setDdAnswerError("");
    setDdMicUnavailable(false);
    setDdAudioCapture(null);
    ddChunksRef.current = [];
    ddDiscardRef.current = false;
    ddStartingRef.current = true;

    try {
      const stream = await acquireWarmMicStream();
      if (!mountedRef.current || !isAiDdAnsweringMeRef.current) {
        parkWarmMicStream(stream);
        return;
      }
      setMicPermState("granted");
      ddStreamRef.current = stream;

      const chosenMime = pickSupportedAudioMimeType();
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      ddRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          ddChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stopDdMicTracks();
        ddRecorderRef.current = null;
        setDdRecording(false);
        if (ddDiscardRef.current) return;

        const effectiveType = chosenMime || recorder.mimeType || "audio/webm";
        const isMp4 = effectiveType.toLowerCase().includes("mp4");
        const filename = isMp4 ? "dd-answer.m4a" : "dd-answer.webm";
        const blob = new Blob(ddChunksRef.current, { type: effectiveType });
        ddChunksRef.current = [];
        if (blob.size > 0) {
          setDdAudioCapture({ blob, filename });
        } else {
          setDdAnswerError("No audio captured — try recording again or type your answer.");
        }
      };

      recorder.start();
      setDdRecording(true);
      vibrate(35);
    } catch (err) {
      stopDdMicTracks();
      if (!mountedRef.current || !isAiDdAnsweringMeRef.current) return;
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setMicPermState("denied");
      }
      setDdMicUnavailable(true);
      setDdAnswerError("Microphone unavailable — type your answer below.");
    } finally {
      ddStartingRef.current = false;
    }
  }, [ddAnswerSubmitting, ddRecording, stopDdMicTracks]);

  const handleDdAnswerSubmit = useCallback(async () => {
    if (ddAnswerSubmitting || ddRecording) return;
    const trimmed = ddTextDraft.trim();
    if (!ddAudioCapture && !trimmed) return;

    setDdAnswerSubmitting(true);
    setDdAnswerError("");
    vibrate(35);
    const fd = new FormData();
    fd.append("playerId", player.playerId);
    if (ddAudioCapture) {
      fd.append("audio", ddAudioCapture.blob, ddAudioCapture.filename);
    } else {
      fd.append("textAnswer", trimmed);
    }
    try {
      const res = await fetch("/api/player/voice-answer", {
        method: "POST",
        body: fd,
      });
      if (!res.ok) {
        let detail = "Could not submit Daily Double answer";
        try {
          const payload = (await res.json()) as { detail?: unknown };
          if (typeof payload.detail === "string" && payload.detail) detail = payload.detail;
        } catch {}
        setDdAnswerError(detail);
      } else {
        setDdAudioCapture(null);
        setDdTextDraft("");
      }
    } catch {
      setDdAnswerError("Network error while sending answer");
    } finally {
      setDdAnswerSubmitting(false);
    }
  }, [ddAnswerSubmitting, ddAudioCapture, ddRecording, ddTextDraft, player.playerId]);

  const uploadVoiceForm = useCallback(
    async (windowKey: string, formData: FormData) => {
      if (submittedWindowKeyRef.current === windowKey) return;
      submittedWindowKeyRef.current = windowKey;
      setVoiceSubmitting(true);
      setVoiceSubmitError("");
      try {
        const res = await fetch("/api/player/voice-answer", {
          method: "POST",
          body: formData,
        });
        if (!res.ok) {
          let detail = "Could not submit answer";
          try {
            const payload = (await res.json()) as { detail?: unknown };
            if (typeof payload.detail === "string" && payload.detail) {
              detail = payload.detail;
            }
          } catch {}
          setVoiceSubmitError(detail);
          if (res.status !== 409 && submittedWindowKeyRef.current === windowKey) {
            submittedWindowKeyRef.current = null;
          }
        }
      } catch {
        if (submittedWindowKeyRef.current === windowKey) {
          submittedWindowKeyRef.current = null;
        }
        setVoiceSubmitError("Network error while sending answer");
      } finally {
        setVoiceSubmitting(false);
      }
    },
    [],
  );

  // Manage live countdown + automatic MediaRecorder capture during AI Host listening window
  useEffect(() => {
    if (!aiWindowKey || !aiWindowEndsAtMs) {
      discardOnStopRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      mediaRecorderRef.current = null;
      stopMicTracks();
      setRecorderReady(false);
      setVoiceSubmitting(false);
      return;
    }

    let cancelled = false;
    let countdownId: number | null = null;
    let autoStopId: number | null = null;
    discardOnStopRef.current = false;
    audioChunksRef.current = [];
    setMicUnavailable(false);
    setMicNote("");
    setVoiceTextDraft("");
    setVoiceSubmitError("");
    setVoiceSubmitting(false);
    setRecorderReady(false);
    setAiNowMs(Date.now());

    countdownId = window.setInterval(() => {
      setAiNowMs(Date.now());
    }, 100);

    const stopAndSubmitRecording = () => {
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {}
      }
    };

    const startRecorder = async () => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === "undefined"
      ) {
        setMicUnavailable(true);
        setMicNote("Microphone unavailable on this connection — type your answer below!");
        return;
      }

      try {
        const stream = await acquireWarmMicStream();
        if (cancelled) {
          parkWarmMicStream(stream);
          return;
        }
        setMicPermState("granted");
        mediaStreamRef.current = stream;

        const chosenMime = pickSupportedAudioMimeType();
        const recorder = chosenMime
          ? new MediaRecorder(stream, { mimeType: chosenMime })
          : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = () => {
          stopMicTracks();
          setRecorderReady(false);
          if (discardOnStopRef.current) return;
          if (submittedWindowKeyRef.current === aiWindowKey) return;

          const effectiveType = chosenMime || recorder.mimeType || "audio/webm";
          const isMp4 = effectiveType.toLowerCase().includes("mp4");
          const filename = isMp4 ? "answer.m4a" : "answer.webm";
          const blob = new Blob(audioChunksRef.current, { type: effectiveType });
          audioChunksRef.current = [];

          const fd = new FormData();
          fd.append("playerId", player.playerId);
          if (blob.size > 0) {
            fd.append("audio", blob, filename);
          } else {
            fd.append("textAnswer", "");
          }
          void uploadVoiceForm(aiWindowKey, fd);
        };

        recorder.start();
        setRecorderReady(true);
        vibrate(35);

        const remainingMs = Math.max(0, aiWindowEndsAtMs - Date.now());
        autoStopId = window.setTimeout(() => {
          if (!cancelled) stopAndSubmitRecording();
        }, remainingMs);
      } catch (err) {
        stopMicTracks();
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setMicPermState("denied");
        }
        setMicUnavailable(true);
        setMicNote("Microphone unavailable on this connection — type your answer below!");
      }
    };

    void startRecorder();

    return () => {
      cancelled = true;
      discardOnStopRef.current = true;
      if (countdownId !== null) window.clearInterval(countdownId);
      if (autoStopId !== null) window.clearTimeout(autoStopId);
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {}
      }
      mediaRecorderRef.current = null;
      stopMicTracks();
      setRecorderReady(false);
    };
  }, [aiWindowKey, aiWindowEndsAtMs, player.playerId, stopMicTracks, uploadVoiceForm]);

  const handleDoneSpeaking = () => {
    if (!aiWindowKey || submittedWindowKeyRef.current === aiWindowKey) return;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      discardOnStopRef.current = false;
      vibrate(25);
      try {
        rec.stop();
      } catch {}
    }
  };

  const handleVoiceTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiWindowKey || submittedWindowKeyRef.current === aiWindowKey) return;
    const trimmed = voiceTextDraft.trim();
    if (!trimmed) return;
    vibrate(25);
    const fd = new FormData();
    fd.append("playerId", player.playerId);
    fd.append("textAnswer", trimmed);
    void uploadVoiceForm(aiWindowKey, fd);
  };

  // Track live server presence & smart auto-rejoin on server restart (without undoing host kick)
  useEffect(() => {
    if (!connected) {
      wasInLobbySnapshotRef.current = false;
      autoRejoinAttemptedRef.current = false;
      return;
    }
    if (!snapshot || !player.name || editingProfile) return;

    if (serverMe) {
      wasInLobbySnapshotRef.current = true;
      autoRejoinAttemptedRef.current = false;
      return;
    }

    if (wasInLobbySnapshotRef.current) {
      // Host removed this player while connected — return cleanly to Join screen
      wasInLobbySnapshotRef.current = false;
      autoRejoinAttemptedRef.current = false;
      setNameDraft(player.name);
      setAvatarDraft(player.avatar);
      setEditingProfile(true);
      return;
    }

    if (
      (snapshot.view === "lobby" || snapshot.view === "title") &&
      !autoRejoinAttemptedRef.current
    ) {
      // Server restarted fresh while this phone tab was open — auto-rejoin once
      autoRejoinAttemptedRef.current = true;
      api.POST("/api/player/join", { body: player }).catch(() => {
        autoRejoinAttemptedRef.current = false;
      });
    }
  }, [connected, snapshot, player, editingProfile, serverMe]);

  // Reset form defaults only when phase/key actually transitions
  const phaseKey = useMemo(() => {
    if (!snapshot) return "";
    if (snapshot.phase === "daily_double_wager") {
      return `dd:${snapshot.dailyDouble?.key}:${snapshot.dailyDouble?.playerId}`;
    }
    if (snapshot.phase === "final_wager") return `fw:${snapshot.final.category}`;
    if (snapshot.phase === "final_clue") return `fc:${snapshot.final.clue}`;
    return snapshot.phase;
  }, [snapshot]);

  useEffect(() => {
    if (!snapshot || phaseKey === lastPhaseKey) return;
    setLastPhaseKey(phaseKey);
    if (snapshot.phase === "daily_double_wager" && snapshot.dailyDouble) {
      const dd = snapshot.dailyDouble;
      const def =
        dd.submitted && dd.wager != null ? dd.wager : Math.min(Math.max(dd.minWager, 200), dd.maxWager);
      setDdWagerInput(String(def));
      setDdLockedMsg(dd.submitted && dd.wager != null ? `Wager locked: ${formatCurrency(dd.wager)}` : "");
    } else if (snapshot.phase === "final_wager") {
      setFjWagerInput("0");
      setFjWagerMsg("");
    } else if (snapshot.phase === "final_clue") {
      setFjAnswerInput("");
      setFjAnswerMsg("");
    }
  }, [phaseKey, lastPhaseKey, snapshot]);

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    const chosenAvatar = customEmoji.trim() || avatarDraft || "🎅";
    const next: SavedPlayer = { ...player, name: trimmed, avatar: chosenAvatar };
    wasInLobbySnapshotRef.current = false;
    autoRejoinAttemptedRef.current = true;
    setPlayer(next);
    setAvatarDraft(chosenAvatar);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {}
    setEditingProfile(false);
    try {
      await api.POST("/api/player/join", { body: next });
    } catch {
      autoRejoinAttemptedRef.current = false;
    }
  };

  const handleBuzz = async (e: React.PointerEvent) => {
    e.preventDefault();
    if (buzzBusy || !snapshot || !snapshot.armed) return;
    setBuzzBusy(true);
    hapticTap(30);
    try {
      const { data } = await api.POST("/api/player/buzz", { body: player });
      if (data?.ok) {
        if (data.status === "active") {
          hapticWinBuzz();
        } else {
          hapticQueueBuzz();
        }
      }
    } finally {
      setBuzzBusy(false);
    }
  };

  // Trigger haptic feedback when promoted to #1 (active) or when AI verdict lands for this player
  const prevQueueStatusRef = useRef<string | null>(null);
  const myCurrentQueueStatus =
    snapshot?.queue.find((q) => q.playerId === player.playerId)?.status ?? null;
  useEffect(() => {
    const prev = prevQueueStatusRef.current;
    prevQueueStatusRef.current = myCurrentQueueStatus;
    if (prev === "waiting" && myCurrentQueueStatus === "active") {
      hapticWinBuzz();
    }
  }, [myCurrentQueueStatus]);

  const lastVerdictHapticKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !aiHostEnabled ||
      aiStatus !== "verdict" ||
      !aiState ||
      aiState.answeringPlayerId !== player.playerId ||
      !snapshot
    ) {
      return;
    }
    const verdictKey = `${snapshot.roundSeq}:${snapshot.activeClue?.key ?? ""}:${aiState.verdict}:${aiState.transcript ?? ""}`;
    if (lastVerdictHapticKeyRef.current === verdictKey) return;
    lastVerdictHapticKeyRef.current = verdictKey;
    if (aiState.verdict === "correct") {
      hapticCorrect();
    } else if (aiState.verdict === "incorrect") {
      hapticWrong();
    }
  }, [aiHostEnabled, aiStatus, aiState, player.playerId, snapshot]);

  const meScore = snapshot?.players.find((p) => p.id === player.playerId)?.score ?? 0;
  const currency = snapshot?.game?.currency || "$";

  // ================= JOIN / PROFILE PICKER =================
  if (editingProfile || !player.name) {
    return (
      <div className="bg-christmas-stage flex min-h-[100dvh] flex-col">
        <div className="lights-strip shrink-0" />
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-6">
          <form
            onSubmit={handleJoinSubmit}
            className="flex flex-col gap-5 rounded-3xl border border-[#eeb42f]/45 bg-[#0a2619]/92 p-6 shadow-2xl backdrop-blur"
          >
            <div className="text-center">
              <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-[#eeb42f]/40 bg-[#b32025]/40 px-3 py-1 text-[11px] font-extrabold tracking-widest text-[#f9d16b] uppercase">
                <Sparkles className="h-3.5 w-3.5" />
                Player Setup
              </div>
              <h1 className="font-[var(--font-display)] text-3xl font-bold text-white">
                Join Christmas Jeopardy
              </h1>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-extrabold tracking-wider text-[#9ec0ae] uppercase">
                Your Name
              </label>
              <input
                type="text"
                maxLength={20}
                required
                autoComplete="off"
                placeholder="e.g. Van"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                className="w-full rounded-2xl border-2 border-[#255a41] bg-[#071c12] px-4 py-3.5 text-lg font-extrabold text-white outline-none focus:border-[#eeb42f]"
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <label className="text-xs font-extrabold tracking-wider text-[#9ec0ae] uppercase">
                  Pick Your Icon
                </label>
                <span className="rounded-lg bg-white/10 px-2.5 py-0.5 text-lg">
                  {customEmoji.trim() || avatarDraft}
                </span>
              </div>

              {/* Slack-style icon category tabs */}
              <div className="mb-2.5 flex gap-1 overflow-x-auto pb-1">
                {Object.keys(ICON_CATEGORIES).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setIconTab(cat)}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold transition ${
                      iconTab === cat
                        ? "bg-[#eeb42f] text-[#241500]"
                        : "bg-white/8 text-[#c5d9cc] hover:bg-white/15"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-6 gap-1.5">
                {ICON_CATEGORIES[iconTab].map((emo) => {
                  const selected = !customEmoji.trim() && avatarDraft === emo;
                  return (
                    <button
                      key={emo}
                      type="button"
                      onClick={() => {
                        setAvatarDraft(emo);
                        setCustomEmoji("");
                      }}
                      className={`rounded-xl border py-2 text-2xl transition ${
                        selected
                          ? "scale-105 border-[#eeb42f] bg-[#eeb42f]/25"
                          : "border-[#255a41]/80 bg-[#071c12]/70 hover:border-white/30"
                      }`}
                    >
                      {emo}
                    </button>
                  );
                })}
              </div>

              <input
                type="text"
                maxLength={4}
                placeholder="Or type any emoji from your keyboard…"
                value={customEmoji}
                onChange={(e) => setCustomEmoji(e.target.value)}
                className="mt-2.5 w-full rounded-xl border border-[#255a41] bg-[#071c12]/80 px-3 py-2 text-center text-sm font-bold text-white placeholder:text-[#9ec0ae]/70 outline-none focus:border-[#eeb42f]"
              />
            </div>

            <button
              type="submit"
              className="w-full rounded-2xl bg-gradient-to-b from-[#d82634] to-[#a71923] py-4 text-lg font-black text-white shadow-[0_10px_24px_rgba(0,0,0,0.45)] active:scale-[0.98]"
            >
              Join Game
            </button>
          </form>

          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="mx-auto mt-4 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#0a2619]/80 px-4 py-2 text-xs font-extrabold text-[#c5d9cc] shadow-[0_6px_16px_rgba(0,0,0,0.35)] transition hover:border-[#eeb42f]/50 hover:text-[#f9d16b]"
          >
            <HelpCircle className="h-3.5 w-3.5 text-[#eeb42f]" />
            <span>How to Play</span>
          </button>
        </div>

        <PlayerGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
      </div>
    );
  }

  // ================= MAIN PHONE CONTROLLER =================
  const phase = snapshot?.phase || "buzzer";
  const myQueueEntry = snapshot?.queue.find((q) => q.playerId === player.playerId) || null;
  const activeBuzz = snapshot?.queue.find((q) => q.status === "active") || null;
  const isReboundOpen = Boolean(
    isAiVerdict &&
      aiState?.verdict === "incorrect" &&
      !snapshot?.activeClue?.isDailyDouble &&
      !snapshot?.activeClue?.answerRevealed &&
      snapshot?.armed &&
      myQueueEntry?.status !== "wrong",
  );
  const missingMicSet = new Set(snapshot?.aiMissingMicPlayerIds ?? []);
  const missingMicPlayers = (snapshot?.players ?? []).filter((p) => missingMicSet.has(p.id));

  return (
    <div className="bg-christmas-stage flex min-h-[100dvh] flex-col text-[#f8f6ec]">
      <div className="lights-strip shrink-0" />

      <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pt-4 pb-6">
        {/* Player Top Bar */}
        <header className="flex items-center justify-between gap-2 rounded-2xl border border-[#255a41] bg-[#0a2619]/90 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-2xl leading-none">{player.avatar}</span>
            <div className="min-w-0">
              <div className="truncate text-base font-extrabold text-white">{player.name}</div>
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#9ec0ae]">
                {connected ? (
                  <>
                    <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                    <span>{formatCurrency(meScore, currency)}</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3.5 w-3.5 text-rose-400" />
                    <span>Reconnecting…</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              aria-label="How to Play"
              onClick={() => setGuideOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#255a41] bg-white/8 px-2.5 py-1.5 text-xs font-extrabold text-[#c5d9cc] transition hover:border-[#eeb42f]/50 hover:text-[#f9d16b]"
            >
              <HelpCircle className="h-3.5 w-3.5 text-[#eeb42f]" />
              <span className="hidden min-[390px]:inline">Guide</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNameDraft(player.name);
                setAvatarDraft(player.avatar);
                setEditingProfile(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#255a41] bg-white/8 px-3 py-1.5 text-xs font-extrabold text-[#f8f6ec]"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </button>
          </div>
        </header>

        {/* Live Mic Access Status Strip (AI Host Mode) */}
        {aiHostEnabled && (
          <div className="-mt-2 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#255a41]/85 bg-[#081f14]/90 px-3 py-1.5 shadow-[0_4px_12px_rgba(0,0,0,0.3)]">
              <span className="text-[10px] font-extrabold tracking-[0.14em] text-[#9ec0ae] uppercase">
                AI Voice Input
              </span>

              {micPermState === "insecure" ? (
                <button
                  type="button"
                  title="Voice microphone requires HTTPS or localhost. Text input will be used."
                  onClick={() => {
                    setMicTipMessage(
                      "Voice mic needs HTTPS or localhost. You can type picks and answers anytime!",
                    );
                    setMicTipOpen((o) => !o);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-950/55 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-200 transition hover:bg-amber-900/55"
                >
                  <MicOff className="h-3 w-3" />
                  <span>Mic Needs HTTPS</span>
                </button>
              ) : micPermState === "granted" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 bg-emerald-950/60 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-200">
                  <Mic className="h-3 w-3 text-emerald-400" />
                  <span>Mic Ready</span>
                </span>
              ) : micPermState === "denied" ? (
                <button
                  type="button"
                  onClick={() => {
                    setMicTipMessage(
                      "Allow microphone access in your browser settings to speak. Text input fallback is active.",
                    );
                    setMicTipOpen((o) => !o);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/50 bg-rose-950/55 px-2.5 py-0.5 text-[11px] font-extrabold text-rose-200 transition hover:bg-rose-900/55"
                >
                  <MicOff className="h-3 w-3" />
                  <span>Mic Blocked</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={micRequesting}
                  onClick={() => void handleEnableMic()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/55 bg-amber-950/55 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-200 transition hover:bg-amber-900/60 disabled:opacity-60"
                >
                  {micRequesting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Mic className="h-3 w-3 text-amber-300" />
                  )}
                  <span>Enable Mic</span>
                </button>
              )}
            </div>

            {micTipOpen && micTipMessage && (
              <div className="flex items-start justify-between gap-2 rounded-xl border border-amber-400/35 bg-[#261c0a]/95 px-3 py-2 text-[11px] leading-snug font-semibold text-amber-100 shadow-[0_6px_16px_rgba(0,0,0,0.35)]">
                <span>{micTipMessage}</span>
                <button
                  type="button"
                  onClick={() => setMicTipOpen(false)}
                  className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold text-amber-300 hover:bg-white/10"
                >
                  OK
                </button>
              </div>
            )}
          </div>
        )}

        {/* ================= VIEW: FINAL RESULTS / GAME OVER ================= */}
        {snapshot?.view === "game_over" ? (
          (() => {
            const ranked = rankPlayers(snapshot.players);
            const myEntry = ranked.find((r) => r.player.id === player.playerId) || null;
            const champions = ranked.filter((r) => r.rank === 1);
            const myRank = myEntry?.rank ?? null;
            const isChampion = myRank === 1;
            const isSecond = myRank === 2;
            const isThird = myRank === 3;

            return (
              <div className="flex flex-1 flex-col gap-3.5 pb-2">
                {/* Player's Own Final Placement Hero */}
                {myEntry && (
                  <div
                    className={`flex flex-col items-center gap-2 rounded-3xl border-2 px-5 py-6 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)] ${
                      isChampion
                        ? "border-[#f9d16b] bg-gradient-to-b from-[#164f33] to-[#6d1419]"
                        : isSecond
                          ? "border-slate-300/80 bg-gradient-to-b from-[#1a3a30] to-[#0b2318]"
                          : isThird
                            ? "border-amber-600/85 bg-gradient-to-b from-[#2b2619] to-[#0e2017]"
                            : "border-[#255a41] bg-[#0a2619]/92"
                    }`}
                  >
                    <div
                      className={`inline-flex items-center gap-1.5 rounded-full border bg-[#071c12]/80 px-3.5 py-1 text-[11px] font-extrabold tracking-[0.16em] uppercase ${
                        isChampion
                          ? "border-[#f9d16b]/65 text-[#f9d16b]"
                          : isSecond
                            ? "border-slate-300/50 text-slate-200"
                            : isThird
                              ? "border-amber-500/55 text-amber-300"
                              : "border-white/15 text-[#9ec0ae]"
                      }`}
                    >
                      {isChampion ? (
                        <Crown className="h-3.5 w-3.5" />
                      ) : isSecond ? (
                        <Medal className="h-3.5 w-3.5" />
                      ) : isThird ? (
                        <Award className="h-3.5 w-3.5" />
                      ) : (
                        <Trophy className="h-3.5 w-3.5" />
                      )}
                      <span>Your Final Finish · {formatPlaceLabel(myEntry.rank, myEntry.isTied)}</span>
                    </div>
                    <span className="text-5xl leading-none drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)]">
                      {myEntry.player.avatar}
                    </span>
                    <div className="font-[var(--font-display)] text-2xl font-bold text-white">
                      {myEntry.player.name}
                    </div>
                    <div
                      className={`font-[var(--font-display)] text-4xl leading-none font-bold ${
                        myEntry.player.score < 0
                          ? "text-rose-300"
                          : isChampion
                            ? "text-[#f9d16b]"
                            : isSecond
                              ? "text-slate-100"
                              : isThird
                                ? "text-amber-300"
                                : "text-[#f9d16b]"
                      }`}
                    >
                      {formatCurrency(myEntry.player.score, currency)}
                    </div>
                  </div>
                )}

                {/* Winner Highlight (when player didn't win solo) */}
                {champions.length > 0 && !(isChampion && champions.length === 1) && (
                  <div className="rounded-2xl border border-[#eeb42f]/65 bg-[#0c311f]/95 px-4 py-3.5 shadow-[0_10px_26px_rgba(0,0,0,0.4)]">
                    <div className="mb-2 flex items-center justify-center gap-1.5 text-[11px] font-extrabold tracking-[0.16em] text-[#f9d16b] uppercase">
                      <Crown className="h-3.5 w-3.5 text-[#eeb42f]" />
                      <span>{champions.length > 1 ? "Co-Champions" : "Winner"}</span>
                    </div>
                    <div className="flex flex-col gap-2">
                      {champions.map(({ player: p }) => (
                        <div key={p.id} className="flex items-center gap-3">
                          <span className="text-2xl leading-none">{p.avatar}</span>
                          <span className="min-w-0 flex-1 truncate text-lg font-extrabold text-white">
                            {p.name}
                            {p.id === player.playerId ? " (You)" : ""}
                          </span>
                          <span
                            className={`shrink-0 font-[var(--font-display)] text-xl font-bold ${
                              p.score < 0 ? "text-rose-300" : "text-[#f9d16b]"
                            }`}
                          >
                            {formatCurrency(p.score, currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Full Ranked Standings */}
                <div className="overflow-hidden rounded-2xl border border-[#255a41] bg-[#0a2619]/92 shadow-[0_10px_26px_rgba(0,0,0,0.4)]">
                  <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5 text-[11px] font-extrabold tracking-[0.16em] text-[#9ec0ae] uppercase">
                    <span className="inline-flex items-center gap-1.5">
                      <Trophy className="h-3.5 w-3.5 text-[#eeb42f]" />
                      Final Standings
                    </span>
                    <span>{ranked.length} Players</span>
                  </div>
                  {ranked.length === 0 ? (
                    <div className="px-4 py-6 text-center text-sm font-semibold text-[#9ec0ae]">
                      No players recorded.
                    </div>
                  ) : (
                    <div className="divide-y divide-white/8">
                      {ranked.map(({ player: p, rank, isTied }) => {
                        const isMe = p.id === player.playerId;
                        const rowRankCls =
                          rank === 1
                            ? "text-[#f9d16b]"
                            : rank === 2
                              ? "text-slate-200"
                              : rank === 3
                                ? "text-amber-400"
                                : "text-[#9ec0ae]";
                        return (
                          <div
                            key={p.id}
                            className={`flex items-center gap-3 px-4 py-3 ${
                              isMe ? "bg-[#14472d]/75" : ""
                            }`}
                          >
                            <span className={`w-11 shrink-0 font-[var(--font-display)] text-sm font-bold ${rowRankCls}`}>
                              {formatCompactRank(rank, isTied)}
                            </span>
                            <span className="text-xl leading-none">{p.avatar}</span>
                            <span className="min-w-0 flex-1 truncate text-sm font-extrabold text-white">
                              {p.name}
                              {isMe ? " (You)" : ""}
                            </span>
                            <span
                              className={`shrink-0 font-[var(--font-display)] text-lg font-bold ${
                                p.score < 0 ? "text-rose-300" : "text-[#f9d16b]"
                              }`}
                            >
                              {formatCurrency(p.score, currency)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()
        ) : (
        <>
        {/* ================= VIEW: AI MIC PAUSED ================= */}
        {aiMicPaused ? (
          <div className="my-auto flex flex-col gap-4">
            {micPermState !== "granted" ? (
              <div className="flex flex-col items-center gap-4 rounded-3xl border-2 border-amber-400/80 bg-[#241b0a]/95 px-6 py-8 text-center shadow-[0_18px_40px_rgba(0,0,0,0.55)]">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/55 bg-amber-950/70 text-amber-300">
                  <MicOff className="h-8 w-8" />
                </div>
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/45 bg-black/30 px-3 py-0.5 text-[11px] font-extrabold tracking-[0.14em] text-amber-200 uppercase">
                    <PauseCircle className="h-3.5 w-3.5" />
                    <span>Game Paused</span>
                  </div>
                  <h2 className="font-[var(--font-display)] text-3xl font-bold text-white">
                    Microphone Required
                  </h2>
                  <p className="text-sm leading-snug font-semibold text-amber-100/90">
                    {micPermState === "denied"
                      ? "Microphone access is blocked. Allow it in your browser site settings, then tap below to retry."
                      : micPermState === "insecure"
                        ? "Voice input requires HTTPS. Ask the host for the HTTPS join link or to continue without your mic."
                        : "AI Host Mode needs every player’s microphone enabled before play resumes."}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={micRequesting}
                  onClick={() => void handleEnableMic()}
                  className="inline-flex w-full items-center justify-center gap-2.5 rounded-2xl bg-[#eeb42f] px-5 py-4 text-lg font-black text-[#1f1300] shadow-[0_6px_0_#8c5e08] transition hover:bg-[#f6c54f] active:translate-y-0.5 disabled:opacity-60"
                >
                  {micRequesting ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Mic className="h-5 w-5" />
                  )}
                  <span>{micRequesting ? "Requesting Mic…" : "Enable My Microphone"}</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-4 rounded-3xl border-2 border-[#eeb42f]/65 bg-[#0a2619]/95 px-6 py-8 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-400/50 bg-emerald-950/60 text-emerald-300">
                  <PauseCircle className="h-7 w-7" />
                </div>
                <div className="space-y-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 bg-emerald-950/60 px-3 py-1 text-xs font-extrabold text-emerald-200">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Mic Ready</span>
                  </span>
                  <h2 className="font-[var(--font-display)] text-3xl font-bold text-white">
                    Game Paused
                  </h2>
                  <p className="text-sm leading-relaxed font-semibold text-[#c5d9cc]">
                    {missingMicPlayers.length > 0 ? (
                      <>
                        Waiting on{" "}
                        <strong className="text-[#f9d16b]">
                          {missingMicPlayers.map((p) => `${p.avatar} ${p.name}`).join(", ")}
                        </strong>{" "}
                        to enable their mic…
                      </>
                    ) : (
                      "Waiting for all players to enable their microphone…"
                    )}
                  </p>
                </div>
              </div>
            )}
          </div>
        ) : (
        <>
        {/* ================= PHASE: DAILY DOUBLE WAGER ================= */}
        {phase === "daily_double_wager" && snapshot?.dailyDouble && (
          <div className="my-auto">
            {snapshot.dailyDouble.playerId === player.playerId ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const dd = snapshot.dailyDouble!;
                  const val = Math.max(
                    dd.minWager,
                    Math.min(dd.maxWager, Math.round(Number(ddWagerInput) || 0))
                  );
                  setDdWagerInput(String(val));
                  vibrate(45);
                  const { data: res } = await api.POST("/api/player/dd-wager", {
                    body: {
                      playerId: player.playerId,
                      wager: val,
                    },
                  });
                  if (res?.ok && res.wager !== null && res.wager !== undefined) {
                    setDdLockedMsg(`Wager locked in: ${formatCurrency(res.wager, currency)}`);
                  }
                }}
                className="flex flex-col gap-4 rounded-3xl border-2 border-[#eeb42f] bg-[#0a2619]/95 p-6 shadow-2xl"
              >
                <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-[#eeb42f] px-4 py-1 text-xs font-black tracking-widest text-[#261600] uppercase">
                  <Sparkles className="h-3.5 w-3.5" />
                  Daily Double
                </div>
                <h2 className="text-center font-[var(--font-display)] text-2xl font-bold text-[#f9d16b]">
                  {snapshot.dailyDouble.category}
                </h2>
                <p className="text-center text-sm font-semibold text-[#c5d9cc]">
                  Your turn! Allowed wager:{" "}
                  <strong className="text-white">
                    {formatCurrency(snapshot.dailyDouble.minWager, currency)} –{" "}
                    {formatCurrency(snapshot.dailyDouble.maxWager, currency)}
                  </strong>
                  {meScore <= 0 && " (board max applies even at $0 or negative)"}
                </p>

                <input
                  type="number"
                  inputMode="numeric"
                  min={snapshot.dailyDouble.minWager}
                  max={snapshot.dailyDouble.maxWager}
                  step={1}
                  required
                  value={ddWagerInput}
                  onChange={(e) => setDdWagerInput(e.target.value)}
                  className="w-full rounded-2xl border-2 border-[#255a41] bg-[#071c12] py-4 text-center font-[var(--font-display)] text-3xl font-bold text-white outline-none focus:border-[#eeb42f]"
                />

                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: `Min (${formatCurrency(snapshot.dailyDouble.minWager, currency)})`, val: snapshot.dailyDouble.minWager },
                    {
                      label: "Half",
                      val: Math.max(
                        snapshot.dailyDouble.minWager,
                        Math.round(snapshot.dailyDouble.maxWager / 2 / 50) * 50
                      ),
                    },
                    { label: `Max (${formatCurrency(snapshot.dailyDouble.maxWager, currency)})`, val: snapshot.dailyDouble.maxWager },
                  ].map((b) => (
                    <button
                      key={b.label}
                      type="button"
                      onClick={() => setDdWagerInput(String(b.val))}
                      className="rounded-xl border border-[#eeb42f]/45 bg-[#eeb42f]/15 py-2.5 text-xs font-extrabold text-[#f9d16b]"
                    >
                      {b.label}
                    </button>
                  ))}
                </div>

                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#d82634] to-[#a71923] py-4 text-lg font-black text-white shadow-lg"
                >
                  <Lock className="h-5 w-5" />
                  Lock In Wager
                </button>

                {ddLockedMsg && (
                  <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-400/50 bg-emerald-950/60 px-3 py-2.5 text-sm font-extrabold text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>{ddLockedMsg}</span>
                  </div>
                )}
              </form>
            ) : (
              <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-[#eeb42f]/60 bg-[#0a2619]/92 p-7 text-center shadow-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eeb42f] px-4 py-1 text-xs font-black tracking-widest text-[#261600] uppercase">
                  <Sparkles className="h-3.5 w-3.5" />
                  Daily Double
                </span>
                <h2 className="font-[var(--font-display)] text-2xl font-bold text-[#f9d16b]">
                  {snapshot.dailyDouble.category}
                </h2>
                <p className="text-base font-semibold text-[#c5d9cc]">
                  {snapshot.dailyDouble.submitted && snapshot.dailyDouble.wager != null ? (
                    <>
                      <strong className="text-white">{snapshot.dailyDouble.playerName}</strong> wagered{" "}
                      <strong className="text-[#f9d16b]">
                        {formatCurrency(snapshot.dailyDouble.wager, currency)}
                      </strong>
                      !
                    </>
                  ) : (
                    <>
                      Waiting for <strong className="text-white">{snapshot.dailyDouble.playerName}</strong> to lock in their wager…
                    </>
                  )}
                </p>
              </div>
            )}
          </div>
        )}

        {/* ================= PHASE: FINAL JEOPARDY WAGER ================= */}
        {phase === "final_wager" && snapshot && (
          <div className="my-auto flex flex-col gap-3.5">
            {(() => {
              const myMax = Math.max(0, snapshot.final.maxWagers[player.playerId] ?? meScore);
              const locked = snapshot.final.wagerSubmittedIds.includes(player.playerId);
              const waitingPlayers = snapshot.players.filter(
                (p) => !snapshot.final.wagerSubmittedIds.includes(p.id)
              );
              return (
                <>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (locked) return;
                      const val =
                        myMax === 0
                          ? 0
                          : Math.max(0, Math.min(myMax, Math.round(Number(fjWagerInput) || 0)));
                      setFjWagerInput(String(val));
                      vibrate(45);
                      const { data: res } = await api.POST("/api/player/final-wager", {
                        body: {
                          playerId: player.playerId,
                          wager: val,
                        },
                      });
                      if (res?.ok && res.wager !== null && res.wager !== undefined) {
                        setFjWagerMsg(formatCurrency(res.wager, currency));
                      }
                    }}
                    className="flex flex-col gap-4 rounded-3xl border-2 border-[#eeb42f] bg-[#0a2619]/95 p-6 shadow-2xl"
                  >
                    <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-[#eeb42f] px-4 py-1 text-xs font-black tracking-widest text-[#261600] uppercase">
                      <Trophy className="h-3.5 w-3.5" />
                      Final Jeopardy · Step 1
                    </div>
                    <h2 className="text-center font-[var(--font-display)] text-2xl font-bold text-[#f9d16b]">
                      {snapshot.final.category}
                    </h2>

                    {locked ? (
                      <div className="flex flex-col items-center gap-4 pt-1">
                        <div className="flex w-full flex-col items-center gap-1 rounded-2xl border border-emerald-400/50 bg-emerald-950/55 px-4 py-5 text-center">
                          <div className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-widest text-emerald-300 uppercase">
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                            Secret Wager Locked In
                          </div>
                          <div className="font-[var(--font-display)] text-4xl font-bold text-white">
                            {fjWagerMsg || formatCurrency(myMax === 0 ? 0 : Number(fjWagerInput) || 0, currency)}
                          </div>
                        </div>

                        {myMax > 0 && (
                          <button
                            type="button"
                            onClick={async () => {
                              vibrate(25);
                              await api.POST("/api/player/final-wager/unlock", {
                                body: { playerId: player.playerId },
                              });
                              setFjWagerMsg("");
                            }}
                            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/8 py-3 text-sm font-extrabold text-[#f8f6ec] transition hover:bg-white/15"
                          >
                            <Unlock className="h-4 w-4 text-[#f9d16b]" />
                            Unlock to Edit Wager
                          </button>
                        )}
                      </div>
                    ) : myMax === 0 ? (
                      <>
                        <p className="text-center text-sm font-semibold text-[#c5d9cc]">
                          Your score is $0 or below, so your max wager is{" "}
                          <strong className="text-white">$0</strong> — you can still play along and submit an answer for fun!
                        </p>
                        <button
                          type="submit"
                          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#d82634] to-[#a71923] py-4 text-lg font-black text-white shadow-lg"
                        >
                          <CheckCircle2 className="h-5 w-5" />
                          Ready ($0 Wager)
                        </button>
                      </>
                    ) : (
                      <>
                        <p className="text-center text-sm font-semibold text-[#c5d9cc]">
                          Secret wager:{" "}
                          <strong className="text-white">$0 – {formatCurrency(myMax, currency)}</strong>
                        </p>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={myMax}
                          required
                          value={fjWagerInput}
                          onChange={(e) => setFjWagerInput(e.target.value)}
                          className="w-full rounded-2xl border-2 border-[#255a41] bg-[#071c12] py-4 text-center font-[var(--font-display)] text-3xl font-bold text-white outline-none focus:border-[#eeb42f]"
                        />
                        <div className="grid grid-cols-3 gap-2">
                          {[
                            { label: "$0", val: 0 },
                            { label: "Half", val: Math.round(myMax / 2 / 50) * 50 },
                            { label: `All In (${formatCurrency(myMax, currency)})`, val: myMax },
                          ].map((b) => (
                            <button
                              key={b.label}
                              type="button"
                              onClick={() => setFjWagerInput(String(b.val))}
                              className="rounded-xl border border-[#eeb42f]/45 bg-[#eeb42f]/15 py-2.5 text-xs font-extrabold text-[#f9d16b]"
                            >
                              {b.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="submit"
                          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#d82634] to-[#a71923] py-4 text-lg font-black text-white shadow-lg"
                        >
                          <Lock className="h-5 w-5" />
                          Lock In Secret Wager
                        </button>
                      </>
                    )}
                  </form>

                  {/* Live Wager Readiness List */}
                  <div className="rounded-2xl border border-[#255a41] bg-[#0a2619]/90 px-4 py-3">
                    <div className="mb-2 flex items-center justify-between text-[11px] font-extrabold tracking-widest text-[#9ec0ae] uppercase">
                      <span>
                        {waitingPlayers.length === 0 ? "All Wagers Locked In" : "Still Deciding"}
                      </span>
                      <span className="text-[#f9d16b]">
                        {snapshot.final.wagerSubmittedIds.length} / {snapshot.players.length}
                      </span>
                    </div>
                    {waitingPlayers.length === 0 ? (
                      <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                        <span>
                          {transitionCountdown > 0
                            ? `All wagers locked — clue in ${transitionCountdown}s…`
                            : "Everyone is locked in — waiting for the host to reveal the clue!"}
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {waitingPlayers.map((p) => (
                          <span
                            key={p.id}
                            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-2.5 py-1 text-xs font-bold text-[#e6efe9]"
                          >
                            <span>{p.avatar}</span>
                            <span>
                              {p.name}
                              {p.id === player.playerId ? " (You)" : ""}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {/* ================= PHASE: FINAL JEOPARDY CLUE & ANSWER ================= */}
        {phase === "final_clue" && snapshot && (
          <div className="my-auto flex flex-col gap-3.5">
            {(() => {
              const answerLocked = snapshot.final.answerSubmittedIds.includes(player.playerId);
              const isFinalJudging = snapshot?.aiState?.status === "judging";
              const waitingAnswers = snapshot.players.filter(
                (p) => !snapshot.final.answerSubmittedIds.includes(p.id)
              );
              return (
                <>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (answerLocked || !fjAnswerInput.trim()) return;
                      vibrate([40, 30, 60]);
                      const { data: res } = await api.POST("/api/player/final-answer", {
                        body: {
                          playerId: player.playerId,
                          answer: fjAnswerInput.trim(),
                        },
                      });
                      if (res?.ok) setFjAnswerMsg(fjAnswerInput.trim());
                    }}
                    className="flex flex-col gap-4 rounded-3xl border-2 border-[#eeb42f] bg-[#0a2619]/95 p-6 shadow-2xl"
                  >
                    <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-[#eeb42f] px-4 py-1 text-xs font-black tracking-widest text-[#261600] uppercase">
                      <Trophy className="h-3.5 w-3.5" />
                      Final Jeopardy · Step 2
                    </div>
                    <h2 className="text-center font-[var(--font-display)] text-xl font-bold text-[#f9d16b]">
                      {snapshot.final.category}
                    </h2>
                    <div className="rounded-2xl border border-[#255a41] bg-[#071c12]/80 p-3.5 text-base leading-snug font-semibold text-white">
                      {snapshot.final.clue}
                    </div>

                    {answerLocked ? (
                      <div className="flex flex-col gap-3">
                        <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-emerald-400/50 bg-emerald-950/55 px-4 py-4 text-center">
                          <div className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-widest text-emerald-300 uppercase">
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                            Final Answer Locked In
                          </div>
                          {(fjAnswerMsg || fjAnswerInput) && (
                            <p className="text-base font-bold text-white">
                              “{fjAnswerMsg || fjAnswerInput}”
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={isFinalJudging}
                          onClick={async () => {
                            if (isFinalJudging) return;
                            vibrate(25);
                            await api.POST("/api/player/final-answer/unlock", {
                              body: { playerId: player.playerId },
                            });
                            setFjAnswerMsg("");
                          }}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/8 py-3 text-sm font-extrabold text-[#f8f6ec] transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-55"
                        >
                          {isFinalJudging ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin text-[#f9d16b]" />
                              <span>Judging answers…</span>
                            </>
                          ) : (
                            <>
                              <Unlock className="h-4 w-4 text-[#f9d16b]" />
                              <span>Unlock to Edit Answer</span>
                            </>
                          )}
                        </button>
                      </div>
                    ) : (
                      <>
                        <textarea
                          rows={3}
                          maxLength={160}
                          required
                          placeholder="Type your final answer…"
                          value={fjAnswerInput}
                          onChange={(e) => setFjAnswerInput(e.target.value)}
                          className="w-full resize-none rounded-2xl border-2 border-[#255a41] bg-[#071c12] p-3.5 text-base font-bold text-white outline-none focus:border-[#eeb42f]"
                        />
                        <button
                          type="submit"
                          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#d82634] to-[#a71923] py-4 text-lg font-black text-white shadow-lg"
                        >
                          <Send className="h-5 w-5" />
                          Lock In Final Answer
                        </button>
                      </>
                    )}
                  </form>

                  {/* Live Answer Readiness List */}
                  <div className="rounded-2xl border border-[#255a41] bg-[#0a2619]/90 px-4 py-3">
                    <div className="mb-2 flex items-center justify-between text-[11px] font-extrabold tracking-widest text-[#9ec0ae] uppercase">
                      <span>
                        {waitingAnswers.length === 0 ? "All Answers Locked In" : "Still Writing"}
                      </span>
                      <span className="text-[#f9d16b]">
                        {snapshot.final.answerSubmittedIds.length} / {snapshot.players.length}
                      </span>
                    </div>
                    {waitingAnswers.length === 0 ? (
                      <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                        <span>All answers locked in — eyes on the TV!</span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {waitingAnswers.map((p) => (
                          <span
                            key={p.id}
                            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-2.5 py-1 text-xs font-bold text-[#e6efe9]"
                          >
                            <span>{p.avatar}</span>
                            <span>
                              {p.name}
                              {p.id === player.playerId ? " (You)" : ""}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {/* ================= PHASE: FINAL JEOPARDY REVEAL ================= */}
        {phase === "final_answer" && (
          <div className="my-auto flex flex-col items-center gap-3 rounded-3xl border-2 border-[#eeb42f] bg-[#0a2619]/92 p-8 text-center shadow-2xl">
            <Trophy className="h-12 w-12 text-[#eeb42f]" />
            <h2 className="font-[var(--font-display)] text-3xl font-bold text-white">Eyes on the TV!</h2>
            <p className="text-base font-semibold text-[#c5d9cc]">
              The host is revealing Final Jeopardy answers and crowning the winner.
            </p>
            {transitionCountdown > 0 && (
              <div className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-[#eeb42f]/50 bg-[#071c12] px-4 py-1.5 text-xs font-extrabold text-[#f9d16b]">
                <Clock className="h-3.5 w-3.5" />
                <span>Final Results in {transitionCountdown}s…</span>
              </div>
            )}
          </div>
        )}

        {/* ================= PHASE: NORMAL BUZZER ================= */}
        {phase === "buzzer" && (
          <>
            {snapshot?.activeClue && (
              <div className="rounded-2xl border border-[#eeb42f]/40 bg-[#eeb42f]/12 px-4 py-2 text-center text-sm font-extrabold text-[#f9d16b]">
                {snapshot.activeClue.category} · {formatCurrency(snapshot.activeClue.value, currency)}
              </div>
            )}

            <div className="flex flex-1 flex-col items-center justify-center gap-4">
              {isVoicePickTurn ? (
                <div className="flex w-full flex-col gap-4 rounded-3xl border-2 border-[#eeb42f] bg-[#0a2619]/95 p-6 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
                  <div className="mx-auto inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-[#12452b] px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-emerald-200 uppercase">
                    <Sparkles className="h-3.5 w-3.5 text-[#f9d16b]" />
                    <span>Your Pick</span>
                  </div>

                  <div>
                    <h2 className="font-[var(--font-display)] text-3xl leading-tight font-bold text-white">
                      Speak Next Card
                    </h2>
                    <p className="mt-1 text-xs font-semibold text-[#c5d9cc]">
                      Say a category and value, e.g. “Holiday Movies for 200”.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={pickSubmitting}
                    onClick={() => void handleTogglePickRecording()}
                    className={`inline-flex w-full items-center justify-center gap-2.5 rounded-2xl py-4 text-lg font-black shadow-[0_6px_0_rgba(0,0,0,0.35)] transition active:translate-y-0.5 disabled:opacity-55 ${
                      pickRecording
                        ? "border-2 border-rose-300 bg-[#b32025] text-white"
                        : "border-2 border-[#f9d16b] bg-[#eeb42f] text-[#1f1300] hover:bg-[#f6c54f]"
                    }`}
                  >
                    {pickSubmitting ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <span>AI Host is choosing card…</span>
                      </>
                    ) : pickRecording ? (
                      <>
                        <Square className="h-4 w-4 fill-current" />
                        <span>Stop & Pick Card (6s max)</span>
                      </>
                    ) : (
                      <>
                        <Mic className="h-5 w-5" />
                        <span>Tap to Speak Card</span>
                      </>
                    )}
                  </button>

                  {(pickSubmitting || (aiStatus === "picking" && aiState?.answeringPlayerId === player.playerId)) && (
                    <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#eeb42f]/50 bg-[#071c12]/90 px-4 py-2.5 text-xs font-extrabold text-[#f9d16b]">
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                      <span>Got it! AI Host is selecting your card…</span>
                    </div>
                  )}

                  {pickMicError && (
                    <p className="rounded-xl border border-amber-400/40 bg-amber-950/45 px-3 py-2 text-xs font-bold text-amber-200">
                      {pickMicError}
                    </p>
                  )}

                  {pickFeedback && !pickFeedback.ok && (
                    <div
                      className={`rounded-2xl border px-3.5 py-2.5 text-left text-xs font-semibold ${
                        pickFeedback.status === "error"
                          ? "border-rose-400/50 bg-rose-950/55 text-rose-100"
                          : "border-amber-400/50 bg-amber-950/55 text-amber-100"
                      }`}
                    >
                      {pickFeedback.transcript && (
                        <div className="mb-1 font-bold text-white">
                          Heard: “{pickFeedback.transcript}”
                        </div>
                      )}
                      <div>{pickFeedback.reason || "Could not match that card — try another!"}</div>
                    </div>
                  )}

                  <form onSubmit={handlePickTextSubmit} className="flex flex-col gap-2 border-t border-white/10 pt-3 text-left">
                    <label className="text-[10px] font-extrabold tracking-[0.14em] text-[#9ec0ae] uppercase">
                      Or type card pick
                    </label>
                    <div className="flex gap-2">
                      <input
                        ref={pickTextInputRef}
                        type="text"
                        maxLength={120}
                        autoComplete="off"
                        placeholder="Holiday Movies for 200"
                        value={pickTextDraft}
                        onChange={(e) => setPickTextDraft(e.target.value)}
                        className="min-w-0 flex-1 rounded-xl border-2 border-[#255a41] bg-[#071c12] px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-[#eeb42f]"
                      />
                      <button
                        type="submit"
                        disabled={pickSubmitting || pickRecording || !pickTextDraft.trim()}
                        className="inline-flex shrink-0 items-center justify-center rounded-xl bg-[#166534] px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-[#1a7a40] disabled:opacity-40"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    </div>
                  </form>
                </div>
              ) : isAiDdAnsweringMe ? (
                <div className="flex w-full flex-col gap-4 rounded-3xl border-2 border-[#eeb42f] bg-[#0a2619]/95 p-6 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
                  <div className="mx-auto inline-flex items-center gap-1.5 rounded-full border border-[#eeb42f]/55 bg-[#12452b] px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-[#f9d16b] uppercase">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Daily Double · Untimed</span>
                  </div>

                  <div>
                    <h2 className="font-[var(--font-display)] text-2xl leading-tight font-bold text-white sm:text-3xl">
                      Answer When Ready
                    </h2>
                    <p className="mt-1 text-xs font-semibold text-[#c5d9cc]">
                      No timer — record your voice answer or type it below, then lock it in.
                    </p>
                  </div>

                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      disabled={ddAnswerSubmitting}
                      onClick={() => void handleToggleDdRecording()}
                      className={`inline-flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-base font-black shadow-[0_5px_0_rgba(0,0,0,0.35)] transition active:translate-y-0.5 disabled:opacity-50 ${
                        ddRecording
                          ? "border-2 border-rose-300 bg-[#b32025] text-white"
                          : "border-2 border-[#255a41] bg-[#123825] text-[#f9d16b] hover:border-[#eeb42f]/60"
                      }`}
                    >
                      {ddRecording ? (
                        <>
                          <Square className="h-4 w-4 fill-current" />
                          <span>Stop Recording</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-5 w-5" />
                          <span>{ddAudioCapture ? "Re-record Voice Answer" : "Record Voice Answer"}</span>
                        </>
                      )}
                    </button>

                    {ddAudioCapture && !ddRecording && (
                      <div className="flex items-center justify-between rounded-xl border border-emerald-400/45 bg-emerald-950/55 px-3 py-2 text-xs font-extrabold text-emerald-200">
                        <span className="inline-flex items-center gap-1.5">
                          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          Voice answer recorded
                        </span>
                        <button
                          type="button"
                          onClick={() => setDdAudioCapture(null)}
                          className="text-[11px] font-bold text-[#c5d9cc] underline hover:text-white"
                        >
                          Clear
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5 text-left">
                    <label className="text-[10px] font-extrabold tracking-[0.14em] text-[#9ec0ae] uppercase">
                      {ddAudioCapture ? "Or clear recording to type instead" : "Or type your answer"}
                    </label>
                    <input
                      type="text"
                      maxLength={160}
                      autoComplete="off"
                      disabled={ddRecording || Boolean(ddAudioCapture)}
                      placeholder={
                        ddMicUnavailable ? "Type your Daily Double answer…" : "Type answer fallback…"
                      }
                      value={ddTextDraft}
                      onChange={(e) => setDdTextDraft(e.target.value)}
                      className="w-full rounded-2xl border-2 border-[#255a41] bg-[#071c12] px-4 py-3 text-base font-bold text-white outline-none focus:border-[#eeb42f] disabled:opacity-45"
                    />
                  </div>

                  {(ddAnswerError || aiState?.error) && (
                    <p className="rounded-xl border border-amber-400/40 bg-amber-950/45 px-3 py-2 text-xs font-bold text-amber-200">
                      {ddAnswerError || aiState?.error}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={
                      ddAnswerSubmitting ||
                      ddRecording ||
                      (!ddAudioCapture && !ddTextDraft.trim())
                    }
                    onClick={() => void handleDdAnswerSubmit()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#eeb42f] py-4 text-lg font-black text-[#1f1300] shadow-[0_6px_0_#8c5e08] transition hover:bg-[#f6c54f] active:translate-y-0.5 disabled:opacity-45"
                  >
                    {ddAnswerSubmitting ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Lock className="h-5 w-5" />
                    )}
                    <span>{ddAnswerSubmitting ? "Submitting…" : "Lock In & Submit Answer"}</span>
                  </button>
                </div>
              ) : isAiListeningMe && aiWindowEndsAtMs ? (
                (() => {
                  const totalMs = Math.max(1000, aiAnswerWindowSeconds * 1000);
                  const remainingMs = Math.max(0, aiWindowEndsAtMs - aiNowMs);
                  const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
                  return (
                    <div className="flex w-full flex-col gap-4 rounded-3xl border-2 border-[#eeb42f] bg-[#0a2619]/95 p-6 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
                      <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/50 bg-[#12452b] px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-[#f9d16b] uppercase">
                        {micUnavailable ? (
                          <MicOff className="h-3.5 w-3.5" />
                        ) : (
                          <Mic className="h-3.5 w-3.5 animate-pulse" />
                        )}
                        <span>{micUnavailable ? "Type Your Answer" : "You're Live!"}</span>
                      </div>

                      <div className="flex flex-col items-center gap-2">
                        {!micUnavailable && (
                          <div className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-[#eeb42f] bg-[#166534] text-[#f9d16b] shadow-[0_8px_20px_rgba(0,0,0,0.45)]">
                            <Mic className="h-9 w-9 animate-pulse" strokeWidth={2.4} />
                          </div>
                        )}
                        <h2 className="font-[var(--font-display)] text-3xl font-bold tracking-wide text-white uppercase">
                          Speak Your Answer!
                        </h2>
                        <div className="font-mono text-4xl font-black text-[#f9d16b] tabular-nums">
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
                          className="h-full bg-[#eeb42f] transition-[width] duration-100 ease-linear"
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      {micUnavailable ? (
                        <form onSubmit={handleVoiceTextSubmit} className="flex flex-col gap-3 text-left">
                          <p className="rounded-xl border border-amber-400/40 bg-amber-950/45 px-3 py-2 text-center text-xs font-bold text-amber-200">
                            {micNote || "Microphone unavailable on this connection — type your answer below!"}
                          </p>
                          <input
                            type="text"
                            autoFocus
                            maxLength={160}
                            autoComplete="off"
                            placeholder="Type your answer…"
                            value={voiceTextDraft}
                            onChange={(e) => setVoiceTextDraft(e.target.value)}
                            className="w-full rounded-2xl border-2 border-[#255a41] bg-[#071c12] px-4 py-3.5 text-base font-bold text-white outline-none focus:border-[#eeb42f]"
                          />
                          <button
                            type="submit"
                            disabled={voiceSubmitting || !voiceTextDraft.trim()}
                            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#eeb42f] py-4 text-lg font-black text-[#1f1300] shadow-[0_6px_0_#8c5e08] transition active:translate-y-0.5 disabled:opacity-45"
                          >
                            {voiceSubmitting ? (
                              <Loader2 className="h-5 w-5 animate-spin" />
                            ) : (
                              <Send className="h-5 w-5" />
                            )}
                            <span>{voiceSubmitting ? "Submitting…" : "Submit Answer"}</span>
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          disabled={voiceSubmitting || !recorderReady}
                          onClick={handleDoneSpeaking}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#eeb42f] py-4 text-lg font-black text-[#1f1300] shadow-[0_6px_0_#8c5e08] transition hover:bg-[#f6c54f] active:translate-y-0.5 disabled:opacity-50"
                        >
                          {voiceSubmitting ? (
                            <Loader2 className="h-5 w-5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-5 w-5" />
                          )}
                          <span>
                            {voiceSubmitting
                              ? "Uploading…"
                              : recorderReady
                                ? "Done Speaking"
                                : "Starting Mic…"}
                          </span>
                        </button>
                      )}

                      {voiceSubmitError && (
                        <p className="text-xs font-bold text-rose-300">{voiceSubmitError}</p>
                      )}
                    </div>
                  );
                })()
              ) : isAiJudging && aiState ? (
                <div className="flex w-full flex-col items-center gap-3 rounded-3xl border-2 border-[#eeb42f]/70 bg-[#0a2619]/95 px-6 py-8 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)]">
                  <Loader2 className="h-12 w-12 animate-spin text-[#f9d16b]" />
                  <h2 className="font-[var(--font-display)] text-2xl font-bold text-[#f9d16b]">
                    AI Host is judging…
                  </h2>
                  {aiState.answeringPlayerName && (
                    <p className="text-sm font-bold text-[#c5d9cc]">
                      {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
                      {aiState.answeringPlayerName}
                    </p>
                  )}
                  {aiState.transcript && (
                    <p className="w-full rounded-2xl border border-white/10 bg-black/30 px-4 py-2.5 text-base font-bold text-white">
                      “{aiState.transcript}”
                    </p>
                  )}
                </div>
              ) : isAiVerdict && aiState && !isReboundOpen ? (
                <div
                  className={`flex w-full flex-col items-center gap-3 rounded-3xl border-2 px-6 py-7 text-center shadow-[0_18px_40px_rgba(0,0,0,0.5)] ${
                    aiState.verdict === "correct"
                      ? "border-emerald-400 bg-[#092d1e]/95"
                      : "border-rose-400 bg-[#2d1216]/95"
                  }`}
                >
                  {aiState.verdict === "correct" ? (
                    <CheckCircle2 className="h-12 w-12 text-emerald-400" />
                  ) : (
                    <XCircle className="h-12 w-12 text-rose-400" />
                  )}
                  <h2
                    className={`font-[var(--font-display)] text-3xl font-bold ${
                      aiState.verdict === "correct" ? "text-emerald-200" : "text-rose-200"
                    }`}
                  >
                    {aiState.verdict === "correct" ? "Correct!" : "Incorrect"}
                  </h2>
                  {aiState.answeringPlayerName && (
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-3.5 py-1 text-sm font-extrabold text-white">
                      {aiState.answeringPlayerAvatar && (
                        <span className="text-base leading-none">{aiState.answeringPlayerAvatar}</span>
                      )}
                      <span>{aiState.answeringPlayerName}</span>
                    </div>
                  )}
                  {aiState.transcript && (
                    <p className="w-full rounded-2xl border border-white/10 bg-black/25 px-4 py-2.5 text-base font-bold text-[#fff8e7]">
                      “{aiState.transcript}”
                    </p>
                  )}
                  {aiState.verdict === "correct" && aiState.reason && (
                    <p className="text-sm leading-snug font-semibold text-[#e6efe9]/95">
                      {aiState.reason}
                    </p>
                  )}
                </div>
              ) : (() => {
                let stateCls =
                  "border-[#eeb42f] bg-[radial-gradient(circle_at_35%_28%,#ff4757_0%,#c81e32_55%,#84101d_100%)] text-white shadow-[0_14px_0_#5b0912,0_20px_44px_rgba(0,0,0,0.55)] active:translate-y-2.5";
                let IconComp = Bell;
                let mainLabel = "BUZZ IN!";
                let subLabel = activeBuzz
                  ? `Still open (#${(snapshot?.queue.length || 0) + 1} next)`
                  : "Tap as fast as you can";
                let disabled = false;

                if (myQueueEntry) {
                  disabled = true;
                  if (myQueueEntry.status === "active") {
                    stateCls =
                      "border-[#fde68a] bg-[radial-gradient(circle_at_35%_28%,#34d399_0%,#15803d_60%,#0d4f26_100%)] text-white shadow-[0_10px_0_#073218,0_18px_38px_rgba(0,0,0,0.55)]";
                    IconComp = Sparkles;
                    mainLabel = "YOU'RE UP!";
                    subLabel = myQueueEntry.order === 1 ? "1st to buzz!" : `Promoted from #${myQueueEntry.order}`;
                  } else if (myQueueEntry.status === "waiting") {
                    stateCls =
                      "border-[#f9d16b] bg-[radial-gradient(circle_at_35%_28%,#fbbf24_0%,#b45309_65%,#78350f_100%)] text-white shadow-[0_10px_0_#4a2007]";
                    IconComp = Clock;
                    mainLabel = `#${myQueueEntry.order} IN LINE`;
                    const delayStr = `+${(myQueueEntry.deltaMs / 1000).toFixed(2)}s`;
                    subLabel = activeBuzz
                      ? `${delayStr} behind #1 · ${activeBuzz.name} is up`
                      : `${delayStr} behind #1`;
                  } else {
                    stateCls =
                      "border-[#466b59] bg-[radial-gradient(circle_at_35%_28%,#334e42_0%,#1b3026_70%,#0f1d17_100%)] text-[#b7d0c3] shadow-[0_8px_0_#0a140f] cursor-not-allowed";
                    IconComp = Lock;
                    mainLabel = "MISSED";
                    subLabel = "Wait for the next clue";
                  }
                } else if (isAiListeningOther && aiState) {
                  disabled = true;
                  stateCls =
                    "border-[#eeb42f]/75 bg-[radial-gradient(circle_at_35%_28%,#1c5236_0%,#0f3522_70%,#081f13_100%)] text-[#fde68a] shadow-[0_8px_0_#06160e] cursor-not-allowed";
                  IconComp = Mic;
                  mainLabel = "STANDBY";
                  subLabel = `${aiState.answeringPlayerName || "Player"} is speaking…`;
                } else if (isAiDdAnsweringOther && aiState) {
                  disabled = true;
                  stateCls =
                    "border-[#eeb42f]/75 bg-[radial-gradient(circle_at_35%_28%,#1c5236_0%,#0f3522_70%,#081f13_100%)] text-[#fde68a] shadow-[0_8px_0_#06160e] cursor-not-allowed";
                  IconComp = Sparkles;
                  mainLabel = "STANDBY";
                  subLabel = `${aiState.answeringPlayerName || "Player"} is answering the Daily Double…`;
                } else if (!snapshot?.armed || !snapshot?.activeClue) {
                  disabled = true;
                  if (snapshot?.activeClue?.answerRevealed) {
                    stateCls =
                      "border-[#466b59] bg-[radial-gradient(circle_at_35%_28%,#334e42_0%,#1b3026_70%,#0f1d17_100%)] text-[#c8ded2] shadow-[0_8px_0_#0a140f] cursor-not-allowed";
                    IconComp = Eye;
                    mainLabel = "STANDBY";
                    subLabel = "Answer revealed · next card soon";
                  } else if (isAiReading) {
                    stateCls =
                      "border-[#d99b26]/70 bg-[radial-gradient(circle_at_35%_28%,#5c3a0e_0%,#332008_70%,#1d1204_100%)] text-[#fde68a] shadow-[0_8px_0_#140c02] cursor-not-allowed";
                    IconComp = Volume2;
                    mainLabel = "STANDBY";
                    subLabel = snapshot?.activeClue?.isDailyDouble
                      ? "AI Host is reading the Daily Double"
                      : "AI Host is reading — wait for the final word";
                  } else if (snapshot?.activeClue && isWordByWordClue) {
                    stateCls =
                      "border-[#d99b26]/70 bg-[radial-gradient(circle_at_35%_28%,#5c3a0e_0%,#332008_70%,#1d1204_100%)] text-[#fde68a] shadow-[0_8px_0_#140c02] cursor-not-allowed";
                    IconComp = BookOpen;
                    mainLabel = "STANDBY";
                    subLabel = "Wait for the final word on TV";
                  } else if (snapshot?.activeClue && showBuzzCountdown && buzzCountdown > 0) {
                    stateCls =
                      "border-[#f9d16b]/70 bg-[radial-gradient(circle_at_35%_28%,#92400e_0%,#451a03_70%,#271002_100%)] text-[#fde68a] shadow-[0_8px_0_#1a0a01] cursor-not-allowed";
                    IconComp = Clock;
                    mainLabel = "GET READY";
                    subLabel = `Opens in ${buzzCountdown}s`;
                  } else if (snapshot?.activeClue) {
                    stateCls =
                      "border-[#466b59] bg-[radial-gradient(circle_at_35%_28%,#334e42_0%,#1b3026_70%,#0f1d17_100%)] text-[#d4e7dc] shadow-[0_8px_0_#0a140f] cursor-not-allowed";
                    IconComp = showBuzzCountdown ? PauseCircle : BookOpen;
                    mainLabel = showBuzzCountdown ? "PAUSED" : "STANDBY";
                    subLabel = showBuzzCountdown
                      ? "Host paused buzzers"
                      : "Listen — opens after the clue";
                  } else {
                    stateCls =
                      "border-[#466b59] bg-[radial-gradient(circle_at_35%_28%,#334e42_0%,#1b3026_70%,#0f1d17_100%)] text-[#c8ded2] shadow-[0_8px_0_#0a140f] cursor-not-allowed";
                    IconComp = Clock;
                    mainLabel = "STANDBY";
                    subLabel =
                      snapshot?.view === "lobby" || snapshot?.view === "title"
                        ? "Waiting for game to start"
                        : snapshot?.view === "round_transition"
                          ? transitionCountdown > 0
                            ? `Next round in ${transitionCountdown}s…`
                            : "Next round starting soon"
                          : aiHostEnabled && aiStatus === "picking" && aiState
                            ? `AI Host is selecting ${aiState.answeringPlayerName || boardControlPlayer?.name || "player"}’s card…`
                            : aiHostEnabled && boardControlPlayer && boardControlPlayer.id !== player.playerId
                              ? `Waiting for ${boardControlPlayer.name} to pick a card`
                              : "Waiting for a card to be picked";
                  }
                }

                return (
                  <>
                    {noBuzzCountdown !== null && noBuzzCountdown <= 10 && (
                      <div
                        aria-live="polite"
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-sm font-extrabold tabular-nums shadow-[0_6px_18px_rgba(0,0,0,0.4)] ${
                          noBuzzCountdown <= 3
                            ? "border-rose-400/80 bg-[#5a1218]/95 text-rose-100"
                            : "border-[#eeb42f]/70 bg-[#071c12]/90 text-[#f9d16b]"
                        }`}
                      >
                        <Clock className="h-4 w-4 shrink-0" />
                        <span>{noBuzzCountdown}s left to buzz</span>
                      </div>
                    )}
                    {isReboundOpen && aiState && (
                      <div className="flex w-full items-center gap-2.5 rounded-2xl border border-rose-400/60 bg-[#2d1216]/95 px-4 py-2.5 text-left shadow-[0_10px_24px_rgba(0,0,0,0.45)]">
                        <XCircle className="h-5 w-5 shrink-0 text-rose-400" />
                        <div className="min-w-0 flex-1 text-xs leading-snug font-extrabold text-rose-100">
                          {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
                          {aiState.answeringPlayerName || "Player"} missed — buzzers open for rebound!
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={disabled}
                      onPointerDown={handleBuzz}
                      className={`flex h-64 w-64 flex-col items-center justify-center gap-2.5 rounded-full border-[6px] p-6 text-center transition-transform select-none sm:h-72 sm:w-72 ${stateCls}`}
                    >
                      <IconComp className="h-11 w-11 shrink-0" strokeWidth={2.4} />
                      <span className="font-[var(--font-display)] text-3xl leading-none font-bold tracking-wide uppercase">
                        {mainLabel}
                      </span>
                      <span className="max-w-[13rem] text-sm leading-snug font-bold opacity-95">
                        {subLabel}
                      </span>
                    </button>
                  </>
                );
              })()}
            </div>

            {/* Live Mini Queue */}
            <div className="rounded-2xl border border-[#255a41] bg-[#0a2619]/88 p-3.5">
              <div className="mb-2 text-[11px] font-extrabold tracking-widest text-[#9ec0ae] uppercase">
                Press Order This Clue
              </div>
              {!snapshot?.queue.length ? (
                <div className="text-xs font-semibold text-[#9ec0ae]">No one has buzzed in yet</div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {snapshot.queue.map((item) => {
                    const isMe = item.playerId === player.playerId;
                    const timeTag =
                      item.order === 1 ? "1st" : `+${(item.deltaMs / 1000).toFixed(2)}s`;
                    return (
                      <div
                        key={item.playerId}
                        className={`flex items-center gap-2 rounded-xl px-3 py-1.5 text-sm ${
                          item.status === "active"
                            ? "border border-[#eeb42f] bg-emerald-900/50 font-extrabold text-white"
                            : item.status === "wrong"
                              ? "bg-black/20 text-white/40 line-through"
                              : "bg-white/5 text-[#f8f6ec]"
                        }`}
                      >
                        <span className="w-6 font-black text-[#f9d16b]">#{item.order}</span>
                        <span>{item.avatar}</span>
                        <span className="flex-1 truncate">
                          {item.name}
                          {isMe ? " (You)" : ""}
                        </span>
                        <span className="rounded-md bg-black/25 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#f9d16b]">
                          {timeTag}
                        </span>
                        <span className="text-xs font-bold text-[#c5d9cc]">
                          {item.status === "active"
                            ? "UP NOW"
                            : item.status === "wrong"
                              ? "Missed"
                              : "In line"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
        </>
        )}
        </>
        )}
      </div>

      <PlayerGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
