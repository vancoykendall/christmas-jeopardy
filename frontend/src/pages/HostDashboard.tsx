import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Award,
  Bell,
  Check,
  Crown,
  ExternalLink,
  Eye,
  FolderOpen,
  LayoutGrid,
  List,
  Lock,
  Minus,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Search,
  SkipForward,
  Smartphone,
  Snowflake,
  Sparkles,
  Target,
  Trash2,
  Trophy,
  Undo2,
  Unlock,
  Upload,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useGameStream } from "../hooks/useGameStream";
import { api, apiErrorMessage, formatCurrency } from "../utils/api";
import { HostBoardView } from "../components/HostBoardView";
import type { GameDeckSummary } from "../types";

const KEY_MODE_STORAGE = "xmas_jeopardy_host_keymode_v1";
type KeyMode = "list" | "board";

function loadKeyMode(): KeyMode {
  try {
    return localStorage.getItem(KEY_MODE_STORAGE) === "list" ? "list" : "board";
  } catch {
    return "board";
  }
}

export function HostDashboard() {
  const { snapshot, connected } = useGameStream("host");
  const [search, setSearch] = useState("");
  const [showCluesInKey, setShowCluesInKey] = useState(true);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [decks, setDecks] = useState<GameDeckSummary[]>([]);
  const [libStatus, setLibStatus] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [ddOverrideWager, setDdOverrideWager] = useState("");
  const [newPlayerName, setNewPlayerName] = useState("");
  const [addingPlayer, setAddingPlayer] = useState(false);
  const [editingScores, setEditingScores] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState("");
  const [keyMode, setKeyModeState] = useState<KeyMode>(loadKeyMode);
  const [boardRoundIdx, setBoardRoundIdx] = useState(0);

  const setKeyMode = useCallback((mode: KeyMode) => {
    setKeyModeState(mode);
    try {
      localStorage.setItem(KEY_MODE_STORAGE, mode);
    } catch {}
  }, []);

  // Keep the host board on the same round the TV is showing
  const tvRoundIdx = snapshot?.activeRoundIdx ?? 0;
  useEffect(() => {
    setBoardRoundIdx(tvRoundIdx);
  }, [tvRoundIdx]);

  const lastScrolledKeyRef = useRef<string | null>(null);
  const answerListRef = useRef<HTMLDivElement | null>(null);
  const answerItemRefs = useRef<Record<string, HTMLLIElement | null>>({});

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2400);
  }, []);

  const loadLibrary = useCallback(async () => {
    try {
      const { data } = await api.GET("/api/games");
      setDecks(data?.games || []);
    } catch {}
  }, []);

  useEffect(() => {
    if (libraryOpen) {
      setLibStatus(null);
      loadLibrary();
    }
  }, [libraryOpen, loadLibrary]);

  // Smoothly scroll the Answer Key to the currently open card whenever a new card is clicked
  const liveKey = snapshot?.activeClue?.key || null;
  useEffect(() => {
    if (!liveKey) {
      lastScrolledKeyRef.current = null;
      return;
    }
    if (liveKey !== lastScrolledKeyRef.current) {
      lastScrolledKeyRef.current = liveKey;
      const el = answerItemRefs.current[liveKey];
      const container = answerListRef.current;
      if (el && container) {
        requestAnimationFrame(() => {
          const cRect = container.getBoundingClientRect();
          const eRect = el.getBoundingClientRect();
          const targetTop = container.scrollTop + (eRect.top - cRect.top) - container.clientHeight / 2 + eRect.height / 2;
          container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
        });
      }
    }
  }, [liveKey]);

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
  }, [ddKey, ddPhoneWager, snapshot?.activeClue?.isDailyDouble, snapshot?.activeClue?.ddMaxWager, snapshot?.activeClue?.value]);

  // Host keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (!snapshot) return;
      if (snapshot.activeClue) {
        if (e.key.toLowerCase() === "n") api.POST("/api/host/buzzer/next").catch(() => {});
        else if (e.key.toLowerCase() === "r")
          api.POST("/api/host/buzzer/reset", { body: { armed: true } }).catch(() => {});
        else if (e.key.toLowerCase() === "b") api.POST("/api/host/buzzer/toggle-lock").catch(() => {});
        else if (e.key === "Enter" && snapshot.activeClue.answerRevealed) {
          e.preventDefault();
          api.POST("/api/host/close-clue", { body: { markPlayed: true } }).catch(() => {});
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [snapshot]);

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
        <p className="font-[var(--font-display)] text-xl text-[#f9d16b]">Loading Host Control Center…</p>
      </div>
    );
  }

  const { game, view, activeRoundIdx, activePlayerId, playedClues, activeClue, players, queue, final: fin, network } = snapshot;
  const currency = game.currency || "$";
  const round = game.rounds[activeRoundIdx] || game.rounds[0];
  const activeBuzz = queue.find((b) => b.status === "active") || null;
  const leaderScore =
    players.length > 0 && Math.max(...players.map((p) => p.score)) > 0
      ? Math.max(...players.map((p) => p.score))
      : null;

  const qLower = search.trim().toLowerCase();

  return (
    <div className="flex min-h-screen flex-col bg-[#071c12] text-[#f8f6ec] lg:h-screen lg:overflow-hidden">
      <div className="lights-strip no-print shrink-0" />

      {/* ================= TOP HOST BAR ================= */}
      <header className="no-print z-30 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#092417]/95 px-4 py-2.5 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <span className="font-[var(--font-display)] text-lg font-bold text-white">
            {game.title} <span className="text-[#eeb42f]">{game.titleAccent}</span>
          </span>
          <span className="rounded-full border border-[#eeb42f]/40 bg-[#b32025]/70 px-2.5 py-0.5 text-[11px] font-black tracking-wider text-[#fff8e7] uppercase">
            Host Desk
          </span>
          <span className="hidden items-center gap-1 text-xs font-bold text-[#9ec0ae] sm:inline-flex">
            {connected ? <Wifi className="h-3.5 w-3.5 text-emerald-400" /> : <WifiOff className="h-3.5 w-3.5 text-rose-400" />}
            {network.buzzerUrl}
          </span>
        </div>

        {/* Navigation / Round Switcher (always visible) */}
        <nav className="flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-black/25 p-1">
          {(
            [
              { id: "title", label: "Title" },
              { id: "lobby", label: `Lobby (${players.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => api.POST("/api/host/view", { body: { view: tab.id } })}
              className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                view === tab.id ? "bg-[#eeb42f] text-[#241500]" : "text-[#c5d9cc] hover:bg-white/10"
              }`}
            >
              {tab.label}
            </button>
          ))}
          {game.rounds.map((r, idx) => (
            <button
              key={r.id || idx}
              onClick={() => api.POST("/api/host/view", { body: { view: "round", roundIdx: idx } })}
              className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                (view === "round" || view === "round_transition") && activeRoundIdx === idx
                  ? "bg-[#eeb42f] text-[#241500]"
                  : "text-[#c5d9cc] hover:bg-white/10"
              }`}
            >
              {r.accentPrefix || `Round ${idx + 1}`}
            </button>
          ))}
          {game.finalJeopardy && (
            <button
              onClick={() => api.POST("/api/host/view", { body: { view: "final" } })}
              className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                view === "final" ? "bg-[#b32025] text-white" : "text-[#f9d16b] hover:bg-white/10"
              }`}
            >
              Final Jeopardy
            </button>
          )}
        </nav>

        {/* Utility Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {snapshot.undoCount > 0 && (
            <button
              onClick={() => api.POST("/api/host/undo")}
              title={`Undo: ${snapshot.lastUndoLabel}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/8 px-3 py-1.5 text-xs font-extrabold hover:bg-white/15"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo ({snapshot.undoCount})
            </button>
          )}
          <button
            aria-pressed={snapshot.snowEnabled}
            onClick={() => api.POST("/api/host/settings", { body: { snowEnabled: !snapshot.snowEnabled } })}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition ${
              snapshot.snowEnabled
                ? "border-sky-300/50 bg-sky-500/20 text-sky-100"
                : "border-white/15 bg-white/5 text-[#9ec0ae]"
            }`}
          >
            <Snowflake className="h-3.5 w-3.5" />
            Snow
          </button>
          <button
            aria-pressed={snapshot.soundEnabled}
            onClick={() => api.POST("/api/host/settings", { body: { soundEnabled: !snapshot.soundEnabled } })}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition ${
              snapshot.soundEnabled
                ? "border-[#eeb42f]/50 bg-[#eeb42f]/15 text-[#f9d16b]"
                : "border-white/15 bg-white/5 text-[#9ec0ae]"
            }`}
          >
            {snapshot.soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            Sound
          </button>
          <button
            onClick={() => setLibraryOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#eeb42f]/60 bg-[#eeb42f]/20 px-3 py-1.5 text-xs font-extrabold text-[#f9d16b] hover:bg-[#eeb42f]/30"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Game Library
          </button>
          <a
            href="/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/8 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-white/15"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            TV Display
          </a>
        </div>
      </header>

      {/* ================= TWO-COLUMN HOST WORKSPACE ================= */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(340px,0.85fr)] lg:overflow-hidden">
        {/* LEFT COLUMN: LIVE REMOTE CONTROL DECK + SCOREBOARD */}
        <section className="no-print flex flex-col gap-4 lg:overflow-y-auto lg:pr-1">
          {/* ACTIVE CLUE / DAILY DOUBLE CONTROL PANEL */}
          {activeClue ? (
            <div className="flex flex-col gap-4 rounded-2xl border-2 border-[#eeb42f]/70 bg-[#0c311f] p-5 shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-[#b32025] px-3 py-1 text-xs font-extrabold tracking-wider text-white uppercase">
                    {activeClue.category}
                  </span>
                  <span className="font-[var(--font-display)] text-lg font-bold text-[#f9d16b]">
                    {activeClue.isDailyDouble
                      ? `Daily Double · ${formatCurrency(activeClue.wager, currency)}`
                      : formatCurrency(activeClue.value, currency)}
                  </span>
                </div>
                <button
                  onClick={() => api.POST("/api/host/close-clue", { body: { markPlayed: false } })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/8 px-3 py-1.5 text-xs font-extrabold text-[#c5d9cc] hover:bg-rose-900/50 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel (Keep Unplayed)
                </button>
              </div>

              {/* PRIVATE HOST ANSWER SPOTLIGHT */}
              <div className="rounded-2xl border border-[#eeb42f]/50 bg-[#071c12] p-4">
                <div className="mb-1 text-[11px] font-extrabold tracking-[0.16em] text-[#9ec0ae] uppercase">
                  Clue on TV
                </div>
                <p className="text-base font-bold text-[#e6efe9]">{activeClue.clue}</p>
                <div className="mt-3 border-t border-white/10 pt-3">
                  <div className="text-[11px] font-extrabold tracking-[0.16em] text-[#eeb42f] uppercase">
                    Private Host Answer
                  </div>
                  <div className="mt-0.5 font-[var(--font-display)] text-2xl font-bold text-[#f9d16b]">
                    {activeClue.answer}
                  </div>
                </div>
              </div>

              {/* DAILY DOUBLE WAGER CONTROLS */}
              {activeClue.isDailyDouble && !activeClue.ddReady ? (
                <div className="flex flex-col gap-3 rounded-2xl border border-[#eeb42f]/40 bg-black/25 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-black text-[#f9d16b]">
                      <Sparkles className="h-4 w-4" />
                      Daily Double Wager (Official Rules: {formatCurrency(Math.min(5, activeClue.ddMaxWager), currency)} –{" "}
                      {formatCurrency(activeClue.ddMaxWager, currency)})
                    </span>
                    {activeClue.ddIntroPlaying && (
                      <button
                        onClick={() => api.POST("/api/host/dd-skip-intro")}
                        className="rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-xs font-extrabold text-white"
                      >
                        Skip Intro Animation
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={activeClue.ddPlayerId || ""}
                      onChange={(e) => api.POST("/api/host/dd-player", { body: { playerId: e.target.value } })}
                      className="rounded-xl border border-white/20 bg-[#071c12] px-3 py-2 text-sm font-bold text-white"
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
                      className="w-32 rounded-xl border border-[#eeb42f]/50 bg-[#071c12] px-3 py-2 font-mono text-base font-extrabold text-[#f9d16b]"
                    />

                    <button
                      onClick={() =>
                        api.POST("/api/host/dd-confirm", {
                          body: {
                            wager: Number(ddOverrideWager),
                            playerId: activeClue.ddPlayerId,
                          },
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#eeb42f] px-4 py-2 text-sm font-black text-[#241500] hover:bg-[#f9d16b]"
                    >
                      <ArrowRight className="h-4 w-4" />
                      Show Clue on TV
                    </button>
                  </div>

                  <div className="text-xs font-bold text-[#9ec0ae]">
                    {activeClue.ddSubmitted && activeClue.ddWager != null ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-300">
                        <Smartphone className="h-3.5 w-3.5" />
                        Player locked in {formatCurrency(activeClue.ddWager, currency)} from their phone — ready to Show Clue!
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        <Smartphone className="h-3.5 w-3.5" />
                        Waiting for player to lock in wager on their phone (or type above to override).
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {/* LIVE BUZZER ORDER & CONTROLS (Regular Clues) */}
                  {!activeClue.isDailyDouble && (
                    <div className="flex flex-col gap-2.5 rounded-2xl border border-white/10 bg-black/25 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-wider text-[#9ec0ae] uppercase">
                          <Bell className="h-3.5 w-3.5 text-[#eeb42f]" />
                          Buzzer Queue ({snapshot.armed ? "Open" : "Locked"})
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            onClick={() => api.POST("/api/host/buzzer/next")}
                            disabled={!activeBuzz}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-xs font-extrabold disabled:opacity-35"
                          >
                            <SkipForward className="h-3.5 w-3.5" />
                            Next (N)
                          </button>
                          <button
                            onClick={() => api.POST("/api/host/buzzer/reset", { body: { armed: true } })}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-xs font-extrabold"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Clear (R)
                          </button>
                          <button
                            onClick={() => api.POST("/api/host/buzzer/toggle-lock")}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#eeb42f]/40 bg-[#eeb42f]/15 px-2.5 py-1 text-xs font-extrabold text-[#f9d16b]"
                          >
                            {snapshot.armed ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                            {snapshot.armed ? "Lock (B)" : "Open (B)"}
                          </button>
                        </div>
                      </div>

                      {queue.length === 0 ? (
                        <div className="text-xs font-semibold text-[#9ec0ae] italic">
                          No buzzes yet — players can buzz in on their phones.
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {queue.map((b) => (
                            <span
                              key={b.playerId}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-extrabold ${
                                b.status === "active"
                                  ? "border-[#eeb42f] bg-emerald-800/80 text-white"
                                  : b.status === "wrong"
                                    ? "border-dashed border-white/15 text-white/40 line-through"
                                    : "border-white/15 bg-white/8 text-[#d7e2d9]"
                              }`}
                            >
                              <span className="text-[#f9d16b]">#{b.order}</span>
                              <span>{b.avatar}</span>
                              <span>{b.name}</span>
                              {b.status === "waiting" && (
                                <span className="text-[11px] opacity-75">+{(b.deltaMs / 1000).toFixed(2)}s</span>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* JUDGING BUTTONS */}
                  {activeClue.answerRevealed ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-sm font-bold text-emerald-300">
                        Answer revealed on TV.
                      </span>
                      <button
                        onClick={() => api.POST("/api/host/close-clue", { body: { markPlayed: true } })}
                        className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-6 py-3 text-base font-black text-[#241500] shadow-lg hover:bg-[#f9d16b]"
                      >
                        Back to Board (Enter)
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  ) : activeClue.isDailyDouble && activeClue.ddPlayerId ? (
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        onClick={() =>
                          api.POST("/api/host/judge", {
                            body: { playerId: activeClue.ddPlayerId!, correct: true },
                          })
                        }
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-400/45 bg-[#166534] px-5 py-3.5 text-base font-black text-white shadow hover:bg-[#15803d]"
                      >
                        <Check className="h-5 w-5" />
                        Correct (+{formatCurrency(activeClue.wager, currency)})
                      </button>
                      <button
                        onClick={() =>
                          api.POST("/api/host/judge", {
                            body: { playerId: activeClue.ddPlayerId!, correct: false },
                          })
                        }
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#b32025] px-5 py-3.5 text-base font-black text-white shadow hover:bg-[#cf2a30]"
                      >
                        <X className="h-5 w-5" />
                        Wrong (−{formatCurrency(activeClue.wager, currency)})
                      </button>
                    </div>
                  ) : activeBuzz ? (
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        onClick={() =>
                          api.POST("/api/host/judge", {
                            body: { playerId: activeBuzz.playerId, correct: true },
                          })
                        }
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-400/45 bg-[#166534] px-4 py-3.5 text-base font-black text-white shadow hover:bg-[#15803d]"
                      >
                        <Check className="h-5 w-5" />
                        Correct ({activeBuzz.avatar} {activeBuzz.name})
                      </button>
                      <button
                        onClick={() =>
                          api.POST("/api/host/judge", {
                            body: { playerId: activeBuzz.playerId, correct: false },
                          })
                        }
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#b32025] px-4 py-3.5 text-base font-black text-white shadow hover:bg-[#cf2a30]"
                      >
                        <X className="h-5 w-5" />
                        Wrong ({activeBuzz.avatar} {activeBuzz.name})
                      </button>
                      <button
                        onClick={() => api.POST("/api/host/reveal")}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#eeb42f]/60 bg-[#eeb42f]/20 px-4 py-3.5 text-sm font-black text-[#f9d16b] hover:bg-[#eeb42f]/30"
                      >
                        <Eye className="h-4 w-4" />
                        Reveal
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#9ec0ae]">
                          Waiting for a buzz — or score any player manually:
                        </span>
                        <button
                          onClick={() => api.POST("/api/host/reveal")}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#eeb42f]/60 bg-[#eeb42f]/20 px-4 py-2 text-xs font-black text-[#f9d16b] hover:bg-[#eeb42f]/30"
                        >
                          <Eye className="h-4 w-4" />
                          No One Knows · Reveal
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {players.map((p) => (
                          <div
                            key={p.id}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-black/25 px-2.5 py-1.5 text-xs font-extrabold"
                          >
                            <span>{p.avatar} {p.name}</span>
                            <button
                              onClick={() => api.POST("/api/host/judge", { body: { playerId: p.id, correct: true } })}
                              className="rounded-md bg-emerald-600/80 px-2 py-0.5 text-white hover:bg-emerald-500"
                              title="Correct"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => api.POST("/api/host/judge", { body: { playerId: p.id, correct: false } })}
                              className="rounded-md bg-[#b32025]/85 px-2 py-0.5 text-white hover:bg-[#cf2a30]"
                              title="Wrong"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : view === "title" ? (
            <div className="flex flex-col items-center gap-4 rounded-2xl border border-[#eeb42f]/35 bg-[#0c311f]/80 p-8 text-center">
              <h2 className="font-[var(--font-display)] text-3xl font-bold text-white">
                {game.title} <span className="text-[#eeb42f]">{game.titleAccent}</span>
              </h2>
              <p className="text-sm font-semibold text-[#c5d9cc]">
                TV is showing the Title Screen. Open the Lobby so players can join on Wi-Fi!
              </p>
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  onClick={() => api.POST("/api/host/view", { body: { view: "lobby" } })}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-6 py-3 text-base font-black text-[#241500] shadow-lg hover:bg-[#f9d16b]"
                >
                  <Users className="h-5 w-5" />
                  Open Player Lobby
                </button>
                <button
                  onClick={() => setLibraryOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-5 py-3 text-sm font-extrabold text-white hover:bg-white/15"
                >
                  <FolderOpen className="h-4 w-4" />
                  Choose Game Deck
                </button>
              </div>
            </div>
          ) : view === "lobby" ? (
            <div className="flex flex-col gap-4 rounded-2xl border border-[#eeb42f]/40 bg-[#0c311f]/80 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-[var(--font-display)] text-2xl font-bold text-white">Player Lobby</h2>
                  <p className="text-xs font-bold text-[#9ec0ae]">
                    Phones join at <code className="text-[#f9d16b]">{network.buzzerUrl}</code>
                  </p>
                </div>
                <button
                  onClick={() => api.POST("/api/host/view", { body: { view: "round", roundIdx: 0 } })}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-5 py-2.5 text-sm font-black text-[#241500] shadow hover:bg-[#f9d16b]"
                >
                  <Play className="h-4 w-4" />
                  Start Round 1 ({players.length} {players.length === 1 ? "Player" : "Players"})
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {players.length === 0 ? (
                  <span className="text-sm text-[#9ec0ae] italic">Waiting for phones to join…</span>
                ) : (
                  players.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/50 bg-[#071c12] px-3.5 py-1.5 text-sm font-extrabold"
                    >
                      <span>{p.avatar}</span>
                      <span>{p.name}</span>
                      <button
                        onClick={() =>
                          api.DELETE("/api/host/players/{player_id}", {
                            params: { path: { player_id: p.id } },
                          })
                        }
                        className="text-white/40 hover:text-rose-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>
          ) : view === "round_transition" ? (
            <div className="flex flex-col items-center gap-4 rounded-2xl border-2 border-[#eeb42f]/60 bg-[#0c311f] p-7 text-center">
              <Award className="h-10 w-10 text-[#eeb42f]" />
              <h2 className="font-[var(--font-display)] text-3xl font-bold text-white">
                {round.accentPrefix || round.name} Complete!
              </h2>
              <p className="text-sm font-semibold text-[#c5d9cc]">
                TV is displaying the current standings. Ready for the next round?
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  onClick={() => api.POST("/api/host/next-round")}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#eeb42f] px-6 py-3 text-base font-black text-[#241500] shadow-lg hover:bg-[#f9d16b]"
                >
                  Start {activeRoundIdx + 1 < game.rounds.length ? "Double Jeopardy" : "Final Jeopardy"}
                  <ArrowRight className="h-5 w-5" />
                </button>
                <button
                  onClick={() => api.POST("/api/host/view", { body: { view: "round", roundIdx: activeRoundIdx } })}
                  className="rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-sm font-extrabold text-white"
                >
                  View Completed Board
                </button>
              </div>
            </div>
          ) : view === "final" ? (
            <div className="flex flex-col gap-4 rounded-2xl border-2 border-[#eeb42f]/55 bg-[#0c311f] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 font-[var(--font-display)] text-2xl font-bold text-[#f9d16b]">
                  <Trophy className="h-5 w-5" />
                  Final Jeopardy Control
                </h2>
                <div className="flex gap-1.5">
                  {(
                    [
                      { id: "category", label: "1. Wagers" },
                      { id: "clue", label: "2. Clue" },
                      { id: "answer", label: "3. Reveal" },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.id}
                      onClick={() => api.POST("/api/host/view", { body: { view: "final", finalStep: s.id } })}
                      className={`rounded-lg px-3 py-1.5 text-xs font-extrabold ${
                        fin.step === s.id
                          ? "bg-[#eeb42f] text-[#241500]"
                          : "border border-white/15 bg-black/25 text-[#c5d9cc]"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#071c12] p-3.5 text-sm">
                <div className="text-xs font-extrabold text-[#9ec0ae] uppercase">{fin.category}</div>
                <p className="mt-1 font-bold text-white">{fin.clue}</p>
                <p className="mt-2 font-[var(--font-display)] text-lg font-bold text-[#f9d16b]">
                  Answer: {fin.answer}
                </p>
              </div>

              {/* Per-player live Final Jeopardy wagers, answers & scoring */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {players.map((p) => {
                  const maxW = Math.max(0, p.score);
                  const wager = fin.wagers[p.id] ?? 0;
                  const ans = fin.answers[p.id];
                  const scored = fin.scored[p.id];
                  return (
                    <div
                      key={p.id}
                      className="flex flex-col gap-2 rounded-xl border border-white/15 bg-black/25 p-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-white">
                          {p.avatar} {p.name}
                        </span>
                        <span className="font-[var(--font-display)] font-bold text-[#f9d16b]">
                          {formatCurrency(p.score, currency)}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-[#9ec0ae]">Wager (max {formatCurrency(maxW, currency)}):</span>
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
                          className="w-24 rounded-lg border border-white/20 bg-[#071c12] px-2 py-1 font-mono font-bold text-[#f9d16b]"
                        />
                        {fin.wagerSubmittedIds.includes(p.id) && (
                          <Check className="h-4 w-4 text-emerald-400" />
                        )}
                      </div>

                      <div className="rounded-lg bg-[#071c12] px-2.5 py-1.5 text-xs font-bold text-[#ffe4a1]">
                        {ans ? `“${ans}”` : <span className="text-[#9ec0ae] italic">No answer yet…</span>}
                      </div>

                      {fin.step === "answer" && (
                        <div className="flex gap-2">
                          <button
                            onClick={() =>
                              api.POST("/api/host/final/score", { body: { playerId: p.id, correct: true } })
                            }
                            className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-black ${
                              scored === "correct"
                                ? "bg-emerald-500 text-[#052411]"
                                : "border border-emerald-500/50 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-800/70"
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />+{formatCurrency(wager, currency)}
                          </button>
                          <button
                            onClick={() =>
                              api.POST("/api/host/final/score", { body: { playerId: p.id, correct: false } })
                            }
                            className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-black ${
                              scored === "wrong"
                                ? "bg-rose-500 text-white"
                                : "border border-rose-500/50 bg-rose-950/60 text-rose-200 hover:bg-rose-800/70"
                            }`}
                          >
                            <X className="h-3.5 w-3.5" />−{formatCurrency(wager, currency)}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : keyMode === "board" ? (
            <div className="flex items-center gap-3 rounded-2xl border border-dashed border-[#eeb42f]/40 bg-[#0c311f]/60 p-5 text-sm font-bold text-[#c5d9cc]">
              <LayoutGrid className="h-5 w-5 shrink-0 text-[#eeb42f]" />
              <span>
                Pick a card from the board on the right. Its answer and all controls will appear here.
              </span>
            </div>
          ) : (
            /* INTERACTIVE MINI-BOARD (CLICK ANY TILE TO OPEN ON TV!) */
            <div className="flex flex-col gap-3 rounded-2xl border border-white/12 bg-[#0c311f]/75 p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-[var(--font-display)] text-lg font-bold text-white">
                  {round.accentPrefix ? <span className="mr-1.5 text-[#eeb42f]">{round.accentPrefix}</span> : null}
                  {round.name}
                </h2>
                <span className="text-xs font-semibold text-[#9ec0ae]">
                  Click a tile to open on TV · Right-click to toggle played
                </span>
              </div>

              <div
                className="grid gap-2"
                style={{ gridTemplateColumns: `repeat(${round.categories.length}, minmax(0, 1fr))` }}
              >
                {round.categories.map((cat, cIdx) => (
                  <div
                    key={cIdx}
                    className="flex min-h-14 items-center justify-center rounded-xl border border-[#eeb42f]/30 bg-[#9f1b20] px-2 py-2 text-center text-[11px] leading-tight font-extrabold tracking-wide text-[#fff8e7] uppercase"
                  >
                    {cat.title}
                  </div>
                ))}

                {Array.from(
                  { length: Math.max(...round.categories.map((c) => c.clues.length), 0) },
                  (_, rowIdx) =>
                    round.categories.map((cat, cIdx) => {
                      const clue = cat.clues[rowIdx];
                      if (!clue) return <div key={`m-empty-${cIdx}-${rowIdx}`} />;
                      const key = `${activeRoundIdx}:${cIdx}:${rowIdx}`;
                      const isPlayed = Boolean(playedClues[key]);
                      return (
                        <button
                          key={key}
                          onClick={() =>
                            api.POST("/api/host/open-clue", {
                              body: {
                                roundIdx: activeRoundIdx,
                                catIdx: cIdx,
                                clueIdx: rowIdx,
                              },
                            })
                          }
                          onContextMenu={(e) => {
                            e.preventDefault();
                            api.POST("/api/host/toggle-played", {
                              body: {
                                roundIdx: activeRoundIdx,
                                catIdx: cIdx,
                                clueIdx: rowIdx,
                              },
                            });
                          }}
                          className={`relative flex h-14 items-center justify-center rounded-xl font-[var(--font-display)] text-xl font-bold transition ${
                            isPlayed
                              ? "border border-white/10 bg-[#071c12]/70 text-[#eeb42f]/25 line-through"
                              : "border border-[#f9d16b]/40 bg-gradient-to-b from-[#f5c556] to-[#d99b1a] text-[#281600] shadow hover:brightness-110 active:scale-95"
                          }`}
                        >
                          {formatCurrency(clue.value, currency)}
                        </button>
                      );
                    })
                )}
              </div>
            </div>
          )}

          {/* PLAYER SCOREBOARD & QUICK MANAGER */}
          <div className="flex flex-col gap-3 rounded-2xl border border-white/12 bg-[#0a2619]/85 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-xs font-extrabold tracking-widest text-[#f9d16b] uppercase">
                <Trophy className="h-4 w-4 text-[#eeb42f]" />
                Players & Scores ({players.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setEditingScores((v) => !v)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-extrabold ${
                    editingScores
                      ? "border-[#eeb42f] bg-[#eeb42f]/20 text-[#f9d16b]"
                      : "border-white/15 bg-white/8 text-[#c5d9cc]"
                  }`}
                >
                  {editingScores ? "Done Editing" : "Edit Scores"}
                </button>
                <button
                  onClick={() => setAddingPlayer((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-xs font-extrabold text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Player
                </button>
                <button
                  onClick={() => {
                    if (confirm("Reset all tiles to unplayed and all scores to $0?")) {
                      api.POST("/api/host/reset-game");
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-400/35 bg-rose-950/50 px-2.5 py-1 text-xs font-extrabold text-rose-200 hover:bg-rose-900/60"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Game
                </button>
              </div>
            </div>

            {addingPlayer && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newPlayerName.trim()) return;
                  await api.POST("/api/host/players", { body: { name: newPlayerName.trim(), avatar: "🎄" } });
                  setNewPlayerName("");
                  setAddingPlayer(false);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  placeholder="Player name (without phone)…"
                  value={newPlayerName}
                  onChange={(e) => setNewPlayerName(e.target.value)}
                  className="flex-1 rounded-xl border border-white/20 bg-[#071c12] px-3 py-1.5 text-sm font-bold text-white outline-none focus:border-[#eeb42f]"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-[#eeb42f] px-4 py-1.5 text-xs font-black text-[#241500] hover:bg-[#f9d16b]"
                >
                  Add
                </button>
              </form>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {players.map((p) => {
                const isPicking = p.id === activePlayerId;
                const isLeader = leaderScore !== null && p.score === leaderScore;
                return (
                  <div
                    key={p.id}
                    className={`flex flex-col gap-1.5 rounded-xl border p-3 ${
                      isPicking
                        ? "border-emerald-400/75 bg-emerald-950/45"
                        : "border-white/12 bg-[#071c12]/80"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="text-lg">{p.avatar}</span>
                        <span className="truncate text-sm font-extrabold text-white">{p.name}</span>
                        {isLeader && <Crown className="h-3.5 w-3.5 shrink-0 text-[#eeb42f]" />}
                      </div>
                      <button
                        onClick={() =>
                          api.PATCH("/api/host/players/{player_id}", {
                            params: { path: { player_id: p.id } },
                            body: { setActive: true },
                          })
                        }
                        title="Give board control"
                        className={`rounded-md p-1 transition ${
                          isPicking ? "bg-emerald-500/30 text-emerald-300" : "text-white/35 hover:text-emerald-300"
                        }`}
                      >
                        <Target className="h-4 w-4" />
                      </button>
                    </div>

                    {editingScores ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() =>
                            api.PATCH("/api/host/players/{player_id}", {
                              params: { path: { player_id: p.id } },
                              body: { scoreDelta: -100 },
                            })
                          }
                          className="rounded-lg border border-white/15 bg-white/10 p-1.5 hover:bg-rose-800/60"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <input
                          type="number"
                          step={100}
                          defaultValue={p.score}
                          key={`${p.id}-${p.score}`}
                          onBlur={(e) =>
                            api.PATCH("/api/host/players/{player_id}", {
                              params: { path: { player_id: p.id } },
                              body: { score: Math.round(Number(e.target.value) || 0) },
                            })
                          }
                          className="w-full rounded-lg border border-[#eeb42f]/40 bg-black/30 px-2 py-1 text-center font-mono text-sm font-extrabold text-[#f9d16b]"
                        />
                        <button
                          onClick={() =>
                            api.PATCH("/api/host/players/{player_id}", {
                              params: { path: { player_id: p.id } },
                              body: { scoreDelta: 100 },
                            })
                          }
                          className="rounded-lg border border-white/15 bg-white/10 p-1.5 hover:bg-emerald-800/60"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() =>
                            api.DELETE("/api/host/players/{player_id}", {
                              params: { path: { player_id: p.id } },
                            })
                          }
                          title="Remove player"
                          className="rounded-lg p-1.5 text-white/40 hover:bg-rose-900/50 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div
                        className={`font-[var(--font-display)] text-xl font-bold ${
                          p.score < 0 ? "text-rose-300" : "text-[#f9d16b]"
                        }`}
                      >
                        {formatCurrency(p.score, currency)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: LIVE AUTO-SCROLLING SEARCHABLE ANSWER KEY */}
        <aside className="flex max-h-[calc(100vh-88px)] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0a2619]/90 lg:max-h-none">
          <div className="no-print flex flex-wrap items-center gap-2 border-b border-white/10 bg-[#071c12]/80 px-4 py-3">
            <div className="flex rounded-xl border border-white/15 bg-black/30 p-0.5" role="tablist" aria-label="Answer key view">
              {(
                [
                  { id: "board", label: "Board", Icon: LayoutGrid },
                  { id: "list", label: "List", Icon: List },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={keyMode === id}
                  onClick={() => setKeyMode(id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                    keyMode === id ? "bg-[#eeb42f] text-[#241500]" : "text-[#c5d9cc] hover:bg-white/10"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>

            {keyMode === "list" && (
              <>
                <div className="relative min-w-[120px] flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9ec0ae]" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search clues…"
                    className="w-full rounded-xl border border-white/15 bg-black/30 py-1.5 pr-2.5 pl-8 text-xs font-bold text-white outline-none focus:border-[#eeb42f]"
                  />
                </div>
                <button
                  onClick={() => setShowCluesInKey((v) => !v)}
                  className="shrink-0 rounded-xl border border-white/15 bg-white/8 px-2.5 py-1.5 text-xs font-extrabold text-[#d7e2d9]"
                >
                  {showCluesInKey ? "Answers" : "Clues"}
                </button>
                <button
                  onClick={() => window.print()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#eeb42f]/40 bg-[#eeb42f]/15 px-2.5 py-1.5 text-xs font-extrabold text-[#f9d16b]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print
                </button>
              </>
            )}
          </div>

          {keyMode === "board" ? (
            <HostBoardView
              game={game}
              roundIdx={boardRoundIdx}
              onRoundChange={setBoardRoundIdx}
              playedClues={playedClues}
              liveKey={liveKey}
              currency={currency}
              snowEnabled={snapshot.snowEnabled}
              onOpen={(r, c, q) =>
                api.POST("/api/host/open-clue", { body: { roundIdx: r, catIdx: c, clueIdx: q } })
              }
              onTogglePlayed={(r, c, q) =>
                api.POST("/api/host/toggle-played", { body: { roundIdx: r, catIdx: c, clueIdx: q } })
              }
            />
          ) : (
          <div ref={answerListRef} className="flex-1 space-y-5 overflow-y-auto p-4">
            {game.rounds.map((r, rIdx) => (
              <div key={r.id || rIdx} className="space-y-3">
                <h3 className="border-b border-[#eeb42f]/30 pb-1 font-[var(--font-display)] text-base font-bold text-white">
                  {r.accentPrefix && <span className="mr-1.5 text-[#eeb42f]">{r.accentPrefix}</span>}
                  {r.name}
                </h3>

                <div className="space-y-3">
                  {r.categories.map((cat, cIdx) => {
                    const matched = cat.clues
                      .map((clue, qIdx) => ({ clue, qIdx }))
                      .filter(
                        ({ clue }) =>
                          !qLower ||
                          cat.title.toLowerCase().includes(qLower) ||
                          (clue.clue || "").toLowerCase().includes(qLower) ||
                          (clue.answer || "").toLowerCase().includes(qLower)
                      );
                    if (!matched.length) return null;

                    return (
                      <div
                        key={cIdx}
                        className="overflow-hidden rounded-xl border border-white/10 bg-[#071c12]/70"
                      >
                        <div className="bg-[#8e171b]/85 px-3 py-1.5 text-xs font-extrabold tracking-wider text-[#fff8e7] uppercase">
                          {cat.title}
                        </div>
                        <ul className="divide-y divide-white/8">
                          {matched.map(({ clue, qIdx }) => {
                            const key = `${rIdx}:${cIdx}:${qIdx}`;
                            const isPlayed = Boolean(playedClues[key]);
                            const isLive = liveKey === key;
                            return (
                              <li
                                key={key}
                                ref={(el) => {
                                  answerItemRefs.current[key] = el;
                                }}
                                onClick={() =>
                                  api.POST("/api/host/open-clue", {
                                    body: { roundIdx: rIdx, catIdx: cIdx, clueIdx: qIdx },
                                  })
                                }
                                className={`cursor-pointer px-3 py-2.5 transition-all ${
                                  isLive
                                    ? "bg-gradient-to-r from-[#eeb42f]/30 to-emerald-500/20 shadow-[inset_4px_0_0_#eeb42f]"
                                    : isPlayed
                                      ? "opacity-40 hover:opacity-75"
                                      : "hover:bg-white/5"
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="rounded-md bg-[#eeb42f]/20 px-2 py-0.5 font-[var(--font-display)] text-xs font-bold text-[#f9d16b]">
                                    {formatCurrency(clue.value, currency)}
                                  </span>
                                  <span className="flex-1 text-sm font-extrabold text-white">
                                    {clue.answer}
                                  </span>
                                  {clue.dailyDouble && (
                                    <span className="rounded-full bg-[#eeb42f] px-2 py-0.5 text-[10px] font-black text-[#241500] uppercase">
                                      DD
                                    </span>
                                  )}
                                  {isLive ? (
                                    <span className="text-[11px] font-black text-emerald-300 uppercase">Open</span>
                                  ) : isPlayed ? (
                                    <Check className="h-3.5 w-3.5 text-[#9ec0ae]" />
                                  ) : null}
                                </div>
                                {showCluesInKey && clue.clue && (
                                  <p className="mt-1 pl-12 text-xs font-medium text-[#b9d2c4]">
                                    {clue.clue}
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {game.finalJeopardy && (
              <div className="rounded-xl border-2 border-[#eeb42f]/50 bg-[#071c12] p-4">
                <div className="text-xs font-extrabold tracking-widest text-[#eeb42f] uppercase">
                  Final Jeopardy · {game.finalJeopardy.category}
                </div>
                {showCluesInKey && (
                  <p className="mt-1.5 text-xs font-semibold text-[#c5d9cc]">
                    {game.finalJeopardy.clue}
                  </p>
                )}
                <p className="mt-2 font-[var(--font-display)] text-lg font-bold text-white">
                  {game.finalJeopardy.answer}
                </p>
              </div>
            )}
          </div>
          )}
        </aside>
      </div>

      {/* ================= GAME LIBRARY MODAL ================= */}
      {libraryOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setLibraryOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border-2 border-[#eeb42f]/50 bg-[#0c311f] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 bg-[#071c12] px-5 py-3.5">
              <h2 className="inline-flex items-center gap-2 font-[var(--font-display)] text-xl font-bold text-[#f9d16b]">
                <FolderOpen className="h-5 w-5" />
                Saved Game Library (SQLite)
              </h2>
              <button
                aria-label="Close Game Library"
                onClick={() => setLibraryOpen(false)}
                className="rounded-full bg-white/10 p-1.5 text-white hover:bg-[#b32025]"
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
                  return (
                    <div
                      key={d.id}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                        isCurrent
                          ? "border-[#eeb42f] bg-[#14472d]"
                          : "border-white/12 bg-[#071c12]/80"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-extrabold text-white">{d.title}</span>
                          <span className="rounded-full border border-[#eeb42f]/40 bg-[#eeb42f]/15 px-2 py-0.5 text-[10px] font-black text-[#f9d16b]">
                            {d.migrated ? `v${d.originalSchemaVersion}→v${d.schemaVersion}` : `v${d.schemaVersion}`}
                          </span>
                          {isCurrent && (
                            <span className="rounded-full bg-emerald-500/25 px-2 py-0.5 text-[10px] font-black text-emerald-300 uppercase">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs font-semibold text-[#9ec0ae]">
                          {d.filename}
                          {d.subtitle ? ` · ${d.subtitle}` : ""} · {d.rounds} rounds, {d.clues} clues
                          {d.hasFinal ? " + Final" : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={async () => {
                            await api.POST("/api/host/load-game/{game_id}", {
                              params: { path: { game_id: d.id } },
                            });
                            flashToast(`Loaded ${d.filename}`);
                            setLibraryOpen(false);
                          }}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#eeb42f] px-3.5 py-1.5 text-xs font-black text-[#241500] hover:bg-[#f9d16b]"
                        >
                          <Play className="h-3.5 w-3.5" />
                          Load
                        </button>
                        <button
                          onClick={async () => {
                            if (!confirm(`Delete "${d.filename}" from the library?`)) return;
                            await api.DELETE("/api/games/{game_id}", {
                              params: { path: { game_id: d.id } },
                            });
                            loadLibrary();
                          }}
                          className="rounded-xl border border-white/15 bg-white/8 p-1.5 text-white/60 hover:bg-rose-900/60 hover:text-rose-200"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Drag-and-drop Upload (saves permanently into SQLite + games/) */}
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

      {toast && (
        <div className="fixed right-5 bottom-5 z-50 rounded-xl border border-[#eeb42f]/60 bg-[#071c12] px-4 py-2.5 text-sm font-extrabold text-[#f9d16b] shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}
