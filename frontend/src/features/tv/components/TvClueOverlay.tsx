import { useEffect, useState } from "react";
import {
  Bell,
  BookOpen,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Mic,
  Smartphone,
  Volume2,
  XCircle,
} from "lucide-react";
import { SnowCap } from "@/components/festive/SnowCap";
import { ClueIllustration } from "@/components/festive/BuiltInIllustrations";
import { isFestiveTheme } from "@/styles/themes";
import { formatClueText, formatCurrency } from "@/utils/api";
import type { ActiveClue, AiHostState, GameSnapshot } from "@/types";
import type { BuzzBannerData } from "../hooks/useBuzzCallout";

interface TvClueOverlayProps {
  snapshot: GameSnapshot;
  activeClue: ActiveClue;
  currency: string;
  aiHostEnabled: boolean;
  aiState: AiHostState | null;
  aiAnswerWindowSeconds: number;
  isAiReading: boolean;
  isWordRevealMode: boolean;
  isWordRevealActive: boolean;
  clueWords: string[];
  revealedWordCount: number;
  showBuzzCountdown: boolean;
  buzzCountdown: number;
  noBuzzCountdown: number | null;
  buzzBanner: BuzzBannerData | null;
  ddNoSpinKey: string | null;
}

export function TvClueOverlay({
  snapshot,
  activeClue,
  currency,
  aiHostEnabled,
  aiState,
  aiAnswerWindowSeconds,
  isAiReading,
  isWordRevealMode,
  isWordRevealActive,
  clueWords,
  revealedWordCount,
  showBuzzCountdown,
  buzzCountdown,
  noBuzzCountdown,
  buzzBanner,
  ddNoSpinKey,
}: TvClueOverlayProps) {
  const { queue, snowEnabled, displayTheme, dailyDouble } = snapshot;
  const effectiveSnow = isFestiveTheme(displayTheme) && snowEnabled;
  const aiStatus = aiState?.status ?? "idle";
  const aiWindowEndsAtMs = aiState?.answerWindowEndsAtMs ?? null;
  const [aiWindowNowMs, setAiWindowNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!aiHostEnabled || aiStatus !== "listening" || !aiWindowEndsAtMs) return;
    setAiWindowNowMs(Date.now());
    const id = window.setInterval(() => setAiWindowNowMs(Date.now()), 50);
    return () => window.clearInterval(id);
  }, [aiHostEnabled, aiStatus, aiWindowEndsAtMs]);

  return (
    <div className="clue-stage-bg fixed inset-0 z-40 flex flex-col px-8 pt-8 pb-[clamp(64px,8.5vh,98px)]">
      {activeClue.isDailyDouble && !activeClue.ddReady && dailyDouble ? (
        <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden">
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
            <div className="dd-card-bg relative rounded-3xl border-4 border-gold-light px-14 py-7 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
              <SnowCap enabled={effectiveSnow} variant={1} className="-top-[10px] h-[24px]" />
              <div className="font-display text-6xl font-bold tracking-wider text-white drop-shadow-[0_3px_0_rgba(0,0,0,0.85)] sm:text-7xl">
                DAILY <span className="text-gold-light">DOUBLE!</span>
              </div>
            </div>

            {!dailyDouble.introPlaying && (
              <div className="mt-2 flex flex-col items-center gap-4 rounded-3xl border-2 border-gold/50 bg-pine-surface/92 px-10 py-7 shadow-2xl backdrop-blur">
                <div className="clue-cat-pill rounded-full px-5 py-1 text-sm font-extrabold tracking-widest uppercase">
                  {dailyDouble.category}
                </div>
                <p className="text-xl font-bold text-sage-bright">
                  <span className="text-white">{dailyDouble.playerName || "Player"}</span> ·
                  Allowed wager:{" "}
                  <span className="text-gold-light">
                    {formatCurrency(dailyDouble.minWager, currency)} –{" "}
                    {formatCurrency(dailyDouble.maxWager, currency)}
                  </span>
                </p>
                <div
                  className={`inline-flex items-center gap-3 rounded-2xl border-2 px-7 py-4 text-2xl font-black ${
                    dailyDouble.submitted
                      ? "border-control-border-active bg-control-accent-soft text-control-accent-text"
                      : "border-gold/60 bg-gold/12 text-[#ffe4a1]"
                  }`}
                >
                  <Smartphone className="h-6 w-6" />
                  {dailyDouble.submitted && dailyDouble.wager != null ? (
                    <span>Wager Locked In: {formatCurrency(dailyDouble.wager, currency)}!</span>
                  ) : (
                    <span>
                      Waiting for {dailyDouble.playerName || "player"} to wager on their phone…
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="relative mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col justify-between gap-6">
          {/* Corner No-Buzz Countdown Clock (appears from 10s down to 0) */}
          {noBuzzCountdown !== null && noBuzzCountdown <= 10 && (
            <div
              aria-live="polite"
              className={`pointer-events-none fixed top-6 right-7 z-50 flex items-center gap-2.5 rounded-2xl border-2 px-4 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur transition-colors ${
                noBuzzCountdown <= 3
                  ? "border-rose-400/85 bg-[#5a1218]/95 text-rose-100"
                  : "border-gold/75 bg-pine-deep/92 text-gold-light"
              }`}
            >
              <Clock className="h-6 w-6 shrink-0" />
              <span className="font-display text-3xl leading-none font-bold tabular-nums">
                {noBuzzCountdown}s
              </span>
            </div>
          )}

          {/* Top Meta Pills */}
          <div className="flex items-center justify-center gap-4">
            <span className="clue-cat-pill rounded-full px-6 py-2 text-base font-extrabold tracking-widest uppercase shadow">
              {activeClue.category}
            </span>
            <span className="rounded-full border border-gold-light/50 bg-gold/20 px-6 py-2 font-display text-2xl font-bold text-gold-light">
              {activeClue.isDailyDouble
                ? `Daily Double · ${formatCurrency(activeClue.wager, currency)}`
                : formatCurrency(activeClue.value, currency)}
            </span>
          </div>

          {/* Animated Pop-up Announcing First / Promoted Buzzer */}
          {buzzBanner && !(aiHostEnabled && aiStatus !== "idle" && aiStatus !== "reading") && (
            <div
              key={buzzBanner.key}
              className="animate-buzz-callout buzz-callout-bg pointer-events-none fixed top-24 left-1/2 z-50 flex items-center gap-4 rounded-3xl border-[3px] border-gold-light px-8 py-4 shadow-[0_22px_54px_rgba(0,0,0,0.68)]"
            >
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-gold-light/60 bg-black/25 text-4xl shadow-inner">
                {buzzBanner.avatar}
              </div>
              <div className="text-left">
                <div className="inline-flex items-center gap-1.5 text-xs font-black tracking-[0.18em] text-gold-light uppercase">
                  <Bell className="h-3.5 w-3.5" />
                  {buzzBanner.order === 1
                    ? "Buzzed In First!"
                    : `Up Next · #${buzzBanner.order} (+${(buzzBanner.deltaMs / 1000).toFixed(2)}s)`}
                </div>
                <div className="font-display text-4xl leading-tight font-bold text-white drop-shadow">
                  {buzzBanner.name}
                </div>
              </div>
            </div>
          )}

          {/* Clue + Optional Side Image */}
          <div
            className={`flex min-h-0 flex-1 items-center justify-center gap-10 ${
              activeClue.image && activeClue.imagePosition === "left"
                ? "flex-row-reverse"
                : "flex-row"
            }`}
          >
            <div className="flex max-w-4xl flex-1 flex-col items-center gap-6 text-center">
              <p
                className={`clue-display-text font-display leading-snug font-bold text-white drop-shadow-[0_4px_14px_rgba(0,0,0,0.45)] ${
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
                        {formatClueText(word)}
                        {idx < clueWords.length - 1 ? " " : ""}
                      </span>
                    ))
                  : formatClueText(activeClue.clue)}
              </p>

              {activeClue.answerRevealed && activeClue.answer && (
                <div className="rounded-2xl border-2 border-gold-light bg-surface-elevated/95 px-9 py-5 shadow-[0_18px_42px_rgba(0,0,0,0.55)]">
                  <div className="mb-1 text-xs font-extrabold tracking-[0.2em] text-gold uppercase">
                    Answer
                  </div>
                  <div className="font-display text-3xl font-bold text-[#fff8e7] sm:text-4xl">
                    {activeClue.answer}
                  </div>
                </div>
              )}

              {/* Live AI Host Status & Verdict Overlays */}
              {aiHostEnabled &&
                !activeClue.isDailyDouble &&
                aiState &&
                aiStatus === "listening" &&
                (() => {
                  const totalMs = Math.max(1000, aiAnswerWindowSeconds * 1000);
                  const remainingMs = aiWindowEndsAtMs
                    ? Math.max(0, aiWindowEndsAtMs - aiWindowNowMs)
                    : 0;
                  const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
                  return (
                    <div className="w-full max-w-2xl overflow-hidden rounded-2xl border-2 border-gold bg-surface-elevated/95 shadow-[0_18px_42px_rgba(0,0,0,0.55)]">
                      <div className="flex items-center justify-between gap-4 px-6 py-4">
                        <div className="flex items-center gap-3.5 text-left">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-gold/60 bg-surface-active text-gold-light">
                            <Mic className="h-6 w-6 animate-pulse" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[11px] font-extrabold tracking-[0.18em] text-gold uppercase">
                              AI Host Listening
                            </div>
                            <div className="truncate font-display text-2xl font-bold text-white sm:text-3xl">
                              {aiState.answeringPlayerAvatar
                                ? `${aiState.answeringPlayerAvatar} `
                                : ""}
                              {aiState.answeringPlayerName || "Player"} is speaking…
                            </div>
                          </div>
                        </div>
                        <div className="shrink-0 font-mono text-2xl font-black text-gold-light tabular-nums">
                          {(remainingMs / 1000).toFixed(1)}s
                        </div>
                      </div>
                      {aiState.transcript && (
                        <div
                          aria-live="polite"
                          className="border-t border-gold/25 bg-black/35 px-6 py-3 text-center font-display text-2xl font-bold text-[#fff8e7] sm:text-3xl"
                        >
                          “{aiState.transcript}”
                        </div>
                      )}
                      {aiState.error && (
                        <div className="border-t border-amber-400/30 bg-amber-950/65 px-6 py-2 text-center text-sm font-extrabold text-amber-200">
                          {aiState.error}
                        </div>
                      )}
                      <div className="h-2 w-full bg-black/40">
                        <div
                          className="h-full bg-gold transition-[width] duration-75 ease-linear"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })()}

              {aiHostEnabled &&
                activeClue.isDailyDouble &&
                aiState &&
                aiStatus === "dd_answering" && (
                  <div className="w-full max-w-2xl rounded-2xl border-2 border-gold bg-surface-elevated/95 px-6 py-4 shadow-[0_18px_42px_rgba(0,0,0,0.55)]">
                    <div className="flex items-center justify-center gap-3.5">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gold/60 bg-surface-active text-gold-light">
                        <Mic className="h-5 w-5" />
                      </div>
                      <div className="font-display text-2xl font-bold text-white sm:text-3xl">
                        {aiState.answeringPlayerAvatar ? `${aiState.answeringPlayerAvatar} ` : ""}
                        {aiState.answeringPlayerName || "Player"} is answering the Daily Double…
                      </div>
                    </div>
                    {aiState.transcript && (
                      <div
                        aria-live="polite"
                        className="mt-3 rounded-xl border border-gold/30 bg-black/35 px-5 py-2.5 text-center font-display text-2xl font-bold text-[#fff8e7] sm:text-3xl"
                      >
                        “{aiState.transcript}”
                      </div>
                    )}
                    {aiState.error && (
                      <p className="mt-2.5 rounded-xl border border-amber-400/35 bg-amber-950/60 px-4 py-1.5 text-center text-sm font-extrabold text-amber-200">
                        {aiState.error}
                      </p>
                    )}
                  </div>
                )}

              {aiHostEnabled && aiState && aiStatus === "judging" && (
                <div className="w-full max-w-2xl rounded-2xl border-2 border-gold/70 bg-surface-elevated/95 px-7 py-4 shadow-[0_18px_42px_rgba(0,0,0,0.55)]">
                  <div className="flex items-center justify-center gap-3">
                    <Loader2 className="h-6 w-6 shrink-0 animate-spin text-gold-light" />
                    <span className="font-display text-2xl font-bold text-gold-light sm:text-3xl">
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
                      ? "border-green-500/70 bg-[#0e2d1b]/95"
                      : "border-rose-400 bg-[#2d1216]/95"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      {aiState.verdict === "correct" ? (
                        <CheckCircle2 className="h-7 w-7 shrink-0 text-green-300" />
                      ) : (
                        <XCircle className="h-7 w-7 shrink-0 text-rose-400" />
                      )}
                      <span
                        className={`font-display text-2xl font-bold sm:text-3xl ${
                          aiState.verdict === "correct" ? "text-green-200" : "text-rose-200"
                        }`}
                      >
                        {aiState.verdict === "correct" ? "Correct!" : "Incorrect"}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-3 py-1 text-sm font-extrabold text-white">
                      {aiState.answeringPlayerAvatar && (
                        <span className="text-base leading-none">
                          {aiState.answeringPlayerAvatar}
                        </span>
                      )}
                      <span>{aiState.answeringPlayerName || "Player"}</span>
                    </span>
                  </div>
                  {aiState.transcript ? (
                    <p className="mt-2.5 rounded-xl border border-white/10 bg-black/25 px-4 py-2 text-lg font-bold text-[#fff8e7]">
                      “{aiState.transcript}”
                    </p>
                  ) : aiState.verdict === "incorrect" ? (
                    <p className="mt-2.5 text-sm font-semibold text-rose-200/70 italic">
                      No answer heard
                    </p>
                  ) : null}
                  {aiState.verdict === "correct" && aiState.reason && (
                    <p className="mt-2 text-base font-semibold text-sage-bright/95">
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
                          ? "border-green-500/60 bg-[#14532d]/70 text-green-200"
                          : "border-rose-400/50 bg-rose-950/60 text-rose-200"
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

            {activeClue.image && (
              <div className="w-[38%] max-w-md shrink-0 rounded-2xl border-2 border-gold/40 bg-black/25 p-3 shadow-2xl">
                <ClueIllustration src={activeClue.image} />
              </div>
            )}
          </div>

          {/* Live Buzzer Press Order Bar */}
          {!activeClue.isDailyDouble && (
            <div className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-gold/30 bg-pine-deep/85 px-6 py-3.5 shadow-xl">
              <span className="inline-flex items-center gap-2 text-xs font-extrabold tracking-[0.15em] text-sage-muted uppercase tabular-nums">
                {snapshot.armed ? (
                  <>
                    <Bell className="h-4 w-4 text-control-accent" />
                    <span>Buzzers Open</span>
                  </>
                ) : showBuzzCountdown && buzzCountdown > 0 ? (
                  <>
                    <Clock className="h-4 w-4 text-amber-300" />
                    <span className="text-amber-200">Buzzers open in {buzzCountdown}s…</span>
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
                ) : (
                  <>
                    <Lock className="h-4 w-4 text-rose-400" />
                    <span>Locked</span>
                  </>
                )}
              </span>

              {queue.length === 0 ? (
                <span className="text-sm font-semibold text-sage-muted italic">
                  {snapshot.armed
                    ? "Tap your phone to buzz in…"
                    : showBuzzCountdown && buzzCountdown > 0
                      ? "Get ready…"
                      : isAiReading
                        ? "Buzzers unlock on the final word…"
                        : isWordRevealActive
                          ? "Buzzers open on the last word…"
                          : "Waiting for host…"}
                </span>
              ) : (
                queue.map((b) => (
                  <div
                    key={b.playerId}
                    className={`flex items-center gap-2.5 rounded-full border px-4 py-2 text-base font-extrabold transition-all ${
                      b.status === "active"
                        ? "animate-buzz-glow buzz-active-pill scale-105 border-2 border-gold-light text-white"
                        : b.status === "wrong"
                          ? "border-dashed border-white/15 bg-black/30 text-white/40 line-through"
                          : "border-white/20 bg-white/10 text-cream"
                    }`}
                  >
                    <span className="font-display text-gold-light">#{b.order}</span>
                    <span className="text-lg">{b.avatar}</span>
                    <span>{b.name}</span>
                    {b.status === "active" ? (
                      <span className="rounded-full bg-gold-light px-2 py-0.5 text-[11px] font-black text-gold-ink uppercase">
                        Up Now
                      </span>
                    ) : b.status === "waiting" ? (
                      <span className="text-xs font-bold text-sage">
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
  );
}
