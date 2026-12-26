import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  Award,
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Eye,
  Loader2,
  Lock,
  Maximize2,
  Medal,
  Mic,
  MicOff,
  Minimize2,
  PauseCircle,
  QrCode,
  Smartphone,
  Sparkles,
  Target,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  XCircle,
} from "lucide-react";
import { useGameStream } from "../hooks/useGameStream";
import { useBuzzCountdown, useCountdownSeconds } from "../hooks/useBuzzCountdown";
import { SnowCanvas } from "../components/SnowCanvas";
import { SnowCap } from "../components/SnowCap";
import { FestiveMargins } from "../components/FestiveMargins";
import { ChristmasQrCode } from "../components/ChristmasQrCode";
import { HostAccessModal } from "../components/HostAccessModal";
import { ClueIllustration } from "../components/BuiltInIllustrations";
import { formatCurrency, formatRoundLabel } from "../utils/api";
import { formatCompactRank, formatPlaceLabel, rankPlayers } from "../utils/standings";
import {
  sfxBuzz,
  sfxCorrect,
  sfxDailyDouble,
  sfxOpenClue,
  sfxReveal,
  sfxWrong,
  unlockAudioContext,
} from "../utils/sound";
import type { GameSnapshot, StreamEventMeta, WordTiming } from "../types";

function mapWordTimingsToDisplayCounts(
  displayWords: string[],
  timings: WordTiming[],
): number[] {
  const totalDisplay = displayWords.length;
  const totalTimings = timings.length;
  if (totalDisplay === 0 || totalTimings === 0) return [];
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const remaining = displayWords.map(norm);
  const mapped: number[] = [];
  let dispIdx = 0;
  let prevCount = 0;

  for (let i = 0; i < totalTimings; i++) {
    const tNorm = norm(timings[i].text);
    let matchedCount: number | null = null;
    if (tNorm && dispIdx < totalDisplay) {
      const maxLookahead = Math.min(totalDisplay - 1, dispIdx + 3);
      for (let k = dispIdx; k <= maxLookahead; k++) {
        const rem = remaining[k];
        if (!rem) continue;
        if (rem === tNorm) {
          remaining[k] = "";
          dispIdx = k + 1;
          matchedCount = k + 1;
          break;
        }
        if (rem.startsWith(tNorm)) {
          remaining[k] = rem.slice(tNorm.length);
          dispIdx = remaining[k].length === 0 ? k + 1 : k;
          matchedCount = k + 1;
          break;
        }
        if (tNorm.startsWith(rem)) {
          remaining[k] = "";
          dispIdx = k + 1;
          matchedCount = k + 1;
          break;
        }
      }
    }
    if (matchedCount === null) {
      const proportional = Math.round(((i + 1) / totalTimings) * totalDisplay);
      const cap = Math.min(totalDisplay, dispIdx + 1);
      matchedCount = Math.max(prevCount, Math.min(cap, Math.max(1, proportional)));
    }
    prevCount = Math.max(prevCount, Math.min(totalDisplay, matchedCount));
    mapped.push(prevCount);
  }
  if (mapped.length > 0) {
    mapped[mapped.length - 1] = totalDisplay;
  }
  return mapped;
}

interface ClueFlipAnim {
  key: string;
  roundIdx: number;
  catIdx: number;
  clueIdx: number;
  phase: "flipping" | "handoff";
  targetW: number;
  targetH: number;
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  tileFontPx: number;
  frontRadiusPx: number;
  valueLabel: string;
  category: string;
  clue: string;
  image: string;
  imagePosition: "left" | "right";
  isDailyDouble: boolean;
  isDailyDoubleCover: boolean;
  hideClueOnBackFace: boolean;
  metaLabel: string;
}

const CLUE_FLIP_BLEED_PX = 36;
const CLUE_FLIP_BORDER_PX = 6;
const CLUE_FLIP_MS = 600;
const CLUE_HANDOFF_MS = 110;

export function TvDisplay() {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [buzzBanner, setBuzzBanner] = useState<{
    key: string;
    name: string;
    avatar: string;
    order: number;
    deltaMs: number;
  } | null>(null);
  const [flipAnim, setFlipAnim] = useState<ClueFlipAnim | null>(null);
  const [ddNoSpinKey, setDdNoSpinKey] = useState<string | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const soundEnabledRef = useRef(true);
  const lastAnnouncedBuzzRef = useRef<string | null>(null);
  const buzzTimerRef = useRef<number | null>(null);
  const tileRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const hasInitSnapshotRef = useRef(false);
  const prevActiveClueKeyRef = useRef<string | null>(null);
  const flipTimerRef = useRef<number | null>(null);
  const handoffTimerRef = useRef<number | null>(null);
  const pendingAudioRef = useRef<HTMLAudioElement | null>(null);
  const pendingAudioStartAtMsRef = useRef<number | null>(null);
  const pendingAudioOnPlayRef = useRef<(() => void) | null>(null);
  const trailingAudioRef = useRef<{
    audio: HTMLAudioElement;
    objectUrl: string | null;
    clueKey: string | null;
  } | null>(null);
  const liveClueAudioGuardRef = useRef({
    clueKey: null as string | null,
    answerRevealed: false,
    aiMicPaused: false,
    aiStatus: "idle" as string,
  });

  const stopTrailingAudio = useCallback(() => {
    const trailing = trailingAudioRef.current;
    if (!trailing) return;
    trailingAudioRef.current = null;
    trailing.audio.onended = null;
    trailing.audio.onerror = null;
    try {
      trailing.audio.pause();
      trailing.audio.src = "";
    } catch {}
    if (trailing.objectUrl) {
      URL.revokeObjectURL(trailing.objectUrl);
    }
  }, []);

  useEffect(() => () => stopTrailingAudio(), [stopTrailingAudio]);
  const audioBlockedRef = useRef(false);
  audioBlockedRef.current = audioBlocked;

  const retryPendingAudio = useCallback(() => {
    unlockAudioContext();
    const pendingEl = pendingAudioRef.current;
    const startAtMs = pendingAudioStartAtMsRef.current;
    if (pendingEl && pendingEl.paused) {
      if (startAtMs !== null) {
        const lateSec = Math.max(0, (Date.now() - startAtMs) / 1000);
        if (pendingEl.readyState >= 1) {
          if (Number.isFinite(pendingEl.duration) && pendingEl.duration > 0) {
            if (lateSec >= pendingEl.duration - 0.05) {
              if (pendingAudioRef.current === pendingEl) {
                pendingAudioRef.current = null;
                pendingAudioStartAtMsRef.current = null;
                pendingAudioOnPlayRef.current = null;
              }
              setAudioBlocked(false);
              return;
            }
            try {
              pendingEl.currentTime = lateSec;
            } catch {}
          } else if (lateSec > 0.04) {
            try {
              pendingEl.currentTime = lateSec;
            } catch {}
          }
        }
      }
      setAudioBlocked(false);
      void pendingEl
        .play()
        .then(() => {
          pendingAudioOnPlayRef.current?.();
          if (pendingAudioRef.current === pendingEl) {
            pendingAudioRef.current = null;
            pendingAudioStartAtMsRef.current = null;
            pendingAudioOnPlayRef.current = null;
          }
          setAudioBlocked(false);
        })
        .catch((err) => {
          console.warn("[TvDisplay] AI Host audio retry failed after interaction:", err);
          setAudioBlocked(true);
        });
    } else if (audioBlockedRef.current) {
      setAudioBlocked(false);
    }
  }, []);

  useEffect(() => {
    const onUserGesture = () => {
      retryPendingAudio();
    };
    window.addEventListener("pointerdown", onUserGesture, { capture: true });
    window.addEventListener("keydown", onUserGesture, { capture: true });
    return () => {
      window.removeEventListener("pointerdown", onUserGesture, { capture: true });
      window.removeEventListener("keydown", onUserGesture, { capture: true });
    };
  }, [retryPendingAudio]);

  const handleStreamEvent = useCallback((st: GameSnapshot, meta: StreamEventMeta) => {
    soundEnabledRef.current = st.soundEnabled;
    if (meta.type === "buzz" && meta.event) {
      sfxBuzz(st.soundEnabled, meta.event.status === "active");
    } else if (meta.type === "open_clue" && meta.event) {
      if (meta.event.isDailyDouble) sfxDailyDouble(st.soundEnabled);
      else sfxOpenClue(st.soundEnabled);
    } else if (meta.type === "judge" && meta.event) {
      if (meta.event.correct) sfxCorrect(st.soundEnabled);
      else sfxWrong(st.soundEnabled);
    } else if (meta.type === "reveal" || (meta.type === "view" && meta.event?.finalStep === "answer")) {
      sfxReveal(st.soundEnabled);
    } else if (meta.type === "dd_confirmed") {
      sfxOpenClue(st.soundEnabled);
    }
  }, []);

  const { snapshot } = useGameStream("public", handleStreamEvent);
  const showBuzzCountdown = snapshot?.showBuzzCountdown ?? true;
  const transitionCountdown = useBuzzCountdown(snapshot?.transitionEndsAtMs, false);
  const aiHostEnabled = Boolean(snapshot?.aiHostEnabled);
  const aiMicPaused = Boolean(aiHostEnabled && snapshot?.aiMicPaused);
  const aiAnswerWindowSeconds = snapshot?.aiAnswerWindowSeconds ?? 5;
  const aiState = snapshot?.aiState ?? snapshot?.activeClue?.aiState ?? null;
  const aiStatus = aiState?.status ?? "idle";
  liveClueAudioGuardRef.current = {
    clueKey: snapshot?.activeClue?.key ?? null,
    answerRevealed: Boolean(snapshot?.activeClue?.answerRevealed),
    aiMicPaused,
    aiStatus,
  };

  // Stop any trailing TTS audio immediately if someone buzzes in, clue changes, reveals, or pauses
  useEffect(() => {
    const trailing = trailingAudioRef.current;
    if (!trailing) return;
    if (
      aiMicPaused ||
      aiStatus !== "idle" ||
      snapshot?.activeClue?.answerRevealed ||
      snapshot?.activeClue?.key !== trailing.clueKey
    ) {
      stopTrailingAudio();
    }
  }, [
    aiMicPaused,
    aiStatus,
    snapshot?.activeClue?.answerRevealed,
    snapshot?.activeClue?.key,
    stopTrailingAudio,
  ]);
  const isClueAiReading = Boolean(
    aiHostEnabled &&
      !aiMicPaused &&
      snapshot?.activeClue &&
      !snapshot.activeClue.answerRevealed &&
      (!snapshot.activeClue.isDailyDouble || snapshot.activeClue.ddReady) &&
      aiStatus === "reading",
  );
  const isFinalAiReading = Boolean(
    aiHostEnabled &&
      !aiMicPaused &&
      snapshot?.view === "final" &&
      snapshot.final.step === "clue" &&
      aiStatus === "reading" &&
      snapshot.final.clue,
  );
  const isAiReading = Boolean(!aiMicPaused && (isClueAiReading || isFinalAiReading));
  const wordRevealStartAtMs = snapshot?.activeClue?.wordRevealStartAtMs ?? null;
  const wordRevealMs = snapshot?.activeClue?.wordRevealMs ?? null;
  const clueWordTokens = useMemo(() => {
    const text = snapshot?.activeClue?.clue ?? "";
    const tokens: { word: string; start: number }[] = [];
    const regex = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      tokens.push({ word: m[0], start: m.index });
    }
    return tokens;
  }, [snapshot?.activeClue?.clue]);
  const clueWords = useMemo(() => clueWordTokens.map((t) => t.word), [clueWordTokens]);
  const isWordRevealMode = Boolean(
    snapshot?.activeClue &&
      ((!snapshot.activeClue.isDailyDouble && wordRevealMs !== null) || isClueAiReading),
  );
  const isWordRevealActive = Boolean(
    isWordRevealMode &&
      !snapshot?.activeClue?.answerRevealed &&
      !snapshot?.armed &&
      (wordRevealStartAtMs !== null || isClueAiReading),
  );
  const [revealedWordCount, setRevealedWordCount] = useState(0);
  const [aiWindowNowMs, setAiWindowNowMs] = useState(() => Date.now());

  // Smooth countdown clock for AI Host listening banner
  const aiWindowEndsAtMs = aiState?.answerWindowEndsAtMs ?? null;
  useEffect(() => {
    if (!aiHostEnabled || aiStatus !== "listening" || !aiWindowEndsAtMs) return;
    setAiWindowNowMs(Date.now());
    const id = window.setInterval(() => {
      setAiWindowNowMs(Date.now());
    }, 50);
    return () => window.clearInterval(id);
  }, [aiHostEnabled, aiStatus, aiWindowEndsAtMs]);

  // Standard (non-AI) word-by-word reveal timer
  useEffect(() => {
    if (isClueAiReading) return;
    if (!isWordRevealActive || wordRevealStartAtMs === null || wordRevealMs === null) {
      setRevealedWordCount(clueWords.length);
      return;
    }
    const total = clueWords.length;
    const computeCount = () => {
      const elapsed = Date.now() - wordRevealStartAtMs;
      if (elapsed < 0) return 0;
      return Math.min(total, Math.floor(elapsed / wordRevealMs) + 1);
    };
    const initial = computeCount();
    setRevealedWordCount(initial);
    if (initial >= total) return;

    let rafId = 0;
    const tick = () => {
      const next = computeCount();
      setRevealedWordCount((prev) => (prev === next ? prev : next));
      if (next < total) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isClueAiReading, isWordRevealActive, wordRevealStartAtMs, wordRevealMs, clueWords.length, snapshot?.activeClue?.key]);

  // AI Host Mode synced TTS (server-coordinated pre-generated Edge Neural MP3 + exact WordBoundary timings)
  // + word-by-word reveal for regular clues, Daily Doubles, and Final Jeopardy.
  const readingClueKey = isFinalAiReading
    ? `final:${snapshot?.final.category ?? ""}`
    : (snapshot?.activeClue?.key ?? null);
  const readingClueText = isFinalAiReading
    ? (snapshot?.final.clue ?? "")
    : (snapshot?.activeClue?.clue ?? "");
  const readingRoundSeq = snapshot?.roundSeq ?? null;
  const readingWordRevealStartAtMs = isFinalAiReading
    ? (snapshot?.final.wordRevealStartAtMs ?? null)
    : wordRevealStartAtMs;
  const readingWordTimings = isFinalAiReading
    ? (snapshot?.final.wordTimings ?? null)
    : (snapshot?.activeClue?.wordTimings ?? null);
  const readingTtsDurationMs = isFinalAiReading
    ? (snapshot?.final.ttsDurationMs ?? null)
    : (snapshot?.activeClue?.ttsDurationMs ?? null);
  const hasReadingWordTimings = Boolean(readingWordTimings && readingWordTimings.length > 0);
  const readingWordTimingsRef = useRef<WordTiming[] | null>(readingWordTimings);
  readingWordTimingsRef.current = readingWordTimings;
  const readingWordTokens = useMemo(() => {
    if (!isFinalAiReading) return clueWordTokens;
    const tokens: { word: string; start: number }[] = [];
    const regex = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(readingClueText)) !== null) {
      tokens.push({ word: m[0], start: m.index });
    }
    return tokens;
  }, [isFinalAiReading, clueWordTokens, readingClueText]);
  useEffect(() => {
    if (
      !isAiReading ||
      aiMicPaused ||
      !readingClueKey ||
      !readingClueText ||
      readingRoundSeq === null ||
      readingWordRevealStartAtMs === null
    ) {
      return;
    }
    const total = readingWordTokens.length;
    setRevealedWordCount(0);

    let cancelled = false;
    let currentWordCount = 0;
    let rafId = 0;
    let startTimerId: number | null = null;
    let audioEl: HTMLAudioElement | null = null;
    let objectUrl: string | null = null;
    const abortCtrl = new AbortController();

    const clearTimers = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (startTimerId !== null) {
        window.clearTimeout(startTimerId);
        startTimerId = null;
      }
    };

    const updateRevealedWords = (next: number) => {
      const clamped = Math.max(currentWordCount, Math.min(total, next));
      currentWordCount = clamped;
      setRevealedWordCount((prev) => Math.max(prev, clamped));
    };

    let loadedMetaHandler: (() => void) | null = null;

    const cleanupAudio = () => {
      if (audioEl) {
        if (loadedMetaHandler) {
          audioEl.removeEventListener("loadedmetadata", loadedMetaHandler);
          loadedMetaHandler = null;
        }
        audioEl.onended = null;
        audioEl.onerror = null;
        if (pendingAudioRef.current === audioEl) {
          pendingAudioRef.current = null;
          pendingAudioStartAtMsRef.current = null;
          pendingAudioOnPlayRef.current = null;
        }
        try {
          audioEl.pause();
          audioEl.src = "";
        } catch {}
        audioEl = null;
      }
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };

    const startAtMs = readingWordRevealStartAtMs;
    const timings = readingWordTimingsRef.current;
    const mappedCounts =
      timings && timings.length > 0
        ? mapWordTimingsToDisplayCounts(
            readingWordTokens.map((t) => t.word),
            timings,
          )
        : null;
    const linearDurationMs =
      readingTtsDurationMs && readingTtsDurationMs > 0
        ? readingTtsDurationMs
        : Math.max(1000, total * (wordRevealMs ?? 220));

    let audioPlaying = false;
    let startTimeReached = false;
    let audioStartAttempted = false;

    const applySmoothLateSeek = (playAudio: HTMLAudioElement): boolean => {
      const lateSec = Math.max(0, (Date.now() - startAtMs) / 1000);
      if (lateSec <= 0.04) return true;
      if (playAudio.readyState >= 1) {
        if (Number.isFinite(playAudio.duration) && playAudio.duration > 0) {
          if (lateSec >= playAudio.duration - 0.05) {
            return false;
          }
          if (Math.abs(playAudio.currentTime - lateSec) > 0.12) {
            try {
              playAudio.currentTime = lateSec;
            } catch {}
          }
        } else {
          try {
            playAudio.currentTime = lateSec;
          } catch {}
        }
      }
      return true;
    };

    const tryStartAudio = () => {
      if (cancelled || !startTimeReached || !audioEl || audioStartAttempted) return;
      audioStartAttempted = true;
      const playAudio = audioEl;
      playAudio.onended = () => {
        audioPlaying = false;
        if (pendingAudioRef.current === playAudio) {
          pendingAudioRef.current = null;
          pendingAudioStartAtMsRef.current = null;
          pendingAudioOnPlayRef.current = null;
        }
        if (cancelled) return;
        updateRevealedWords(total);
      };
      playAudio.onerror = () => {
        audioPlaying = false;
      };
      if (playAudio.readyState >= 1) {
        if (!applySmoothLateSeek(playAudio)) {
          updateRevealedWords(total);
          return;
        }
      } else {
        loadedMetaHandler = () => {
          if (cancelled || playAudio !== audioEl) return;
          if (!applySmoothLateSeek(playAudio)) {
            try {
              playAudio.pause();
            } catch {}
            audioPlaying = false;
            updateRevealedWords(total);
          }
        };
        playAudio.addEventListener("loadedmetadata", loadedMetaHandler, { once: true });
      }
      pendingAudioRef.current = playAudio;
      pendingAudioStartAtMsRef.current = startAtMs;
      pendingAudioOnPlayRef.current = () => {
        if (!cancelled && playAudio === audioEl) {
          audioPlaying = true;
        }
      };
      void playAudio
        .play()
        .then(() => {
          if (!cancelled && playAudio === audioEl) {
            audioPlaying = true;
            if (pendingAudioRef.current === playAudio) {
              pendingAudioRef.current = null;
              pendingAudioStartAtMsRef.current = null;
              pendingAudioOnPlayRef.current = null;
            }
            setAudioBlocked(false);
          }
        })
        .catch((err) => {
          audioPlaying = false;
          if (!cancelled && playAudio === audioEl) {
            console.warn(
              "[TvDisplay] AI Host audio autoplay blocked by browser — click anywhere on the TV page to enable sound:",
              err,
            );
            setAudioBlocked(true);
          }
        });
    };

    const driveReveal = () => {
      if (cancelled) return;
      const elapsedMs =
        audioPlaying && audioEl && !audioEl.paused
          ? audioEl.currentTime * 1000
          : Date.now() - startAtMs;
      let count = 0;
      if (timings && mappedCounts && timings.length > 0) {
        for (let i = 0; i < timings.length; i++) {
          if (timings[i].offsetMs <= elapsedMs) {
            count = mappedCounts[i];
          } else {
            break;
          }
        }
      } else if (elapsedMs >= 0 && total > 0) {
        count = Math.min(total, Math.floor((elapsedMs / linearDurationMs) * total) + 1);
      }
      if (count > 0) {
        updateRevealedWords(count);
      }
      if (currentWordCount < total && !cancelled) {
        rafId = window.requestAnimationFrame(driveReveal);
      }
    };

    // Prefetch prepared MP3 immediately (0ms server disk hit) during the card flip
    void fetch(`/api/ai/tts?clueText=${encodeURIComponent(readingClueText)}`, {
      signal: abortCtrl.signal,
      cache: "no-store",
    })
      .then((res) => {
        if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        audioEl = new Audio(objectUrl);
        audioEl.preload = "auto";
        tryStartAudio();
      })
      .catch(() => {
        // Even if audio fetch fails or is aborted, server-clock word reveal runs smoothly
      });

    const beginAtStart = () => {
      if (cancelled) return;
      startTimeReached = true;
      tryStartAudio();
      driveReveal();
    };

    const startDelayMs = Math.max(0, startAtMs - Date.now());
    if (startDelayMs <= 0) {
      beginAtStart();
    } else {
      startTimerId = window.setTimeout(() => {
        startTimerId = null;
        beginAtStart();
      }, startDelayMs);
    }

    return () => {
      cancelled = true;
      abortCtrl.abort();
      clearTimers();
      // If buzzers armed slightly before the audio finished, let the final syllable finish
      // smoothly for the same clue instead of cutting off the AI host mid-word.
      const guard = liveClueAudioGuardRef.current;
      const shouldLetFinish =
        !isFinalAiReading &&
        audioEl !== null &&
        !audioEl.paused &&
        !audioEl.ended &&
        readingClueKey !== null &&
        guard.clueKey === readingClueKey &&
        !guard.answerRevealed &&
        !guard.aiMicPaused &&
        guard.aiStatus === "idle";
      if (shouldLetFinish && audioEl) {
        stopTrailingAudio();
        const finishingAudio = audioEl;
        const finishingUrl = objectUrl;
        audioEl = null;
        objectUrl = null;
        if (loadedMetaHandler) {
          finishingAudio.removeEventListener("loadedmetadata", loadedMetaHandler);
          loadedMetaHandler = null;
        }
        if (pendingAudioRef.current === finishingAudio) {
          pendingAudioRef.current = null;
          pendingAudioStartAtMsRef.current = null;
          pendingAudioOnPlayRef.current = null;
        }
        trailingAudioRef.current = {
          audio: finishingAudio,
          objectUrl: finishingUrl,
          clueKey: readingClueKey,
        };
        const finishCleanup = () => {
          if (trailingAudioRef.current?.audio === finishingAudio) {
            stopTrailingAudio();
          } else if (finishingUrl) {
            URL.revokeObjectURL(finishingUrl);
          }
        };
        finishingAudio.onended = finishCleanup;
        finishingAudio.onerror = finishCleanup;
        return;
      }
      cleanupAudio();
    };
  }, [
    isAiReading,
    aiMicPaused,
    isFinalAiReading,
    readingClueKey,
    readingClueText,
    readingRoundSeq,
    hasReadingWordTimings,
    readingWordRevealStartAtMs,
    readingTtsDurationMs,
    wordRevealMs,
    readingWordTokens,
  ]);

  const buzzCountdown = useBuzzCountdown(
    showBuzzCountdown && !isWordRevealActive ? snapshot?.buzzUnlockAtMs : null,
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

  // Trigger a short animated pop-up on the TV whenever someone buzzes in first (or is promoted to up-next)
  const activeBuzzEntry = snapshot?.activeClue && !snapshot.activeClue.isDailyDouble
    ? snapshot.queue.find((b) => b.status === "active") || null
    : null;
  const activeBuzzSig = activeBuzzEntry && snapshot
    ? `${snapshot.roundSeq}:${activeBuzzEntry.playerId}:${activeBuzzEntry.order}`
    : null;

  useEffect(() => {
    if (!activeBuzzSig || !activeBuzzEntry) {
      lastAnnouncedBuzzRef.current = null;
      setBuzzBanner(null);
      if (buzzTimerRef.current) {
        window.clearTimeout(buzzTimerRef.current);
        buzzTimerRef.current = null;
      }
      return;
    }
    if (activeBuzzSig === lastAnnouncedBuzzRef.current) return;
    lastAnnouncedBuzzRef.current = activeBuzzSig;

    setBuzzBanner({
      key: activeBuzzSig,
      name: activeBuzzEntry.name,
      avatar: activeBuzzEntry.avatar,
      order: activeBuzzEntry.order,
      deltaMs: activeBuzzEntry.deltaMs,
    });
    if (buzzTimerRef.current) window.clearTimeout(buzzTimerRef.current);
    buzzTimerRef.current = window.setTimeout(() => {
      setBuzzBanner(null);
      buzzTimerRef.current = null;
    }, 2450);
  }, [activeBuzzSig, activeBuzzEntry]);

  const clearFlipTimers = useCallback(() => {
    if (flipTimerRef.current !== null) {
      window.clearTimeout(flipTimerRef.current);
      flipTimerRef.current = null;
    }
    if (handoffTimerRef.current !== null) {
      window.clearTimeout(handoffTimerRef.current);
      handoffTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (buzzTimerRef.current) window.clearTimeout(buzzTimerRef.current);
      clearFlipTimers();
    };
  }, [clearFlipTimers]);

  // Measure the selected tile synchronously before paint and launch the 3D flip-and-zoom card
  useLayoutEffect(() => {
    if (!snapshot || !snapshot.game) return;
    const nextClue = snapshot.activeClue;
    const nextKey = nextClue?.key ?? null;

    if (!hasInitSnapshotRef.current) {
      hasInitSnapshotRef.current = true;
      prevActiveClueKeyRef.current = nextKey;
      return;
    }

    const prevKey = prevActiveClueKeyRef.current;
    if (nextKey === prevKey) return;
    prevActiveClueKeyRef.current = nextKey;

    clearFlipTimers();

    if (!nextClue) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    // Only animate when transitioning cleanly from the board (activeClue null -> newly selected clue)
    if (prevKey !== null || snapshot.view !== "round" || nextClue.roundIdx !== snapshot.activeRoundIdx) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    const tileEl = tileRefs.current.get(`${nextClue.catIdx}-${nextClue.clueIdx}`);
    if (!tileEl) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    const rect = tileEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      setFlipAnim(null);
      setDdNoSpinKey(null);
      return;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isDdCover = Boolean(nextClue.isDailyDouble && !nextClue.ddReady);
    // Target size extends past all 4 viewport edges so the card border sweeps completely off-screen
    const targetW = vw + CLUE_FLIP_BLEED_PX * 2;
    const targetH = vh + CLUE_FLIP_BLEED_PX * 2;
    const dx = rect.left + rect.width / 2 - vw / 2;
    const dy = rect.top + rect.height / 2 - vh / 2;
    const sx = rect.width / targetW;
    const sy = rect.height / targetH;
    const valueSpan = tileEl.querySelector("span");
    const tileFontPx = valueSpan
      ? parseFloat(window.getComputedStyle(valueSpan).fontSize) || 44
      : 44;
    const tileRadiusPx = parseFloat(window.getComputedStyle(tileEl).borderTopLeftRadius) || 16;
    const frontRadiusPx = Math.min(220, tileRadiusPx / Math.max(Math.min(sx, sy), 0.08));
    const cur = snapshot.game.currency || "$";

    if (isDdCover) {
      setDdNoSpinKey(nextClue.key);
    } else {
      setDdNoSpinKey(null);
    }

    const animKey = nextClue.key;
    setFlipAnim({
      key: animKey,
      roundIdx: nextClue.roundIdx,
      catIdx: nextClue.catIdx,
      clueIdx: nextClue.clueIdx,
      phase: "flipping",
      targetW,
      targetH,
      dx,
      dy,
      sx,
      sy,
      tileFontPx,
      frontRadiusPx,
      valueLabel: formatCurrency(nextClue.value, cur),
      category: nextClue.category,
      clue: nextClue.clue,
      image: nextClue.image || "",
      imagePosition: nextClue.imagePosition || "right",
      isDailyDouble: Boolean(nextClue.isDailyDouble),
      isDailyDoubleCover: isDdCover,
      hideClueOnBackFace: Boolean(
        !nextClue.isDailyDouble &&
          (nextClue.wordRevealStartAtMs != null || nextClue.aiState?.status === "reading"),
      ),
      metaLabel: nextClue.isDailyDouble
        ? `Daily Double · ${formatCurrency(nextClue.wager, cur)}`
        : formatCurrency(nextClue.value, cur),
    });

    flipTimerRef.current = window.setTimeout(() => {
      flipTimerRef.current = null;
      setFlipAnim((curAnim) =>
        curAnim && curAnim.key === animKey ? { ...curAnim, phase: "handoff" } : curAnim
      );
      handoffTimerRef.current = window.setTimeout(() => {
        handoffTimerRef.current = null;
        setFlipAnim((curAnim) => (curAnim && curAnim.key === animKey ? null : curAnim));
      }, CLUE_HANDOFF_MS);
    }, CLUE_FLIP_MS);
  }, [snapshot, clearFlipTimers]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "f") toggleFullscreen();
    };
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKey);
    };
  }, [toggleFullscreen]);

  const currentView = snapshot?.view;
  useEffect(() => {
    if (currentView && currentView !== "title" && currentView !== "lobby") {
      setHostModalOpen(false);
    }
  }, [currentView]);

  if (!snapshot || !snapshot.game) {
    return (
      <div className="bg-christmas-stage flex min-h-screen items-center justify-center text-[#f8f6ec]">
        <div className="text-center">
          <Sparkles className="mx-auto mb-3 h-10 w-10 text-[#eeb42f] animate-pulse" />
          <p className="font-[var(--font-display)] text-2xl text-[#f9d16b]">Connecting to Jeopardy…</p>
        </div>
      </div>
    );
  }

  const { game, view, activeRoundIdx, activePlayerId, playedClues, activeClue, players, queue, snowEnabled, network, final: fin, dailyDouble } = snapshot;
  const currency = game.currency || "$";
  const deckLabel = game.subtitle || game.title;
  const round = game.rounds[activeRoundIdx] || game.rounds[0];
  const activePlayer = players.find((p) => p.id === activePlayerId) || null;
  const leaderScore = players.length > 0 && Math.max(...players.map((p) => p.score)) > 0
    ? Math.max(...players.map((p) => p.score))
    : null;
  const rankedPlayers = view === "game_over" ? rankPlayers(players) : [];
  const champions = rankedPlayers.filter((r) => r.rank === 1);
  const podiumOthers = rankedPlayers.filter((r) => r.rank === 2 || r.rank === 3);
  const remainingPlayers = rankedPlayers.filter((r) => r.rank >= 4);

  return (
    <div className="bg-christmas-stage relative flex h-screen w-screen flex-col overflow-hidden text-[#f8f6ec] select-none">
      <SnowCanvas enabled={snowEnabled} />
      <FestiveMargins snowEnabled={snowEnabled} />
      <div className="lights-strip relative z-20 shrink-0" />

      {/* Subtle hover-only fullscreen trigger (keeps TV 100% pure broadcast) */}
      <button
        onClick={toggleFullscreen}
        title="Toggle Fullscreen (F)"
        className="fixed right-4 top-4 z-[65] flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#071c12]/70 text-[#f8f6ec]/70 opacity-20 backdrop-blur transition hover:opacity-100 hover:border-[#eeb42f]/60 hover:text-[#f9d16b]"
      >
        {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
      </button>

      {/* Unmistakable TV Audio Autoplay Unlock Banner */}
      {aiHostEnabled && audioBlocked && (
        <button
          type="button"
          onClick={retryPendingAudio}
          className="fixed top-5 left-1/2 z-[75] flex -translate-x-1/2 cursor-pointer items-center gap-2.5 rounded-full border-2 border-[#eeb42f] bg-[#092417]/95 px-5 py-2.5 text-sm font-extrabold tracking-wide text-[#f9d16b] shadow-[0_14px_34px_rgba(0,0,0,0.65)] backdrop-blur-sm transition hover:bg-[#113b27]"
        >
          <VolumeX className="h-4 w-4 shrink-0 text-amber-300" />
          <span className="whitespace-nowrap">
            TV Audio Muted by Browser — Click Anywhere to Enable AI Host Voice
          </span>
        </button>
      )}

      {/* Main TV stage with dedicated side & bottom margins so festive decor NEVER goes behind board cards */}
      <main className="relative z-20 flex min-h-0 flex-1 flex-col px-8 pt-7 pb-[clamp(86px,11vh,124px)] lg:px-[148px] xl:px-[184px] 2xl:px-[208px]">
        {/* ================= UNIFIED WELCOME / JOIN SCREEN ================= */}
        {(view === "title" || view === "lobby") && (
          <div className="flex flex-1 flex-col items-center justify-center gap-5">
            <div className="text-center">
              <h1 className="font-[var(--font-display)] text-5xl leading-none font-bold tracking-tight text-white drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)] sm:text-6xl lg:text-7xl">
                {game.title} <span className="text-[#eeb42f]">{game.titleAccent}</span>
              </h1>
              {game.subtitle && (
                <p className="mt-2 text-base font-bold text-[#d7e6dd] drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] sm:text-lg">
                  {game.subtitle}
                </p>
              )}
            </div>

            <div className="relative w-full max-w-4xl rounded-3xl border-2 border-[#eeb42f]/55 bg-[#092417]/88 px-7 py-6 shadow-[0_24px_70px_rgba(0,0,0,0.55)] backdrop-blur sm:px-9 sm:py-7">
              <div className="grid grid-cols-1 items-center gap-7 md:grid-cols-[240px_minmax(0,1fr)] lg:grid-cols-[270px_minmax(0,1fr)]">
                {/* Pure-code dynamic Christmas QR Code */}
                <div className="mx-auto flex w-full max-w-[240px] flex-col items-center gap-2 md:max-w-none">
                  <ChristmasQrCode
                    url={network.buzzerUrl}
                    snowEnabled={snowEnabled}
                    className="w-full"
                  />
                  <span className="text-xs font-extrabold tracking-[0.14em] text-[#f9d16b] uppercase">
                    Scan with Phone Camera
                  </span>
                </div>

                {/* Join Instructions, URL Fallback & Connected Players */}
                <div className="flex flex-col items-center text-center md:items-start md:text-left">
                  <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/35 bg-[#b32025]/40 px-3.5 py-1 text-xs font-extrabold tracking-[0.15em] text-[#f9d16b] uppercase">
                    <Smartphone className="h-3.5 w-3.5" />
                    Join on Home Wi-Fi
                  </div>
                  <p className="text-base font-semibold text-[#c5d9cc] sm:text-lg">
                    Connect to the home Wi-Fi, scan the code, or open:
                  </p>

                  <div className="mt-3 inline-block max-w-full break-all rounded-2xl border-2 border-[#eeb42f]/80 bg-[#06180f] px-5 py-2.5 font-mono text-[clamp(1rem,2vw,1.55rem)] font-black tracking-tight text-[#f9d16b] shadow-[0_10px_24px_rgba(0,0,0,0.42)]">
                    {network.buzzerUrl}
                  </div>

                  <div className="mt-5 w-full">
                    <div className="mb-2 flex items-center justify-center gap-2 text-xs font-extrabold tracking-[0.15em] text-[#9ec0ae] uppercase md:justify-start">
                      <Users className="h-4 w-4 text-[#eeb42f]" />
                      <span>Connected Players ({players.length})</span>
                    </div>
                    <div className="flex min-h-20 flex-wrap items-center justify-center gap-2.5 rounded-2xl border border-dashed border-[#eeb42f]/35 bg-black/20 p-3.5 md:justify-start">
                      {players.length === 0 ? (
                        <span className="text-base font-semibold text-[#9ec0ae] italic">
                          Waiting for players to connect…
                        </span>
                      ) : (
                        players.map((p) => (
                          <div
                            key={p.id}
                            className={`flex items-center gap-2 rounded-full border px-4 py-1.5 text-lg font-extrabold shadow-[0_6px_14px_rgba(0,0,0,0.4)] ${
                              p.online
                                ? "border-[#eeb42f]/60 bg-gradient-to-br from-[#195a3a]/90 to-[#8e171b]/55 text-white"
                                : "border-amber-400/35 bg-[#10241b]/85 text-[#c5d9cc]/80"
                            }`}
                          >
                            {p.online ? (
                              <span
                                title="Connected"
                                className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400"
                              />
                            ) : (
                              <span
                                title="Offline"
                                className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400/75"
                              />
                            )}
                            <span className="text-2xl leading-none">{p.avatar}</span>
                            <span>{p.name}</span>
                            {!p.online && (
                              <span className="rounded-full border border-amber-400/35 bg-amber-950/65 px-2 py-0.5 text-[11px] font-black tracking-wide text-amber-200 uppercase">
                                Offline
                              </span>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="-mt-2 flex w-full max-w-4xl justify-end">
              <button
                type="button"
                onClick={() => setHostModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#071c12]/45 px-3 py-1 text-[11px] font-bold tracking-wide text-[#9ec0ae]/70 backdrop-blur-sm transition hover:border-[#eeb42f]/45 hover:bg-[#092417]/85 hover:text-[#f9d16b]"
              >
                <QrCode className="h-3.5 w-3.5" />
                <span>Host Link</span>
              </button>
            </div>
          </div>
        )}

        {/* ================= BOARD VIEW ================= */}
        {view === "round" && round && (
          <div className="flex min-h-0 flex-1 flex-col gap-4">
            {/* Clean broadcast header */}
            <header className="flex shrink-0 items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3">
                <h2 className="shrink-0 font-[var(--font-display)] text-3xl font-bold text-[#f9d16b] drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] sm:text-4xl">
                  {formatRoundLabel(round, activeRoundIdx)}
                </h2>
                {deckLabel && (
                  <span className="truncate rounded-full border border-white/10 bg-[#071c12]/60 px-3 py-1 text-xs font-bold tracking-wide text-[#9ec0ae]/85">
                    {deckLabel}
                  </span>
                )}
              </div>

              {activePlayer && (
                <div className="inline-flex items-center gap-2.5 rounded-full border border-emerald-400/50 bg-[#092417]/85 px-5 py-2 text-base font-extrabold text-white shadow-lg">
                  <Target className="h-4 w-4 text-emerald-400" />
                  <span className="text-[#9ec0ae] font-bold">Board Control:</span>
                  <span className="text-[#f9d16b]">
                    {activePlayer.avatar} {activePlayer.name}
                  </span>
                </div>
              )}
            </header>

            {aiHostEnabled && aiStatus === "picking" && aiState && (
              <div className="pointer-events-none fixed top-20 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-2xl border-2 border-[#f9d16b] bg-[#092417]/95 px-6 py-3 shadow-[0_16px_40px_rgba(0,0,0,0.6)] backdrop-blur">
                <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#f9d16b]" />
                <span className="font-[var(--font-display)] text-xl font-bold text-[#fff8e7]">
                  AI Host is selecting{" "}
                  {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
                  {aiState.answeringPlayerName || activePlayer?.name || "player"}’s card…
                </span>
              </div>
            )}

            {/* Board Grid + Right-Side Scoreboard */}
            <div className="flex min-h-0 flex-1 gap-5">
              {/* 5x5 Category + Clue Grid */}
              <div
                className="grid min-h-0 flex-1 gap-3"
                style={{
                  gridTemplateColumns: `repeat(${round.categories.length}, minmax(0, 1fr))`,
                  gridTemplateRows: `minmax(72px, 0.95fr) repeat(${Math.max(
                    ...round.categories.map((c) => c.clues.length),
                    1
                  )}, minmax(0, 1fr))`,
                }}
              >
                {/* Category Header Cards with 3D overhanging snow caps */}
                {round.categories.map((cat, cIdx) => (
                  <div
                    key={`cat-${cIdx}`}
                    className="relative flex items-center justify-center rounded-2xl border border-[#eeb42f]/40 bg-gradient-to-b from-[#c9282e] via-[#b32025] to-[#8a1418] px-3 py-3 text-center shadow-[0_5px_0_#660c10,0_10px_22px_rgba(0,0,0,0.3)]"
                  >
                    <SnowCap enabled={snowEnabled} variant={cIdx} />
                    <span className="relative z-10 font-[var(--font-display)] text-base leading-tight font-bold tracking-wide text-[#fff9ea] uppercase drop-shadow sm:text-lg lg:text-xl">
                      {cat.title}
                    </span>
                  </div>
                ))}

                {/* Clue Value Tiles */}
                {Array.from(
                  { length: Math.max(...round.categories.map((c) => c.clues.length), 0) },
                  (_, rowIdx) =>
                    round.categories.map((cat, cIdx) => {
                      const clue = cat.clues[rowIdx];
                      if (!clue) {
                        return <div key={`empty-${cIdx}-${rowIdx}`} />;
                      }
                      const key = `${activeRoundIdx}:${cIdx}:${rowIdx}`;
                      const tileKey = `${cIdx}-${rowIdx}`;
                      const isPlayed = Boolean(playedClues[key]);
                      const isLifting =
                        flipAnim !== null &&
                        flipAnim.roundIdx === activeRoundIdx &&
                        flipAnim.catIdx === cIdx &&
                        flipAnim.clueIdx === rowIdx;
                      return (
                        <div
                          key={key}
                          ref={(el) => {
                            if (el) tileRefs.current.set(tileKey, el);
                            else tileRefs.current.delete(tileKey);
                          }}
                          className={`relative flex items-center justify-center rounded-2xl font-[var(--font-display)] font-bold ${
                            isLifting
                              ? "border border-[#eeb42f]/20 bg-[#05150d]/75 shadow-[inset_0_4px_14px_rgba(0,0,0,0.6)]"
                              : isPlayed
                                ? "border border-[#eeb42f]/15 bg-[#092417]/65 text-[#eeb42f]/20 shadow-inner transition-all duration-300"
                                : "border border-[#f9d16b]/45 bg-gradient-to-b from-[#f7c854] via-[#eeb42f] to-[#d69614] text-[#281600] shadow-[0_5px_0_#8c5e08,0_10px_20px_rgba(0,0,0,0.3)] transition-all duration-300"
                          }`}
                        >
                          <span
                            className={`text-3xl tracking-tight sm:text-4xl lg:text-5xl ${
                              isLifting
                                ? "opacity-0"
                                : isPlayed
                                  ? "line-through"
                                  : "drop-shadow-[0_1px_0_rgba(255,255,255,0.45)]"
                            }`}
                          >
                            {formatCurrency(clue.value, currency)}
                          </span>
                          {isPlayed && !isLifting && (
                            <Check className="absolute right-3 bottom-2.5 h-5 w-5 text-[#eeb42f]/35" />
                          )}
                        </div>
                      );
                    })
                )}
              </div>

              {/* Right-Side Scoreboard Sidebar */}
              <aside className="relative flex w-68 shrink-0 flex-col gap-3 rounded-2xl border border-[#eeb42f]/35 bg-[#071c12]/80 p-4 shadow-[0_16px_36px_rgba(0,0,0,0.45)] backdrop-blur-sm xl:w-80">
                <div className="flex shrink-0 items-center justify-center gap-2 border-b border-white/10 pb-2.5 text-sm font-extrabold tracking-[0.16em] text-[#f9d16b] uppercase">
                  <Trophy className="h-4 w-4 text-[#eeb42f]" />
                  <span>Standings</span>
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
                  {players.length === 0 ? (
                    <div className="py-6 text-center text-sm font-semibold text-[#9ec0ae]">
                      Join at<br />{network.buzzerUrl}
                    </div>
                  ) : (
                    players.map((p) => {
                      const isLeader = leaderScore !== null && p.score === leaderScore;
                      const isPicking = p.id === activePlayerId;
                      return (
                        <div
                          key={p.id}
                          className={`flex flex-col gap-1.5 rounded-xl border px-4 py-3 transition-all ${
                            isPicking
                              ? "border-emerald-400/80 bg-[#12452b]/90 shadow-[0_8px_20px_rgba(0,0,0,0.35)]"
                              : isLeader
                                ? "border-[#eeb42f]/70 bg-[#0c311f]/90 shadow-[0_8px_20px_rgba(0,0,0,0.35)]"
                                : "border-white/10 bg-[#0b2a1b]/80"
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="text-3xl leading-none">{p.avatar}</span>
                            <span className="flex-1 truncate text-xl font-extrabold text-[#f8f6ec] xl:text-2xl">
                              {p.name}
                            </span>
                            {isLeader && <Crown className="h-5 w-5 shrink-0 text-[#eeb42f]" />}
                            {isPicking && <Target className="h-5 w-5 shrink-0 text-emerald-400" />}
                          </div>
                          <div className="flex items-baseline justify-between gap-2">
                            <div
                              className={`font-[var(--font-display)] text-3xl leading-none font-bold xl:text-4xl ${
                                p.score < 0 ? "text-rose-300" : "text-[#f9d16b]"
                              }`}
                            >
                              {formatCurrency(p.score, currency)}
                            </div>
                            <div className="flex items-center gap-1.5">
                              {!p.online && (
                                <span className="rounded-full border border-amber-400/35 bg-amber-950/65 px-2 py-0.5 text-[10px] font-black tracking-wider text-amber-200 uppercase">
                                  Offline
                                </span>
                              )}
                              {isPicking && (
                                <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-extrabold tracking-wider text-emerald-300 uppercase">
                                  Picking
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {snapshot.lastClueResult && (
                  <div className="shrink-0 border-t border-white/10 pt-3">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-extrabold tracking-[0.16em] text-[#9ec0ae] uppercase">
                      {snapshot.lastClueResult.outcome === "correct" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Eye className="h-3.5 w-3.5 text-[#9ec0ae]" />
                      )}
                      <span>Last Card</span>
                    </div>
                    <div
                      className={`rounded-xl border px-3 py-2 shadow-[0_4px_12px_rgba(0,0,0,0.3)] ${
                        snapshot.lastClueResult.outcome === "correct"
                          ? "border-emerald-400/35 bg-[#0c311f]/90"
                          : "border-white/12 bg-[#0b2a1b]/80"
                      }`}
                    >
                      {snapshot.lastClueResult.outcome === "correct" ? (
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-sm font-extrabold text-white">
                              {snapshot.lastClueResult.playerAvatar && (
                                <span className="text-base leading-none">
                                  {snapshot.lastClueResult.playerAvatar}
                                </span>
                              )}
                              <span className="truncate">{snapshot.lastClueResult.playerName}</span>
                            </div>
                            <div className="mt-0.5 text-xs leading-snug font-semibold text-[#c5d9cc]">
                              {snapshot.lastClueResult.cardLabel}
                            </div>
                          </div>
                          {snapshot.lastClueResult.scoreDelta != null && (
                            <span className="shrink-0 rounded-md border border-emerald-400/35 bg-emerald-950/70 px-1.5 py-0.5 font-[var(--font-display)] text-xs font-bold text-emerald-300 tabular-nums">
                              +{formatCurrency(Math.abs(snapshot.lastClueResult.scoreDelta), currency)}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div>
                          <div className="text-sm font-extrabold text-[#e6efe9]">No winner</div>
                          <div className="mt-0.5 text-xs leading-snug font-semibold text-[#9ec0ae]">
                            {snapshot.lastClueResult.cardLabel}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </aside>
            </div>
          </div>
        )}

        {/* ================= ROUND COMPLETE TRANSITION ================= */}
        {view === "round_transition" && round && (
          <div className="flex flex-1 flex-col items-center justify-center">
            <div className="relative w-full max-w-2xl rounded-3xl border-2 border-[#eeb42f]/60 bg-[#092417]/90 px-10 py-9 text-center shadow-2xl backdrop-blur">
              <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/40 bg-[#eeb42f]/15 px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-[#f9d16b] uppercase">
                <Award className="h-3.5 w-3.5" />
                Round Complete
              </div>
              <h2 className="font-[var(--font-display)] text-4xl font-bold text-white sm:text-5xl">
                {formatRoundLabel(round, activeRoundIdx)} Standings
              </h2>

              <div className="mt-6 flex flex-col gap-3">
                {[...players]
                  .sort((a, b) => b.score - a.score)
                  .map((p, idx) => {
                    const isFirst = leaderScore !== null && p.score === leaderScore;
                    return (
                      <div
                        key={p.id}
                        className={`flex items-center gap-4 rounded-2xl border px-5 py-3.5 ${
                          isFirst
                            ? "border-[#eeb42f] bg-gradient-to-r from-[#185a3a]/90 to-[#8e171b]/45 shadow-[0_12px_28px_rgba(0,0,0,0.4)]"
                            : "border-white/15 bg-[#0c311f]/80"
                        }`}
                      >
                        <div className="flex w-9 items-center justify-center font-[var(--font-display)] text-xl font-bold text-[#f9d16b]">
                          {isFirst ? <Crown className="h-6 w-6 text-[#eeb42f]" /> : `#${idx + 1}`}
                        </div>
                        <span className="text-2xl">{p.avatar}</span>
                        <span className="flex-1 text-left text-xl font-extrabold text-white">
                          {p.name}
                        </span>
                        <span
                          className={`font-[var(--font-display)] text-2xl font-bold ${
                            p.score < 0 ? "text-rose-300" : "text-[#f9d16b]"
                          }`}
                        >
                          {formatCurrency(p.score, currency)}
                        </span>
                      </div>
                    );
                  })}
              </div>

              <div className="mt-6 flex flex-col items-center gap-2">
                {transitionCountdown > 0 ? (
                  <div className="inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/60 bg-[#071c12]/90 px-5 py-2 text-sm font-extrabold text-[#f9d16b] shadow-[0_6px_16px_rgba(0,0,0,0.35)]">
                    <Clock className="h-4 w-4" />
                    <span>
                      Starting{" "}
                      {activeRoundIdx + 1 < game.rounds.length
                        ? "Double Jeopardy"
                        : "Final Jeopardy"}{" "}
                      in {transitionCountdown}s…
                    </span>
                  </div>
                ) : (
                  <p className="text-sm font-bold tracking-wide text-[#9ec0ae] uppercase">
                    Up next: {activeRoundIdx + 1 < game.rounds.length ? "Double Jeopardy" : "Final Jeopardy"}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================= FINAL JEOPARDY VIEW ================= */}
        {view === "final" && (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <div className="relative flex w-full max-w-5xl flex-col items-center gap-6 rounded-3xl border-2 border-[#eeb42f]/55 bg-[#092417]/90 px-12 py-10 shadow-2xl backdrop-blur">
              <div className="inline-flex items-center gap-2 text-xs font-extrabold tracking-[0.2em] text-[#eeb42f] uppercase">
                <Trophy className="h-4 w-4" />
                <span>Final Jeopardy</span>
              </div>

              {fin.step === "category" && (
                <>
                  <h2 className="font-[var(--font-display)] text-5xl font-bold text-[#f9d16b] sm:text-6xl">
                    {fin.category}
                  </h2>
                  <p className="max-w-2xl text-xl font-semibold text-[#d7e2d9]">
                    {fin.prompt || "Lock in your secret wagers on your phones!"}
                  </p>
                  <div className="mt-2 flex flex-wrap justify-center gap-3">
                    {players.map((p) => {
                      const locked = fin.wagerSubmittedIds.includes(p.id);
                      return (
                        <div
                          key={p.id}
                          className={`flex items-center gap-3 rounded-2xl border px-5 py-3 ${
                            locked
                              ? "border-emerald-400/75 bg-emerald-950/60 text-emerald-200"
                              : "border-white/15 bg-black/25 text-[#c5d9cc]"
                          }`}
                        >
                          <span className="text-2xl">{p.avatar}</span>
                          <div className="text-left">
                            <div className="font-extrabold text-white">{p.name}</div>
                            <div className="text-xs font-bold">
                              {locked ? "Wager locked in" : "Entering wager…"}
                            </div>
                          </div>
                          {locked && <Check className="h-5 w-5 text-emerald-400" />}
                        </div>
                      );
                    })}
                  </div>
                  {transitionCountdown > 0 && (
                    <div className="inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/60 bg-[#071c12]/90 px-5 py-2 text-sm font-extrabold text-[#f9d16b] shadow-[0_6px_16px_rgba(0,0,0,0.35)]">
                      <Clock className="h-4 w-4" />
                      <span>All wagers locked — clue in {transitionCountdown}s…</span>
                    </div>
                  )}
                </>
              )}

              {fin.step === "clue" && (
                <>
                  <h2 className="-mt-3 font-[var(--font-display)] text-2xl font-bold tracking-wide text-[#f9d16b] uppercase sm:text-3xl">
                    {fin.category}
                  </h2>
                  <p className="max-w-4xl font-[var(--font-display)] text-3xl leading-snug font-bold text-white sm:text-4xl lg:text-5xl">
                    {isFinalAiReading
                      ? readingWordTokens.map((tok, idx) => (
                          <span
                            key={idx}
                            className={`inline transition-opacity duration-150 ${
                              idx < revealedWordCount ? "opacity-100" : "opacity-0"
                            }`}
                          >
                            {tok.word}
                            {idx < readingWordTokens.length - 1 ? " " : ""}
                          </span>
                        ))
                      : fin.clue}
                  </p>
                  {isFinalAiReading && (
                    <div className="inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/50 bg-[#071c12]/85 px-4 py-1.5 text-xs font-extrabold text-[#f9d16b]">
                      <Volume2 className="h-4 w-4" />
                      <span>AI Host reading clue…</span>
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap justify-center gap-3">
                    {players.map((p) => {
                      const done = fin.answerSubmittedIds.includes(p.id);
                      return (
                        <span
                          key={p.id}
                          className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-extrabold ${
                            done
                              ? "border-emerald-400/70 bg-emerald-950/60 text-emerald-200"
                              : "border-white/15 bg-black/25 text-[#9ec0ae]"
                          }`}
                        >
                          <span>{p.avatar}</span>
                          <span>{p.name}</span>
                          {done ? <Check className="h-4 w-4 text-emerald-400" /> : <span>…</span>}
                        </span>
                      );
                    })}
                  </div>
                </>
              )}

              {fin.step === "answer" && (
                <>
                  <div className="text-xs font-extrabold tracking-[0.2em] text-[#9ec0ae] uppercase">
                    Correct Answer
                  </div>
                  <h2 className="font-[var(--font-display)] text-4xl font-bold text-[#f9d16b] sm:text-5xl">
                    {fin.answer}
                  </h2>
                  <div className="mt-2 grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {[...players]
                      .sort((a, b) => b.score - a.score)
                      .map((p) => {
                        const ans = fin.answers[p.id];
                        const wager = fin.wagers[p.id] ?? 0;
                        const status = fin.scored[p.id];
                        const aiVerdict = fin.aiFinalResults?.[p.id] ?? null;
                        const isLeader = leaderScore !== null && p.score === leaderScore;
                        return (
                          <div
                            key={p.id}
                            className={`flex flex-col gap-2 rounded-2xl border p-4 text-left ${
                              status === "correct"
                                ? "border-emerald-400 bg-emerald-950/55"
                                : status === "wrong"
                                  ? "border-rose-400/60 bg-rose-950/40"
                                  : isLeader
                                    ? "border-[#eeb42f] bg-[#0e3824]"
                                    : "border-white/15 bg-[#0b2b1c]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 font-extrabold text-white">
                                <span className="text-xl">{p.avatar}</span>
                                <span className="truncate">{p.name}</span>
                              </div>
                              {isLeader && <Crown className="h-4 w-4 text-[#eeb42f]" />}
                            </div>
                            <div className="rounded-xl border border-[#eeb42f]/35 bg-black/25 px-3 py-2 text-base font-bold text-[#ffe4a1]">
                              {ans ? `“${ans}”` : <span className="text-[#9ec0ae] italic">No answer submitted</span>}
                            </div>
                            {aiVerdict && (
                              <div
                                className={`flex items-start gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-semibold ${
                                  aiVerdict.verdict === "correct"
                                    ? "border-emerald-400/40 bg-emerald-950/50 text-emerald-100"
                                    : "border-rose-400/40 bg-rose-950/45 text-rose-100"
                                }`}
                              >
                                {aiVerdict.verdict === "correct" ? (
                                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                ) : (
                                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                                )}
                                <span className="leading-snug">{aiVerdict.reason}</span>
                              </div>
                            )}
                            <div className="flex items-baseline justify-between pt-1">
                              <span className="text-xs font-bold text-[#9ec0ae]">
                                Wager: {formatCurrency(wager, currency)}
                              </span>
                              <span
                                className={`font-[var(--font-display)] text-2xl font-bold ${
                                  p.score < 0 ? "text-rose-300" : "text-[#f9d16b]"
                                }`}
                              >
                                {formatCurrency(p.score, currency)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                  {transitionCountdown > 0 && (
                    <div className="inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/60 bg-[#071c12]/90 px-5 py-2 text-sm font-extrabold text-[#f9d16b] shadow-[0_6px_16px_rgba(0,0,0,0.35)]">
                      <Clock className="h-4 w-4" />
                      <span>Final Results in {transitionCountdown}s…</span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* ================= FINAL RESULTS / WINNER'S PAGE ================= */}
        {view === "game_over" && (
          <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto py-2">
            <div className="my-auto flex w-full max-w-5xl flex-col items-center gap-5">
              {/* Header */}
              <div className="text-center">
                <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/45 bg-[#071c12]/85 px-4 py-1 text-xs font-extrabold tracking-[0.2em] text-[#f9d16b] uppercase shadow-[0_6px_16px_rgba(0,0,0,0.4)]">
                  <Trophy className="h-3.5 w-3.5 text-[#eeb42f]" />
                  <span>Final Results</span>
                </div>
                <h2 className="font-[var(--font-display)] text-4xl font-bold text-white drop-shadow-[0_4px_12px_rgba(0,0,0,0.5)] sm:text-5xl">
                  {champions.length > 1
                    ? "We Have Co-Champions!"
                    : champions.length === 1
                      ? "Game Champion!"
                      : "Final Standings"}
                </h2>
                {deckLabel && (
                  <p className="mt-1 text-sm font-bold tracking-wide text-[#9ec0ae]/90">
                    {deckLabel}
                  </p>
                )}
              </div>

              {rankedPlayers.length === 0 ? (
                <div className="w-full max-w-lg rounded-3xl border border-white/15 bg-[#092417]/88 px-8 py-10 text-center shadow-[0_18px_42px_rgba(0,0,0,0.48)] backdrop-blur">
                  <p className="text-lg font-bold text-[#c5d9cc]">No players recorded in this game.</p>
                </div>
              ) : (
                <>
                  {/* 1st Place Champion / Co-Champions Hero Card */}
                  {champions.length === 1 ? (
                    <div className="relative flex w-full max-w-3xl flex-col items-center gap-3 rounded-3xl border-2 border-[#f9d16b] bg-gradient-to-br from-[#164f33] via-[#0d3320] to-[#6d1419] px-8 py-7 text-center shadow-[0_24px_60px_rgba(0,0,0,0.58)] sm:px-12 sm:py-8">
                      <div className="inline-flex items-center gap-2 rounded-full border border-[#f9d16b]/65 bg-[#071c12]/80 px-4 py-1 text-xs font-extrabold tracking-[0.18em] text-[#f9d16b] uppercase shadow-[0_4px_12px_rgba(0,0,0,0.4)]">
                        <Crown className="h-4 w-4 text-[#eeb42f]" />
                        <span>{formatPlaceLabel(1, false)}</span>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6">
                        <span className="text-6xl leading-none drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)] sm:text-7xl">
                          {champions[0].player.avatar}
                        </span>
                        <div className="text-center sm:text-left">
                          <div className="font-[var(--font-display)] text-4xl leading-tight font-bold text-white drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)] sm:text-5xl lg:text-6xl">
                            {champions[0].player.name}
                          </div>
                          <div
                            className={`font-[var(--font-display)] text-5xl leading-none font-bold drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)] sm:text-6xl ${
                              champions[0].player.score < 0 ? "text-rose-300" : "text-[#f9d16b]"
                            }`}
                          >
                            {formatCurrency(champions[0].player.score, currency)}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full max-w-4xl rounded-3xl border-2 border-[#f9d16b] bg-gradient-to-br from-[#164f33] via-[#0d3320] to-[#6d1419] px-6 py-6 text-center shadow-[0_24px_60px_rgba(0,0,0,0.58)] sm:px-8 sm:py-7">
                      <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#f9d16b]/65 bg-[#071c12]/80 px-4 py-1 text-xs font-extrabold tracking-[0.18em] text-[#f9d16b] uppercase shadow-[0_4px_12px_rgba(0,0,0,0.4)]">
                        <Crown className="h-4 w-4 text-[#eeb42f]" />
                        <span>Tied 1st · Co-Champions</span>
                      </div>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
                        {champions.map(({ player: p }) => (
                          <div
                            key={p.id}
                            className="flex flex-col items-center gap-1.5 rounded-2xl border border-[#f9d16b]/45 bg-[#071c12]/55 px-5 py-4 shadow-[0_10px_24px_rgba(0,0,0,0.38)]"
                          >
                            <span className="text-5xl leading-none drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)]">
                              {p.avatar}
                            </span>
                            <div className="max-w-full truncate font-[var(--font-display)] text-3xl font-bold text-white">
                              {p.name}
                            </div>
                            <div
                              className={`font-[var(--font-display)] text-4xl leading-none font-bold ${
                                p.score < 0 ? "text-rose-300" : "text-[#f9d16b]"
                              }`}
                            >
                              {formatCurrency(p.score, currency)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 2nd & 3rd Place Podium Row */}
                  {podiumOthers.length > 0 && (
                    <div
                      className={`grid w-full max-w-4xl gap-4 ${
                        podiumOthers.length === 1
                          ? "max-w-md grid-cols-1"
                          : "grid-cols-1 sm:grid-cols-2"
                      }`}
                    >
                      {podiumOthers.map(({ player: p, rank, isTied }) => {
                        const isSecond = rank === 2;
                        return (
                          <div
                            key={p.id}
                            className={`flex items-center gap-4 rounded-2xl border-2 px-6 py-4 shadow-[0_14px_34px_rgba(0,0,0,0.48)] ${
                              isSecond
                                ? "border-slate-300/75 bg-gradient-to-b from-[#1a3a30] to-[#0b2318]"
                                : "border-amber-600/80 bg-gradient-to-b from-[#2b2619] to-[#0e2017]"
                            }`}
                          >
                            <div
                              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border bg-[#071c12]/80 ${
                                isSecond
                                  ? "border-slate-300/50 text-slate-200"
                                  : "border-amber-500/55 text-amber-400"
                              }`}
                            >
                              {isSecond ? (
                                <Medal className="h-6 w-6" />
                              ) : (
                                <Award className="h-6 w-6" />
                              )}
                            </div>
                            <span className="text-4xl leading-none">{p.avatar}</span>
                            <div className="min-w-0 flex-1 text-left">
                              <div
                                className={`text-[11px] font-extrabold tracking-[0.16em] uppercase ${
                                  isSecond ? "text-slate-300" : "text-amber-400"
                                }`}
                              >
                                {formatPlaceLabel(rank, isTied)}
                              </div>
                              <div className="truncate font-[var(--font-display)] text-2xl font-bold text-white sm:text-3xl">
                                {p.name}
                              </div>
                            </div>
                            <div
                              className={`shrink-0 font-[var(--font-display)] text-3xl font-bold sm:text-4xl ${
                                p.score < 0
                                  ? "text-rose-300"
                                  : isSecond
                                    ? "text-slate-100"
                                    : "text-amber-300"
                              }`}
                            >
                              {formatCurrency(p.score, currency)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Remaining Players (4th Place Onward) */}
                  {remainingPlayers.length > 0 && (
                    <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-white/15 bg-[#071c12]/85 shadow-[0_12px_30px_rgba(0,0,0,0.42)] backdrop-blur-sm">
                      <div className="border-b border-white/10 px-5 py-2 text-center text-[11px] font-extrabold tracking-[0.18em] text-[#9ec0ae] uppercase">
                        Other Finalists
                      </div>
                      <div className="divide-y divide-white/8">
                        {remainingPlayers.map(({ player: p, rank, isTied }) => (
                          <div
                            key={p.id}
                            className="flex items-center gap-4 px-5 py-3"
                          >
                            <span className="w-14 shrink-0 font-[var(--font-display)] text-lg font-bold text-[#9ec0ae]">
                              {formatCompactRank(rank, isTied)}
                            </span>
                            <span className="text-2xl leading-none">{p.avatar}</span>
                            <span className="min-w-0 flex-1 truncate text-xl font-extrabold text-white">
                              {p.name}
                            </span>
                            <span
                              className={`shrink-0 font-[var(--font-display)] text-2xl font-bold ${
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
                </>
              )}
            </div>
          </div>
        )}
      </main>

      {/* ================= FULL-SCREEN CLUE & DAILY DOUBLE BROADCAST OVERLAY ================= */}
      {activeClue && (!flipAnim || flipAnim.phase === "handoff") && (
        <div className="fixed inset-0 z-40 flex flex-col bg-[radial-gradient(circle_at_50%_40%,#195c3a_0%,#114029_56%,#071c12_100%)] px-8 pt-8 pb-[clamp(64px,8.5vh,98px)]">
          {/* DAILY DOUBLE WAGER GATE (before host reveals DD clue) */}
          {activeClue.isDailyDouble && !activeClue.ddReady && dailyDouble ? (
            <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden">
              {/* Rotating sunburst rays */}
              <div
                aria-hidden="true"
                className={`pointer-events-none fixed inset-0 ${
                  ddNoSpinKey === activeClue.key ? "animate-dd-rays-fade" : "opacity-20"
                }`}
              >
                <div
                  className="animate-dd-rays pointer-events-none absolute top-1/2 left-1/2 h-[150vmax] w-[150vmax]"
                  style={{
                    background:
                      "repeating-conic-gradient(from 0deg, #eeb42f 0deg 10deg, transparent 10deg 20deg)",
                  }}
                />
              </div>

              <div
                className={`${
                  ddNoSpinKey === activeClue.key ? "" : "animate-dd-spin"
                } relative z-10 flex flex-col items-center gap-6 text-center`}
              >
                <div className="relative rounded-3xl border-4 border-[#f9d16b] bg-gradient-to-b from-[#b32025] to-[#6f0f15] px-14 py-7 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
                  <SnowCap enabled={snowEnabled} variant={1} className="-top-[10px] h-[24px]" />
                  <div className="font-[var(--font-display)] text-6xl font-bold tracking-wider text-white drop-shadow sm:text-7xl">
                    DAILY <span className="text-[#f9d16b]">DOUBLE!</span>
                  </div>
                </div>

                {!dailyDouble.introPlaying && (
                  <div className="mt-2 flex flex-col items-center gap-4 rounded-3xl border-2 border-[#eeb42f]/50 bg-[#082215]/92 px-10 py-7 shadow-2xl backdrop-blur">
                    <div className="rounded-full border border-[#eeb42f]/40 bg-[#4b1216] px-5 py-1 text-sm font-extrabold tracking-widest text-[#f9d16b] uppercase">
                      {dailyDouble.category}
                    </div>
                    <p className="text-xl font-bold text-[#d7e2d9]">
                      <span className="text-white">{dailyDouble.playerName || "Player"}</span> · Allowed wager:{" "}
                      <span className="text-[#f9d16b]">
                        {formatCurrency(dailyDouble.minWager, currency)} –{" "}
                        {formatCurrency(dailyDouble.maxWager, currency)}
                      </span>
                    </p>
                    <div
                      className={`inline-flex items-center gap-3 rounded-2xl border-2 px-7 py-4 text-2xl font-black ${
                        dailyDouble.submitted
                          ? "border-emerald-400 bg-emerald-950/70 text-emerald-200"
                          : "border-[#eeb42f]/60 bg-[#eeb42f]/12 text-[#ffe4a1]"
                      }`}
                    >
                      <Smartphone className="h-6 w-6" />
                      {dailyDouble.submitted && dailyDouble.wager != null ? (
                        <span>Wager Locked In: {formatCurrency(dailyDouble.wager, currency)}!</span>
                      ) : (
                        <span>Waiting for {dailyDouble.playerName || "player"} to wager on their phone…</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* REGULAR CLUE OR REVEALED DAILY DOUBLE CLUE */
            <div className="relative mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col justify-between gap-6">
              {/* Corner No-Buzz Countdown Clock (appears from 10s down to 0) */}
              {noBuzzCountdown !== null && noBuzzCountdown <= 10 && (
                <div
                  aria-live="polite"
                  className={`pointer-events-none fixed top-6 right-7 z-50 flex items-center gap-2.5 rounded-2xl border-2 px-4 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur transition-colors ${
                    noBuzzCountdown <= 3
                      ? "border-rose-400/85 bg-[#5a1218]/95 text-rose-100"
                      : "border-[#eeb42f]/75 bg-[#071c12]/92 text-[#f9d16b]"
                  }`}
                >
                  <Clock className="h-6 w-6 shrink-0" />
                  <span className="font-[var(--font-display)] text-3xl leading-none font-bold tabular-nums">
                    {noBuzzCountdown}s
                  </span>
                </div>
              )}

              {/* Top Meta Pills */}
              <div className="flex items-center justify-center gap-4">
                <span className="rounded-full border border-[#eeb42f]/40 bg-[#4b1216] px-6 py-2 text-base font-extrabold tracking-widest text-[#f9d16b] uppercase shadow">
                  {activeClue.category}
                </span>
                <span className="rounded-full border border-[#f9d16b]/50 bg-[#eeb42f]/20 px-6 py-2 font-[var(--font-display)] text-2xl font-bold text-[#f9d16b]">
                  {activeClue.isDailyDouble
                    ? `Daily Double · ${formatCurrency(activeClue.wager, currency)}`
                    : formatCurrency(activeClue.value, currency)}
                </span>
              </div>

              {/* Animated Pop-up Announcing First / Promoted Buzzer */}
              {buzzBanner && !(aiHostEnabled && aiStatus !== "idle" && aiStatus !== "reading") && (
                <div
                  key={buzzBanner.key}
                  className="animate-buzz-callout pointer-events-none fixed top-24 left-1/2 z-50 flex items-center gap-4 rounded-3xl border-[3px] border-[#f9d16b] bg-gradient-to-r from-[#0d4a2b] via-[#15623a] to-[#8e171b] px-8 py-4 shadow-[0_22px_54px_rgba(0,0,0,0.68)]"
                >
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#f9d16b]/60 bg-black/25 text-4xl shadow-inner">
                    {buzzBanner.avatar}
                  </div>
                  <div className="text-left">
                    <div className="inline-flex items-center gap-1.5 text-xs font-black tracking-[0.18em] text-[#f9d16b] uppercase">
                      <Bell className="h-3.5 w-3.5" />
                      {buzzBanner.order === 1
                        ? "Buzzed In First!"
                        : `Up Next · #${buzzBanner.order} (+${(buzzBanner.deltaMs / 1000).toFixed(2)}s)`}
                    </div>
                    <div className="font-[var(--font-display)] text-4xl leading-tight font-bold text-white drop-shadow">
                      {buzzBanner.name}
                    </div>
                  </div>
                </div>
              )}

              {/* Clue + Optional Side Image */}
              <div
                className={`flex min-h-0 flex-1 items-center justify-center gap-10 ${
                  activeClue.image && activeClue.imagePosition === "left" ? "flex-row-reverse" : "flex-row"
                }`}
              >
                <div className="flex max-w-4xl flex-1 flex-col items-center gap-6 text-center">
                  <p
                    className={`font-[var(--font-display)] leading-snug font-bold text-white drop-shadow-[0_4px_14px_rgba(0,0,0,0.45)] ${
                      activeClue.clue.length > 110
                        ? "text-3xl sm:text-4xl lg:text-[2.75rem]"
                        : "text-4xl sm:text-5xl lg:text-6xl"
                    }`}
                  >
                    {isWordRevealMode
                      ? clueWords.map((word, idx) => (
                          <span
                            key={idx}
                            className={`inline transition-opacity duration-150 ${
                              !isWordRevealActive || idx < revealedWordCount
                                ? "opacity-100"
                                : "opacity-0"
                            }`}
                          >
                            {word}
                            {idx < clueWords.length - 1 ? " " : ""}
                          </span>
                        ))
                      : activeClue.clue}
                  </p>

                  {activeClue.answerRevealed && activeClue.answer && (
                    <div className="rounded-2xl border-2 border-[#f9d16b] bg-[#0a2c1c]/95 px-9 py-5 shadow-[0_18px_42px_rgba(0,0,0,0.55)]">
                      <div className="mb-1 text-xs font-extrabold tracking-[0.2em] text-[#eeb42f] uppercase">
                        Answer
                      </div>
                      <div className="font-[var(--font-display)] text-3xl font-bold text-[#fff8e7] sm:text-4xl">
                        {activeClue.answer}
                      </div>
                    </div>
                  )}

                  {/* Live AI Host Status & Verdict Overlays */}
                  {aiHostEnabled && !activeClue.isDailyDouble && aiState && aiStatus === "listening" && (() => {
                    const totalMs = Math.max(1000, aiAnswerWindowSeconds * 1000);
                    const remainingMs = aiState.answerWindowEndsAtMs
                      ? Math.max(0, aiState.answerWindowEndsAtMs - aiWindowNowMs)
                      : 0;
                    const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
                    return (
                      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border-2 border-[#eeb42f] bg-[#0a2c1c]/95 shadow-[0_18px_42px_rgba(0,0,0,0.55)]">
                        <div className="flex items-center justify-between gap-4 px-6 py-4">
                          <div className="flex items-center gap-3.5 text-left">
                            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#eeb42f]/60 bg-[#12452b] text-[#f9d16b]">
                              <Mic className="h-6 w-6 animate-pulse" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-[11px] font-extrabold tracking-[0.18em] text-[#eeb42f] uppercase">
                                AI Host Listening
                              </div>
                              <div className="truncate font-[var(--font-display)] text-2xl font-bold text-white sm:text-3xl">
                                {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
                                {aiState.answeringPlayerName || "Player"} is speaking…
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 font-mono text-2xl font-black text-[#f9d16b] tabular-nums">
                            {(remainingMs / 1000).toFixed(1)}s
                          </div>
                        </div>
                        {aiState.error && (
                          <div className="border-t border-amber-400/30 bg-amber-950/65 px-6 py-2 text-center text-sm font-extrabold text-amber-200">
                            {aiState.error}
                          </div>
                        )}
                        <div className="h-2 w-full bg-black/40">
                          <div
                            className="h-full bg-[#eeb42f] transition-[width] duration-75 ease-linear"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })()}

                  {aiHostEnabled && activeClue.isDailyDouble && aiState && aiStatus === "dd_answering" && (
                    <div className="w-full max-w-2xl rounded-2xl border-2 border-[#eeb42f] bg-[#0a2c1c]/95 px-6 py-4 shadow-[0_18px_42px_rgba(0,0,0,0.55)]">
                      <div className="flex items-center justify-center gap-3.5">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#eeb42f]/60 bg-[#12452b] text-[#f9d16b]">
                          <Mic className="h-5 w-5" />
                        </div>
                        <div className="font-[var(--font-display)] text-2xl font-bold text-white sm:text-3xl">
                          {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
                          {aiState.answeringPlayerName || "Player"} is answering the Daily Double…
                        </div>
                      </div>
                      {aiState.error && (
                        <p className="mt-2.5 rounded-xl border border-amber-400/35 bg-amber-950/60 px-4 py-1.5 text-center text-sm font-extrabold text-amber-200">
                          {aiState.error}
                        </p>
                      )}
                    </div>
                  )}

                  {aiHostEnabled && aiState && aiStatus === "judging" && (
                    <div className="w-full max-w-2xl rounded-2xl border-2 border-[#eeb42f]/70 bg-[#0a2c1c]/95 px-7 py-4 shadow-[0_18px_42px_rgba(0,0,0,0.55)]">
                      <div className="flex items-center justify-center gap-3">
                        <Loader2 className="h-6 w-6 shrink-0 animate-spin text-[#f9d16b]" />
                        <span className="font-[var(--font-display)] text-2xl font-bold text-[#f9d16b] sm:text-3xl">
                          AI Host is judging {aiState.answeringPlayerName || "answer"}…
                        </span>
                      </div>
                      {aiState.transcript && (
                        <p className="mt-2 rounded-xl border border-white/10 bg-black/30 px-4 py-2 text-lg font-bold text-white">
                          “{aiState.transcript}”
                        </p>
                      )}
                    </div>
                  )}

                  {aiHostEnabled && aiState && aiStatus === "verdict" && (
                    <div
                      className={`w-full max-w-2xl rounded-2xl border-2 px-7 py-5 text-left shadow-[0_18px_42px_rgba(0,0,0,0.55)] ${
                        aiState.verdict === "correct"
                          ? "border-emerald-400 bg-[#092d1e]/95"
                          : "border-rose-400 bg-[#2d1216]/95"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          {aiState.verdict === "correct" ? (
                            <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-400" />
                          ) : (
                            <XCircle className="h-7 w-7 shrink-0 text-rose-400" />
                          )}
                          <span
                            className={`font-[var(--font-display)] text-2xl font-bold sm:text-3xl ${
                              aiState.verdict === "correct" ? "text-emerald-200" : "text-rose-200"
                            }`}
                          >
                            {aiState.verdict === "correct" ? "Correct!" : "Incorrect"}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-3 py-1 text-sm font-extrabold text-white">
                          {aiState.answeringPlayerAvatar && (
                            <span className="text-base leading-none">{aiState.answeringPlayerAvatar}</span>
                          )}
                          <span>{aiState.answeringPlayerName || "Player"}</span>
                        </span>
                      </div>
                      {aiState.transcript && (
                        <p className="mt-2.5 rounded-xl border border-white/10 bg-black/25 px-4 py-2 text-lg font-bold text-[#fff8e7]">
                          “{aiState.transcript}”
                        </p>
                      )}
                      {aiState.verdict === "correct" && aiState.reason && (
                        <p className="mt-2 text-base font-semibold text-[#e6efe9]/95">
                          {aiState.reason}
                        </p>
                      )}
                    </div>
                  )}

                  {activeClue.attempts.length > 0 && (
                    <div className="flex flex-wrap justify-center gap-2">
                      {activeClue.attempts.map((a, i) => (
                        <span
                          key={i}
                          className={`rounded-full border px-4 py-1 text-sm font-extrabold ${
                            a.correct
                              ? "border-emerald-400/60 bg-emerald-950/70 text-emerald-200"
                              : "border-rose-400/50 bg-rose-950/60 text-rose-200"
                          }`}
                        >
                          {a.playerName} {a.delta >= 0 ? `+${formatCurrency(a.delta, currency)}` : formatCurrency(a.delta, currency)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {activeClue.image && (
                  <div className="w-[38%] max-w-md shrink-0 rounded-2xl border-2 border-[#eeb42f]/40 bg-black/25 p-3 shadow-2xl">
                    <ClueIllustration src={activeClue.image} />
                  </div>
                )}
              </div>

              {/* Live Buzzer Press Order Bar (only on non-Daily-Double clues) */}
              {!activeClue.isDailyDouble && (
                <div className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-[#eeb42f]/30 bg-[#071c12]/85 px-6 py-3.5 shadow-xl">
                  <span className="inline-flex items-center gap-2 text-xs font-extrabold tracking-[0.15em] text-[#9ec0ae] uppercase tabular-nums">
                    {snapshot.armed ? (
                      <>
                        <Bell className="h-4 w-4 text-emerald-400" />
                        <span>Buzzers Open</span>
                      </>
                    ) : isAiReading ? (
                      <>
                        <Volume2 className="h-4 w-4 text-amber-300" />
                        <span className="text-amber-200">AI Host reading clue…</span>
                      </>
                    ) : isWordRevealActive ? (
                      <>
                        <BookOpen className="h-4 w-4 text-amber-300" />
                        <span className="text-amber-200">Reading clue…</span>
                      </>
                    ) : showBuzzCountdown && buzzCountdown > 0 ? (
                      <>
                        <Clock className="h-4 w-4 text-amber-300" />
                        <span className="text-amber-200">Buzzers open in {buzzCountdown}s…</span>
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 text-rose-400" />
                        <span>Locked</span>
                      </>
                    )}
                  </span>

                  {queue.length === 0 ? (
                    <span className="text-sm font-semibold text-[#9ec0ae] italic">
                      {snapshot.armed
                        ? "Tap your phone to buzz in…"
                        : isAiReading
                          ? "Buzzers unlock on the final word…"
                          : isWordRevealActive
                            ? "Buzzers open on the last word…"
                            : showBuzzCountdown && buzzCountdown > 0
                              ? "Get ready…"
                              : "Waiting for host…"}
                    </span>
                  ) : (
                    queue.map((b) => (
                      <div
                        key={b.playerId}
                        className={`flex items-center gap-2.5 rounded-full border px-4 py-2 text-base font-extrabold transition-all ${
                          b.status === "active"
                            ? "animate-buzz-glow scale-105 border-2 border-[#f9d16b] bg-gradient-to-r from-emerald-700 to-[#b32025]/80 text-white"
                            : b.status === "wrong"
                              ? "border-dashed border-white/15 bg-black/30 text-white/40 line-through"
                              : "border-white/20 bg-white/10 text-[#f8f6ec]"
                        }`}
                      >
                        <span className="font-[var(--font-display)] text-[#f9d16b]">#{b.order}</span>
                        <span className="text-lg">{b.avatar}</span>
                        <span>{b.name}</span>
                        {b.status === "active" ? (
                          <span className="rounded-full bg-[#f9d16b] px-2 py-0.5 text-[11px] font-black text-[#261600] uppercase">
                            Up Now
                          </span>
                        ) : b.status === "waiting" ? (
                          <span className="text-xs font-bold text-[#c5d9cc]">
                            +{(b.deltaMs / 1000).toFixed(2)}s
                          </span>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================= 3D TILE FLIP-AND-ZOOM TRANSITION LAYER ================= */}
      {flipAnim && (
        <div
          aria-hidden="true"
          className="clue-flip-perspective pointer-events-none fixed inset-0 z-40 flex items-center justify-center overflow-hidden"
        >
          {/* Deep-green radial backdrop fades in over the visible board during the flip */}
          {flipAnim.phase === "flipping" && (
            <div className="animate-clue-backdrop-in fixed inset-0 bg-[radial-gradient(circle_at_50%_40%,#195c3a_0%,#114029_56%,#071c12_100%)]" />
          )}

          {/* Flying 3D card centered over the viewport; expands past all 4 edges so the border clears out of view */}
          <div
            className={
              flipAnim.phase === "handoff"
                ? "animate-clue-handoff-out relative shrink-0"
                : "relative shrink-0"
            }
            style={{
              width: `${flipAnim.targetW}px`,
              height: `${flipAnim.targetH}px`,
            }}
          >
            <div
              key={flipAnim.key}
              className="clue-flip-card relative h-full w-full"
              style={
                flipAnim.phase === "handoff"
                  ? { animation: "none", transform: "translate3d(0, 0, 0) scale(1, 1) rotateY(180deg)" }
                  : ({
                      "--flip-dx": `${flipAnim.dx}px`,
                      "--flip-dy": `${flipAnim.dy}px`,
                      "--flip-sx": `${flipAnim.sx}`,
                      "--flip-sy": `${flipAnim.sy}`,
                    } as CSSProperties)
              }
            >
              {/* FRONT FACE: exact gold $value board tile */}
              <div
                className="clue-flip-face clue-flip-front flex items-center justify-center border-[8px] border-[#f9d16b]/65 bg-gradient-to-b from-[#f7c854] via-[#eeb42f] to-[#d69614] text-[#281600] shadow-[0_28px_72px_rgba(0,0,0,0.62)]"
                style={{ borderRadius: `${flipAnim.frontRadiusPx}px` }}
              >
                <span
                  className="whitespace-nowrap font-[var(--font-display)] font-bold tracking-tight drop-shadow-[0_2px_0_rgba(255,255,255,0.45)]"
                  style={{
                    fontSize: `${flipAnim.tileFontPx / flipAnim.sy}px`,
                    transform: `scaleX(${flipAnim.sy / flipAnim.sx})`,
                  }}
                >
                  {flipAnim.valueLabel}
                </span>
              </div>

              {/* BACK FACE: full-bleed deep-green card with bold gold border that expands past all 4 edges */}
              <div
                className="clue-flip-face clue-flip-back rounded-3xl border-[#f9d16b]/85 bg-[#071c12] shadow-[0_30px_80px_rgba(0,0,0,0.7)]"
                style={{ borderWidth: `${CLUE_FLIP_BORDER_PX}px` }}
              >
                {/* Inner viewport-sized content box aligned 1:1 with the live fixed inset-0 overlay (accounting for border width) */}
                <div
                  className="absolute flex flex-col bg-[radial-gradient(circle_at_50%_40%,#195c3a_0%,#114029_56%,#071c12_100%)] px-8 pt-8 pb-[clamp(64px,8.5vh,98px)]"
                  style={{ inset: `${CLUE_FLIP_BLEED_PX - CLUE_FLIP_BORDER_PX}px` }}
                >
                  {flipAnim.isDailyDoubleCover ? (
                    <div className="relative flex flex-1 flex-col items-center justify-center">
                      <div className="relative rounded-3xl border-4 border-[#f9d16b] bg-gradient-to-b from-[#b32025] to-[#6f0f15] px-14 py-7 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
                        <SnowCap enabled={snowEnabled} variant={1} className="-top-[10px] h-[24px]" />
                        <div className="font-[var(--font-display)] text-6xl font-bold tracking-wider text-white drop-shadow sm:text-7xl">
                          DAILY <span className="text-[#f9d16b]">DOUBLE!</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col justify-between gap-6">
                      <div className="flex items-center justify-center gap-4">
                        <span className="rounded-full border border-[#eeb42f]/40 bg-[#4b1216] px-6 py-2 text-base font-extrabold tracking-widest text-[#f9d16b] uppercase shadow">
                          {flipAnim.category}
                        </span>
                        <span className="rounded-full border border-[#f9d16b]/50 bg-[#eeb42f]/20 px-6 py-2 font-[var(--font-display)] text-2xl font-bold text-[#f9d16b]">
                          {flipAnim.metaLabel}
                        </span>
                      </div>
                      <div
                        className={`flex min-h-0 flex-1 items-center justify-center gap-10 ${
                          flipAnim.image && flipAnim.imagePosition === "left"
                            ? "flex-row-reverse"
                            : "flex-row"
                        }`}
                      >
                        <div className="flex max-w-4xl flex-1 flex-col items-center gap-6 text-center">
                          <p
                            className={`font-[var(--font-display)] leading-snug font-bold text-white drop-shadow-[0_4px_14px_rgba(0,0,0,0.45)] ${
                              flipAnim.hideClueOnBackFace ? "opacity-0" : ""
                            } ${
                              flipAnim.clue.length > 110
                                ? "text-3xl sm:text-4xl lg:text-[2.75rem]"
                                : "text-4xl sm:text-5xl lg:text-6xl"
                            }`}
                          >
                            {flipAnim.clue}
                          </p>
                        </div>
                        {flipAnim.image && (
                          <div className="w-[38%] max-w-md shrink-0 rounded-2xl border-2 border-[#eeb42f]/40 bg-black/25 p-3 shadow-2xl">
                            <ClueIllustration src={flipAnim.image} />
                          </div>
                        )}
                      </div>
                      {!flipAnim.isDailyDouble && <div className="h-[62px] shrink-0" />}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ================= AI HOST MIC PAUSED OVERLAY ================= */}
      {snapshot.aiHostEnabled && snapshot.aiMicPaused && (() => {
        const missingSet = new Set(snapshot.aiMissingMicPlayerIds ?? []);
        const missingList = players.filter((p) => missingSet.has(p.id));
        return (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#05140c]/88 p-8 backdrop-blur-sm">
            <div className="flex w-full max-w-2xl flex-col items-center gap-6 rounded-3xl border-2 border-[#eeb42f]/80 bg-[#092417] px-10 py-9 text-center shadow-[0_24px_64px_rgba(0,0,0,0.7)]">
              <div className="flex flex-col items-center gap-3">
                <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/50 bg-amber-950/60 px-4 py-1.5 text-xs font-extrabold tracking-[0.16em] text-amber-200 uppercase">
                  <PauseCircle className="h-4 w-4 text-amber-300" />
                  <span>Game Paused</span>
                </div>
                <h2 className="font-[var(--font-display)] text-4xl font-bold text-white sm:text-5xl">
                  Waiting for Microphones
                </h2>
                <p className="max-w-lg text-base font-semibold text-[#c5d9cc]">
                  AI Host Mode resumes automatically as soon as everyone enables their mic.
                </p>
              </div>

              <div className="flex w-full flex-col gap-2.5">
                {missingList.map((p) => {
                  const statusHint = !p.online
                    ? "Disconnected"
                    : p.micState === "denied"
                      ? "Mic blocked — allow in browser settings"
                      : p.micState === "insecure"
                        ? "Open HTTPS link to enable mic"
                        : 'Tap "Enable Mic" on your phone';
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-4 rounded-2xl border border-amber-400/40 bg-[#1a180d]/90 px-5 py-3.5 text-left shadow-[0_6px_16px_rgba(0,0,0,0.35)]"
                    >
                      <div className="flex min-w-0 items-center gap-3.5">
                        <span className="text-3xl leading-none">{p.avatar}</span>
                        <span className="truncate font-[var(--font-display)] text-2xl font-bold text-white">
                          {p.name}
                        </span>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-400/40 bg-black/30 px-3 py-1 text-xs font-extrabold text-amber-200">
                        {!p.online ? (
                          <WifiOff className="h-3.5 w-3.5 text-amber-300" />
                        ) : (
                          <MicOff className="h-3.5 w-3.5 text-amber-300" />
                        )}
                        <span>{statusHint}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      <HostAccessModal
        open={hostModalOpen}
        onClose={() => setHostModalOpen(false)}
        hostUrl={network.hostUrl}
        snowEnabled={snowEnabled}
      />
    </div>
  );
}
