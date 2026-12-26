import { useCallback, useEffect, useState } from "react";
import { api, apiErrorMessage } from "@/utils/api";
import type { DeckVoiceStatus, GameDeckSummary, GameSnapshot, StreamEventMeta } from "@/types";

export function useDeckLibrary(
  libraryOpen: boolean,
  flashToast: (msg: string) => void,
) {
  const [decks, setDecks] = useState<GameDeckSummary[]>([]);
  const [deckVoiceMap, setDeckVoiceMap] = useState<Record<string, DeckVoiceStatus>>({});
  const [libStatus, setLibStatus] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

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

  useEffect(() => {
    if (libraryOpen) {
      setLibStatus(null);
      void loadLibrary();
    }
  }, [libraryOpen, loadLibrary]);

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

  const handleUploadFile = useCallback(
    async (file: File | undefined) => {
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
        const warnText = res.warnings?.length
          ? ` (${res.warnings.length} schema fix(es) applied)`
          : "";
        setLibStatus({
          kind: "ok",
          msg: `Saved to library as "${res.filename}" & loaded${warnText}!`,
        });
        flashToast(`Loaded ${res.filename}`);
      } catch (err) {
        setLibStatus({
          kind: "err",
          msg: err instanceof Error ? err.message : "Could not load JSON",
        });
      }
    },
    [flashToast, loadLibrary],
  );

  return {
    decks,
    deckVoiceMap,
    libStatus,
    handleHostStreamEvent,
    loadLibrary,
    prepareDeckVoice,
    handleUploadFile,
  };
}
