import { useCallback, useEffect, useRef, useState } from "react";
import {
  Award,
  Bell,
  Check,
  Crown,
  Lock,
  Maximize2,
  Minimize2,
  Smartphone,
  Sparkles,
  Target,
  Trophy,
  Users,
  Wifi,
} from "lucide-react";
import { useGameStream } from "../hooks/useGameStream";
import { SnowCanvas } from "../components/SnowCanvas";
import { SnowCap } from "../components/SnowCap";
import { FestiveDecor } from "../components/FestiveDecor";
import { ChristmasQrCode } from "../components/ChristmasQrCode";
import { ClueIllustration } from "../components/BuiltInIllustrations";
import { formatCurrency } from "../utils/api";
import {
  sfxBuzz,
  sfxCorrect,
  sfxDailyDouble,
  sfxOpenClue,
  sfxReveal,
  sfxWrong,
} from "../utils/sound";
import type { GameSnapshot, StreamEventMeta } from "../types";

export function TvDisplay() {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [buzzBanner, setBuzzBanner] = useState<{
    key: string;
    name: string;
    avatar: string;
    order: number;
    deltaMs: number;
  } | null>(null);
  const soundEnabledRef = useRef(true);
  const lastAnnouncedBuzzRef = useRef<string | null>(null);
  const buzzTimerRef = useRef<number | null>(null);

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

  useEffect(() => {
    return () => {
      if (buzzTimerRef.current) window.clearTimeout(buzzTimerRef.current);
    };
  }, []);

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
  const round = game.rounds[activeRoundIdx] || game.rounds[0];
  const activePlayer = players.find((p) => p.id === activePlayerId) || null;
  const leaderScore = players.length > 0 && Math.max(...players.map((p) => p.score)) > 0
    ? Math.max(...players.map((p) => p.score))
    : null;

  return (
    <div className="bg-christmas-stage relative flex h-screen w-screen flex-col overflow-hidden text-[#f8f6ec] select-none">
      <SnowCanvas enabled={snowEnabled} />
      <FestiveDecor snowEnabled={snowEnabled} />
      <div className="lights-strip relative z-20 shrink-0" />

      {/* Subtle hover-only fullscreen trigger (keeps TV 100% pure broadcast) */}
      <button
        onClick={toggleFullscreen}
        title="Toggle Fullscreen (F)"
        className="fixed right-4 top-4 z-50 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#071c12]/70 text-[#f8f6ec]/70 opacity-20 backdrop-blur transition hover:opacity-100 hover:border-[#eeb42f]/60 hover:text-[#f9d16b]"
      >
        {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
      </button>

      {/* Main TV stage with generous margins for festive edge framing & blocked TV bottom edge */}
      <main className="relative z-20 flex min-h-0 flex-1 flex-col px-10 pt-8 pb-[clamp(76px,10vh,114px)] lg:px-28 xl:px-36 2xl:px-44">
        {/* ================= TITLE VIEW ================= */}
        {view === "title" && (
          <div className="relative flex flex-1 flex-col items-center justify-center text-center">
            <div className="relative max-w-3xl rounded-3xl border-2 border-[#eeb42f]/45 bg-[#092417]/75 px-14 py-12 shadow-[0_28px_80px_rgba(0,0,0,0.5)] backdrop-blur-sm">
              <SnowCap enabled={snowEnabled} variant={0} className="-top-[13px] h-[30px]" />
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/40 bg-[#b32025]/45 px-4 py-1.5 text-xs font-extrabold tracking-[0.18em] text-[#f9d16b] uppercase">
                <Sparkles className="h-3.5 w-3.5" />
                Holiday Edition
              </div>
              <h1 className="font-[var(--font-display)] text-6xl font-bold tracking-tight text-white drop-shadow-[0_6px_18px_rgba(0,0,0,0.45)] sm:text-7xl lg:text-8xl">
                <span className="block">{game.title}</span>
                <span className="block text-[#eeb42f]">{game.titleAccent}</span>
              </h1>
              {game.subtitle && (
                <p className="mt-5 text-xl font-bold text-[#d7e2d9] sm:text-2xl">{game.subtitle}</p>
              )}
              <div className="mt-8 inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-black/25 px-5 py-2 text-sm font-bold text-[#9ec0ae]">
                <Wifi className="h-4 w-4 text-emerald-400" />
                <span>Waiting for host to open the lobby…</span>
              </div>
            </div>
          </div>
        )}

        {/* ================= LOBBY VIEW ================= */}
        {view === "lobby" && (
          <div className="flex flex-1 flex-col items-center justify-center">
            <div className="relative w-full max-w-5xl rounded-3xl border-2 border-[#eeb42f]/55 bg-[#092417]/88 px-8 py-8 shadow-[0_24px_70px_rgba(0,0,0,0.55)] backdrop-blur sm:px-10">
              <SnowCap enabled={snowEnabled} variant={1} className="-top-[13px] h-[30px]" />

              <div className="grid grid-cols-1 items-center gap-8 md:grid-cols-[270px_minmax(0,1fr)] lg:grid-cols-[300px_minmax(0,1fr)]">
                {/* Pure-code dynamic Christmas QR Code */}
                <div className="mx-auto flex w-full max-w-[280px] flex-col items-center gap-2.5 md:max-w-none">
                  <ChristmasQrCode
                    url={network.buzzerUrl}
                    snowEnabled={snowEnabled}
                    className="w-full"
                  />
                  <span className="text-xs font-extrabold tracking-[0.14em] text-[#f9d16b] uppercase">
                    Scan with Phone Camera
                  </span>
                </div>

                {/* Join Instructions, URL Fallback & Live Player Roster */}
                <div className="flex flex-col items-center text-center md:items-start md:text-left">
                  <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/35 bg-[#b32025]/40 px-4 py-1 text-xs font-extrabold tracking-[0.15em] text-[#f9d16b] uppercase">
                    <Smartphone className="h-3.5 w-3.5" />
                    Join on Home Wi-Fi
                  </div>
                  <h2 className="font-[var(--font-display)] text-4xl font-bold text-white sm:text-5xl">
                    Scan or Open to Play
                  </h2>
                  <p className="mt-2 text-base font-semibold text-[#c5d9cc] sm:text-lg">
                    Make sure your phone is on the home Wi-Fi, scan the code, or type:
                  </p>

                  <div className="mt-4 inline-block max-w-full break-all rounded-2xl border-2 border-[#eeb42f]/80 bg-[#06180f] px-5 py-3 font-mono text-[clamp(1rem,2.1vw,1.65rem)] font-black tracking-tight text-[#f9d16b] shadow-[0_10px_24px_rgba(0,0,0,0.42)]">
                    {network.buzzerUrl}
                  </div>

                  <div className="mt-6 w-full">
                    <div className="mb-2.5 flex items-center justify-center gap-2 text-xs font-extrabold tracking-[0.15em] text-[#9ec0ae] uppercase md:justify-start">
                      <Users className="h-4 w-4 text-[#eeb42f]" />
                      <span>Players Ready ({players.length})</span>
                    </div>
                    <div className="flex min-h-24 flex-wrap items-center justify-center gap-2.5 rounded-2xl border border-dashed border-[#eeb42f]/35 bg-black/20 p-4 md:justify-start">
                      {players.length === 0 ? (
                        <span className="text-base font-semibold text-[#9ec0ae] italic">
                          Waiting for players to join…
                        </span>
                      ) : (
                        players.map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center gap-2.5 rounded-full border border-[#eeb42f]/60 bg-gradient-to-br from-[#195a3a]/90 to-[#8e171b]/55 px-4 py-2 text-lg font-extrabold text-white shadow-lg"
                          >
                            <span className="text-2xl leading-none">{p.avatar}</span>
                            <span>{p.name}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= BOARD VIEW ================= */}
        {view === "round" && round && (
          <div className="flex min-h-0 flex-1 flex-col gap-4">
            {/* Clean broadcast header */}
            <header className="flex shrink-0 items-center justify-between gap-4">
              <div className="flex items-baseline gap-3">
                {round.accentPrefix && (
                  <span className="font-[var(--font-display)] text-3xl font-bold text-[#eeb42f] drop-shadow sm:text-4xl">
                    {round.accentPrefix}
                  </span>
                )}
                <h2 className="font-[var(--font-display)] text-3xl font-bold text-white drop-shadow sm:text-4xl">
                  {round.name}
                </h2>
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
                      const isPlayed = Boolean(playedClues[key]);
                      return (
                        <div
                          key={key}
                          className={`relative flex items-center justify-center rounded-2xl font-[var(--font-display)] font-bold transition-all duration-300 ${
                            isPlayed
                              ? "border border-[#eeb42f]/15 bg-[#092417]/65 text-[#eeb42f]/20 shadow-inner"
                              : "border border-[#f9d16b]/45 bg-gradient-to-b from-[#f7c854] via-[#eeb42f] to-[#d69614] text-[#281600] shadow-[0_5px_0_#8c5e08,0_10px_20px_rgba(0,0,0,0.3)]"
                          }`}
                        >
                          <span
                            className={`text-3xl tracking-tight sm:text-4xl lg:text-5xl ${
                              isPlayed ? "line-through" : "drop-shadow-[0_1px_0_rgba(255,255,255,0.45)]"
                            }`}
                          >
                            {formatCurrency(clue.value, currency)}
                          </span>
                          {isPlayed && (
                            <Check className="absolute right-3 bottom-2.5 h-5 w-5 text-[#eeb42f]/35" />
                          )}
                        </div>
                      );
                    })
                )}
              </div>

              {/* Right-Side Scoreboard Sidebar */}
              <aside className="relative flex max-h-full w-68 shrink-0 flex-col gap-3 self-start overflow-y-auto rounded-2xl border border-[#eeb42f]/35 bg-[#071c12]/80 p-4 shadow-[0_16px_36px_rgba(0,0,0,0.45)] backdrop-blur-sm xl:w-80">
                <div className="flex items-center justify-center gap-2 border-b border-white/10 pb-2.5 text-sm font-extrabold tracking-[0.16em] text-[#f9d16b] uppercase">
                  <Trophy className="h-4 w-4 text-[#eeb42f]" />
                  <span>Standings</span>
                </div>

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
                          {isPicking && (
                            <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-extrabold tracking-wider text-emerald-300 uppercase">
                              Picking
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </aside>
            </div>
          </div>
        )}

        {/* ================= ROUND COMPLETE TRANSITION ================= */}
        {view === "round_transition" && round && (
          <div className="flex flex-1 flex-col items-center justify-center">
            <div className="relative w-full max-w-2xl rounded-3xl border-2 border-[#eeb42f]/60 bg-[#092417]/90 px-10 py-9 text-center shadow-2xl backdrop-blur">
              <SnowCap enabled={snowEnabled} variant={2} className="-top-[13px] h-[30px]" />
              <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/40 bg-[#eeb42f]/15 px-4 py-1 text-xs font-extrabold tracking-[0.16em] text-[#f9d16b] uppercase">
                <Award className="h-3.5 w-3.5" />
                Round Complete
              </div>
              <h2 className="font-[var(--font-display)] text-4xl font-bold text-white sm:text-5xl">
                {round.accentPrefix || round.name} Standings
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

              <p className="mt-6 text-sm font-bold tracking-wide text-[#9ec0ae] uppercase">
                Up next: {activeRoundIdx + 1 < game.rounds.length ? "Double Jeopardy" : "Final Jeopardy"}
              </p>
            </div>
          </div>
        )}

        {/* ================= FINAL JEOPARDY VIEW ================= */}
        {view === "final" && (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <div className="relative flex w-full max-w-5xl flex-col items-center gap-6 rounded-3xl border-2 border-[#eeb42f]/55 bg-[#092417]/88 px-12 py-10 shadow-2xl backdrop-blur">
              <SnowCap enabled={snowEnabled} variant={0} className="-top-[13px] h-[30px]" />

              <div className="inline-flex items-center gap-2 rounded-full border border-[#eeb42f]/40 bg-[#b32025]/45 px-5 py-1.5 text-xs font-extrabold tracking-[0.18em] text-[#f9d16b] uppercase">
                <Trophy className="h-4 w-4" />
                Final Jeopardy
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
                </>
              )}

              {fin.step === "clue" && (
                <>
                  <div className="rounded-full border border-[#eeb42f]/40 bg-[#4b1216] px-5 py-1.5 text-sm font-extrabold tracking-wider text-[#f9d16b] uppercase">
                    {fin.category}
                  </div>
                  <p className="max-w-4xl font-[var(--font-display)] text-3xl leading-snug font-bold text-white sm:text-4xl lg:text-5xl">
                    {fin.clue}
                  </p>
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
                </>
              )}
            </div>
          </div>
        )}
      </main>

      {/* ================= FULL-SCREEN CLUE & DAILY DOUBLE BROADCAST OVERLAY ================= */}
      {activeClue && (
        <div className="fixed inset-0 z-40 flex flex-col bg-[radial-gradient(circle_at_50%_40%,#195c3a_0%,#114029_56%,#071c12_100%)] px-8 pt-8 pb-[clamp(64px,8.5vh,98px)]">
          {/* DAILY DOUBLE WAGER GATE (before host reveals DD clue) */}
          {activeClue.isDailyDouble && !activeClue.ddReady && dailyDouble ? (
            <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden">
              {/* Rotating sunburst rays */}
              <div
                aria-hidden="true"
                className="animate-dd-rays pointer-events-none absolute top-1/2 left-1/2 h-[150vmax] w-[150vmax] opacity-20"
                style={{
                  background:
                    "repeating-conic-gradient(from 0deg, #eeb42f 0deg 10deg, transparent 10deg 20deg)",
                }}
              />

              <div className="animate-dd-spin relative z-10 flex flex-col items-center gap-6 text-center">
                <div className="relative rounded-3xl border-4 border-[#f9d16b] bg-gradient-to-b from-[#b32025] to-[#6f0f15] px-14 py-7 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
                  <SnowCap enabled={snowEnabled} variant={1} className="-top-[14px] h-[32px]" />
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
            <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col justify-between gap-6">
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
              {buzzBanner && (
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
                    {activeClue.clue}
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
                  <span className="inline-flex items-center gap-2 text-xs font-extrabold tracking-[0.15em] text-[#9ec0ae] uppercase">
                    {snapshot.armed ? (
                      <>
                        <Bell className="h-4 w-4 text-emerald-400" />
                        <span>Buzzers Open</span>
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
                      {snapshot.armed ? "Tap your phone to buzz in…" : "Waiting for host…"}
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
    </div>
  );
}
