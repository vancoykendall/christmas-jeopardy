import { useEffect, useState } from "react";
import {
  ArrowRight,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  Lock,
  RotateCcw,
  SkipForward,
  Smartphone,
  Sparkles,
  Unlock,
  X,
} from "lucide-react";
import { AiStatusCard } from "@/features/ai-host/components/AiStatusCard";
import { api, formatClueText, formatCurrency } from "@/utils/api";
import type { ActiveClue, GameSnapshot } from "@/types";

interface HostActiveClueStageProps {
  snapshot: GameSnapshot;
  activeClue: ActiveClue;
  buzzCountdown: number;
  aiWindowCountdown: number;
  noBuzzCountdown: number | null;
  isRevealingWords: boolean;
  onOpenAnswerKey: () => void;
}

export function HostActiveClueStage({
  snapshot,
  activeClue,
  buzzCountdown,
  aiWindowCountdown,
  noBuzzCountdown,
  isRevealingWords,
  onOpenAnswerKey,
}: HostActiveClueStageProps) {
  const [manualScoreOpen, setManualScoreOpen] = useState(false);
  const [ddOverrideWager, setDdOverrideWager] = useState("");

  const { players, queue, game } = snapshot;
  const currency = game?.currency || "$";
  const aiHostEnabled = Boolean(snapshot.aiHostEnabled);
  const aiState = snapshot.aiState ?? activeClue.aiState ?? null;
  const aiStatus = aiState?.status ?? "idle";
  const activeBuzz = queue.find((b) => b.status === "active") || null;

  useEffect(() => {
    setManualScoreOpen(false);
  }, [activeClue.key]);

  const ddPhoneWager = activeClue.ddWager ?? null;
  useEffect(() => {
    if (!activeClue.isDailyDouble) return;
    if (ddPhoneWager !== null) {
      setDdOverrideWager(String(ddPhoneWager));
    } else {
      const maxW = activeClue.ddMaxWager || 500;
      const minW = Math.min(5, maxW);
      setDdOverrideWager(String(Math.min(Math.max(activeClue.value, minW), maxW)));
    }
  }, [
    activeClue.key,
    ddPhoneWager,
    activeClue.isDailyDouble,
    activeClue.ddMaxWager,
    activeClue.value,
  ]);

  const presenterCard = (
    <div className="overflow-hidden rounded-2xl border-[1.5px] border-white/18 bg-pine-dark shadow-card">
      <div className="px-5 py-4">
        <div className="mb-1 text-[11px] font-extrabold tracking-[0.16em] text-sage-muted uppercase">
          Clue on TV
        </div>
        {aiHostEnabled && activeClue.isDailyDouble && !activeClue.ddReady ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-sage-muted italic">
            <EyeOff className="h-3.5 w-3.5 shrink-0" />
            Clue hidden in AI Host Mode until wager is locked
          </p>
        ) : (
          <p className="text-base leading-relaxed font-semibold text-sage-bright sm:text-lg">
            {formatClueText(activeClue.clue)}
          </p>
        )}
      </div>
      {!aiHostEnabled || activeClue.answerRevealed ? (
        <div className="border-t border-gold/45 bg-pine-deep px-5 py-4">
          <div className="text-[11px] font-extrabold tracking-[0.16em] text-gold uppercase">
            {aiHostEnabled ? "Revealed Answer" : "Private Answer"}
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-gold-light sm:text-3xl">
            {activeClue.answer}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3 border-t border-white/10 bg-pine-deep/90 px-5 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-sage-muted">
            <EyeOff className="h-3.5 w-3.5 shrink-0 text-sage-muted" />
            <span>Answer hidden in AI Host Mode</span>
          </div>
          <button
            type="button"
            onClick={onOpenAnswerKey}
            className="shrink-0 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] font-extrabold text-sage-bright transition hover:bg-white/15 hover:text-white cursor-pointer"
          >
            Answer Key
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="clue-cat-pill rounded-full px-3 py-1 text-xs font-extrabold tracking-wider uppercase">
            {activeClue.category}
          </span>
          <span className="inline-flex items-center gap-1.5 font-display text-lg font-bold text-gold-light">
            {activeClue.isDailyDouble && <Sparkles className="h-4 w-4" />}
            {activeClue.isDailyDouble
              ? `Daily Double · ${formatCurrency(activeClue.wager, currency)}`
              : formatCurrency(activeClue.value, currency)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => api.POST("/api/host/close-clue", { body: { markPlayed: false } })}
          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold text-sage-muted transition hover:bg-white/8 hover:text-white cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
          Cancel
        </button>
      </div>

      {activeClue.isDailyDouble && !activeClue.ddReady ? (
        /* DAILY DOUBLE WAGER STEP */
        <>
          <div className="flex flex-col gap-3.5 rounded-2xl border border-gold/45 bg-pine-dark p-5 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-black text-gold-light">
                <Sparkles className="h-4 w-4" />
                Daily Double Wager
                <span className="font-bold text-sage-muted">
                  ({formatCurrency(Math.min(5, activeClue.ddMaxWager), currency)} –{" "}
                  {formatCurrency(activeClue.ddMaxWager, currency)})
                </span>
              </span>

              {activeClue.ddIntroPlaying && (
                <button
                  type="button"
                  onClick={() => api.POST("/api/host/dd-skip-intro")}
                  className="rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-xs font-extrabold text-white transition hover:bg-white/20 cursor-pointer"
                >
                  Skip Intro
                </button>
              )}
            </div>

            <div>
              {activeClue.ddSubmitted && activeClue.ddWager != null ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-control-border-active bg-control-accent-soft px-3 py-1 text-xs font-bold text-control-accent-text">
                  <Smartphone className="h-3.5 w-3.5" />
                  Locked in {formatCurrency(activeClue.ddWager, currency)} from phone
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-black/25 px-3 py-1 text-xs font-bold text-sage-muted">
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
                className="rounded-xl border border-white/20 bg-pine-deep px-3 py-2.5 text-sm font-bold text-white outline-none focus:border-gold"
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
                className="w-32 rounded-xl border border-gold/50 bg-pine-deep px-3 py-2.5 font-mono text-base font-extrabold text-gold-light outline-none focus:border-gold-light"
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
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gold px-5 py-2.5 text-sm font-black text-gold-ink shadow-[0_5px_0_#8c5e08] transition hover:bg-gold-light active:translate-y-[1px] cursor-pointer"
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
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-pine-surface px-4 py-2.5">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold uppercase tabular-nums ${
                    snapshot.armed
                      ? "border-control-border-active bg-control-accent-soft text-control-accent-text"
                      : isRevealingWords || buzzCountdown > 0
                        ? "border-amber-400/45 bg-amber-950/60 text-amber-200"
                        : "border-white/15 bg-black/30 text-sage-muted"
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
                    : !isRevealingWords && buzzCountdown > 0
                      ? `Opens in ${buzzCountdown}s…`
                      : aiHostEnabled && aiStatus === "reading"
                        ? "AI Reading…"
                        : isRevealingWords
                          ? "Revealing words…"
                          : "Locked"}
                </span>

                {noBuzzCountdown !== null && noBuzzCountdown <= 10 && (
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-extrabold tabular-nums ${
                      noBuzzCountdown <= 3
                        ? "border-rose-400/70 bg-rose-950/75 text-rose-200"
                        : "border-gold/60 bg-gold/15 text-gold-light"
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
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-black/25 px-2 py-0.5 text-[10px] font-bold text-sage-muted transition hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    {(snapshot.showBuzzCountdown ?? true) ? (
                      <>
                        <Eye className="h-3 w-3 text-gold" />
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
                  <span className="text-xs font-semibold text-sage-muted italic">
                    No buzzes yet
                  </span>
                ) : (
                  queue.map((b) => (
                    <span
                      key={b.playerId}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${
                        b.status === "active"
                          ? "border-gold bg-surface-active text-white"
                          : b.status === "wrong"
                            ? "border-dashed border-white/15 text-white/40 line-through"
                            : "border-white/15 bg-white/8 text-sage-bright"
                      }`}
                    >
                      <span className="text-gold-light">#{b.order}</span>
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

              <div className="flex shrink-0 items-center gap-0.5 rounded-xl border border-white/8 bg-pine-deep p-1">
                <button
                  type="button"
                  onClick={() => api.POST("/api/host/buzzer/next")}
                  disabled={!activeBuzz}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold text-sage-bright transition hover:bg-white/10 hover:text-white disabled:opacity-30 cursor-pointer"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  <span>Next</span>
                  <kbd className="rounded bg-white/8 px-1 py-0.5 font-mono text-[10px] text-sage-muted">
                    N
                  </kbd>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    api.POST("/api/host/buzzer/reset", { body: { armed: true } })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold text-sage-bright transition hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Clear</span>
                  <kbd className="rounded bg-white/8 px-1 py-0.5 font-mono text-[10px] text-sage-muted">
                    R
                  </kbd>
                </button>
                <button
                  type="button"
                  onClick={() => api.POST("/api/host/buzzer/toggle-lock")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                    snapshot.armed
                      ? "text-sage-bright hover:bg-white/10 hover:text-white"
                      : "bg-pine text-gold-light hover:bg-pine-light"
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
                  <kbd className="rounded bg-white/8 px-1 py-0.5 font-mono text-[10px] text-sage-muted">
                    B
                  </kbd>
                </button>
              </div>
            </div>
          )}

          {/* Live AI Host Status Strip */}
          {aiHostEnabled && aiState && (
            <AiStatusCard aiState={aiState} windowCountdown={aiWindowCountdown} />
          )}

          {/* Primary Action Zone */}
          {activeClue.answerRevealed ? (
            <button
              type="button"
              onClick={() => api.POST("/api/host/close-clue", { body: { markPlayed: true } })}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gold px-6 py-3.5 text-base font-black text-gold-ink shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition hover:bg-gold-hover active:translate-y-[1px] cursor-pointer"
            >
              Back to Board
              <kbd className="rounded bg-black/12 px-1.5 py-0.5 font-mono text-[11px] font-bold">
                Enter
              </kbd>
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : activeClue.isDailyDouble && activeClue.ddPlayerId ? (
            (() => {
              const ddPlayer = players.find((p) => p.id === activeClue.ddPlayerId);
              return (
                <div className="flex flex-col gap-3">
                  {ddPlayer && (
                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-gold/45 bg-pine-surface px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="text-2xl leading-none">{ddPlayer.avatar}</span>
                        <div>
                          <div className="text-[10px] font-extrabold tracking-[0.16em] text-gold uppercase">
                            Answering Daily Double
                          </div>
                          <div className="text-lg font-extrabold text-white">{ddPlayer.name}</div>
                        </div>
                      </div>
                      <span className="rounded-full bg-gold/15 px-3 py-1 font-display text-sm font-bold text-gold-light">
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
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#166534] px-5 py-3.5 text-base font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition hover:bg-[#1a7a40] active:translate-y-[1px] cursor-pointer"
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
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-crimson px-5 py-3.5 text-base font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition hover:bg-crimson-light active:translate-y-[1px] cursor-pointer"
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
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-control-border-active bg-pine-surface px-4 py-3">
                <div className="flex items-center gap-3">
                  <span className="text-2xl leading-none">{activeBuzz.avatar}</span>
                  <div>
                    <div className="text-[10px] font-extrabold tracking-[0.16em] text-control-accent-text uppercase">
                      {activeBuzz.order === 1
                        ? "Answering Now · Buzzed 1st"
                        : `Answering Now · #${activeBuzz.order} (+${(activeBuzz.deltaMs / 1000).toFixed(2)}s)`}
                    </div>
                    <div className="text-lg font-extrabold text-white">{activeBuzz.name}</div>
                  </div>
                </div>

                {activeClue.attempts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeClue.attempts.map((a, idx) => (
                      <span
                        key={idx}
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${
                          a.correct
                            ? "border-green-500/60 bg-[#14532d]/65 text-green-200"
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
                  className="inline-flex min-w-[160px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#166534] px-5 py-3.5 text-base font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition hover:bg-[#1a7a40] active:translate-y-[1px] cursor-pointer"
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
                  className="inline-flex min-w-[160px] flex-1 items-center justify-center gap-2 rounded-xl bg-crimson px-5 py-3.5 text-base font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition hover:bg-crimson-light active:translate-y-[1px] cursor-pointer"
                >
                  <X className="h-5 w-5" />
                  Wrong (−{formatCurrency(activeClue.value, currency)})
                </button>
                <button
                  type="button"
                  onClick={() => api.POST("/api/host/reveal")}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-pine-control px-5 py-3.5 text-sm font-bold text-cream shadow-[0_3px_10px_rgba(0,0,0,0.3)] transition hover:bg-pine cursor-pointer"
                >
                  <Eye className="h-4 w-4 text-gold" />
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
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/10 bg-pine-control px-5 py-3 text-sm font-bold text-cream shadow-[0_3px_10px_rgba(0,0,0,0.3)] transition hover:bg-pine sm:flex-none cursor-pointer"
                >
                  <Eye className="h-4 w-4 text-gold" />
                  No One Knows · Reveal
                </button>

                <button
                  type="button"
                  onClick={() => setManualScoreOpen((v) => !v)}
                  aria-expanded={manualScoreOpen}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold text-sage-muted transition hover:bg-white/8 hover:text-white cursor-pointer"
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
                <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-white/10 bg-pine-surface p-3.5 sm:grid-cols-2">
                  {players.length === 0 ? (
                    <span className="text-xs font-semibold text-sage-muted italic">
                      No players in game.
                    </span>
                  ) : (
                    players.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-pine-deep px-3.5 py-2.5"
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
                            className="inline-flex items-center gap-1 rounded-lg bg-[#166534] px-3 py-2 text-xs font-extrabold text-white shadow-[0_2px_6px_rgba(0,0,0,0.3)] transition hover:bg-[#1a7a40] active:translate-y-[1px] cursor-pointer"
                          >
                            <Check className="h-4 w-4" />+{formatCurrency(activeClue.value, currency)}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              api.POST("/api/host/judge", {
                                body: { playerId: p.id, correct: false },
                              })
                            }
                            title={`Mark ${p.name} wrong`}
                            className="inline-flex items-center gap-1 rounded-lg bg-crimson px-3 py-2 text-xs font-extrabold text-white shadow-[0_2px_6px_rgba(0,0,0,0.3)] transition hover:bg-crimson-light active:translate-y-[1px] cursor-pointer"
                          >
                            <X className="h-4 w-4" />−{formatCurrency(activeClue.value, currency)}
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
  );
}
