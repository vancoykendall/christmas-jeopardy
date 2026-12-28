import { useEffect, useState } from "react";
import { Maximize2, Minimize2, Sparkles, VolumeX } from "lucide-react";
import { useGameStream } from "@/hooks/useGameStream";
import { useBuzzCountdown, useCountdownSeconds } from "@/hooks/useBuzzCountdown";
import { useDisplayFont } from "@/styles/fonts";
import { isFestiveTheme, useDisplayTheme } from "@/styles/themes";
import { applyRouteFavicon } from "@/utils/favicon";
import { SnowCanvas } from "@/components/festive/SnowCanvas";
import { FestiveMargins } from "@/components/festive/FestiveMargins";
import { HostAccessModal } from "@/components/shared/HostAccessModal";
import { useTvTtsPlayer } from "@/features/ai-host/hooks/useTvTtsPlayer";
import { useClueFlipAnimation } from "@/features/tv/hooks/useClueFlipAnimation";
import { useBuzzCallout } from "@/features/tv/hooks/useBuzzCallout";
import { useFullscreen } from "@/features/tv/hooks/useFullscreen";
import { useTvSoundEffects } from "@/features/tv/hooks/useTvSoundEffects";
import { TvLobbyView } from "@/features/tv/components/TvLobbyView";
import { TvBoardView } from "@/features/tv/components/TvBoardView";
import { TvClueOverlay } from "@/features/tv/components/TvClueOverlay";
import { TvClueFlipLayer } from "@/features/tv/components/TvClueFlipLayer";
import { TvRoundTransitionView } from "@/features/tv/components/TvRoundTransitionView";
import { TvFinalJeopardyView } from "@/features/tv/components/TvFinalJeopardyView";
import { TvGameOverView } from "@/features/tv/components/TvGameOverView";
import { TvMicPausedOverlay } from "@/features/tv/components/TvMicPausedOverlay";

export function TvDisplay() {
  const [hostModalOpen, setHostModalOpen] = useState(false);

  const handleStreamEvent = useTvSoundEffects();
  const { snapshot } = useGameStream("public", handleStreamEvent);
  useDisplayFont(snapshot?.displayFont);
  useDisplayTheme(snapshot?.displayTheme);
  useEffect(() => {
    applyRouteFavicon("board", snapshot?.displayTheme);
  }, [snapshot?.displayTheme]);
  const { isFullscreen, toggleFullscreen } = useFullscreen();
  const buzzBanner = useBuzzCallout(snapshot);
  const { flipAnim, ddNoSpinKey, setTileRef } = useClueFlipAnimation(snapshot);
  const tts = useTvTtsPlayer(snapshot);

  const showBuzzCountdown = true;
  const transitionCountdown = useBuzzCountdown(snapshot?.transitionEndsAtMs, false);
  const aiHostEnabled = Boolean(snapshot?.aiHostEnabled);
  const aiAnswerWindowSeconds = snapshot?.aiAnswerWindowSeconds ?? 5;
  const aiState = snapshot?.aiState ?? snapshot?.activeClue?.aiState ?? null;

  const buzzDelaySeconds = snapshot?.buzzDelaySeconds ?? 0;
  const rawBuzzCountdown = useBuzzCountdown(snapshot?.buzzUnlockAtMs, snapshot?.armed);
  const isPostRevealDelay =
    !snapshot?.armed &&
    buzzDelaySeconds > 0 &&
    rawBuzzCountdown > 0 &&
    rawBuzzCountdown <= buzzDelaySeconds;
  const buzzCountdown = !tts.isWordRevealActive || isPostRevealDelay ? rawBuzzCountdown : 0;
  const noBuzzCountdown = useCountdownSeconds(
    aiHostEnabled &&
      snapshot?.armed &&
      snapshot.activeClue &&
      !snapshot.activeClue.isDailyDouble &&
      !snapshot.activeClue.answerRevealed
      ? snapshot.activeClue.noBuzzEndsAtMs
      : null,
  );

  const currentView = snapshot?.view;
  useEffect(() => {
    if (currentView && currentView !== "title" && currentView !== "lobby") {
      setHostModalOpen(false);
    }
  }, [currentView]);

  if (!snapshot || !snapshot.game) {
    return (
      <div className="bg-christmas-stage flex min-h-screen items-center justify-center text-cream">
        <div className="text-center">
          <Sparkles className="mx-auto mb-3 h-10 w-10 animate-pulse text-gold" />
          <p className="font-display text-2xl text-gold-light">Connecting to Jeopardy…</p>
        </div>
      </div>
    );
  }

  const {
    game,
    view,
    activeRoundIdx,
    activePlayerId,
    activeClue,
    players,
    snowEnabled,
    displayTheme,
    network,
    final: fin,
  } = snapshot;
  const festive = isFestiveTheme(displayTheme);
  const effectiveSnow = festive && snowEnabled;
  const currency = game.currency || "$";
  const deckLabel = game.subtitle || game.title;
  const round = game.rounds[activeRoundIdx] || game.rounds[0];
  const activePlayer = players.find((p) => p.id === activePlayerId) || null;
  const leaderScore =
    players.length > 0 && Math.max(...players.map((p) => p.score)) > 0
      ? Math.max(...players.map((p) => p.score))
      : null;
  const missingMicSet = new Set(snapshot.aiMissingMicPlayerIds ?? []);
  const missingMicPlayers = players.filter((p) => missingMicSet.has(p.id));

  return (
    <div className="bg-christmas-stage relative flex h-screen w-screen flex-col overflow-hidden text-cream select-none">
      <SnowCanvas enabled={effectiveSnow} />
      {festive && <FestiveMargins snowEnabled={effectiveSnow} />}
      <div className="lights-strip relative z-20 shrink-0" />

      {/* Subtle hover-only fullscreen trigger */}
      <button
        type="button"
        onClick={toggleFullscreen}
        title="Toggle Fullscreen (F)"
        className="fixed top-4 right-4 z-[65] flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-pine-deep/70 text-cream/70 opacity-20 backdrop-blur transition hover:border-gold/60 hover:text-gold-light hover:opacity-100 cursor-pointer"
      >
        {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
      </button>

      {/* Unmistakable TV Audio Autoplay Unlock Banner */}
      {tts.audioBlocked && (
        <button
          type="button"
          onClick={tts.retryPendingAudio}
          className="fixed top-5 left-1/2 z-[75] flex -translate-x-1/2 cursor-pointer items-center gap-2.5 rounded-full border-2 border-gold bg-pine-surface/95 px-5 py-2.5 text-sm font-extrabold tracking-wide text-gold-light shadow-[0_14px_34px_rgba(0,0,0,0.65)] backdrop-blur-sm transition hover:bg-pine-control"
        >
          <VolumeX className="h-4 w-4 shrink-0 text-amber-300" />
          <span className="whitespace-nowrap">
            {aiHostEnabled
              ? "TV Audio Muted by Browser — Click Anywhere to Enable AI Host Voice"
              : "TV Audio Muted by Browser — Click Anywhere to Enable Deck Voice"}
          </span>
        </button>
      )}

      <main
        className={`relative z-20 flex min-h-0 flex-1 flex-col px-8 pt-7 ${
          festive
            ? "pb-[clamp(86px,11vh,124px)] lg:px-[148px] xl:px-[184px] 2xl:px-[208px]"
            : "pb-8 lg:px-12 xl:px-16"
        }`}
      >
        {(view === "title" || view === "lobby") && (
          <TvLobbyView
            game={game}
            network={network}
            players={players}
            snowEnabled={effectiveSnow}
            theme={displayTheme}
            onOpenHostModal={() => setHostModalOpen(true)}
          />
        )}

        {view === "round" && round && (
          <TvBoardView
            snapshot={snapshot}
            round={round}
            activePlayer={activePlayer}
            leaderScore={leaderScore}
            deckLabel={deckLabel}
            currency={currency}
            aiHostEnabled={aiHostEnabled}
            aiState={aiState}
            flipAnim={flipAnim}
            setTileRef={setTileRef}
          />
        )}

        {view === "round_transition" && round && (
          <TvRoundTransitionView
            game={game}
            round={round}
            activeRoundIdx={activeRoundIdx}
            players={players}
            leaderScore={leaderScore}
            currency={currency}
            transitionCountdown={transitionCountdown}
          />
        )}

        {view === "final" && (
          <TvFinalJeopardyView
            final={fin}
            players={players}
            leaderScore={leaderScore}
            currency={currency}
            transitionCountdown={transitionCountdown}
            isFinalAiReading={tts.isFinalAiReading}
            readingWordTokens={tts.readingWordTokens}
            revealedWordCount={tts.revealedWordCount}
          />
        )}

        {view === "game_over" && (
          <TvGameOverView players={players} deckLabel={deckLabel} currency={currency} />
        )}
      </main>

      {activeClue && (!flipAnim || flipAnim.phase === "handoff") && (
        <TvClueOverlay
          snapshot={snapshot}
          activeClue={activeClue}
          currency={currency}
          aiHostEnabled={aiHostEnabled}
          aiState={aiState}
          aiAnswerWindowSeconds={aiAnswerWindowSeconds}
          isAiReading={tts.isAiReading}
          isWordRevealMode={tts.isWordRevealMode}
          isWordRevealActive={tts.isWordRevealActive && !isPostRevealDelay}
          clueWords={tts.clueWords}
          revealedWordCount={tts.revealedWordCount}
          showBuzzCountdown={showBuzzCountdown}
          buzzCountdown={buzzCountdown}
          noBuzzCountdown={noBuzzCountdown}
          buzzBanner={buzzBanner}
          ddNoSpinKey={ddNoSpinKey}
        />
      )}

      {flipAnim && <TvClueFlipLayer flipAnim={flipAnim} snowEnabled={effectiveSnow} />}

      {snapshot.aiHostEnabled && snapshot.aiMicPaused && (
        <TvMicPausedOverlay missingPlayers={missingMicPlayers} />
      )}

      <HostAccessModal
        open={hostModalOpen}
        onClose={() => setHostModalOpen(false)}
        hostUrl={network.hostUrl}
        snowEnabled={effectiveSnow}
        theme={displayTheme}
      />
    </div>
  );
}
