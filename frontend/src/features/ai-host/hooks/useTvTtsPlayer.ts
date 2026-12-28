import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { unlockAudioContext } from "@/utils/sound";
import type { GameSnapshot, WordTiming } from "@/types";
import { mapWordTimingsToDisplayCounts, tokenizeWords } from "../utils/wordTimings";

/**
 * Coordinates TV-side Edge Neural TTS playback, exact WordBoundary reveal,
 * standard non-AI word-by-word reveal, browser autoplay-blocked recovery,
 * and early-arm trailing-audio handoff so the AI host never clips mid-word.
 */
export function useTvTtsPlayer(snapshot: GameSnapshot | null) {
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [revealedWordCount, setRevealedWordCount] = useState(0);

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
    aiHostEnabled: false,
    hasActiveBuzz: false,
  });
  const audioBlockedRef = useRef(false);
  audioBlockedRef.current = audioBlocked;
  const startedReadKeyRef = useRef<string | null>(null);
  const completedReadKeyRef = useRef<string | null>(null);

  const aiHostEnabled = Boolean(snapshot?.aiHostEnabled);
  const aiMicPaused = Boolean(aiHostEnabled && snapshot?.aiMicPaused);
  const aiState = snapshot?.aiState ?? snapshot?.activeClue?.aiState ?? null;
  const aiStatus = aiState?.status ?? "idle";
  const isAiStopStatus =
    aiStatus === "listening" ||
    aiStatus === "dd_answering" ||
    aiStatus === "judging" ||
    aiStatus === "verdict";
  const hasActiveBuzz = Boolean(
    snapshot?.queue?.some((b) => b.status === "active" || b.status === "waiting"),
  );

  liveClueAudioGuardRef.current = {
    clueKey: snapshot?.activeClue?.key ?? null,
    answerRevealed: Boolean(snapshot?.activeClue?.answerRevealed),
    aiMicPaused,
    aiStatus,
    aiHostEnabled,
    hasActiveBuzz,
  };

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

  const retryPendingAudio = useCallback(() => {
    unlockAudioContext();
    const pendingEl = pendingAudioRef.current;
    const startAtMs = pendingAudioStartAtMsRef.current;
    if (pendingEl && pendingEl.paused) {
      if (startAtMs !== null) {
        const rate = Number.isFinite(pendingEl.playbackRate) && pendingEl.playbackRate > 0
          ? pendingEl.playbackRate
          : 1;
        const lateSec = Math.max(0, (Date.now() - startAtMs) / 1000) * rate;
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
          if (err instanceof DOMException && err.name === "NotAllowedError") {
            setAudioBlocked(true);
          }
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

  // Stop trailing TTS audio immediately if someone buzzes in, clue changes, reveals, pauses, or AI advances
  useEffect(() => {
    const trailing = trailingAudioRef.current;
    if (!trailing) return;
    if (
      aiMicPaused ||
      hasActiveBuzz ||
      (aiHostEnabled && isAiStopStatus) ||
      snapshot?.activeClue?.answerRevealed ||
      snapshot?.activeClue?.key !== trailing.clueKey
    ) {
      stopTrailingAudio();
    }
  }, [
    aiHostEnabled,
    aiMicPaused,
    isAiStopStatus,
    hasActiveBuzz,
    snapshot?.activeClue?.answerRevealed,
    snapshot?.activeClue?.key,
    stopTrailingAudio,
  ]);

  const activeClueHasPreparedTts = Boolean(
    snapshot?.activeClue &&
      ((snapshot.activeClue.wordTimings?.length ?? 0) > 0 ||
        (snapshot.activeClue.ttsDurationMs ?? 0) > 0),
  );
  const clueRoundKey =
    snapshot?.roundSeq !== undefined && snapshot?.activeClue?.key
      ? `${snapshot.roundSeq}:${snapshot.activeClue.key}`
      : null;
  const isClueAiReading = Boolean(
    aiHostEnabled &&
      !aiMicPaused &&
      snapshot?.activeClue &&
      !snapshot.activeClue.answerRevealed &&
      (!snapshot.activeClue.isDailyDouble || snapshot.activeClue.ddReady) &&
      aiStatus === "reading",
  );
  if (isClueAiReading && clueRoundKey && completedReadKeyRef.current !== clueRoundKey) {
    startedReadKeyRef.current = clueRoundKey;
  } else if (!clueRoundKey) {
    startedReadKeyRef.current = null;
  }
  const isClueAiTtsActive = Boolean(
    aiHostEnabled &&
      !aiMicPaused &&
      snapshot?.activeClue &&
      !snapshot.activeClue.answerRevealed &&
      (!snapshot.activeClue.isDailyDouble || snapshot.activeClue.ddReady) &&
      !hasActiveBuzz &&
      !isAiStopStatus &&
      clueRoundKey !== null &&
      completedReadKeyRef.current !== clueRoundKey &&
      (aiStatus === "reading" || startedReadKeyRef.current === clueRoundKey),
  );
  const isClueManualVoiceReading = Boolean(
    !aiHostEnabled &&
      snapshot?.activeClue &&
      !snapshot.activeClue.answerRevealed &&
      (!snapshot.activeClue.isDailyDouble || snapshot.activeClue.ddReady) &&
      !hasActiveBuzz &&
      activeClueHasPreparedTts &&
      snapshot.activeClue.wordRevealStartAtMs !== null &&
      clueRoundKey !== null &&
      completedReadKeyRef.current !== clueRoundKey,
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
  const isClueTtsReading = isClueAiTtsActive || isClueManualVoiceReading;
  const isTtsReading = isFinalAiReading || isClueTtsReading;

  const wordRevealStartAtMs = snapshot?.activeClue?.wordRevealStartAtMs ?? null;
  const wordRevealMs = snapshot?.activeClue?.wordRevealMs ?? null;
  const effectiveWordRevealMs = wordRevealMs ?? snapshot?.wordRevealMs ?? 220;
  const ttsPlaybackRate = Math.max(
    0.7,
    Math.min(1.4, Math.round((220 / effectiveWordRevealMs) * 100) / 100),
  );

  const clueWordTokens = useMemo(
    () => tokenizeWords(snapshot?.activeClue?.clue ?? ""),
    [snapshot?.activeClue?.clue],
  );
  const clueWords = useMemo(() => clueWordTokens.map((t) => t.word), [clueWordTokens]);

  const isWordRevealMode = Boolean(
    snapshot?.activeClue &&
      ((!snapshot.activeClue.isDailyDouble && wordRevealMs !== null) ||
        isClueAiReading ||
        isClueManualVoiceReading),
  );
  const isWordRevealActive = Boolean(
    isWordRevealMode &&
      !snapshot?.activeClue?.answerRevealed &&
      !snapshot?.armed &&
      (wordRevealStartAtMs !== null || isClueAiReading),
  );

  // Standard (non-TTS) word-by-word reveal timer
  useEffect(() => {
    if (isClueTtsReading) return;
    if (clueRoundKey && completedReadKeyRef.current === clueRoundKey) {
      setRevealedWordCount(clueWords.length);
      return;
    }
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
  }, [
    isClueTtsReading,
    isWordRevealActive,
    wordRevealStartAtMs,
    wordRevealMs,
    clueWords.length,
    clueRoundKey,
    snapshot?.activeClue?.key,
  ]);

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

  const readingWordTokens = useMemo(
    () => (isFinalAiReading ? tokenizeWords(readingClueText) : clueWordTokens),
    [isFinalAiReading, clueWordTokens, readingClueText],
  );

  const readingRoundKey =
    readingRoundSeq !== null && readingClueKey ? `${readingRoundSeq}:${readingClueKey}` : null;

  useEffect(() => {
    if (
      !isTtsReading ||
      aiMicPaused ||
      !readingClueKey ||
      !readingClueText ||
      readingRoundSeq === null ||
      readingRoundKey === null ||
      readingWordRevealStartAtMs === null
    ) {
      return;
    }
    if (completedReadKeyRef.current === readingRoundKey) {
      setRevealedWordCount(readingWordTokens.length);
      return;
    }
    stopTrailingAudio();
    const total = readingWordTokens.length;
    setRevealedWordCount(0);

    let cancelled = false;
    let currentWordCount = 0;
    let audioFetchFailed = false;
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
        : Math.max(1000, total * effectiveWordRevealMs) * ttsPlaybackRate;

    let audioPlaying = false;
    let startTimeReached = false;
    let audioStartAttempted = false;

    const applySmoothLateSeek = (playAudio: HTMLAudioElement): boolean => {
      const lateSec = Math.max(0, (Date.now() - startAtMs) / 1000) * ttsPlaybackRate;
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
      playAudio.defaultPlaybackRate = ttsPlaybackRate;
      playAudio.playbackRate = ttsPlaybackRate;
      playAudio.onended = () => {
        audioPlaying = false;
        if (pendingAudioRef.current === playAudio) {
          pendingAudioRef.current = null;
          pendingAudioStartAtMsRef.current = null;
          pendingAudioOnPlayRef.current = null;
        }
        if (cancelled) return;
        completedReadKeyRef.current = readingRoundKey;
        updateRevealedWords(total);
      };
      playAudio.onerror = () => {
        audioPlaying = false;
        audioFetchFailed = true;
        if (!cancelled && currentWordCount >= total) {
          completedReadKeyRef.current = readingRoundKey;
        }
      };
      if (playAudio.readyState >= 1) {
        if (!applySmoothLateSeek(playAudio)) {
          completedReadKeyRef.current = readingRoundKey;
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
            completedReadKeyRef.current = readingRoundKey;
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
          if (
            !cancelled &&
            playAudio === audioEl &&
            err instanceof DOMException &&
            err.name === "NotAllowedError"
          ) {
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
          : (Date.now() - startAtMs) * ttsPlaybackRate;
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
      } else if (audioFetchFailed && currentWordCount >= total && !cancelled) {
        completedReadKeyRef.current = readingRoundKey;
      }
    };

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
        audioEl.defaultPlaybackRate = ttsPlaybackRate;
        audioEl.playbackRate = ttsPlaybackRate;
        tryStartAudio();
      })
      .catch(() => {
        // Even if audio fetch fails or is aborted, server-clock word reveal runs smoothly
        audioFetchFailed = true;
        if (!cancelled && currentWordCount >= total) {
          completedReadKeyRef.current = readingRoundKey;
        }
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
      // Early TTS trailing-audio handoff: if buzzers armed slightly before the audio finished,
      // let the final syllable finish smoothly for the same clue instead of cutting off mid-word.
      const guard = liveClueAudioGuardRef.current;
      const guardAiStop =
        guard.aiStatus === "listening" ||
        guard.aiStatus === "dd_answering" ||
        guard.aiStatus === "judging" ||
        guard.aiStatus === "verdict";
      const shouldLetFinish =
        !isFinalAiReading &&
        audioEl !== null &&
        !audioEl.paused &&
        !audioEl.ended &&
        readingClueKey !== null &&
        guard.clueKey === readingClueKey &&
        !guard.answerRevealed &&
        !guard.aiMicPaused &&
        !guard.hasActiveBuzz &&
        (!guard.aiHostEnabled || !guardAiStop);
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
          completedReadKeyRef.current = readingRoundKey;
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
    isTtsReading,
    isFinalAiReading,
    aiMicPaused,
    readingClueKey,
    readingClueText,
    readingRoundSeq,
    readingRoundKey,
    readingWordRevealStartAtMs,
    hasReadingWordTimings,
    readingTtsDurationMs,
    readingWordTokens,
    effectiveWordRevealMs,
    ttsPlaybackRate,
    stopTrailingAudio,
  ]);

  return {
    audioBlocked,
    retryPendingAudio,
    isClueAiReading,
    isFinalAiReading,
    isAiReading,
    isWordRevealMode,
    isWordRevealActive,
    clueWords,
    readingWordTokens,
    revealedWordCount,
  };
}
