import { useEffect, useRef, useState } from "react";
import { api } from "@/utils/api";
import { isFestiveTheme } from "@/styles/themes";
import { hapticCorrect, hapticWinBuzz, hapticWrong } from "@/utils/haptics";
import type { GameSnapshot, Player } from "@/types";

const STORAGE_KEY = "xmas_jeopardy_player_v2";

export interface SavedPlayer {
  playerId: string;
  name: string;
  avatar: string;
}

function loadSavedPlayer(): SavedPlayer {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedPlayer;
      if (parsed && parsed.playerId) return parsed;
    }
  } catch {}
  return {
    playerId: "p_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
    name: "",
    avatar: "",
  };
}

export function usePlayerSession() {
  const [player, setPlayer] = useState<SavedPlayer>(loadSavedPlayer);
  const [editingProfile, setEditingProfile] = useState(() => !loadSavedPlayer().name);
  const wasInLobbySnapshotRef = useRef(false);
  const autoRejoinAttemptedRef = useRef(false);

  const saveAndJoin = async (name: string, avatar: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const defaultAvatar = isFestiveTheme(document.documentElement.dataset.theme) ? "🎅" : "🎯";
    const next: SavedPlayer = { ...player, name: trimmed, avatar: avatar.trim() || defaultAvatar };
    wasInLobbySnapshotRef.current = false;
    autoRejoinAttemptedRef.current = true;
    setPlayer(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {}
    setEditingProfile(false);
    try {
      const { error } = await api.POST("/api/player/join", { body: next });
      if (error) {
        autoRejoinAttemptedRef.current = false;
      }
    } catch {
      autoRejoinAttemptedRef.current = false;
    }
  };

  return {
    player,
    editingProfile,
    setEditingProfile,
    saveAndJoin,
    wasInLobbySnapshotRef,
    autoRejoinAttemptedRef,
  };
}

export function usePlayerPresenceAndHaptics({
  connected,
  snapshot,
  player,
  editingProfile,
  serverMe,
  wasInLobbySnapshotRef,
  autoRejoinAttemptedRef,
  onKickedToProfile,
}: {
  connected: boolean;
  snapshot: GameSnapshot | null;
  player: SavedPlayer;
  editingProfile: boolean;
  serverMe: Player | null;
  wasInLobbySnapshotRef: React.MutableRefObject<boolean>;
  autoRejoinAttemptedRef: React.MutableRefObject<boolean>;
  onKickedToProfile: () => void;
}) {
  // Smart auto-rejoin on server restart (without undoing host kick)
  useEffect(() => {
    if (!connected) {
      wasInLobbySnapshotRef.current = false;
      autoRejoinAttemptedRef.current = false;
      return;
    }
    if (!snapshot || !player.name || editingProfile) return;

    if (serverMe) {
      wasInLobbySnapshotRef.current = true;
      autoRejoinAttemptedRef.current = false;
      return;
    }

    if (wasInLobbySnapshotRef.current) {
      wasInLobbySnapshotRef.current = false;
      autoRejoinAttemptedRef.current = false;
      onKickedToProfile();
      return;
    }

    if (
      (snapshot.view === "lobby" || snapshot.view === "title") &&
      !autoRejoinAttemptedRef.current
    ) {
      autoRejoinAttemptedRef.current = true;
      api
        .POST("/api/player/join", { body: player })
        .then(({ error }) => {
          if (error) autoRejoinAttemptedRef.current = false;
        })
        .catch(() => {
          autoRejoinAttemptedRef.current = false;
        });
    }
  }, [
    connected,
    snapshot,
    player,
    editingProfile,
    serverMe,
    wasInLobbySnapshotRef,
    autoRejoinAttemptedRef,
    onKickedToProfile,
  ]);

  // Haptic when promoted from waiting -> #1 active (NO vibrate for 2nd/3rd)
  const prevQueueStatusRef = useRef<string | null>(null);
  const myCurrentQueueStatus =
    snapshot?.queue.find((q) => q.playerId === player.playerId)?.status ?? null;
  useEffect(() => {
    const prev = prevQueueStatusRef.current;
    prevQueueStatusRef.current = myCurrentQueueStatus;
    if (prev === "waiting" && myCurrentQueueStatus === "active") {
      hapticWinBuzz();
    }
  }, [myCurrentQueueStatus]);

  // Haptic when AI Host verdict lands for this player
  const aiHostEnabled = Boolean(snapshot?.aiHostEnabled);
  const aiState = snapshot?.aiState ?? snapshot?.activeClue?.aiState ?? null;
  const aiStatus = aiState?.status ?? "idle";
  const lastVerdictHapticKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (
      !aiHostEnabled ||
      aiStatus !== "verdict" ||
      !aiState ||
      aiState.answeringPlayerId !== player.playerId ||
      !snapshot
    ) {
      return;
    }
    const verdictKey = `${snapshot.roundSeq}:${snapshot.activeClue?.key ?? ""}:${aiState.verdict}:${aiState.transcript ?? ""}`;
    if (lastVerdictHapticKeyRef.current === verdictKey) return;
    lastVerdictHapticKeyRef.current = verdictKey;
    if (aiState.verdict === "correct") {
      hapticCorrect();
    } else if (aiState.verdict === "incorrect") {
      hapticWrong();
    }
  }, [aiHostEnabled, aiStatus, aiState, player.playerId, snapshot]);
}
