import { useCallback, useEffect, useState } from "react";
import { Mic } from "lucide-react";
import { useGameStream } from "@/hooks/useGameStream";
import { useBuzzCountdown, useCountdownSeconds } from "@/hooks/useBuzzCountdown";
import { useDisplayFont } from "@/styles/fonts";
import { isFestiveTheme, useDisplayTheme } from "@/styles/themes";
import { applyRouteFavicon } from "@/utils/favicon";
import { ConfirmModal } from "@/components/ui";
import { HostAccessModal } from "@/components/shared/HostAccessModal";
import { MissingMicsCard } from "@/features/ai-host/components/MissingMicsCard";
import { useDeckLibrary } from "@/features/host/hooks/useDeckLibrary";
import { useHostShortcuts } from "@/features/host/hooks/useHostShortcuts";
import { HostTopBar } from "@/features/host/components/HostTopBar";
import { HostSetupStage } from "@/features/host/components/HostSetupStage";
import { HostActiveClueStage } from "@/features/host/components/HostActiveClueStage";
import { HostRoundTransitionStage } from "@/features/host/components/HostRoundTransitionStage";
import { HostFinalJeopardyStage } from "@/features/host/components/HostFinalJeopardyStage";
import { HostGameOverStage } from "@/features/host/components/HostGameOverStage";
import { HostBoardView } from "@/features/host/components/HostBoardView";
import { HostPlayerStrip } from "@/features/host/components/HostPlayerStrip";
import { HostAnswerKeyDrawer } from "@/features/host/components/HostAnswerKeyDrawer";
import { HostEventsDrawer } from "@/features/host/components/HostEventsDrawer";
import { HostGuideModal } from "@/features/host/components/HostGuideModal";
import { HostDeckLibraryModal } from "@/features/host/components/HostDeckLibraryModal";
import { getNextPhaseInfo } from "@/features/host/components/HostSettingsMenu";
import { api, apiErrorMessage } from "@/utils/api";

export function HostDashboard() {
  const [toast, setToast] = useState("");
  const [answerKeyOpen, setAnswerKeyOpen] = useState(false);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [endGameConfirmOpen, setEndGameConfirmOpen] = useState(false);
  const [skipPhaseConfirmOpen, setSkipPhaseConfirmOpen] = useState(false);
  const [boardRoundIdx, setBoardRoundIdx] = useState(0);

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2400);
  }, []);

  const deckLib = useDeckLibrary(libraryOpen, flashToast);
  const { snapshot, connected } = useGameStream("host", deckLib.handleHostStreamEvent);
  useDisplayFont(snapshot?.displayFont);
  useDisplayTheme(snapshot?.displayTheme);
  useEffect(() => {
    applyRouteFavicon("host", snapshot?.displayTheme);
  }, [snapshot?.displayTheme]);

  const buzzDelaySeconds = snapshot?.buzzDelaySeconds ?? 0;
  const buzzCountdown = useBuzzCountdown(snapshot?.buzzUnlockAtMs, snapshot?.armed);
  const isPostRevealDelay =
    !snapshot?.armed &&
    buzzDelaySeconds > 0 &&
    buzzCountdown > 0 &&
    buzzCountdown <= buzzDelaySeconds;
  const transitionCountdown = useBuzzCountdown(snapshot?.transitionEndsAtMs, false);
  const aiHostEnabled = Boolean(snapshot?.aiHostEnabled);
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
      !isPostRevealDelay &&
      (snapshot.activeClue.wordRevealStartAtMs != null || aiStatus === "reading"),
  );

  const tvRoundIdx = snapshot?.activeRoundIdx ?? 0;
  useEffect(() => setBoardRoundIdx(tvRoundIdx), [tvRoundIdx]);

  const handleCloseMenu = useCallback(() => setMenuOpen(false), []);

  useHostShortcuts({
    snapshot,
    anyModalOpen:
      guideOpen ||
      hostModalOpen ||
      libraryOpen ||
      eventsOpen ||
      answerKeyOpen ||
      skipPhaseConfirmOpen ||
      endGameConfirmOpen,
    menuOpen,
    onCloseMenu: handleCloseMenu,
  });

  const toggleAiHost = useCallback(async () => {
    const { error } = await api.POST("/api/host/settings", {
      body: { aiHostEnabled: !aiHostEnabled },
    });
    if (error) flashToast(apiErrorMessage(error, "Could not update AI Host Mode"));
  }, [aiHostEnabled, flashToast]);

  if (!snapshot || !snapshot.game) {
    return (
      <div className="bg-christmas-stage flex min-h-screen items-center justify-center text-cream">
        <p className="font-display text-xl text-gold-light">Loading Host Desk…</p>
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
    final: fin,
    network,
  } = snapshot;

  const currency = game.currency || "$";
  const liveKey = activeClue?.key || null;
  const activePlayer = players.find((p) => p.id === activePlayerId) || null;
  const isGameActive =
    view === "round" || view === "round_transition" || view === "final" || view === "game_over";
  const nextPhaseInfo = getNextPhaseInfo(view, game, activeRoundIdx);
  const hostEvents = snapshot.hostEvents ?? [];
  const latestEvent =
    hostEvents[0] && hostEvents[0].eventType !== "game_started" ? hostEvents[0] : null;
  const missingMicPlayers =
    aiHostEnabled && (snapshot.aiMissingMicPlayerIds?.length ?? 0) > 0
      ? players.filter((p) => snapshot.aiMissingMicPlayerIds?.includes(p.id))
      : [];

  const handleUndoLastEvent = async () => {
    const { data, error } = await api.POST("/api/host/events/undo");
    if (error || !data) {
      flashToast(apiErrorMessage(error, "Nothing to undo"));
      return;
    }
    flashToast(latestEvent ? `Undid: ${latestEvent.summary}` : "Undid last event");
  };

  const handleRollbackToEvent = async (eventId: number, count: number) => {
    const { data, error } = await api.POST("/api/host/events/rollback", { body: { eventId } });
    if (error || !data) {
      flashToast(apiErrorMessage(error, "Could not roll back events"));
      return;
    }
    flashToast(`Undid ${count} ${count === 1 ? "event" : "events"}`);
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-pine-deep text-cream print:h-auto print:overflow-visible print:bg-white print:text-[#111]">
      <div className="lights-strip no-print shrink-0" />

      <HostTopBar
        snapshot={snapshot}
        connected={connected}
        isGameActive={isGameActive}
        latestEvent={latestEvent}
        eventCount={hostEvents.length}
        menuOpen={menuOpen}
        nextPhaseInfo={nextPhaseInfo}
        onUndoLast={handleUndoLastEvent}
        onOpenEvents={() => {
          setMenuOpen(false);
          setAnswerKeyOpen(false);
          setEventsOpen(true);
        }}
        onOpenAnswerKey={() => {
          setMenuOpen(false);
          setEventsOpen(false);
          setAnswerKeyOpen(true);
        }}
        onOpenGuide={() => {
          setMenuOpen(false);
          setEventsOpen(false);
          setAnswerKeyOpen(false);
          setGuideOpen(true);
        }}
        onToggleMenu={() => setMenuOpen((v) => !v)}
        onCloseMenu={handleCloseMenu}
        onPrepareVoice={deckLib.prepareDeckVoice}
        onToggleAiHost={toggleAiHost}
        onOpenLibrary={() => setLibraryOpen(true)}
        onOpenSkipConfirm={() => setSkipPhaseConfirmOpen(true)}
        onOpenEndGameConfirm={() => setEndGameConfirmOpen(true)}
      />

      <main className="no-print flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6">
        {view !== "game_over" && (
          <MissingMicsCard
            players={missingMicPlayers}
            isPaused={Boolean(snapshot.aiMicPaused)}
            isOverridden={Boolean(snapshot.aiIgnoreMissingMics)}
            onSetOverride={(ignoreMissingMics) =>
              void api.POST("/api/host/ai/mic-override", { body: { ignoreMissingMics } })
            }
            className="mx-auto mb-4 w-full max-w-5xl shrink-0"
          />
        )}

        {activeClue ? (
          <HostActiveClueStage
            snapshot={snapshot}
            activeClue={activeClue}
            buzzCountdown={buzzCountdown}
            aiWindowCountdown={aiWindowCountdown}
            noBuzzCountdown={noBuzzCountdown}
            isRevealingWords={isRevealingWords}
            onOpenAnswerKey={() => setAnswerKeyOpen(true)}
          />
        ) : view === "title" || view === "lobby" ? (
          <HostSetupStage
            snapshot={snapshot}
            onOpenHostModal={() => setHostModalOpen(true)}
            onOpenLibrary={() => setLibraryOpen(true)}
            onPrepareVoice={deckLib.prepareDeckVoice}
            onToggleAiHost={toggleAiHost}
            flashToast={flashToast}
          />
        ) : view === "round_transition" ? (
          <HostRoundTransitionStage
            game={game}
            activeRoundIdx={activeRoundIdx}
            transitionCountdown={transitionCountdown}
          />
        ) : view === "final" ? (
          <HostFinalJeopardyStage
            snapshot={snapshot}
            transitionCountdown={transitionCountdown}
            onOpenAnswerKey={() => setAnswerKeyOpen(true)}
            onOpenEndGameConfirm={() => setEndGameConfirmOpen(true)}
          />
        ) : view === "game_over" ? (
          <HostGameOverStage
            game={game}
            players={players}
            currency={currency}
            onOpenEndGameConfirm={() => setEndGameConfirmOpen(true)}
          />
        ) : (
          <div className="flex min-h-full flex-col gap-3">
            {aiHostEnabled && aiStatus === "picking" && aiState && (
              <div className="mx-auto flex w-full max-w-5xl items-center gap-2 rounded-xl border border-gold/45 bg-pine-surface px-4 py-2.5 text-xs font-black tracking-wide text-gold-light uppercase shadow-[0_6px_18px_rgba(0,0,0,0.35)]">
                <Mic className="h-4 w-4 shrink-0 animate-pulse text-gold" />
                <span>
                  {aiState.answeringPlayerName || activePlayer?.name || "Player"} is picking a card
                  by voice…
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
                snowEnabled={isFestiveTheme(snapshot.displayTheme) && snapshot.snowEnabled}
                onOpen={(r, c, q) =>
                  api.POST("/api/host/open-clue", { body: { roundIdx: r, catIdx: c, clueIdx: q } })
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

      <HostPlayerStrip
        players={players}
        activePlayerId={activePlayerId}
        currency={currency}
        onUpdatePlayer={(playerId, body) =>
          api.PATCH("/api/host/players/{player_id}", { params: { path: { player_id: playerId } }, body })
        }
        onRemovePlayer={(playerId) =>
          api.DELETE("/api/host/players/{player_id}", { params: { path: { player_id: playerId } } })
        }
        onAddPlayer={(name) =>
          api.POST("/api/host/players", {
            body: { name, avatar: isFestiveTheme(snapshot.displayTheme) ? "🎄" : "🎯" },
          })
        }
      />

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
          api.POST("/api/host/open-clue", { body: { roundIdx: r, catIdx: c, clueIdx: q } })
        }
      />

      <HostEventsDrawer
        open={eventsOpen}
        onClose={() => setEventsOpen(false)}
        events={hostEvents}
        currency={currency}
        onUndoLast={handleUndoLastEvent}
        onRollbackTo={handleRollbackToEvent}
      />

      <ConfirmModal
        open={skipPhaseConfirmOpen && Boolean(nextPhaseInfo)}
        onClose={() => setSkipPhaseConfirmOpen(false)}
        title={nextPhaseInfo ? `Skip to ${nextPhaseInfo.label}?` : ""}
        description={nextPhaseInfo?.description}
        confirmLabel={nextPhaseInfo ? `Skip to ${nextPhaseInfo.label}` : "Skip"}
        confirmVariant="gold"
        onConfirm={async () => {
          if (!nextPhaseInfo) return;
          const targetToast = nextPhaseInfo.toastMsg;
          setSkipPhaseConfirmOpen(false);
          const { error } = await api.POST("/api/host/next-round");
          flashToast(error ? apiErrorMessage(error, "Could not advance phase") : targetToast);
        }}
      />

      <ConfirmModal
        open={endGameConfirmOpen}
        onClose={() => setEndGameConfirmOpen(false)}
        title="End current game?"
        description="This resets all scores to $0, clears all played tiles, and returns to Game Setup so you can switch decks or start a new game. Connected players stay joined."
        confirmLabel="End Game"
        confirmVariant="crimson"
        onConfirm={async () => {
          setEndGameConfirmOpen(false);
          const { error } = await api.POST("/api/host/reset-game");
          flashToast(error ? apiErrorMessage(error, "Could not end game") : "Game ended");
        }}
      />

      <HostDeckLibraryModal
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        decks={deckLib.decks}
        deckVoiceMap={deckLib.deckVoiceMap}
        currentGameId={snapshot.gameId}
        activeDeckVoice={snapshot.activeDeckVoice ?? null}
        isGameActive={isGameActive}
        libStatus={deckLib.libStatus}
        onPrepareVoice={deckLib.prepareDeckVoice}
        onUploadFile={deckLib.handleUploadFile}
        onReloadLibrary={deckLib.loadLibrary}
        flashToast={flashToast}
      />

      <HostAccessModal
        open={hostModalOpen}
        onClose={() => setHostModalOpen(false)}
        hostUrl={network.hostUrl}
        snowEnabled={isFestiveTheme(snapshot.displayTheme) && snapshot.snowEnabled}
        theme={snapshot.displayTheme}
      />

      <HostGuideModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        isFestive={isFestiveTheme(snapshot.displayTheme)}
      />

      {toast && (
        <div className="no-print fixed right-5 bottom-16 z-50 rounded-xl border border-gold/60 bg-pine-deep px-4 py-2.5 text-sm font-extrabold text-gold-light shadow-card">
          {toast}
        </div>
      )}
    </div>
  );
}
