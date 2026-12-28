import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Crown, Minus, Pencil, Plus, Target, Trash2, Users } from "lucide-react";
import { formatCurrency } from "@/utils/api";
import type { Player } from "@/types";

interface HostPlayerStripProps {
  players: Player[];
  activePlayerId: string | null;
  currency: string;
  onUpdatePlayer: (
    playerId: string,
    body: { score?: number; scoreDelta?: number; setActive?: boolean }
  ) => Promise<unknown> | void;
  onRemovePlayer: (playerId: string) => Promise<unknown> | void;
  onAddPlayer: (name: string) => Promise<unknown> | void;
}

interface AnchorPos {
  left: number;
  bottom: number;
}

function computeUpwardAnchor(
  rect: DOMRect,
  popoverWidth: number
): AnchorPos {
  const vw = window.innerWidth;
  const centerX = rect.left + rect.width / 2;
  const idealLeft = centerX - popoverWidth / 2;
  const left = Math.max(12, Math.min(idealLeft, vw - popoverWidth - 12));
  const bottom = Math.max(12, window.innerHeight - rect.top + 8);
  return { left, bottom };
}

/**
 * Compact horizontal bottom strip of player score pills.
 * Clicking a pill opens an upward popover for quick score edits, board control,
 * or removal; the right-end "+ Player" button adds a player without a phone.
 */
export function HostPlayerStrip({
  players,
  activePlayerId,
  currency,
  onUpdatePlayer,
  onRemovePlayer,
  onAddPlayer,
}: HostPlayerStripProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addingOpen, setAddingOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [scoreDraft, setScoreDraft] = useState("");
  const [anchorPos, setAnchorPos] = useState<AnchorPos>({ left: 16, bottom: 64 });

  const footerRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const addBtnRef = useRef<HTMLButtonElement | null>(null);

  const selectedPlayer = selectedId
    ? players.find((p) => p.id === selectedId) ?? null
    : null;

  // Keep draft synced when a different player is selected or their live score updates
  useEffect(() => {
    if (selectedPlayer) {
      setScoreDraft(String(selectedPlayer.score));
    }
  }, [selectedPlayer?.id, selectedPlayer?.score]);

  // If the selected player was removed externally, close the popover
  useEffect(() => {
    if (selectedId && !selectedPlayer) {
      setSelectedId(null);
    }
  }, [selectedId, selectedPlayer]);

  // Position active popover above its trigger button
  useLayoutEffect(() => {
    const updatePos = () => {
      if (addingOpen && addBtnRef.current) {
        const rect = addBtnRef.current.getBoundingClientRect();
        setAnchorPos(computeUpwardAnchor(rect, 256));
      } else if (selectedId && pillRefs.current[selectedId]) {
        const rect = pillRefs.current[selectedId]!.getBoundingClientRect();
        setAnchorPos(computeUpwardAnchor(rect, 260));
      }
    };
    updatePos();
    window.addEventListener("resize", updatePos);
    return () => window.removeEventListener("resize", updatePos);
  }, [selectedId, addingOpen, players.length]);

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (!selectedId && !addingOpen) return;

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target)) return;
      if (footerRef.current?.contains(target)) return;
      setSelectedId(null);
      setAddingOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedId(null);
        setAddingOpen(false);
      }
    };

    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selectedId, addingOpen]);

  const maxScore =
    players.length > 0 ? Math.max(...players.map((p) => p.score)) : 0;
  const leaderScore = maxScore > 0 ? maxScore : null;

  const commitScore = (player: Player) => {
    const trimmed = scoreDraft.trim();
    if (!trimmed) {
      setScoreDraft(String(player.score));
      return;
    }
    const parsed = Math.round(Number(trimmed));
    if (!Number.isFinite(parsed)) {
      setScoreDraft(String(player.score));
      return;
    }
    if (parsed !== player.score) {
      onUpdatePlayer(player.id, { score: parsed });
    }
  };

  return (
    <>
      <footer
        ref={footerRef}
        className="no-print z-20 flex shrink-0 items-center justify-between gap-2 border-t border-white/10 bg-pine-surface/95 px-3 py-2 backdrop-blur sm:px-4"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-0.5">
          {players.length === 0 ? (
            <span className="inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-sage-muted italic">
              <Users className="h-3.5 w-3.5 shrink-0" />
              No players joined yet
            </span>
          ) : (
            <>
              <span className="mr-0.5 hidden shrink-0 items-center gap-1.5 border-r border-white/10 pr-2.5 text-[11px] font-bold text-sage-muted md:inline-flex">
                <Users className="h-3.5 w-3.5 shrink-0 text-sage-muted/75" />
                <span>Players</span>
                <span className="text-white/25">·</span>
                <span className="font-semibold text-sage-muted/90">click to edit score</span>
              </span>
              {players.map((p) => {
                const isPicking = p.id === activePlayerId;
                const isLeader = leaderScore !== null && p.score === leaderScore;
                const isOpen = selectedId === p.id;
                return (
                  <button
                    key={p.id}
                    ref={(el) => {
                      pillRefs.current[p.id] = el;
                    }}
                    type="button"
                    onClick={() => {
                      setAddingOpen(false);
                      setSelectedId((cur) => (cur === p.id ? null : p.id));
                    }}
                    aria-expanded={isOpen}
                    title={`Click to edit ${p.name}'s score${p.online ? "" : " (offline)"}`}
                    aria-label={`${p.name}, ${formatCurrency(p.score, currency)}${p.online ? "" : ", offline"}${isLeader ? ", leader" : ""}${isPicking ? ", has board control" : ""} — edit score`}
                    className={`group inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-extrabold shadow-[0_1px_4px_rgba(0,0,0,0.3)] transition active:scale-[0.98] ${
                      isOpen
                        ? "border-gold/80 bg-surface-active text-white"
                        : isPicking
                          ? "border-control-border-active bg-control-accent-soft text-white hover:border-gold/65 hover:bg-pine-control"
                          : !p.online
                            ? "border-amber-400/35 bg-pine-card/90 text-sage hover:border-gold/55 hover:bg-pine-control"
                            : "border-white/18 bg-pine-deep/90 text-sage-bright hover:border-gold/55 hover:bg-pine-control"
                    }`}
                  >
                    {p.online ? (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full bg-control-accent"
                        title="Connected"
                      />
                    ) : (
                      <span className="rounded-full border border-amber-400/35 bg-amber-950/60 px-1.5 py-0.5 text-[9px] font-black tracking-wide text-amber-200 uppercase">
                        Offline
                      </span>
                    )}
                    <span className="text-sm leading-none" aria-hidden="true">
                      {p.avatar}
                    </span>
                    <span className="max-w-[110px] truncate">{p.name}</span>
                    {isLeader && (
                      <Crown
                        className="h-3.5 w-3.5 shrink-0 text-gold"
                        aria-hidden="true"
                      />
                    )}
                    {isPicking && (
                      <Target
                        className="h-3.5 w-3.5 shrink-0 text-control-accent"
                        aria-hidden="true"
                      />
                    )}
                    <span
                      className={`ml-0.5 font-display text-sm font-bold tabular-nums ${
                        p.score < 0 ? "text-score-negative" : "text-score-positive"
                      }`}
                    >
                      {formatCurrency(p.score, currency)}
                    </span>
                    <Pencil
                      aria-hidden="true"
                      className={`ml-0.5 h-3 w-3 shrink-0 transition ${
                        isOpen
                          ? "text-gold-light opacity-100"
                          : "text-sage/55 group-hover:text-gold-light group-hover:opacity-100"
                      }`}
                    />
                  </button>
                );
              })}
            </>
          )}
        </div>

        <button
          ref={addBtnRef}
          type="button"
          onClick={() => {
            setSelectedId(null);
            setAddingOpen((v) => !v);
          }}
          aria-expanded={addingOpen}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-extrabold transition ${
            addingOpen
              ? "border-gold bg-gold text-gold-ink"
              : "border-white/15 bg-white/8 text-white hover:bg-white/15"
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
          Player
        </button>
      </footer>

      {/* Upward Popover: Selected Player Actions */}
      {selectedPlayer && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label={`Manage ${selectedPlayer.name}`}
          style={{ left: anchorPos.left, bottom: anchorPos.bottom }}
          className="no-print fixed z-50 w-[260px] rounded-2xl border border-gold/40 bg-pine-surface p-3.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {selectedPlayer.online ? (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-control-accent"
                  title="Connected"
                />
              ) : (
                <span className="shrink-0 rounded-full border border-amber-400/35 bg-amber-950/60 px-1.5 py-0.5 text-[9px] font-black tracking-wide text-amber-200 uppercase">
                  Offline
                </span>
              )}
              <span className="text-base">{selectedPlayer.avatar}</span>
              <span className="truncate text-sm font-extrabold text-white">
                {selectedPlayer.name}
              </span>
            </div>
            <span
              className={`shrink-0 font-display text-sm font-bold ${
                selectedPlayer.score < 0 ? "text-score-negative" : "text-score-positive"
              }`}
            >
              {formatCurrency(selectedPlayer.score, currency)}
            </span>
          </div>

          <div className="mb-1.5 text-[10px] font-black tracking-[0.14em] text-sage-muted uppercase">
            Edit Score
          </div>

          <div className="mb-2.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onUpdatePlayer(selectedPlayer.id, { scoreDelta: -100 })
              }
              title={`Subtract ${currency}100`}
              aria-label={`Subtract ${currency}100`}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-white/15 bg-white/8 px-2 py-1.5 text-xs font-extrabold text-white transition hover:bg-[#b32025]/70"
            >
              <Minus className="h-3 w-3" />
              {currency}100
            </button>
            <input
              type="number"
              step={100}
              value={scoreDraft}
              onChange={(e) => setScoreDraft(e.target.value)}
              onBlur={() => commitScore(selectedPlayer)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
              aria-label={`Score for ${selectedPlayer.name}`}
              className="min-w-0 flex-1 rounded-lg border border-gold/45 bg-pine-deep px-2 py-1.5 text-center font-mono text-sm font-extrabold text-gold-light outline-none focus:border-gold-light"
            />
            <button
              type="button"
              onClick={() =>
                onUpdatePlayer(selectedPlayer.id, { scoreDelta: 100 })
              }
              title={`Add ${currency}100`}
              aria-label={`Add ${currency}100`}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-white/15 bg-white/8 px-2 py-1.5 text-xs font-extrabold text-white transition hover:bg-[#166534]"
            >
              <Plus className="h-3 w-3" />
              {currency}100
            </button>
          </div>

          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => {
                onUpdatePlayer(selectedPlayer.id, { setActive: true });
                setSelectedId(null);
              }}
              className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-extrabold transition ${
                selectedPlayer.id === activePlayerId
                  ? "border-control-border-active bg-control-accent-soft text-control-accent-text"
                  : "border-white/15 bg-white/8 text-white hover:border-control-border-active hover:bg-control-accent-soft"
              }`}
            >
              <Target className="h-3.5 w-3.5 text-control-accent" />
              {selectedPlayer.id === activePlayerId
                ? "Has Board Control"
                : "Give Board Control"}
            </button>

            <button
              type="button"
              onClick={() => {
                onRemovePlayer(selectedPlayer.id);
                setSelectedId(null);
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-400/25 bg-rose-950/35 px-3 py-1.5 text-xs font-bold text-rose-300 transition hover:bg-[#b32025]/60 hover:text-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove Player
            </button>
          </div>
        </div>
      )}

      {/* Upward Popover: Add Player Form */}
      {addingOpen && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label="Add Player"
          style={{ left: anchorPos.left, bottom: anchorPos.bottom }}
          className="no-print fixed z-50 w-[256px] rounded-2xl border border-gold/40 bg-pine-surface p-3.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
        >
          <div className="mb-2 text-xs font-extrabold tracking-wider text-gold-light uppercase">
            Add Player
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = newName.trim();
              if (!trimmed) return;
              await onAddPlayer(trimmed);
              setNewName("");
              setAddingOpen(false);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              autoFocus
              placeholder="Player name…"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="min-w-0 flex-1 rounded-xl border border-white/20 bg-pine-deep px-3 py-1.5 text-sm font-bold text-white placeholder-sage-dim outline-none focus:border-gold"
            />
            <button
              type="submit"
              className="shrink-0 rounded-xl bg-gold px-3.5 py-1.5 text-xs font-black text-gold-ink transition hover:bg-gold-light"
            >
              Add
            </button>
          </form>
        </div>
      )}
    </>
  );
}
