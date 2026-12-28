import { useState } from "react";
import { Check, FolderOpen, Trash2, Upload } from "lucide-react";
import { Modal } from "@/components/ui";
import { VoiceReadinessControl } from "@/features/ai-host/components/VoiceReadinessControl";
import { api, apiErrorMessage } from "@/utils/api";
import type { DeckVoiceStatus, GameDeckSummary } from "@/types";

interface HostDeckLibraryModalProps {
  open: boolean;
  onClose: () => void;
  decks: GameDeckSummary[];
  deckVoiceMap: Record<string, DeckVoiceStatus>;
  currentGameId: string;
  activeDeckVoice: DeckVoiceStatus | null;
  isGameActive: boolean;
  libStatus: { kind: "ok" | "err"; msg: string } | null;
  onPrepareVoice: (deckId: string) => void;
  onUploadFile: (file: File | undefined) => void;
  onReloadLibrary: () => void;
  flashToast: (msg: string) => void;
}

export function HostDeckLibraryModal({
  open,
  onClose,
  decks,
  deckVoiceMap,
  currentGameId,
  activeDeckVoice,
  isGameActive,
  libStatus,
  onPrepareVoice,
  onUploadFile,
  onReloadLibrary,
  flashToast,
}: HostDeckLibraryModalProps) {
  const [dragOver, setDragOver] = useState(false);

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      zIndexClass="no-print z-50"
      panelClassName="rounded-2xl border-2 border-gold/50 bg-pine-dark"
      headerClassName="bg-pine-deep border-white/10 py-3.5"
      bodyClassName="flex flex-col gap-4 p-5"
      title={
        <span className="inline-flex items-center gap-2">
          <FolderOpen className="h-5 w-5 text-gold" />
          Choose Game Deck
        </span>
      }
    >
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
          const isCurrent = d.id === currentGameId;
          const displayName = d.subtitle || d.title || d.filename;
          const voice =
            deckVoiceMap[d.id] ??
            (isCurrent ? activeDeckVoice : null) ??
            d.voiceStatus ??
            null;
          return (
            <div
              key={d.id}
              className={`flex flex-col gap-2 rounded-xl border px-4 py-3 ${
                isCurrent
                  ? "border-gold bg-surface-active"
                  : "border-white/12 bg-pine-deep/80"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-extrabold text-white">{displayName}</span>
                    {isCurrent && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/25 px-2 py-0.5 text-[10px] font-black text-emerald-300 uppercase">
                        <Check className="h-3 w-3" />
                        Selected
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-sage-muted">
                    {d.filename} · {d.rounds} rounds, {d.clues} clues
                    {d.hasFinal ? " + Final" : ""}
                  </div>
                  <VoiceReadinessControl
                    status={voice}
                    deckId={d.id}
                    variant="inline"
                    isGameActive={isGameActive}
                    onPrepare={onPrepareVoice}
                  />
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {!isCurrent && (
                    <button
                      type="button"
                      disabled={isGameActive}
                      title={
                        isGameActive ? "End the current game before switching decks" : undefined
                      }
                      onClick={async () => {
                        const { error } = await api.POST("/api/host/load-game/{game_id}", {
                          params: { path: { game_id: d.id } },
                        });
                        if (error) {
                          flashToast(apiErrorMessage(error, "Could not select deck"));
                          return;
                        }
                        flashToast(`Selected ${displayName}`);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 rounded-xl bg-gold px-3.5 py-1.5 text-xs font-black text-gold-ink transition hover:bg-gold-hover disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
                    >
                      Select
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Delete ${d.filename}`}
                    disabled={isCurrent}
                    title={
                      isCurrent
                        ? "Select another deck before deleting this one"
                        : `Delete ${d.filename}`
                    }
                    onClick={async () => {
                      if (!confirm(`Delete "${d.filename}" from the library?`)) return;
                      await api.DELETE("/api/games/{game_id}", {
                        params: { path: { game_id: d.id } },
                      });
                      onReloadLibrary();
                    }}
                    className="rounded-xl border border-white/15 bg-white/8 p-1.5 text-white/60 transition hover:bg-rose-900/60 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-25 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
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
          onUploadFile(e.dataTransfer.files[0]);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center transition ${
          dragOver
            ? "border-gold-light bg-gold/15"
            : "border-gold/45 bg-black/20 hover:bg-gold/10"
        }`}
      >
        <Upload className="h-7 w-7 text-gold" />
        <div className="text-sm font-extrabold text-white">
          Drop a .json game file here, or click to add to your Library
        </div>
        <div className="text-xs font-semibold text-sage-muted">
          Automatically migrates older schemas, saves to SQLite + games/, and loads immediately.
        </div>
        <input
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            onUploadFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
    </Modal>
  );
}
