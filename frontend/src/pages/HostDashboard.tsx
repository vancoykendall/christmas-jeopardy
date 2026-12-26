import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  HelpCircle,
  History,
  Loader2,
  Lock,
  Medal,
  Menu,
  Mic,
  MicOff,
  Minus,
  PauseCircle,
  Plus,
  QrCode,
  RotateCcw,
  SkipForward,
  Smartphone,
  Snowflake,
  Sparkles,
  Trash2,
  Trophy,
  Undo2,
  Unlock,
  Upload,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from "lucide-react";
import { useGameStream } from "../hooks/useGameStream";
import { useBuzzCountdown, useCountdownSeconds } from "../hooks/useBuzzCountdown";
import { api, apiErrorMessage, formatCurrency, formatRoundLabel } from "../utils/api";
import { formatCompactRank, formatPlaceLabel, rankPlayers } from "../utils/standings";
import { HostBoardView } from "../components/HostBoardView";
import { HostAnswerKeyDrawer } from "../components/HostAnswerKeyDrawer";
import { HostEventsDrawer } from "../components/HostEventsDrawer";
import { HostPlayerStrip } from "../components/HostPlayerStrip";
import { HostAccessModal } from "../components/HostAccessModal";
import { HostGuideModal } from "../components/HostGuideModal";
import type { DeckVoiceStatus, GameDeckSummary, GameSnapshot, StreamEventMeta } from "../types";

export function HostDashboard() {
  const [decks, setDecks] = useState<GameDeckSummary[]>([]);
  const [deckVoiceMap, setDeckVoiceMap] = useState<Record<string, DeckVoiceStatus>>({});
  const [toast, setToast] = useState("");

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2400);
  }, []);

  const handleHostStreamEvent = useCallback(
    (_state: GameSnapshot, meta: StreamEventMeta) => {
      if (meta.type !== "voice_prepare_progress" && meta.type !== "voice_prepare_done") return;
      const ev = meta.event;
      if (!ev || typeof ev.deckId !== "string") return;
      const nextStatus: DeckVoiceStatus = {
        deckId: ev.deckId,
        ready: Boolean(ev.ready),
        preparedCount: typeof ev.preparedCount === "number" ? ev.preparedCount : 0,
        totalCount: typeof ev.totalCount === "number" ? ev.totalCount : 0,
        preparing: Boolean(ev.preparing),
        error: typeof ev.error === "string" ? ev.error : null,
      };
      setDeckVoiceMap((prev) => ({ ...prev, [nextStatus.deckId]: nextStatus }));
      setDecks((prev) =>
        prev.map((d) =>
          d.id === nextStatus.deckId
            ? { ...d, voiceReady: nextStatus.ready, voiceStatus: nextStatus }
            : d,
        ),
      );
      if (meta.type === "voice_prepare_done") {
        if (nextStatus.error) {
          flashToast(`Voice prep failed: ${nextStatus.error}`);
        } else if (nextStatus.ready) {
          flashToast("Voice assets ready!");
        }
      }
    },
    [flashToast],
  );

  const { snapshot, connected } = useGameStream("host", handleHostStreamEvent);
  const buzzCountdown = useBuzzCountdown(snapshot?.buzzUnlockAtMs, snapshot?.armed);
  const transitionCountdown = useBuzzCountdown(snapshot?.transitionEndsAtMs, false);
  const questionMode = snapshot?.questionMode ?? "standard";
  const wordRevealMs = snapshot?.wordRevealMs ?? 220;
  const aiHostEnabled = Boolean(snapshot?.aiHostEnabled);
  const activeDeckVoice = snapshot?.activeDeckVoice ?? null;
  const aiSttModel = snapshot?.aiSttModel ?? "google:gemini-3.5-flash-lite";
  const aiCardPickModel = snapshot?.aiCardPickModel ?? "google-decisions:gemini-decision-2";
  const aiJudgeModel = snapshot?.aiJudgeModel ?? "google:gemini-3.8-flash";
  const aiAnswerWindowSeconds = snapshot?.aiAnswerWindowSeconds ?? 5;
  const aiGeminiKeyConfigured = Boolean(snapshot?.aiGeminiKeyConfigured);
  const aiState = snapshot?.aiState ?? snapshot?.activeClue?.aiState ?? null;
  const aiStatus = aiState?.status ?? "idle";
  const aiWindowCountdown = useBuzzCountdown(
    aiHostEnabled && aiStatus === "listening" ? aiState?.answerWindowEndsAtMs : null,
    false,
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
  const isRevealingWords = Boolean(
    snapshot?.activeClue &&
      !snapshot.activeClue.isDailyDouble &&
      !snapshot.activeClue.answerRevealed &&
      !snapshot.armed &&
      (snapshot.activeClue.wordRevealStartAtMs != null || aiStatus === "reading"),
  );
  const [answerKeyOpen, setAnswerKeyOpen] = useState(false);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [endGameConfirmOpen, setEndGameConfirmOpen] = useState(false);
  const [skipPhaseConfirmOpen, setSkipPhaseConfirmOpen] = useState(false);
  const [manualScoreOpen, setManualScoreOpen] = useState(false);
  const [libStatus, setLibStatus] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [ddOverrideWager, setDdOverrideWager] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [boardRoundIdx, setBoardRoundIdx] = useState(0);

  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // Keep the host board on the same round the TV is showing
  const tvRoundIdx = snapshot?.activeRoundIdx ?? 0;
  useEffect(() => {
    setBoardRoundIdx(tvRoundIdx);
  }, [tvRoundIdx]);

  // Reset collapsible manual scoring whenever the active clue changes
  const liveKey = snapshot?.activeClue?.key || null;
  useEffect(() => {
    setManualScoreOpen(false);
  }, [liveKey]);

  const loadLibrary = useCallback(async () => {
    try {
      const { data } = await api.GET("/api/games");
      const loaded = data?.games || [];
      setDecks(loaded);
      setDeckVoiceMap((prev) => {
        const next = { ...prev };
        for (const d of loaded) {
          if (d.voiceStatus) {
            next[d.id] = d.voiceStatus;
          }
        }
        return next;
      });
    } catch {}
  }, []);

  const prepareDeckVoice = useCallback(
    async (deckId: string) => {
      try {
        const { data, error } = await api.POST("/api/host/decks/{deck_id}/prepare-voice", {
          params: { path: { deck_id: deckId } },
        });
        if (error || !data) {
          flashToast(apiErrorMessage(error, "Could not prepare voice assets"));
          return;
        }
        const status = data.status;
        setDeckVoiceMap((prev) => ({ ...prev, [deckId]: status }));
        setDecks((prev) =>
          prev.map((d) =>
            d.id === deckId ? { ...d, voiceReady: status.ready, voiceStatus: status } : d,
          ),
        );
      } catch (err) {
        flashToast(err instanceof Error ? err.message : "Could not prepare voice assets");
      }
    },
    [flashToast],
  );

  const toggleAiHost = useCallback(async () => {
    const { error } = await api.POST("/api/host/settings", {
      body: { aiHostEnabled: !aiHostEnabled },
    });
    if (error) {
      flashToast(apiErrorMessage(error, "Could not update AI Host Mode"));
    }
  }, [aiHostEnabled, flashToast]);

  useEffect(() => {
    if (libraryOpen) {
      setLibStatus(null);
      loadLibrary();
    }
  }, [libraryOpen, loadLibrary]);

  // Close Menu dropdown on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuOpen]);

  // Sync DD override input when a Daily Double opens or receives a phone wager
  const ddKey = snapshot?.activeClue?.isDailyDouble ? snapshot.activeClue.key : null;
  const ddPhoneWager = snapshot?.activeClue?.ddWager ?? null;
  useEffect(() => {
    if (!snapshot?.activeClue?.isDailyDouble) return;
    if (ddPhoneWager !== null) {
      setDdOverrideWager(String(ddPhoneWager));
    } else {
      const maxW = snapshot.activeClue.ddMaxWager || 500;
      const minW = Math.min(5, maxW);
      setDdOverrideWager(String(Math.min(Math.max(snapshot.activeClue.value, minW), maxW)));
    }
  }, [
    ddKey,
    ddPhoneWager,
    snapshot?.activeClue?.isDailyDouble,
    snapshot?.activeClue?.ddMaxWager,
    snapshot?.activeClue?.value,
  ]);

  // Host keyboard shortcuts (N, R, B, Enter, Esc)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (guideOpen) {
          setGuideOpen(false);
          return;
        }
        if (hostModalOpen) {
          setHostModalOpen(false);
          return;
        }
        if (skipPhaseConfirmOpen) {
          setSkipPhaseConfirmOpen(false);
          return;
        }
        if (endGameConfirmOpen) {
          setEndGameConfirmOpen(false);
          return;
        }
        if (libraryOpen) {
          setLibraryOpen(false);
          return;
        }
        if (answerKeyOpen) {
          setAnswerKeyOpen(false);
          return;
        }
        if (eventsOpen) {
          setEventsOpen(false);
          return;
        }
        if (menuOpen) {
          setMenuOpen(false);
          return;
        }
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (!snapshot || guideOpen || hostModalOpen || libraryOpen || eventsOpen || skipPhaseConfirmOpen || endGameConfirmOpen) return;

      if (snapshot.activeClue) {
        const keyLower = e.key.toLowerCase();
        if (!snapshot.activeClue.isDailyDouble) {
          if (keyLower === "n") api.POST("/api/host/buzzer/next").catch(() => {});
          else if (keyLower === "r")
            api.POST("/api/host/buzzer/reset", { body: { armed: true } }).catch(() => {});
          else if (keyLower === "b") api.POST("/api/host/buzzer/toggle-lock").catch(() => {});
        }
        if (e.key === "Enter" && snapshot.activeClue.answerRevealed) {
          e.preventDefault();
          api.POST("/api/host/close-clue", { body: { markPlayed: true } }).catch(() => {});
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [snapshot, guideOpen, hostModalOpen, skipPhaseConfirmOpen, endGameConfirmOpen, libraryOpen, answerKeyOpen, eventsOpen, menuOpen]);

  const handleUploadFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const { data: res, error } = await api.POST("/api/games", {
        body: {
          filename: file.name,
          gameData: parsed,
          loadImmediately: true,
        },
      });
      if (error || !res) {
        throw new Error(apiErrorMessage(error, "Could not load JSON"));
      }
      await loadLibrary();
      const warnText = res.warnings?.length ? ` (${res.warnings.length} schema fix(es) applied)` : "";
      setLibStatus({ kind: "ok", msg: `Saved to library as "${res.filename}" & loaded${warnText}!` });
      flashToast(`Loaded ${res.filename}`);
    } catch (err) {
      setLibStatus({ kind: "err", msg: err instanceof Error ? err.message : "Could not load JSON" });
    }
  };

  if (!snapshot || !snapshot.game) {
    return (
      <div className="bg-christmas-stage flex min-h-screen items-center justify-center text-[#f8f6ec]">
        <p className="font-[var(--font-display)] text-xl text-[#f9d16b]">Loading Host Desk…</p>
      </div>
    );
  }

  const {
    game,
    view,
    activeRoundIdx,
    activePlayerId,
    playedClues,
    activeClue,
    players,
    queue,
    final: fin,
    network,
  } = snapshot;

  const currency = game.currency || "$";
  const deckLabel = game.subtitle || game.title;
  const round = game.rounds[activeRoundIdx] || game.rounds[0];
  const activeBuzz = queue.find((b) => b.status === "active") || null;
  const activePlayer = players.find((p) => p.id === activePlayerId) || null;
  const isGameActive =
    view === "round" || view === "round_transition" || view === "final" || view === "game_over";
  const currentPhaseStep =
    view === "round" || view === "round_transition"
      ? activeRoundIdx
      : view === "final"
        ? game.rounds.length
        : game.rounds.length + (game.finalJeopardy ? 1 : 0);

  let nextPhaseInfo: { label: string; description: string; toastMsg: string } | null = null;
  if (view === "round") {
    const currentLabel = formatRoundLabel(round, activeRoundIdx);
    if (activeRoundIdx + 1 < game.rounds.length) {
      const nextLabel = formatRoundLabel(game.rounds[activeRoundIdx + 1], activeRoundIdx + 1);
      nextPhaseInfo = {
        label: nextLabel,
        description: `Skip the rest of ${currentLabel} and advance to ${nextLabel}? Any unplayed clues will be skipped and the lowest-scoring player will pick first.`,
        toastMsg: `Started ${nextLabel}`,
      };
    } else if (game.finalJeopardy) {
      nextPhaseInfo = {
        label: "Final Jeopardy",
        description: `Skip the rest of ${currentLabel} and advance to Final Jeopardy? Players will be asked to enter their wagers.`,
        toastMsg: "Started Final Jeopardy",
      };
    } else {
      nextPhaseInfo = {
        label: "Final Results",
        description: `Skip the rest of ${currentLabel} and show Final Results?`,
        toastMsg: "Showed Final Results",
      };
    }
  } else if (view === "final") {
    nextPhaseInfo = {
      label: "Final Results",
      description: "Skip the rest of Final Jeopardy and show Final Results?",
      toastMsg: "Showed Final Results",
    };
  }

  const rankedPlayers = view === "game_over" ? rankPlayers(players) : [];

  const answeredFinalCount = players.filter((p) => Boolean(fin.answers[p.id])).length;
  const scoredFinalCount = players.filter((p) => Boolean(fin.scored[p.id])).length;
  const finalTelemetry =
    fin.step === "category"
      ? `${fin.wagerSubmittedIds.length}/${players.length} wagers in`
      : fin.step === "clue"
        ? `${answeredFinalCount}/${players.length} answers in`
        : `${scoredFinalCount}/${players.length} scored`;

  const presenterCard = activeClue ? (
    <div className="overflow-hidden rounded-2xl border border-white/12 bg-[#0c311f] shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
      <div className="px-5 py-4">
        <div className="mb-1 text-[11px] font-extrabold tracking-[0.16em] text-[#9ec0ae] uppercase">
          Clue on TV
        </div>
        <p className="text-base leading-relaxed font-semibold text-[#e6efe9] sm:text-lg">
          {activeClue.clue}
        </p>
      </div>
      {!aiHostEnabled || activeClue.answerRevealed ? (
        <div className="border-t border-[#eeb42f]/45 bg-[#071c12] px-5 py-4">
          <div className="text-[11px] font-extrabold tracking-[0.16em] text-[#eeb42f] uppercase">
            {aiHostEnabled ? "Revealed Answer" : "Private Answer"}
          </div>
          <div className="mt-1 font-[var(--font-display)] text-2xl font-bold text-[#f9d16b] sm:text-3xl">
            {activeClue.answer}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3 border-t border-white/10 bg-[#071c12]/90 px-5 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#9ec0ae]">
            <EyeOff className="h-3.5 w-3.5 shrink-0 text-[#9ec0ae]" />
            <span>Answer hidden in AI Host Mode</span>
          </div>
          <button
            type="button"
            onClick={() => setAnswerKeyOpen(true)}
            className="shrink-0 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] font-extrabold text-[#d7e2d9] transition hover:bg-white/15 hover:text-white"
          >
            Answer Key
          </button>
        </div>
      )}
    </div>
  ) : null;

  const hostEvents = snapshot.hostEvents ?? [];
  const latestEvent =
    hostEvents[0] && hostEvents[0].eventType !== "game_started" ? hostEvents[0] : null;

  const handleUndoLastEvent = async () => {
    const { data, error } = await api.POST("/api/host/events/undo");
    if (error || !data) {
      flashToast(apiErrorMessage(error, "Nothing to undo"));
      return;
    }
    flashToast(latestEvent ? `Undid: ${latestEvent.summary}` : "Undid last event");
  };

  const handleRollbackToEvent = async (eventId: number, count: number) => {
    const { data, error } = await api.POST("/api/host/events/rollback", {
      body: { eventId },
    });
    if (error || !data) {
      flashToast(apiErrorMessage(error, "Could not roll back events"));
      return;
    }
    flashToast(`Undid ${count} ${count === 1 ? "event" : "events"}`);
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#071c12] text-[#f8f6ec] print:h-auto print:overflow-visible print:bg-white print:text-[#111]">
      <div className="lights-strip no-print shrink-0" />

      {/* ================= MINIMAL TOP BAR (~54px) ================= */}
      <header className="no-print z-30 flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#092417]/95 px-4 backdrop-blur">
        {/* Left: Game Title + Connection Dot */}
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-[var(--font-display)] text-base font-bold text-white sm:text-lg">
            {game.title} <span className="text-[#eeb42f]">{game.titleAccent}</span>
          </span>
          <span
            title={
              connected
                ? `Connected · Phones join at ${network.buzzerUrl}`
                : `Disconnected · ${network.buzzerUrl}`
            }
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-black/25 px-2 py-0.5 text-[11px] font-bold"
          >
            {connected ? (
              <Wifi className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-rose-400" />
            )}
          </span>
          {deckLabel && (
            <span
              title={`Active deck: ${deckLabel}`}
              className="hidden max-w-[160px] truncate rounded-md border border-white/8 bg-black/20 px-2 py-0.5 text-[11px] font-semibold text-[#9ec0ae]/80 lg:inline-block xl:max-w-[240px]"
            >
              {deckLabel}
            </span>
          )}
        </div>

        {/* Center: Read-Only Game Phase Stepper (only shown during active game; simple Setup badge before start) */}
        {!isGameActive ? (
          <div className="hidden shrink-0 md:block">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#071c12] px-3 py-1 text-xs font-bold text-[#c5d9cc]">
              Game Setup
            </span>
          </div>
        ) : (
          <div
            aria-label="Game phase"
            className="hidden min-w-0 items-center gap-0.5 overflow-x-auto rounded-xl border border-white/10 bg-[#071c12] p-1 select-none md:flex"
          >
            {game.rounds.map((r, idx) => {
              const isCurrent =
                (view === "round" || view === "round_transition") && activeRoundIdx === idx;
              const isPast = idx < currentPhaseStep;
              return (
                <div key={r.id || idx} className="flex shrink-0 items-center gap-0.5">
                  {idx > 0 && <span className="text-[10px] text-white/20">›</span>}
                  <span
                    aria-current={isCurrent ? "step" : undefined}
                    className={`inline-flex shrink-0 cursor-default items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${
                      isCurrent
                        ? "bg-[#eeb42f] font-extrabold text-[#1f1300]"
                        : isPast
                          ? "text-[#c5d9cc]/75"
                          : "text-[#9ec0ae]/55"
                    }`}
                  >
                    {isCurrent && activeClue && (
                      <span
                        title={activeClue.isDailyDouble ? "Daily Double open" : "Clue open on TV"}
                        className="h-1.5 w-1.5 rounded-full bg-[#166534]"
                      />
                    )}
                    {isPast && <Check className="h-3 w-3 text-emerald-400/80" strokeWidth={2.75} />}
                    <span>{formatRoundLabel(r, idx)}</span>
                    {isCurrent && view === "round_transition" && (
                      <span className="rounded bg-black/15 px-1 text-[9px] font-black uppercase">
                        Done
                      </span>
                    )}
                  </span>
                </div>
              );
            })}

            {game.finalJeopardy && (
              <div className="flex shrink-0 items-center gap-0.5">
                <span className="text-[10px] text-white/20">›</span>
                <span
                  aria-current={view === "final" ? "step" : undefined}
                  className={`inline-flex shrink-0 cursor-default items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${
                    view === "final"
                      ? "bg-[#b32025] font-extrabold text-white"
                      : view === "game_over"
                        ? "text-[#c5d9cc]/75"
                        : "text-[#f9d16b]/55"
                  }`}
                >
                  {view === "game_over" && (
                    <Check className="h-3 w-3 text-emerald-400/80" strokeWidth={2.75} />
                  )}
                  <span>Final Jeopardy</span>
                </span>
              </div>
            )}

            <div className="flex shrink-0 items-center gap-0.5">
              <span className="text-[10px] text-white/20">›</span>
              <span
                aria-current={view === "game_over" ? "step" : undefined}
                className={`inline-flex shrink-0 cursor-default items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${
                  view === "game_over"
                    ? "bg-[#eeb42f] font-extrabold text-[#1f1300]"
                    : "text-[#f9d16b]/55"
                }`}
              >
                <span>Results</span>
              </span>
            </div>
          </div>
        )}

        {/* Right: Undo + History + Answer Key + Menu */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={!latestEvent}
            onClick={handleUndoLastEvent}
            title={latestEvent ? `Undo: ${latestEvent.summary}` : "No actions to undo"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#123825] px-2.5 py-1.5 text-xs font-bold text-[#f8f6ec] shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition hover:bg-[#194a31] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5 text-[#eeb42f]" />
            <span className="hidden sm:inline">Undo</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setAnswerKeyOpen(false);
              setEventsOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#123825] px-2.5 py-1.5 text-xs font-bold text-[#f8f6ec] shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition hover:bg-[#194a31]"
          >
            <History className="h-3.5 w-3.5 text-[#eeb42f]" />
            <span className="hidden sm:inline">History</span>
            {hostEvents.length > 0 && (
              <span className="rounded-full bg-[#eeb42f]/20 px-1.5 py-0.5 text-[10px] font-black text-[#f9d16b] tabular-nums">
                {hostEvents.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setEventsOpen(false);
              setAnswerKeyOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#123825] px-3 py-1.5 text-xs font-bold text-[#f8f6ec] shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition hover:bg-[#194a31]"
          >
            <BookOpen className="h-3.5 w-3.5 text-[#eeb42f]" />
            <span className="hidden sm:inline">Answer Key</span>
          </button>

          <button
            type="button"
            aria-label="Host Guide"
            title="Host Guide"
            onClick={() => {
              setMenuOpen(false);
              setEventsOpen(false);
              setAnswerKeyOpen(false);
              setGuideOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#123825] px-2.5 py-1.5 text-xs font-bold text-[#c5d9cc] shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition hover:bg-[#194a31] hover:text-[#f9d16b]"
          >
            <HelpCircle className="h-3.5 w-3.5 text-[#eeb42f]" />
            <span className="hidden lg:inline">Guide</span>
          </button>

          <div ref={menuContainerRef} className="relative">
            <button
              type="button"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              onClick={() => setMenuOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition ${
                menuOpen
                  ? "border-[#eeb42f] bg-[#eeb42f] text-[#1f1300]"
                  : "border-white/10 bg-[#123825] text-[#f8f6ec] hover:bg-[#194a31]"
              }`}
            >
              <Menu className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Menu</span>
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute top-full right-0 z-50 mt-2 max-h-[calc(100vh-70px)] w-80 overflow-y-auto rounded-2xl border border-[#eeb42f]/35 bg-[#092417] p-2 shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
              >
                {/* Display & Audio */}
                <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-black tracking-[0.14em] text-[#9ec0ae] uppercase">
                  Display & Audio
                </div>
                <div className="flex flex-col gap-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={snapshot.snowEnabled}
                    onClick={() =>
                      api.POST("/api/host/settings", {
                        body: { snowEnabled: !snapshot.snowEnabled },
                      })
                    }
                    className="flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-extrabold text-[#e6efe9] transition hover:bg-white/10"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Snowflake className="h-3.5 w-3.5 text-sky-300" />
                      Snow
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                        snapshot.snowEnabled
                          ? "bg-sky-500/25 text-sky-200"
                          : "bg-white/10 text-[#9ec0ae]"
                      }`}
                    >
                      {snapshot.snowEnabled ? "ON" : "OFF"}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={snapshot.soundEnabled}
                    onClick={() =>
                      api.POST("/api/host/settings", {
                        body: { soundEnabled: !snapshot.soundEnabled },
                      })
                    }
                    className="flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-extrabold text-[#e6efe9] transition hover:bg-white/10"
                  >
                    <span className="inline-flex items-center gap-2">
                      {snapshot.soundEnabled ? (
                        <Volume2 className="h-3.5 w-3.5 text-[#eeb42f]" />
                      ) : (
                        <VolumeX className="h-3.5 w-3.5 text-[#9ec0ae]" />
                      )}
                      Sound
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                        snapshot.soundEnabled
                          ? "bg-[#eeb42f]/20 text-[#f9d16b]"
                          : "bg-white/10 text-[#9ec0ae]"
                      }`}
                    >
                      {snapshot.soundEnabled ? "ON" : "OFF"}
                    </span>
                  </button>
                  <div className="mt-1 rounded-xl bg-white/[0.04] px-2.5 py-2">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-xs font-extrabold text-[#e6efe9]">
                        <BookOpen className="h-3.5 w-3.5 text-[#eeb42f]" />
                        Question Mode
                      </span>
                    </div>
                    <div
                      role="group"
                      aria-label="Question Mode"
                      className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-black/25 p-1"
                    >
                      <button
                        type="button"
                        aria-pressed={questionMode === "standard"}
                        onClick={() =>
                          api.POST("/api/host/settings", {
                            body: { questionMode: "standard" },
                          })
                        }
                        className={`rounded-md px-2 py-1 text-[11px] font-black transition ${
                          questionMode === "standard"
                            ? "bg-[#eeb42f] text-[#1f1300]"
                            : "text-[#9ec0ae] hover:bg-white/10 hover:text-white"
                        }`}
                      >
                        Standard
                      </button>
                      <button
                        type="button"
                        aria-pressed={questionMode === "word_by_word"}
                        onClick={() =>
                          api.POST("/api/host/settings", {
                            body: { questionMode: "word_by_word" },
                          })
                        }
                        className={`rounded-md px-2 py-1 text-[11px] font-black transition ${
                          questionMode === "word_by_word"
                            ? "bg-[#eeb42f] text-[#1f1300]"
                            : "text-[#9ec0ae] hover:bg-white/10 hover:text-white"
                        }`}
                      >
                        Word-by-Word
                      </button>
                    </div>

                    {questionMode === "standard" ? (
                      <>
                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-xs font-extrabold text-[#e6efe9]">
                            <Clock className="h-3.5 w-3.5 text-amber-300" />
                            Buzz Delay
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="Decrease buzz delay"
                              disabled={(snapshot.buzzDelaySeconds ?? 0) <= 0}
                              onClick={() =>
                                api.POST("/api/host/settings", {
                                  body: {
                                    buzzDelaySeconds: Math.max(0, (snapshot.buzzDelaySeconds ?? 0) - 1),
                                  },
                                })
                              }
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-white/5 text-[#e6efe9] transition hover:bg-white/15 disabled:opacity-30"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="min-w-[3.2rem] text-center text-[11px] font-black text-[#f9d16b] tabular-nums">
                              {(snapshot.buzzDelaySeconds ?? 0) === 0
                                ? "Instant"
                                : `${snapshot.buzzDelaySeconds}s`}
                            </span>
                            <button
                              type="button"
                              aria-label="Increase buzz delay"
                              disabled={(snapshot.buzzDelaySeconds ?? 0) >= 30}
                              onClick={() =>
                                api.POST("/api/host/settings", {
                                  body: {
                                    buzzDelaySeconds: Math.min(30, (snapshot.buzzDelaySeconds ?? 0) + 1),
                                  },
                                })
                              }
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-white/5 text-[#e6efe9] transition hover:bg-white/15 disabled:opacity-30"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                        <div className="mt-2 grid grid-cols-4 gap-1">
                          {[0, 3, 5, 8].map((sec) => {
                            const active = (snapshot.buzzDelaySeconds ?? 0) === sec;
                            return (
                              <button
                                key={sec}
                                type="button"
                                onClick={() =>
                                  api.POST("/api/host/settings", {
                                    body: { buzzDelaySeconds: sec },
                                  })
                                }
                                className={`rounded-md py-1 text-[10px] font-black transition ${
                                  active
                                    ? "bg-[#eeb42f]/25 text-[#f9d16b] ring-1 ring-[#eeb42f]/60"
                                    : "bg-white/5 text-[#9ec0ae] hover:bg-white/10 hover:text-white"
                                }`}
                              >
                                {sec}s
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          role="menuitem"
                          aria-pressed={snapshot.showBuzzCountdown ?? true}
                          onClick={() =>
                            api.POST("/api/host/settings", {
                              body: { showBuzzCountdown: !(snapshot.showBuzzCountdown ?? true) },
                            })
                          }
                          className="mt-2 flex w-full items-center justify-between rounded-lg border border-white/8 bg-black/20 px-2 py-1.5 text-[11px] font-extrabold text-[#d7e2d9] transition hover:bg-white/10"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {(snapshot.showBuzzCountdown ?? true) ? (
                              <Eye className="h-3.5 w-3.5 text-[#eeb42f]" />
                            ) : (
                              <EyeOff className="h-3.5 w-3.5 text-[#9ec0ae]" />
                            )}
                            Show Countdown
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                              (snapshot.showBuzzCountdown ?? true)
                                ? "bg-[#eeb42f]/20 text-[#f9d16b]"
                                : "bg-white/10 text-[#9ec0ae]"
                            }`}
                          >
                            {(snapshot.showBuzzCountdown ?? true) ? "SHOWN" : "HIDDEN"}
                          </span>
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-xs font-extrabold text-[#e6efe9]">
                            <Clock className="h-3.5 w-3.5 text-amber-300" />
                            Word Pace
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="Decrease word reveal delay"
                              disabled={wordRevealMs <= 100}
                              onClick={() =>
                                api.POST("/api/host/settings", {
                                  body: {
                                    wordRevealMs: Math.max(100, wordRevealMs - 25),
                                  },
                                })
                              }
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-white/5 text-[#e6efe9] transition hover:bg-white/15 disabled:opacity-30"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="min-w-[3.2rem] text-center text-[11px] font-black text-[#f9d16b] tabular-nums">
                              {wordRevealMs}ms
                            </span>
                            <button
                              type="button"
                              aria-label="Increase word reveal delay"
                              disabled={wordRevealMs >= 600}
                              onClick={() =>
                                api.POST("/api/host/settings", {
                                  body: {
                                    wordRevealMs: Math.min(600, wordRevealMs + 25),
                                  },
                                })
                              }
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-white/5 text-[#e6efe9] transition hover:bg-white/15 disabled:opacity-30"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-1">
                          {(
                            [
                              { label: "Fast", ms: 150 },
                              { label: "Normal", ms: 220 },
                              { label: "Relaxed", ms: 300 },
                              { label: "Slow", ms: 400 },
                            ] as const
                          ).map((preset) => {
                            const active = wordRevealMs === preset.ms;
                            return (
                              <button
                                key={preset.ms}
                                type="button"
                                onClick={() =>
                                  api.POST("/api/host/settings", {
                                    body: { wordRevealMs: preset.ms },
                                  })
                                }
                                className={`rounded-md py-1 text-[10px] font-black tabular-nums transition ${
                                  active
                                    ? "bg-[#eeb42f]/25 text-[#f9d16b] ring-1 ring-[#eeb42f]/60"
                                    : "bg-white/5 text-[#9ec0ae] hover:bg-white/10 hover:text-white"
                                }`}
                              >
                                {preset.label} {preset.ms}ms
                              </button>
                            );
                          })}
                        </div>
                        <p className="mt-2 text-[10px] leading-snug font-semibold text-[#9ec0ae]">
                          Reveals one word at a time; buzzers open on the last word.
                        </p>
                      </>
                    )}
                  </div>
                </div>

                {/* AI Host Mode */}
                <div className="my-2 border-t border-white/10" />
                <div className="flex items-center justify-between gap-2 px-2.5 pb-1">
                  <span className="text-[10px] font-black tracking-[0.14em] text-[#9ec0ae] uppercase">
                    AI Host Mode
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                      aiGeminiKeyConfigured
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-amber-500/20 text-amber-200"
                    }`}
                  >
                    {aiGeminiKeyConfigured ? "Gemini API ✓" : "Needs GEMINI_API_KEY"}
                  </span>
                </div>
                <div className="rounded-xl bg-white/[0.04] px-2.5 py-2">
                  {/* Active Deck Voice Readiness */}
                  <div className="mb-2 flex flex-col gap-1.5 border-b border-white/10 pb-2">
                    <div className="flex items-center justify-between gap-2">
                      {activeDeckVoice?.ready ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-black text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          Voice Ready ({activeDeckVoice.preparedCount}/{activeDeckVoice.totalCount})
                        </span>
                      ) : activeDeckVoice?.preparing ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#eeb42f]/20 px-2 py-0.5 text-[10px] font-black text-[#f9d16b] tabular-nums">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Preparing {activeDeckVoice.preparedCount}/{activeDeckVoice.totalCount}…
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-black text-amber-200">
                          <AlertTriangle className="h-3 w-3" />
                          Voice Not Prepared
                        </span>
                      )}
                      {!activeDeckVoice?.ready && !activeDeckVoice?.preparing && !isGameActive && snapshot.gameId && (
                        <button
                          type="button"
                          onClick={() => prepareDeckVoice(snapshot.gameId)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#eeb42f] px-2 py-1 text-[10px] font-black text-[#1f1300] shadow-[0_2px_6px_rgba(0,0,0,0.3)] transition hover:bg-[#f6c54f]"
                        >
                          <Volume2 className="h-3 w-3" />
                          Prepare Voice
                        </button>
                      )}
                    </div>
                    {activeDeckVoice?.preparing && activeDeckVoice.totalCount > 0 && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-[#eeb42f] transition-all duration-200"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round(
                                (activeDeckVoice.preparedCount / activeDeckVoice.totalCount) * 100,
                              ),
                            )}%`,
                          }}
                        />
                      </div>
                    )}
                    {activeDeckVoice?.error && (
                      <p className="text-[10px] leading-snug font-semibold text-rose-300">
                        {activeDeckVoice.error}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={aiHostEnabled}
                    disabled={!aiHostEnabled && !activeDeckVoice?.ready}
                    onClick={toggleAiHost}
                    className="flex w-full items-center justify-between rounded-lg px-0.5 py-1 text-xs font-extrabold text-[#e6efe9] transition hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Bot className="h-3.5 w-3.5 text-[#eeb42f]" />
                      AI Host Mode
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                        aiHostEnabled
                          ? "bg-[#eeb42f]/25 text-[#f9d16b]"
                          : "bg-white/10 text-[#9ec0ae]"
                      }`}
                    >
                      {aiHostEnabled ? "ON" : "OFF"}
                    </span>
                  </button>
                  {!activeDeckVoice?.ready && (
                    <p className="mt-1 px-0.5 text-[10px] leading-snug font-semibold text-[#9ec0ae]">
                      {isGameActive
                        ? "End game to prepare voice assets for this deck."
                        : "Prepare voice assets for this deck first."}
                    </p>
                  )}

                  {aiHostEnabled && (
                    <div className="mt-2.5 flex flex-col gap-2.5 border-t border-white/10 pt-2.5">
                      {/* Answer Window */}
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#e6efe9]">
                          <Mic className="h-3.5 w-3.5 text-amber-300" />
                          Answer Window
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="Decrease answer window"
                            disabled={aiAnswerWindowSeconds <= 3}
                            onClick={() =>
                              api.POST("/api/host/settings", {
                                body: {
                                  aiAnswerWindowSeconds: Math.max(3, aiAnswerWindowSeconds - 1),
                                },
                              })
                            }
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-white/5 text-[#e6efe9] transition hover:bg-white/15 disabled:opacity-30"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="min-w-[2.4rem] text-center text-[11px] font-black text-[#f9d16b] tabular-nums">
                            {aiAnswerWindowSeconds}s
                          </span>
                          <button
                            type="button"
                            aria-label="Increase answer window"
                            disabled={aiAnswerWindowSeconds >= 15}
                            onClick={() =>
                              api.POST("/api/host/settings", {
                                body: {
                                  aiAnswerWindowSeconds: Math.min(15, aiAnswerWindowSeconds + 1),
                                },
                              })
                            }
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/15 bg-white/5 text-[#e6efe9] transition hover:bg-white/15 disabled:opacity-30"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {/* STT Model */}
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] font-extrabold tracking-wide text-[#9ec0ae] uppercase">
                          STT Model
                        </span>
                        <select
                          value={aiSttModel}
                          onChange={(e) =>
                            api.POST("/api/host/settings", {
                              body: { aiSttModel: e.target.value },
                            })
                          }
                          className="rounded-lg border border-white/15 bg-[#071c12] px-2.5 py-1.5 text-[11px] font-bold text-[#f8f6ec] outline-none focus:border-[#eeb42f]"
                        >
                          <option value="google:gemini-3.5-flash-lite">
                            gemini-3.5-flash-lite (Fastest)
                          </option>
                          <option value="google:gemini-3.5-flash">
                            gemini-3.5-flash (Balanced)
                          </option>
                        </select>
                      </label>

                      {/* Card Selector Model (always Gemini Decision) */}
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] font-extrabold tracking-wide text-[#9ec0ae] uppercase">
                          Card Selector Model
                        </span>
                        <select
                          value={aiCardPickModel}
                          onChange={(e) =>
                            api.POST("/api/host/settings", {
                              body: { aiCardPickModel: e.target.value },
                            })
                          }
                          className="rounded-lg border border-white/15 bg-[#071c12] px-2.5 py-1.5 text-[11px] font-bold text-[#f8f6ec] outline-none focus:border-[#eeb42f]"
                        >
                          <option value="google-decisions:gemini-decision-2">
                            gemini-decision-2 (~0.4s)
                          </option>
                          <option value="google-decisions:gemini-decision-1">
                            gemini-decision-1
                          </option>
                        </select>
                      </label>

                      {/* Judge Model */}
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] font-extrabold tracking-wide text-[#9ec0ae] uppercase">
                          Judge Model
                        </span>
                        <select
                          value={aiJudgeModel}
                          onChange={(e) =>
                            api.POST("/api/host/settings", {
                              body: { aiJudgeModel: e.target.value },
                            })
                          }
                          className="rounded-lg border border-white/15 bg-[#071c12] px-2.5 py-1.5 text-[11px] font-bold text-[#f8f6ec] outline-none focus:border-[#eeb42f]"
                        >
                          <option value="google:gemini-3.8-flash">
                            gemini-3.8-flash (Default · ~2.5s)
                          </option>
                          <option value="google-decisions:gemini-decision-2">
                            gemini-decision-2 (Ultra-Fast ~0.4s)
                          </option>
                          <option value="google-decisions:gemini-decision-1">
                            gemini-decision-1 (Decision)
                          </option>
                          <option value="google:gemini-4-hydrogen">
                            gemini-4-hydrogen (fallback: 3.5-flash-lite)
                          </option>
                          <option value="google:gemini-helium">
                            gemini-helium (fallback: 3.5-flash-lite)
                          </option>
                          <option value="google:gemini-3.5-flash-lite">
                            gemini-3.5-flash-lite (Fast)
                          </option>
                          <option value="google:gemini-3.5-flash">
                            gemini-3.5-flash (Balanced)
                          </option>
                        </select>
                      </label>
                    </div>
                  )}
                </div>

                {/* Game */}
                <div className="my-2 border-t border-white/10" />
                <div className="px-2.5 pb-1 text-[10px] font-black tracking-[0.14em] text-[#9ec0ae] uppercase">
                  Game
                </div>
                <div className="flex flex-col gap-0.5">
                  {!isGameActive && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setLibraryOpen(true);
                      }}
                      className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-extrabold text-[#f9d16b] transition hover:bg-white/10"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Choose Game Deck…
                    </button>
                  )}
                  <a
                    role="menuitem"
                    href="/"
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-extrabold text-[#e6efe9] transition hover:bg-white/10"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open TV Display
                  </a>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setEventsOpen(false);
                      setAnswerKeyOpen(false);
                      setGuideOpen(true);
                    }}
                    className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-extrabold text-[#e6efe9] transition hover:bg-white/10"
                  >
                    <HelpCircle className="h-3.5 w-3.5 text-[#eeb42f]" />
                    Host Guide
                  </button>
                  {nextPhaseInfo && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setSkipPhaseConfirmOpen(true);
                      }}
                      className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-extrabold text-[#f9d16b] transition hover:bg-white/10"
                    >
                      <SkipForward className="h-3.5 w-3.5 text-[#eeb42f]" />
                      Skip to {nextPhaseInfo.label}…
                    </button>
                  )}
                </div>

                {/* Danger Zone */}
                {isGameActive && (
                  <>
                    <div className="my-2 border-t border-white/10" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setEndGameConfirmOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-extrabold text-rose-300 transition hover:bg-[#b32025]/50 hover:text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      End Game
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ================= SINGLE FOCUSED MAIN STAGE ================= */}
      <main className="no-print min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        {aiHostEnabled && (snapshot.aiMissingMicPlayerIds?.length ?? 0) > 0 && (() => {
          const missingSet = new Set(snapshot.aiMissingMicPlayerIds);
          const missingList = players.filter((p) => missingSet.has(p.id));
          if (missingList.length === 0) return null;
          const isPaused = Boolean(snapshot.aiMicPaused);
          const isOverridden = Boolean(snapshot.aiIgnoreMissingMics);
          return (
            <div className="mx-auto mb-4 flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/55 bg-[#2a1f0a]/95 px-4 py-3 text-amber-100 shadow-[0_8px_20px_rgba(0,0,0,0.4)]">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
                <div className="inline-flex shrink-0 items-center gap-2 text-xs font-black tracking-wide text-amber-200 uppercase">
                  {isPaused ? (
                    <PauseCircle className="h-4 w-4 text-amber-300" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-300" />
                  )}
                  <span>
                    {isPaused
                      ? "Game Paused — Waiting for Mics"
                      : isOverridden
                        ? "Mic Check Overridden"
                        : "Waiting for Player Mics"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {missingList.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-black/30 px-2.5 py-0.5 text-xs font-bold text-white"
                    >
                      <span>{p.avatar}</span>
                      <span>{p.name}</span>
                      {!p.online ? (
                        <>
                          <WifiOff className="h-3 w-3 text-amber-300" />
                          <span className="text-[10px] font-extrabold text-amber-200">
                            Disconnected
                          </span>
                        </>
                      ) : (
                        <>
                          <MicOff className="h-3 w-3 text-amber-300" />
                          {p.micState === "denied" && (
                            <span className="text-[10px] font-extrabold text-rose-300">Blocked</span>
                          )}
                          {p.micState === "insecure" && (
                            <span className="text-[10px] font-extrabold text-amber-300">HTTP</span>
                          )}
                        </>
                      )}
                    </span>
                  ))}
                </div>
              </div>

              {isOverridden ? (
                <button
                  type="button"
                  onClick={() =>
                    api.POST("/api/host/ai/mic-override", {
                      body: { ignoreMissingMics: false },
                    })
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-amber-300/60 bg-amber-950/70 px-3.5 py-1.5 text-xs font-extrabold text-amber-100 transition hover:bg-amber-900/70"
                >
                  <Mic className="h-3.5 w-3.5" />
                  <span>Re-enable Mic Check</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    api.POST("/api/host/ai/mic-override", {
                      body: { ignoreMissingMics: true },
                    })
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#eeb42f] px-3.5 py-1.5 text-xs font-black text-[#1f1300] shadow-[0_3px_0_#8c5e08] transition hover:bg-[#f6c54f] active:translate-y-[1px]"
                >
                  <span>Continue Anyway</span>
                </button>
              )}
            </div>
          );
        })()}

        {activeClue ? (
          /* -------- FOCUS MODE: ACTIVE CLUE / DAILY DOUBLE -------- */
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#b32025] px-3 py-1 text-xs font-extrabold tracking-wider text-white uppercase">
                  {activeClue.category}
                </span>
                <span className="inline-flex items-center gap-1.5 font-[var(--font-display)] text-lg font-bold text-[#f9d16b]">
                  {activeClue.isDailyDouble && <Sparkles className="h-4 w-4" />}
                  {activeClue.isDailyDouble
                    ? `Daily Double · ${formatCurrency(activeClue.wager, currency)}`
                    : formatCurrency(activeClue.value, currency)}
                </span>
              </div>

              <button
                type="button"
                onClick={() => api.POST("/api/host/close-clue", { body: { markPlayed: false } })}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold text-[#9ec0ae] transition hover:bg-white/8 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>
            </div>

            {activeClue.isDailyDouble && !activeClue.ddReady ? (
              /* DAILY DOUBLE WAGER STEP */
              <>
                <div className="flex flex-col gap-3.5 rounded-2xl border border-[#eeb42f]/45 bg-[#0c311f] p-5 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-black text-[#f9d16b]">
                      <Sparkles className="h-4 w-4" />
                      Daily Double Wager
                      <span className="font-bold text-[#9ec0ae]">
                        ({formatCurrency(Math.min(5, activeClue.ddMaxWager), currency)} –{" "}
                        {formatCurrency(activeClue.ddMaxWager, currency)})
                      </span>
                    </span>

                    {activeClue.ddIntroPlaying && (
                      <button
                        type="button"
                        onClick={() => api.POST("/api/host/dd-skip-intro")}
                        className="rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-xs font-extrabold text-white transition hover:bg-white/20"
                      >
                        Skip Intro
                      </button>
                    )}
                  </div>

                  {/* Live Phone Wager Status Pill */}
                  <div>
                    {activeClue.ddSubmitted && activeClue.ddWager != null ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 bg-emerald-950/60 px-3 py-1 text-xs font-bold text-emerald-200">
                        <Smartphone className="h-3.5 w-3.5" />
                        Locked in {formatCurrency(activeClue.ddWager, currency)} from phone
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-black/25 px-3 py-1 text-xs font-bold text-[#9ec0ae]">
                        <Smartphone className="h-3.5 w-3.5" />
                        Waiting for phone wager (or override below)
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <select
                      value={activeClue.ddPlayerId || ""}
                      onChange={(e) =>
                        api.POST("/api/host/dd-player", { body: { playerId: e.target.value } })
                      }
                      aria-label="Daily Double player"
                      className="rounded-xl border border-white/20 bg-[#071c12] px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-[#eeb42f]"
                    >
                      {players.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.avatar} {p.name} ({formatCurrency(p.score, currency)})
                        </option>
                      ))}
                    </select>

                    <input
                      type="number"
                      min={Math.min(5, activeClue.ddMaxWager)}
                      max={activeClue.ddMaxWager}
                      step={5}
                      value={ddOverrideWager}
                      onChange={(e) => setDdOverrideWager(e.target.value)}
                      aria-label="Daily Double wager"
                      className="w-32 rounded-xl border border-[#eeb42f]/50 bg-[#071c12] px-3 py-2.5 font-mono text-base font-extrabold text-[#f9d16b] outline-none focus:border-[#f9d16b]"
                    />

                    <button
                      type="button"
                      onClick={() =>
                        api.POST("/api/host/dd-confirm", {
                          body: {
                            wager: Number(ddOverrideWager),
                            playerId: activeClue.ddPlayerId,
                          },
                        })
                      }
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#eeb42f] px-5 py-2.5 text-sm font-black text-[#241500] shadow-[0_5px_0_#8c5e08] transition hover:bg-[#f9d16b] active:translate-y-[1px]"
                    >
                      Show Clue on TV
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {presenterCard}
              </>
            ) : (
              /* REGULAR CLUE OR READY DAILY DOUBLE */
              <>
                {presenterCard}

                {/* Single-line Buzzer Telemetry Strip (Regular Clues only) */}
                {!activeClue.isDailyDouble && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#092417] px-4 py-2.5">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold uppercase tabular-nums ${
                          snapshot.armed
                            ? "border-emerald-400/45 bg-emerald-950/60 text-emerald-300"
                            : isRevealingWords || buzzCountdown > 0
                              ? "border-amber-400/45 bg-amber-950/60 text-amber-200"
                              : "border-white/15 bg-black/30 text-[#9ec0ae]"
                        }`}
                      >
                        {!snapshot.armed && isRevealingWords ? (
                          <BookOpen className="h-3 w-3" />
                        ) : buzzCountdown > 0 && !snapshot.armed ? (
                          <Clock className="h-3 w-3" />
                        ) : (
                          <Bell className="h-3 w-3" />
                        )}
                        {snapshot.armed
                          ? "Open"
                          : aiHostEnabled && aiStatus === "reading"
                            ? "AI Reading…"
                            : isRevealingWords
                              ? "Revealing words…"
                              : buzzCountdown > 0
                                ? `Opens in ${buzzCountdown}s…`
                                : "Locked"}
                      </span>

                      {noBuzzCountdown !== null && noBuzzCountdown <= 10 && (
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-extrabold tabular-nums ${
                            noBuzzCountdown <= 3
                              ? "border-rose-400/70 bg-rose-950/75 text-rose-200"
                              : "border-[#eeb42f]/60 bg-[#eeb42f]/15 text-[#f9d16b]"
                          }`}
                        >
                          <Clock className="h-3 w-3" />
                          {noBuzzCountdown}s
                        </span>
                      )}

                      {!snapshot.armed && !isRevealingWords && buzzCountdown > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            api.POST("/api/host/settings", {
                              body: { showBuzzCountdown: !(snapshot.showBuzzCountdown ?? true) },
                            })
                          }
                          title={
                            (snapshot.showBuzzCountdown ?? true)
                              ? "Countdown is shown on TV and phones — click to hide"
                              : "Countdown is hidden from TV and phones — click to show"
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-black/25 px-2 py-0.5 text-[10px] font-bold text-[#9ec0ae] transition hover:bg-white/10 hover:text-white"
                        >
                          {(snapshot.showBuzzCountdown ?? true) ? (
                            <>
                              <Eye className="h-3 w-3 text-[#eeb42f]" />
                              <span>Shown on TV/phones</span>
                            </>
                          ) : (
                            <>
                              <EyeOff className="h-3 w-3" />
                              <span>Hidden on TV/phones</span>
                            </>
                          )}
                        </button>
                      )}

                      {queue.length === 0 ? (
                        <span className="text-xs font-semibold text-[#9ec0ae] italic">
                          No buzzes yet
                        </span>
                      ) : (
                        queue.map((b) => (
                          <span
                            key={b.playerId}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${
                              b.status === "active"
                                ? "border-[#eeb42f] bg-[#166534] text-white"
                                : b.status === "wrong"
                                  ? "border-dashed border-white/15 text-white/40 line-through"
                                  : "border-white/15 bg-white/8 text-[#d7e2d9]"
                            }`}
                          >
                            <span className="text-[#f9d16b]">#{b.order}</span>
                            <span>{b.avatar}</span>
                            <span>{b.name}</span>
                            {b.status === "waiting" && (
                              <span className="text-[11px] opacity-75">
                                +{(b.deltaMs / 1000).toFixed(2)}s
                              </span>
                            )}
                          </span>
                        ))
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5 rounded-xl border border-white/8 bg-[#071c12] p-1">
                      <button
                        type="button"
                        onClick={() => api.POST("/api/host/buzzer/next")}
                        disabled={!activeBuzz}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold text-[#d7e2d9] transition hover:bg-white/10 hover:text-white disabled:opacity-30"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                        <span>Next</span>
                        <kbd className="rounded bg-white/8 px-1 py-0.5 font-mono text-[10px] text-[#9ec0ae]">N</kbd>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          api.POST("/api/host/buzzer/reset", { body: { armed: true } })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold text-[#d7e2d9] transition hover:bg-white/10 hover:text-white"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Clear</span>
                        <kbd className="rounded bg-white/8 px-1 py-0.5 font-mono text-[10px] text-[#9ec0ae]">R</kbd>
                      </button>
                      <button
                        type="button"
                        onClick={() => api.POST("/api/host/buzzer/toggle-lock")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                          snapshot.armed
                            ? "text-[#d7e2d9] hover:bg-white/10 hover:text-white"
                            : "bg-[#194a31] text-[#f9d16b] hover:bg-[#215e3f]"
                        }`}
                      >
                        {snapshot.armed ? (
                          <Lock className="h-3.5 w-3.5" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {snapshot.armed
                            ? "Lock"
                            : isRevealingWords || buzzCountdown > 0
                              ? "Open Now"
                              : "Open"}
                        </span>
                        <kbd className="rounded bg-white/8 px-1 py-0.5 font-mono text-[10px] text-[#9ec0ae]">B</kbd>
                      </button>
                    </div>
                  </div>
                )}

                {/* Live AI Host Status Strip */}
                {aiHostEnabled &&
                  aiState &&
                  (aiStatus !== "idle" || aiState.error) && (
                    <div
                      className={`flex flex-col gap-1.5 rounded-2xl border px-4 py-3 shadow-[0_6px_18px_rgba(0,0,0,0.35)] ${
                        aiStatus === "verdict"
                          ? aiState.verdict === "correct"
                            ? "border-emerald-400/55 bg-[#0a2f1f]"
                            : "border-rose-400/55 bg-[#2d1216]"
                          : aiState.error
                            ? "border-amber-400/55 bg-[#2a210f]"
                            : "border-[#eeb42f]/45 bg-[#092417]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-black tracking-wide uppercase">
                          {aiStatus === "picking" && (
                            <>
                              <Mic className="h-4 w-4 animate-pulse text-[#eeb42f]" />
                              <span className="text-[#f9d16b]">
                                {aiState.answeringPlayerName || "Player"} is picking a card by voice…
                              </span>
                            </>
                          )}
                          {aiStatus === "reading" && (
                            <>
                              <Volume2 className="h-4 w-4 text-[#eeb42f]" />
                              <span className="text-[#f9d16b]">Reading clue aloud…</span>
                            </>
                          )}
                          {aiStatus === "listening" && (
                            <>
                              <Mic className="h-4 w-4 animate-pulse text-[#eeb42f]" />
                              <span className="text-[#f9d16b]">
                                Listening to {aiState.answeringPlayerName || "player"} (
                                {aiWindowCountdown}s)…
                              </span>
                            </>
                          )}
                          {aiStatus === "dd_answering" && (
                            <>
                              <Mic className="h-4 w-4 text-[#eeb42f]" />
                              <span className="text-[#f9d16b]">
                                Daily Double: {aiState.answeringPlayerName || "Player"} is answering (untimed)
                              </span>
                            </>
                          )}
                          {aiStatus === "judging" && (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin text-[#eeb42f]" />
                              <span className="text-[#f9d16b]">
                                Judging {aiState.answeringPlayerName || "answer"}…
                              </span>
                            </>
                          )}
                          {aiStatus === "verdict" && (
                            <>
                              {aiState.verdict === "correct" ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                              ) : (
                                <XCircle className="h-4 w-4 text-rose-400" />
                              )}
                              <span
                                className={
                                  aiState.verdict === "correct"
                                    ? "text-emerald-200"
                                    : "text-rose-200"
                                }
                              >
                                AI ruled {aiState.verdict === "correct" ? "Correct" : "Incorrect"}
                                {aiState.confidence != null
                                  ? ` (${Math.round(aiState.confidence * 100)}%)`
                                  : ""}
                              </span>
                            </>
                          )}
                          {aiStatus === "idle" && aiState.error && (
                            <>
                              <Bot className="h-4 w-4 text-amber-300" />
                              <span className="text-amber-200">AI Host Error</span>
                            </>
                          )}
                        </div>
                        {aiState.answeringPlayerName && aiStatus === "verdict" && (
                          <span className="text-xs font-extrabold text-[#e6efe9]">
                            {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
                            {aiState.answeringPlayerName}
                          </span>
                        )}
                      </div>

                      {aiState.transcript && (
                        <p className="rounded-lg border border-white/10 bg-black/25 px-3 py-1.5 text-sm font-bold text-[#fff8e7]">
                          “{aiState.transcript}”
                        </p>
                      )}
                      {aiState.verdict === "correct" && aiState.reason && (
                        <p className="text-xs leading-snug font-semibold text-[#d7e6dd]">
                          {aiState.reason}
                        </p>
                      )}
                      {aiState.error && (
                        <p className="text-xs font-bold text-amber-200">{aiState.error}</p>
                      )}
                    </div>
                  )}

                {/* Primary Action Zone */}
                {activeClue.answerRevealed ? (
                  <button
                    type="button"
                    onClick={() =>
                      api.POST("/api/host/close-clue", { body: { markPlayed: true } })
                    }
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#eeb42f] px-6 py-3.5 text-base font-black text-[#1f1300] shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition hover:bg-[#f6c54f] active:translate-y-[1px]"
                  >
                    Back to Board
                    <kbd className="rounded bg-black/12 px-1.5 py-0.5 font-mono text-[11px] font-bold">Enter</kbd>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                ) : activeClue.isDailyDouble && activeClue.ddPlayerId ? (
                  (() => {
                    const ddPlayer = players.find((p) => p.id === activeClue.ddPlayerId);
                    return (
                      <div className="flex flex-col gap-3">
                        {ddPlayer && (
                          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#eeb42f]/45 bg-[#092417] px-4 py-3">
                            <div className="flex items-center gap-3">
                              <span className="text-2xl leading-none">{ddPlayer.avatar}</span>
                              <div>
                                <div className="text-[10px] font-extrabold tracking-[0.16em] text-[#eeb42f] uppercase">
                                  Answering Daily Double
                                </div>
                                <div className="text-lg font-extrabold text-white">
                                  {ddPlayer.name}
                                </div>
                              </div>
                            </div>
                            <span className="rounded-full bg-[#eeb42f]/15 px-3 py-1 font-[var(--font-display)] text-sm font-bold text-[#f9d16b]">
                              Wager: {formatCurrency(activeClue.wager, currency)}
                            </span>
                          </div>
                        )}
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <button
                            type="button"
                            onClick={() =>
                              api.POST("/api/host/judge", {
                                body: { playerId: activeClue.ddPlayerId!, correct: true },
                              })
                            }
                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#166534] px-5 py-3.5 text-base font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition hover:bg-[#1a7a40] active:translate-y-[1px]"
                          >
                            <Check className="h-5 w-5" />
                            Correct (+{formatCurrency(activeClue.wager, currency)})
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              api.POST("/api/host/judge", {
                                body: { playerId: activeClue.ddPlayerId!, correct: false },
                              })
                            }
                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#b32025] px-5 py-3.5 text-base font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition hover:bg-[#c8262c] active:translate-y-[1px]"
                          >
                            <X className="h-5 w-5" />
                            Wrong (−{formatCurrency(activeClue.wager, currency)})
                          </button>
                        </div>
                      </div>
                    );
                  })()
                ) : activeBuzz ? (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-400/45 bg-[#092417] px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="text-2xl leading-none">{activeBuzz.avatar}</span>
                        <div>
                          <div className="text-[10px] font-extrabold tracking-[0.16em] text-emerald-300 uppercase">
                            {activeBuzz.order === 1
                              ? "Answering Now · Buzzed 1st"
                              : `Answering Now · #${activeBuzz.order} (+${(activeBuzz.deltaMs / 1000).toFixed(2)}s)`}
                          </div>
                          <div className="text-lg font-extrabold text-white">
                            {activeBuzz.name}
                          </div>
                        </div>
                      </div>

                      {activeClue.attempts.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {activeClue.attempts.map((a, idx) => (
                            <span
                              key={idx}
                              className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${
                                a.correct
                                  ? "border-emerald-400/50 bg-emerald-950/60 text-emerald-200"
                                  : "border-rose-400/45 bg-rose-950/55 text-rose-200"
                              }`}
                            >
                              {a.playerName}{" "}
                              {a.delta >= 0
                                ? `+${formatCurrency(a.delta, currency)}`
                                : formatCurrency(a.delta, currency)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          api.POST("/api/host/judge", {
                            body: { playerId: activeBuzz.playerId, correct: true },
                          })
                        }
                        className="inline-flex min-w-[160px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#166534] px-5 py-3.5 text-base font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition hover:bg-[#1a7a40] active:translate-y-[1px]"
                      >
                        <Check className="h-5 w-5" />
                        Correct (+{formatCurrency(activeClue.value, currency)})
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          api.POST("/api/host/judge", {
                            body: { playerId: activeBuzz.playerId, correct: false },
                          })
                        }
                        className="inline-flex min-w-[160px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#b32025] px-5 py-3.5 text-base font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition hover:bg-[#c8262c] active:translate-y-[1px]"
                      >
                        <X className="h-5 w-5" />
                        Wrong (−{formatCurrency(activeClue.value, currency)})
                      </button>
                      <button
                        type="button"
                        onClick={() => api.POST("/api/host/reveal")}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#123825] px-5 py-3.5 text-sm font-bold text-[#f8f6ec] shadow-[0_3px_10px_rgba(0,0,0,0.3)] transition hover:bg-[#194a31]"
                      >
                        <Eye className="h-4 w-4 text-[#eeb42f]" />
                        Reveal
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <button
                        type="button"
                        onClick={() => api.POST("/api/host/reveal")}
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#123825] px-5 py-3 text-sm font-bold text-[#f8f6ec] shadow-[0_3px_10px_rgba(0,0,0,0.3)] transition hover:bg-[#194a31] sm:flex-none"
                      >
                        <Eye className="h-4 w-4 text-[#eeb42f]" />
                        No One Knows · Reveal
                      </button>

                      <button
                        type="button"
                        onClick={() => setManualScoreOpen((v) => !v)}
                        aria-expanded={manualScoreOpen}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold text-[#a8c5b5] transition hover:bg-white/8 hover:text-white"
                      >
                        Score a player manually
                        {manualScoreOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    {manualScoreOpen && (
                      <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-white/10 bg-[#092417] p-3.5 sm:grid-cols-2">
                        {players.length === 0 ? (
                          <span className="text-xs font-semibold text-[#9ec0ae] italic">
                            No players in game.
                          </span>
                        ) : (
                          players.map((p) => (
                            <div
                              key={p.id}
                              className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#071c12] px-3.5 py-2.5"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="text-lg leading-none">{p.avatar}</span>
                                <span className="truncate text-sm font-extrabold text-white">
                                  {p.name}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    api.POST("/api/host/judge", {
                                      body: { playerId: p.id, correct: true },
                                    })
                                  }
                                  title={`Mark ${p.name} correct`}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#166534] px-3 py-2 text-xs font-extrabold text-white shadow-[0_2px_6px_rgba(0,0,0,0.3)] transition hover:bg-[#1a7a40] active:translate-y-[1px]"
                                >
                                  <Check className="h-4 w-4" />
                                  +{formatCurrency(activeClue.value, currency)}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    api.POST("/api/host/judge", {
                                      body: { playerId: p.id, correct: false },
                                    })
                                  }
                                  title={`Mark ${p.name} wrong`}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#b32025] px-3 py-2 text-xs font-extrabold text-white shadow-[0_2px_6px_rgba(0,0,0,0.3)] transition hover:bg-[#c8262c] active:translate-y-[1px]"
                                >
                                  <X className="h-4 w-4" />
                                  −{formatCurrency(activeClue.value, currency)}
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        ) : view === "title" || view === "lobby" ? (
          /* -------- UNIFIED GAME SETUP VIEW -------- */
          <div className="flex min-h-full items-center justify-center">
            <div className="flex w-full max-w-2xl flex-col gap-5 rounded-2xl border border-[#eeb42f]/40 bg-[#0c311f] p-6 shadow-[0_12px_32px_rgba(0,0,0,0.45)] sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-[var(--font-display)] text-2xl font-bold text-white sm:text-3xl">
                    Game Setup
                  </h2>
                  <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-bold text-[#9ec0ae]">
                    <Smartphone className="h-4 w-4 text-[#eeb42f]" />
                    Phones connect at:
                    <code className="rounded-md bg-[#071c12] px-2 py-0.5 text-[#f9d16b]">
                      {network.buzzerUrl}
                    </code>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setHostModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#071c12]/60 px-3 py-1 text-xs font-bold text-[#9ec0ae]/80 transition hover:border-[#eeb42f]/45 hover:bg-[#123825] hover:text-[#f9d16b]"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Host Link</span>
                  </button>
                  {(() => {
                    const onlineCount = players.filter((p) => p.online).length;
                    const hasOffline = onlineCount < players.length;
                    return (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-black ${
                          hasOffline
                            ? "border-amber-400/45 bg-amber-950/60 text-amber-200"
                            : "border-emerald-400/45 bg-emerald-950/60 text-emerald-200"
                        }`}
                      >
                        {hasOffline
                          ? `${onlineCount}/${players.length} Online`
                          : `${players.length} Connected`}
                      </span>
                    );
                  })()}
                </div>
              </div>

              <div className="flex min-h-[84px] flex-wrap content-start gap-2 rounded-xl border border-white/10 bg-[#071c12]/75 p-4">
                {players.length === 0 ? (
                  <span className="text-sm font-semibold text-[#9ec0ae] italic">
                    Waiting for phones to join…
                  </span>
                ) : (
                  players.map((p) => (
                    <span
                      key={p.id}
                      className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-extrabold shadow-[0_2px_6px_rgba(0,0,0,0.3)] ${
                        p.online
                          ? "border-[#eeb42f]/45 bg-[#0c311f] text-white"
                          : "border-amber-400/35 bg-[#12251c] text-[#c5d9cc]/85"
                      }`}
                    >
                      {p.online ? (
                        <span
                          title="Connected"
                          className="h-2 w-2 shrink-0 rounded-full bg-emerald-400"
                        />
                      ) : (
                        <span
                          title="Offline"
                          className="h-2 w-2 shrink-0 rounded-full bg-amber-400/75"
                        />
                      )}
                      <span>{p.avatar}</span>
                      <span>{p.name}</span>
                      {!p.online && (
                        <span className="rounded-full border border-amber-400/35 bg-amber-950/60 px-2 py-0.5 text-[10px] font-black tracking-wide text-amber-200 uppercase">
                          Offline
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${p.name}`}
                        onClick={() =>
                          api.DELETE("/api/host/players/{player_id}", {
                            params: { path: { player_id: p.id } },
                          })
                        }
                        className="text-white/40 transition hover:text-rose-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))
                )}
              </div>

              {/* AI Host Voice Readiness (must be prepared prior to starting) */}
              <div className="flex flex-col gap-2 rounded-xl border border-white/10 bg-[#071c12]/75 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Bot className="h-4 w-4 text-[#eeb42f]" />
                    <span className="text-xs font-black tracking-wide text-[#e6efe9] uppercase">
                      AI Host Voice
                    </span>
                    {activeDeckVoice?.ready ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-950/70 px-2.5 py-0.5 text-[11px] font-black text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Voice Ready ({activeDeckVoice.preparedCount}/{activeDeckVoice.totalCount})
                      </span>
                    ) : activeDeckVoice?.preparing ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#eeb42f]/45 bg-[#1a3a27] px-2.5 py-0.5 text-[11px] font-black text-[#f9d16b] tabular-nums">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Preparing {activeDeckVoice.preparedCount}/{activeDeckVoice.totalCount}…
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-950/60 px-2.5 py-0.5 text-[11px] font-black text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Not Prepared
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {activeDeckVoice?.ready ? (
                      <button
                        type="button"
                        aria-pressed={aiHostEnabled}
                        onClick={toggleAiHost}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-black transition ${
                          aiHostEnabled
                            ? "border-[#eeb42f] bg-[#eeb42f] text-[#1f1300] hover:bg-[#f6c54f]"
                            : "border-white/15 bg-[#123825] text-[#e6efe9] hover:border-[#eeb42f]/50 hover:text-white"
                        }`}
                      >
                        <Bot className="h-3.5 w-3.5" />
                        AI Host: {aiHostEnabled ? "ON" : "OFF"}
                      </button>
                    ) : !activeDeckVoice?.preparing && snapshot.gameId ? (
                      <button
                        type="button"
                        onClick={() => prepareDeckVoice(snapshot.gameId)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#eeb42f] px-3 py-1.5 text-xs font-black text-[#1f1300] shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition hover:bg-[#f6c54f] active:translate-y-[1px]"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                        Prepare Voice
                      </button>
                    ) : null}
                  </div>
                </div>

                {activeDeckVoice?.preparing && activeDeckVoice.totalCount > 0 && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-[#eeb42f] transition-all duration-200"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (activeDeckVoice.preparedCount / activeDeckVoice.totalCount) * 100,
                          ),
                        )}%`,
                      }}
                    />
                  </div>
                )}

                {activeDeckVoice?.error ? (
                  <p className="text-xs font-semibold text-rose-300">
                    Voice prep failed: {activeDeckVoice.error}
                  </p>
                ) : !activeDeckVoice?.ready && !activeDeckVoice?.preparing ? (
                  <p className="text-xs font-semibold text-[#9ec0ae]">
                    Prepare voice + word-reveal assets before starting to enable AI Host Mode.
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setLibraryOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#123825] px-4 py-2.5 text-sm font-bold text-[#f8f6ec] shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition hover:bg-[#194a31]"
                >
                  <FolderOpen className="h-4 w-4 text-[#eeb42f]" />
                  <span>Deck: {game.subtitle || game.title}</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(activeDeckVoice?.preparing)}
                  title={
                    activeDeckVoice?.preparing
                      ? "Wait for voice preparation to finish before starting"
                      : undefined
                  }
                  onClick={async () => {
                    const { error } = await api.POST("/api/host/view", {
                      body: { view: "round", roundIdx: 0 },
                    });
                    if (error) {
                      flashToast(apiErrorMessage(error, "Could not start game"));
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-6 py-3 text-base font-black text-[#1f1300] shadow-[0_3px_12px_rgba(0,0,0,0.32)] transition hover:bg-[#f6c54f] active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Start Game
                  <ArrowRight className="h-5 w-5" />
                </button>
              </div>
            </div>
          </div>
        ) : view === "round_transition" ? (
          /* -------- ROUND TRANSITION VIEW -------- */
          <div className="flex min-h-full items-center justify-center">
            <div className="flex w-full max-w-lg flex-col items-center gap-5 rounded-2xl border-2 border-[#eeb42f]/55 bg-[#0c311f] p-8 text-center shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
              <Award className="h-12 w-12 text-[#eeb42f]" />
              <div>
                <h2 className="font-[var(--font-display)] text-3xl font-bold text-white">
                  {formatRoundLabel(round, activeRoundIdx)} Complete!
                </h2>
                <p className="mt-2 text-sm font-semibold text-[#c5d9cc]">
                  TV is displaying current standings. Ready for the next round?
                </p>
                {transitionCountdown > 0 && (
                  <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#eeb42f]/50 bg-[#071c12] px-3.5 py-1 text-xs font-extrabold text-[#f9d16b]">
                    <Clock className="h-3.5 w-3.5" />
                    <span>Auto-advancing in {transitionCountdown}s…</span>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => api.POST("/api/host/next-round")}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-6 py-3 text-base font-black text-[#241500] shadow-[0_5px_0_#8c5e08] transition hover:bg-[#f9d16b] active:translate-y-[1px]"
                >
                  Start{" "}
                  {activeRoundIdx + 1 < game.rounds.length
                    ? "Double Jeopardy"
                    : "Final Jeopardy"}
                  <ArrowRight className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    api.POST("/api/host/view", {
                      body: { view: "round", roundIdx: activeRoundIdx },
                    })
                  }
                  className="rounded-xl border border-white/20 bg-white/8 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-white/15"
                >
                  View Completed Board
                </button>
              </div>
            </div>
          </div>
        ) : view === "final" ? (
          /* -------- FINAL JEOPARDY 3-STEP WIZARD -------- */
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
            {/* Wizard Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h2 className="inline-flex items-center gap-2 font-[var(--font-display)] text-2xl font-bold text-[#f9d16b]">
                  <Trophy className="h-5 w-5" />
                  Final Jeopardy
                </h2>
                <span className="rounded-full border border-emerald-400/40 bg-emerald-950/55 px-2.5 py-0.5 text-xs font-extrabold text-emerald-200">
                  {finalTelemetry}
                </span>
              </div>

              <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-black/25 p-1">
                {(() => {
                  const allWagersIn =
                    players.length === 0 ||
                    players.every((p) => fin.wagerSubmittedIds.includes(p.id));
                  return (
                    [
                      { id: "category", label: "1. Wagers", blocked: false },
                      { id: "clue", label: "2. Clue", blocked: !allWagersIn },
                      { id: "answer", label: "3. Reveal & Score", blocked: !allWagersIn },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      disabled={s.blocked}
                      title={
                        s.blocked
                          ? "All players must lock in their wager first"
                          : undefined
                      }
                      onClick={() =>
                        api.POST("/api/host/view", {
                          body: { view: "final", finalStep: s.id },
                        })
                      }
                      className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition disabled:cursor-not-allowed disabled:opacity-35 ${
                        fin.step === s.id
                          ? "bg-[#eeb42f] text-[#241500]"
                          : "text-[#c5d9cc] hover:bg-white/10"
                      }`}
                    >
                      {s.label}
                    </button>
                  ));
                })()}
              </div>
            </div>

            {/* Category / Clue / Answer Card */}
            <div className="overflow-hidden rounded-2xl border border-[#eeb42f]/45 bg-[#0c311f] shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
              <div className="px-5 py-4">
                <div className="text-[11px] font-extrabold tracking-[0.16em] text-[#9ec0ae] uppercase">
                  {fin.category}
                </div>
                {!aiHostEnabled || fin.step !== "category" ? (
                  <p className="mt-1.5 text-base font-semibold text-[#e6efe9] sm:text-lg">
                    {fin.clue}
                  </p>
                ) : (
                  <p className="mt-1.5 flex items-center gap-2 text-sm font-semibold text-[#9ec0ae] italic">
                    <EyeOff className="h-3.5 w-3.5 shrink-0" />
                    Clue hidden in AI Host Mode until wagers are locked
                  </p>
                )}
              </div>
              {!aiHostEnabled || fin.step === "answer" ? (
                <div className="border-t border-[#eeb42f]/35 bg-[#071c12] px-5 py-3">
                  <div className="text-[11px] font-extrabold tracking-[0.16em] text-[#eeb42f] uppercase">
                    {aiHostEnabled ? "Revealed Answer" : "Private Answer"}
                  </div>
                  <p className="mt-0.5 font-[var(--font-display)] text-xl font-bold text-[#f9d16b]">
                    {fin.answer}
                  </p>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 border-t border-white/10 bg-[#071c12]/90 px-5 py-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#9ec0ae]">
                    <EyeOff className="h-3.5 w-3.5 shrink-0 text-[#9ec0ae]" />
                    <span>Answer hidden in AI Host Mode until reveal</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAnswerKeyOpen(true)}
                    className="shrink-0 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] font-extrabold text-[#d7e2d9] transition hover:bg-white/15 hover:text-white"
                  >
                    Answer Key
                  </button>
                </div>
              )}
            </div>

            {/* Step-Relevant Player Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {players.map((p) => {
                const maxW = Math.max(0, p.score);
                const wager = fin.wagers[p.id] ?? 0;
                const ans = fin.answers[p.id];
                const scored = fin.scored[p.id];
                const wagerSubmitted = fin.wagerSubmittedIds.includes(p.id);

                return (
                  <div
                    key={p.id}
                    className="flex flex-col gap-2.5 rounded-2xl border border-white/12 bg-[#092417] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-extrabold text-white">
                        <span className="text-lg">{p.avatar}</span>
                        <span className="truncate">{p.name}</span>
                      </span>
                      <span
                        className={`shrink-0 font-[var(--font-display)] font-bold ${
                          p.score < 0 ? "text-rose-300" : "text-[#f9d16b]"
                        }`}
                      >
                        {formatCurrency(p.score, currency)}
                      </span>
                    </div>

                    {fin.step === "category" && (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="text-[#9ec0ae]">
                            Wager (max {formatCurrency(maxW, currency)}):
                          </span>
                          {maxW === 0 && !wagerSubmitted ? (
                            <button
                              type="button"
                              onClick={() =>
                                api.POST("/api/host/final/wager", {
                                  body: { playerId: p.id, wager: 0 },
                                })
                              }
                              className="rounded-lg border border-white/10 bg-[#123825] px-2.5 py-1 text-xs font-bold text-[#f8f6ec] transition hover:bg-[#194a31]"
                            >
                              Lock $0
                            </button>
                          ) : (
                            <input
                              type="number"
                              min={0}
                              max={maxW}
                              disabled={maxW === 0}
                              value={wager}
                              onChange={(e) =>
                                api.POST("/api/host/final/wager", {
                                  body: {
                                    playerId: p.id,
                                    wager: Number(e.target.value) || 0,
                                  },
                                })
                              }
                              className="w-24 rounded-lg border border-[#eeb42f]/40 bg-[#071c12] px-2.5 py-1.5 font-mono font-bold text-[#f9d16b] outline-none focus:border-[#f9d16b] disabled:opacity-40"
                            />
                          )}
                        </div>
                        {wagerSubmitted ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-950/70 px-2 py-0.5 text-[10px] font-black text-emerald-300">
                            <Check className="h-3 w-3" />
                            Locked
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-[#9ec0ae] italic">
                            Waiting…
                          </span>
                        )}
                      </div>
                    )}

                    {fin.step === "clue" && (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#071c12] px-3 py-2 text-xs">
                        <span className={ans ? "font-bold text-[#ffe4a1]" : "text-[#9ec0ae] italic"}>
                          {ans ? `“${ans}”` : "Waiting for answer…"}
                        </span>
                        {ans && <Check className="h-4 w-4 shrink-0 text-emerald-400" />}
                      </div>
                    )}

                    {fin.step === "answer" && (() => {
                      const aiVerdict = fin.aiFinalResults?.[p.id] ?? null;
                      return (
                        <>
                          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#071c12] px-3 py-2 text-xs">
                            <span className={ans ? "font-bold text-[#ffe4a1]" : "text-[#9ec0ae] italic"}>
                              {ans ? `“${ans}”` : "No answer submitted"}
                            </span>
                            <span className="shrink-0 font-mono font-bold text-[#9ec0ae]">
                              Wager {formatCurrency(wager, currency)}
                            </span>
                          </div>
                          {aiVerdict && (
                            <div
                              className={`flex items-start gap-2 rounded-xl border px-3 py-1.5 text-[11px] font-semibold ${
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
                              <div className="min-w-0 leading-snug">
                                <span className="mr-1.5 font-black uppercase">
                                  AI: {aiVerdict.verdict === "correct" ? "Correct" : "Incorrect"} (
                                  {Math.round(aiVerdict.confidence * 100)}%)
                                </span>
                                <span>{aiVerdict.reason}</span>
                              </div>
                            </div>
                          )}
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                api.POST("/api/host/final/score", {
                                  body: { playerId: p.id, correct: true },
                                })
                              }
                              className={`inline-flex flex-1 items-center justify-center gap-1 rounded-xl py-2 text-xs font-black transition ${
                                scored === "correct"
                                  ? "bg-emerald-500 text-[#052411]"
                                  : "border border-emerald-500/45 bg-[#166534]/50 text-emerald-100 hover:bg-[#166534]"
                              }`}
                            >
                              <Check className="h-3.5 w-3.5" />+{formatCurrency(wager, currency)}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                api.POST("/api/host/final/score", {
                                  body: { playerId: p.id, correct: false },
                                })
                              }
                              className={`inline-flex flex-1 items-center justify-center gap-1 rounded-xl py-2 text-xs font-black transition ${
                                scored === "wrong"
                                  ? "bg-rose-500 text-white"
                                  : "border border-rose-500/45 bg-[#b32025]/45 text-rose-100 hover:bg-[#b32025]"
                              }`}
                            >
                              <X className="h-3.5 w-3.5" />−{formatCurrency(wager, currency)}
                            </button>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                );
              })}
            </div>

            {/* Step Advance Footer */}
            {fin.step !== "answer" && (() => {
              const missingWagers = players.filter(
                (p) => !fin.wagerSubmittedIds.includes(p.id)
              );
              const allWagersIn = missingWagers.length === 0;
              const allAnswersIn =
                players.length > 0 &&
                players.every((p) => fin.answerSubmittedIds.includes(p.id));
              const allReady = fin.step === "category" ? allWagersIn : allAnswersIn;
              const blocked = fin.step === "category" && !allWagersIn;
              return (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  {allReady ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-950/60 px-3 py-1 text-xs font-extrabold text-emerald-200">
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      {fin.step === "category"
                        ? transitionCountdown > 0
                          ? `All wagers locked — clue in ${transitionCountdown}s…`
                          : "All players locked in — ready to show the clue!"
                        : "All answers locked in — ready to reveal!"}
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-[#9ec0ae]">
                      {fin.step === "category"
                        ? `Waiting on wagers from: ${missingWagers.map((p) => p.name).join(", ")}`
                        : "Waiting for remaining answers (you can reveal anytime)."}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() =>
                      api.POST("/api/host/view", {
                        body: {
                          view: "final",
                          finalStep: fin.step === "category" ? "clue" : "answer",
                        },
                      })
                    }
                    className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-5 py-2.5 text-sm font-black text-[#1f1300] shadow-[0_3px_12px_rgba(0,0,0,0.32)] transition hover:bg-[#f6c54f] active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    {fin.step === "category" ? "Next: Show Clue" : "Next: Reveal & Score"}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              );
            })()}
            {fin.step === "answer" && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setEndGameConfirmOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#123825] px-4 py-2.5 text-sm font-bold text-[#f8f6ec] shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition hover:bg-[#194a31]"
                >
                  <RotateCcw className="h-4 w-4 text-[#9ec0ae]" />
                  End Game
                </button>
                <div className="flex flex-wrap items-center gap-3">
                  {transitionCountdown > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#eeb42f]/50 bg-[#071c12] px-3.5 py-1 text-xs font-extrabold text-[#f9d16b]">
                      <Clock className="h-3.5 w-3.5" />
                      <span>Final Results in {transitionCountdown}s…</span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => api.POST("/api/host/view", { body: { view: "game_over" } })}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-6 py-3 text-sm font-black text-[#1f1300] shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition hover:bg-[#f6c54f] active:translate-y-[1px]"
                  >
                    <Trophy className="h-4 w-4" />
                    Show Final Results
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : view === "game_over" ? (
          /* -------- FINAL RESULTS / WINNER SUMMARY -------- */
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="inline-flex items-center gap-2 font-[var(--font-display)] text-2xl font-bold text-[#f9d16b] sm:text-3xl">
                  <Trophy className="h-6 w-6 text-[#eeb42f]" />
                  Final Results
                </h2>
                <p className="mt-0.5 text-xs font-semibold text-[#9ec0ae]">
                  TV display and phones are showing final standings. Buzzers are locked.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#092417] px-3 py-1 text-xs font-extrabold text-[#c5d9cc]">
                <Lock className="h-3.5 w-3.5 text-[#eeb42f]" />
                Buzzers Locked
              </span>
            </div>

            <div className="overflow-hidden rounded-2xl border border-[#eeb42f]/45 bg-[#0c311f] shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
              {rankedPlayers.length === 0 ? (
                <div className="px-6 py-10 text-center text-sm font-semibold text-[#9ec0ae]">
                  No players recorded in this game.
                </div>
              ) : (
                <div className="divide-y divide-white/10">
                  {rankedPlayers.map(({ player: p, rank, isTied }) => {
                    const isFirst = rank === 1;
                    const isSecond = rank === 2;
                    const isThird = rank === 3;
                    return (
                      <div
                        key={p.id}
                        className={`flex items-center gap-4 px-5 py-3.5 ${
                          isFirst
                            ? "bg-gradient-to-r from-[#164f33] to-[#6d1419]/60"
                            : isSecond
                              ? "bg-[#143528]/70"
                              : isThird
                                ? "bg-[#222219]/60"
                                : "bg-[#092417]/75"
                        }`}
                      >
                        <div className="flex w-16 shrink-0 items-center gap-1.5">
                          {isFirst ? (
                            <Crown className="h-4 w-4 text-[#eeb42f]" />
                          ) : isSecond ? (
                            <Medal className="h-4 w-4 text-slate-200" />
                          ) : isThird ? (
                            <Award className="h-4 w-4 text-amber-400" />
                          ) : null}
                          <span
                            className={`font-[var(--font-display)] text-sm font-bold ${
                              isFirst
                                ? "text-[#f9d16b]"
                                : isSecond
                                  ? "text-slate-200"
                                  : isThird
                                    ? "text-amber-300"
                                    : "text-[#9ec0ae]"
                            }`}
                          >
                            {formatCompactRank(rank, isTied)}
                          </span>
                        </div>
                        <span className="text-2xl leading-none">{p.avatar}</span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-base font-extrabold text-white sm:text-lg">
                            {p.name}
                          </div>
                          <div className="text-[11px] font-bold text-[#9ec0ae]">
                            {formatPlaceLabel(rank, isTied)}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 font-[var(--font-display)] text-2xl font-bold ${
                            p.score < 0
                              ? "text-rose-300"
                              : isFirst
                                ? "text-[#f9d16b]"
                                : isSecond
                                  ? "text-slate-100"
                                  : isThird
                                    ? "text-amber-300"
                                    : "text-[#f9d16b]"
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

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              {game.finalJeopardy ? (
                <button
                  type="button"
                  onClick={() => api.POST("/api/host/view", { body: { view: "final" } })}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#123825] px-4 py-2.5 text-sm font-bold text-[#f8f6ec] shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition hover:bg-[#194a31]"
                >
                  <ArrowLeft className="h-4 w-4 text-[#eeb42f]" />
                  Back to Final Jeopardy
                </button>
              ) : (
                <div />
              )}

              <button
                type="button"
                onClick={() => setEndGameConfirmOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-6 py-3 text-sm font-black text-[#1f1300] shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition hover:bg-[#f6c54f] active:translate-y-[1px]"
              >
                <RotateCcw className="h-4 w-4" />
                New Game / Back to Setup
              </button>
            </div>
          </div>
        ) : (
          /* -------- FULL-STAGE ROUND BOARD VIEW -------- */
          <div className="flex min-h-full flex-col gap-3">
            {aiHostEnabled && aiStatus === "picking" && aiState && (
              <div className="mx-auto flex w-full max-w-5xl items-center gap-2 rounded-xl border border-[#eeb42f]/45 bg-[#092417] px-4 py-2.5 text-xs font-black tracking-wide text-[#f9d16b] uppercase shadow-[0_6px_18px_rgba(0,0,0,0.35)]">
                <Mic className="h-4 w-4 shrink-0 animate-pulse text-[#eeb42f]" />
                <span>
                  {aiState.answeringPlayerName || activePlayer?.name || "Player"} is picking a card by voice…
                </span>
              </div>
            )}
            <div className="min-h-0 flex-1">
              <HostBoardView
                game={game}
                roundIdx={boardRoundIdx}
                tvRoundIdx={tvRoundIdx}
                onRoundChange={setBoardRoundIdx}
                playedClues={playedClues}
                liveKey={liveKey}
                activePlayer={activePlayer}
                currency={currency}
                snowEnabled={snapshot.snowEnabled}
                onOpen={(r, c, q) =>
                  api.POST("/api/host/open-clue", {
                    body: { roundIdx: r, catIdx: c, clueIdx: q },
                  })
                }
                onTogglePlayed={(r, c, q) =>
                  api.POST("/api/host/toggle-played", {
                    body: { roundIdx: r, catIdx: c, clueIdx: q },
                  })
                }
              />
            </div>
          </div>
        )}
      </main>

      {/* ================= COMPACT BOTTOM PLAYER STRIP ================= */}
      <HostPlayerStrip
        players={players}
        activePlayerId={activePlayerId}
        currency={currency}
        onUpdatePlayer={(playerId, body) =>
          api.PATCH("/api/host/players/{player_id}", {
            params: { path: { player_id: playerId } },
            body,
          })
        }
        onRemovePlayer={(playerId) =>
          api.DELETE("/api/host/players/{player_id}", {
            params: { path: { player_id: playerId } },
          })
        }
        onAddPlayer={(name) =>
          api.POST("/api/host/players", { body: { name, avatar: "🎄" } })
        }
      />

      {/* ================= SLIDE-OVER ANSWER KEY DRAWER + PRINT VIEW ================= */}
      <HostAnswerKeyDrawer
        open={answerKeyOpen}
        onClose={() => setAnswerKeyOpen(false)}
        game={game}
        playedClues={playedClues}
        liveKey={liveKey}
        currency={currency}
        aiHostEnabled={aiHostEnabled}
        activeClueRevealed={Boolean(activeClue?.answerRevealed)}
        finalAnswerRevealed={view === "game_over" || (view === "final" && fin.step === "answer")}
        onOpenClue={(r, c, q) =>
          api.POST("/api/host/open-clue", {
            body: { roundIdx: r, catIdx: c, clueIdx: q },
          })
        }
      />

      {/* ================= SLIDE-OVER EVENT HISTORY & ROLLBACK DRAWER ================= */}
      <HostEventsDrawer
        open={eventsOpen}
        onClose={() => setEventsOpen(false)}
        events={hostEvents}
        currency={currency}
        onUndoLast={handleUndoLastEvent}
        onRollbackTo={handleRollbackToEvent}
      />

      {/* ================= SKIP PHASE CONFIRMATION MODAL ================= */}
      {skipPhaseConfirmOpen && nextPhaseInfo && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setSkipPhaseConfirmOpen(false);
          }}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="skip-phase-confirm-title"
            className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-[#eeb42f]/40 bg-[#0c311f] p-6 shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
          >
            <h2
              id="skip-phase-confirm-title"
              className="font-[var(--font-display)] text-xl font-bold text-white"
            >
              Skip to {nextPhaseInfo.label}?
            </h2>
            <p className="text-sm leading-relaxed font-semibold text-[#c5d9cc]">
              {nextPhaseInfo.description}
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setSkipPhaseConfirmOpen(false)}
                className="rounded-xl px-4 py-2 text-sm font-bold text-[#c5d9cc] transition hover:bg-white/8 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const targetToast = nextPhaseInfo.toastMsg;
                  setSkipPhaseConfirmOpen(false);
                  const { error } = await api.POST("/api/host/next-round");
                  if (error) {
                    flashToast(apiErrorMessage(error, "Could not advance phase"));
                  } else {
                    flashToast(targetToast);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-4 py-2 text-sm font-black text-[#1f1300] shadow-[0_3px_10px_rgba(0,0,0,0.35)] transition hover:bg-[#f6c54f]"
              >
                <SkipForward className="h-4 w-4" />
                Skip to {nextPhaseInfo.label}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= END GAME CONFIRMATION MODAL ================= */}
      {endGameConfirmOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setEndGameConfirmOpen(false);
          }}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-white/15 bg-[#0c311f] p-6 shadow-[0_16px_40px_rgba(0,0,0,0.55)]">
            <h2 className="font-[var(--font-display)] text-xl font-bold text-white">
              End current game?
            </h2>
            <p className="text-sm leading-relaxed font-semibold text-[#c5d9cc]">
              This resets all scores to $0, clears all played tiles, and returns to Game Setup so
              you can switch decks or start a new game. Connected players stay joined.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEndGameConfirmOpen(false)}
                className="rounded-xl px-4 py-2 text-sm font-bold text-[#c5d9cc] transition hover:bg-white/8 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setEndGameConfirmOpen(false);
                  const { error } = await api.POST("/api/host/reset-game");
                  if (error) {
                    flashToast(apiErrorMessage(error, "Could not end game"));
                  } else {
                    flashToast("Game ended");
                  }
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#b32025] px-4 py-2 text-sm font-extrabold text-white shadow-[0_3px_10px_rgba(0,0,0,0.35)] transition hover:bg-[#c8262c]"
              >
                <RotateCcw className="h-4 w-4" />
                End Game
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= GAME LIBRARY MODAL ================= */}
      {libraryOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setLibraryOpen(false);
          }}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border-2 border-[#eeb42f]/50 bg-[#0c311f] shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
            <div className="flex items-center justify-between border-b border-white/10 bg-[#071c12] px-5 py-3.5">
              <h2 className="inline-flex items-center gap-2 font-[var(--font-display)] text-xl font-bold text-[#f9d16b]">
                <FolderOpen className="h-5 w-5" />
                Choose Game Deck
              </h2>
              <button
                type="button"
                aria-label="Close Game Library"
                onClick={() => setLibraryOpen(false)}
                className="rounded-full bg-white/10 p-1.5 text-white transition hover:bg-[#b32025]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col gap-4 overflow-y-auto p-5">
              {libStatus && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-sm font-bold ${
                    libStatus.kind === "ok"
                      ? "border-emerald-400/50 bg-emerald-950/60 text-emerald-200"
                      : "border-rose-400/50 bg-rose-950/60 text-rose-200"
                  }`}
                >
                  {libStatus.msg}
                </div>
              )}

              {/* Saved Games List */}
              <div className="flex flex-col gap-2">
                {decks.map((d) => {
                  const isCurrent = d.id === snapshot.gameId;
                  const displayName = d.subtitle || d.title || d.filename;
                  const voice =
                    deckVoiceMap[d.id] ??
                    (isCurrent ? activeDeckVoice : null) ??
                    d.voiceStatus ??
                    null;
                  const isVoiceReady = Boolean(voice ? voice.ready : d.voiceReady);
                  const isVoicePreparing = Boolean(voice?.preparing);
                  return (
                    <div
                      key={d.id}
                      className={`flex flex-col gap-2 rounded-xl border px-4 py-3 ${
                        isCurrent
                          ? "border-[#eeb42f] bg-[#14472d]"
                          : "border-white/12 bg-[#071c12]/80"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-extrabold text-white">{displayName}</span>
                            {isCurrent && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/25 px-2 py-0.5 text-[10px] font-black text-emerald-300 uppercase">
                                <Check className="h-3 w-3" />
                                Selected
                              </span>
                            )}
                            {isVoiceReady ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-950/70 px-2 py-0.5 text-[10px] font-black text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                Voice Ready
                              </span>
                            ) : isVoicePreparing && voice ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[#eeb42f]/45 bg-[#1a3a27] px-2 py-0.5 text-[10px] font-black text-[#f9d16b] tabular-nums">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                {voice.preparedCount}/{voice.totalCount}…
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-xs font-semibold text-[#9ec0ae]">
                            {d.filename} · {d.rounds} rounds, {d.clues} clues
                            {d.hasFinal ? " + Final" : ""}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {!isVoiceReady && !isVoicePreparing && !isGameActive && (
                            <button
                              type="button"
                              onClick={() => prepareDeckVoice(d.id)}
                              className="inline-flex items-center gap-1 rounded-xl border border-[#eeb42f]/50 bg-[#123825] px-2.5 py-1.5 text-xs font-black text-[#f9d16b] transition hover:bg-[#194a31]"
                            >
                              <Volume2 className="h-3.5 w-3.5" />
                              Prepare Voice
                            </button>
                          )}
                          {!isCurrent && (
                            <button
                              type="button"
                              disabled={isGameActive}
                              title={isGameActive ? "End the current game before switching decks" : undefined}
                              onClick={async () => {
                                const { error } = await api.POST("/api/host/load-game/{game_id}", {
                                  params: { path: { game_id: d.id } },
                                });
                                if (error) {
                                  flashToast(apiErrorMessage(error, "Could not select deck"));
                                  return;
                                }
                                flashToast(`Selected ${displayName}`);
                                setLibraryOpen(false);
                              }}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#eeb42f] px-3.5 py-1.5 text-xs font-black text-[#1f1300] transition hover:bg-[#f6c54f] disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              Select
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Delete ${d.filename}`}
                            disabled={isCurrent}
                            title={isCurrent ? "Select another deck before deleting this one" : `Delete ${d.filename}`}
                            onClick={async () => {
                              if (!confirm(`Delete "${d.filename}" from the library?`)) return;
                              await api.DELETE("/api/games/{game_id}", {
                                params: { path: { game_id: d.id } },
                              });
                              loadLibrary();
                            }}
                            className="rounded-xl border border-white/15 bg-white/8 p-1.5 text-white/60 transition hover:bg-rose-900/60 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-25"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {isVoicePreparing && voice && voice.totalCount > 0 && (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-[#eeb42f] transition-all duration-200"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round((voice.preparedCount / voice.totalCount) * 100),
                              )}%`,
                            }}
                          />
                        </div>
                      )}
                      {voice?.error && (
                        <div className="text-[11px] font-semibold text-rose-300">
                          Voice prep error: {voice.error}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Drag-and-drop Upload */}
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  handleUploadFile(e.dataTransfer.files[0]);
                }}
                className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center transition ${
                  dragOver
                    ? "border-[#f9d16b] bg-[#eeb42f]/15"
                    : "border-[#eeb42f]/45 bg-black/20 hover:bg-[#eeb42f]/10"
                }`}
              >
                <Upload className="h-7 w-7 text-[#eeb42f]" />
                <div className="text-sm font-extrabold text-white">
                  Drop a .json game file here, or click to add to your Library
                </div>
                <div className="text-xs font-semibold text-[#9ec0ae]">
                  Automatically migrates older schemas, saves to SQLite + games/, and loads immediately.
                </div>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    handleUploadFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* ================= HOST ACCESS QR MODAL ================= */}
      <HostAccessModal
        open={hostModalOpen}
        onClose={() => setHostModalOpen(false)}
        hostUrl={network.hostUrl}
        snowEnabled={snapshot.snowEnabled}
      />

      {/* ================= HOST GUIDE MODAL ================= */}
      <HostGuideModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
      />

      {toast && (
        <div className="no-print fixed right-5 bottom-16 z-50 rounded-xl border border-[#eeb42f]/60 bg-[#071c12] px-4 py-2.5 text-sm font-extrabold text-[#f9d16b] shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
          {toast}
        </div>
      )}
    </div>
  );
}
