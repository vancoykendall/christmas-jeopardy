import { useCallback, useEffect, useMemo, useState } from "react";
import { useGameStream } from "@/hooks/useGameStream";
import { useBuzzCountdown, useCountdownSeconds } from "@/hooks/useBuzzCountdown";
import { useDisplayFont } from "@/styles/fonts";
import { isFestiveTheme, useDisplayTheme } from "@/styles/themes";
import { applyRouteFavicon } from "@/utils/favicon";
import { api } from "@/utils/api";
import { hapticTap, hapticWinBuzz } from "@/utils/haptics";
import { useWarmMic } from "@/features/ai-host/hooks/useWarmMic";
import { useMicPermission } from "@/features/ai-host/hooks/useMicPermission";
import {
  usePlayerPresenceAndHaptics,
  usePlayerSession,
} from "@/features/buzzer/hooks/usePlayerSession";
import { usePhaseFormReset } from "@/features/buzzer/hooks/usePhaseFormReset";
import { PlayerJoinForm } from "@/features/buzzer/components/PlayerJoinForm";
import { PlayerHeader } from "@/features/buzzer/components/PlayerHeader";
import { PlayerGuideModal } from "@/features/buzzer/components/PlayerGuideModal";
import { MicTestModal } from "@/features/buzzer/components/MicTestModal";
import { PlayerGameOverView } from "@/features/buzzer/components/PlayerGameOverView";
import { PlayerMicPausedView } from "@/features/buzzer/components/PlayerMicPausedView";
import { DailyDoubleWagerCard } from "@/features/buzzer/components/DailyDoubleWagerCard";
import { FinalWagerCard } from "@/features/buzzer/components/FinalWagerCard";
import { FinalAnswerCard } from "@/features/buzzer/components/FinalAnswerCard";
import { FinalRevealCard } from "@/features/buzzer/components/FinalRevealCard";
import { BuzzerStage } from "@/features/buzzer/components/BuzzerStage";

export function PhoneBuzzer() {
  const [buzzBusy, setBuzzBusy] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [micTestOpen, setMicTestOpen] = useState(false);

  const session = usePlayerSession();
  const { player, editingProfile, setEditingProfile } = session;

  const streamPlayerId = player.name && !editingProfile ? player.playerId : undefined;
  const { snapshot, connected } = useGameStream("public", undefined, streamPlayerId);
  useDisplayFont(snapshot?.displayFont);
  useDisplayTheme(snapshot?.displayTheme);
  useEffect(() => {
    applyRouteFavicon("buzzer", snapshot?.displayTheme);
  }, [snapshot?.displayTheme]);

  const serverMe = useMemo(
    () => snapshot?.players.find((p) => p.id === player.playerId) ?? null,
    [snapshot, player.playerId],
  );
  const boardControlPlayer = useMemo(
    () =>
      snapshot?.activePlayerId
        ? snapshot.players.find((p) => p.id === snapshot.activePlayerId) ?? null
        : null,
    [snapshot?.activePlayerId, snapshot?.players],
  );

  const aiHostEnabled = Boolean(snapshot?.aiHostEnabled);
  const aiMicPaused = Boolean(aiHostEnabled && snapshot?.aiMicPaused);
  const aiSttModel = snapshot?.aiSttModel ?? "google:gemini-3.5-flash-lite";
  const aiAnswerWindowSeconds = snapshot?.aiAnswerWindowSeconds ?? 5;
  const aiState = snapshot?.aiState ?? snapshot?.activeClue?.aiState ?? null;
  const aiStatus = aiState?.status ?? "idle";
  const showBuzzCountdown = snapshot?.showBuzzCountdown ?? true;

  const warmMic = useWarmMic(aiHostEnabled);
  const mic = useMicPermission({
    aiHostEnabled,
    connected,
    playerId: player.playerId,
    playerName: player.name,
    editingProfile,
    serverMe,
    warmMic,
  });

  const handleKickedToProfile = useCallback(() => setEditingProfile(true), [setEditingProfile]);

  usePlayerPresenceAndHaptics({
    connected,
    snapshot,
    player,
    editingProfile,
    serverMe,
    wasInLobbySnapshotRef: session.wasInLobbySnapshotRef,
    autoRejoinAttemptedRef: session.autoRejoinAttemptedRef,
    onKickedToProfile: handleKickedToProfile,
  });

  const forms = usePhaseFormReset(snapshot);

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
    aiHostEnabled && snapshot?.phase === "buzzer" && snapshot?.activeClue && aiStatus === "judging",
  );
  const isAiVerdict = Boolean(
    aiHostEnabled && snapshot?.phase === "buzzer" && snapshot?.activeClue && aiStatus === "verdict",
  );
  const isVoicePickTurn = Boolean(
    aiHostEnabled &&
      !aiMicPaused &&
      snapshot?.phase === "buzzer" &&
      snapshot?.view === "round" &&
      !snapshot?.activeClue &&
      snapshot?.activePlayerId === player.playerId,
  );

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
  const transitionCountdown = useBuzzCountdown(snapshot?.transitionEndsAtMs, false);
  const buzzDelaySeconds = snapshot?.buzzDelaySeconds ?? 0;
  const rawBuzzCountdown = useBuzzCountdown(snapshot?.buzzUnlockAtMs, snapshot?.armed);
  const isPostRevealDelay =
    !snapshot?.armed &&
    buzzDelaySeconds > 0 &&
    rawBuzzCountdown > 0 &&
    rawBuzzCountdown <= buzzDelaySeconds;
  const buzzCountdown =
    showBuzzCountdown && ((!isWordByWordClue && !isAiReading) || isPostRevealDelay)
      ? rawBuzzCountdown
      : 0;
  const noBuzzCountdown = useCountdownSeconds(
    aiHostEnabled &&
      snapshot?.armed &&
      snapshot.activeClue &&
      !snapshot.activeClue.isDailyDouble &&
      !snapshot.activeClue.answerRevealed
      ? snapshot.activeClue.noBuzzEndsAtMs
      : null,
  );

  const handleBuzz = async (e: React.PointerEvent) => {
    e.preventDefault();
    if (buzzBusy || !snapshot || !snapshot.armed) return;
    setBuzzBusy(true);
    hapticTap(30);
    try {
      const { data } = await api.POST("/api/player/buzz", { body: player });
      if (data?.ok && data.status === "active") {
        hapticWinBuzz();
      }
    } finally {
      setBuzzBusy(false);
    }
  };

  const meScore = serverMe?.score ?? 0;
  const currency = snapshot?.game?.currency || "$";

  const resolvedIsFestive = snapshot?.displayTheme
    ? isFestiveTheme(snapshot.displayTheme)
    : undefined;

  if (editingProfile || !player.name) {
    return (
      <div className="bg-christmas-stage flex min-h-[100dvh] flex-col">
        <div className="lights-strip shrink-0" />
        <PlayerJoinForm
          initialName={player.name}
          initialAvatar={player.avatar}
          isFestive={resolvedIsFestive}
          onSubmit={(name, avatar) => void session.saveAndJoin(name, avatar)}
          onOpenGuide={() => setGuideOpen(true)}
        />
        <PlayerGuideModal
          open={guideOpen}
          onClose={() => setGuideOpen(false)}
          isFestive={resolvedIsFestive}
        />
      </div>
    );
  }

  const phase = snapshot?.phase || "buzzer";
  const missingMicSet = new Set(snapshot?.aiMissingMicPlayerIds ?? []);
  const missingMicPlayers = (snapshot?.players ?? []).filter((p) => missingMicSet.has(p.id));

  return (
    <div className="bg-christmas-stage flex min-h-[100dvh] flex-col text-cream">
      <div className="lights-strip shrink-0" />

      <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pt-4 pb-6">
        <PlayerHeader
          player={player}
          score={meScore}
          currency={currency}
          connected={connected}
          aiHostEnabled={aiHostEnabled}
          micPermState={mic.micPermState}
          micRequesting={mic.micRequesting}
          micTipOpen={mic.micTipOpen}
          micTipMessage={mic.micTipMessage}
          onEnableMic={() => void mic.handleEnableMic()}
          onShowMicTip={(msg) => {
            mic.setMicTipMessage(msg);
            mic.setMicTipOpen((o) => !o);
          }}
          onCloseMicTip={() => mic.setMicTipOpen(false)}
          onOpenMicTest={() => setMicTestOpen(true)}
          onOpenGuide={() => setGuideOpen(true)}
          onEditProfile={() => setEditingProfile(true)}
        />

        {snapshot?.view === "game_over" ? (
          <PlayerGameOverView
            players={snapshot.players}
            playerId={player.playerId}
            currency={currency}
          />
        ) : aiMicPaused ? (
          <PlayerMicPausedView
            micPermState={mic.micPermState}
            micRequesting={mic.micRequesting}
            missingMicPlayers={missingMicPlayers}
            onEnableMic={() => void mic.handleEnableMic()}
          />
        ) : phase === "daily_double_wager" && snapshot?.dailyDouble ? (
          <DailyDoubleWagerCard
            dailyDouble={snapshot.dailyDouble}
            playerId={player.playerId}
            meScore={meScore}
            currency={currency}
            wagerInput={forms.ddWagerInput}
            setWagerInput={forms.setDdWagerInput}
            lockedMsg={forms.ddLockedMsg}
            setLockedMsg={forms.setDdLockedMsg}
          />
        ) : phase === "final_wager" && snapshot ? (
          <FinalWagerCard
            snapshot={snapshot}
            playerId={player.playerId}
            meScore={meScore}
            currency={currency}
            wagerInput={forms.fjWagerInput}
            setWagerInput={forms.setFjWagerInput}
            wagerMsg={forms.fjWagerMsg}
            setWagerMsg={forms.setFjWagerMsg}
            transitionCountdown={transitionCountdown}
          />
        ) : phase === "final_clue" && snapshot ? (
          <FinalAnswerCard
            snapshot={snapshot}
            playerId={player.playerId}
            answerInput={forms.fjAnswerInput}
            setAnswerInput={forms.setFjAnswerInput}
            answerMsg={forms.fjAnswerMsg}
            setAnswerMsg={forms.setFjAnswerMsg}
          />
        ) : phase === "final_answer" ? (
          <FinalRevealCard transitionCountdown={transitionCountdown} />
        ) : (
          <BuzzerStage
            snapshot={snapshot}
            playerId={player.playerId}
            currency={currency}
            warmMic={warmMic}
            micPermState={mic.micPermState}
            onPermissionChange={mic.setMicPermState}
            aiHostEnabled={aiHostEnabled}
            aiSttModel={aiSttModel}
            aiState={aiState}
            aiAnswerWindowSeconds={aiAnswerWindowSeconds}
            aiWindowKey={aiWindowKey}
            aiWindowEndsAtMs={aiWindowEndsAtMs}
            isVoicePickTurn={isVoicePickTurn}
            isAiDdAnsweringMe={isAiDdAnsweringMe}
            isAiDdAnsweringOther={isAiDdAnsweringOther}
            isAiListeningMe={isAiListeningMe}
            isAiListeningOther={isAiListeningOther}
            isAiReading={isAiReading}
            isAiJudging={isAiJudging}
            isAiVerdict={isAiVerdict}
            isWordByWordClue={isWordByWordClue && !isPostRevealDelay}
            showBuzzCountdown={showBuzzCountdown}
            buzzCountdown={buzzCountdown}
            noBuzzCountdown={noBuzzCountdown}
            transitionCountdown={transitionCountdown}
            boardControlPlayer={boardControlPlayer}
            onBuzz={handleBuzz}
          />
        )}
      </div>

      <PlayerGuideModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        isFestive={resolvedIsFestive}
      />
      <MicTestModal
        open={micTestOpen}
        onClose={() => setMicTestOpen(false)}
        warmMic={warmMic}
        aiHostEnabled={aiHostEnabled}
        sttModel={aiSttModel}
        onPermissionChange={mic.setMicPermState}
      />
    </div>
  );
}
