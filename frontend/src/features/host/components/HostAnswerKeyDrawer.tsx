import { useEffect, useRef, useState } from "react";
import { Check, Eye, EyeOff, Printer, Search, Sparkles } from "lucide-react";
import { Drawer, SegmentedControl } from "@/components/ui";
import { formatClueText, formatCurrency } from "@/utils/api";
import type { GameData } from "@/types";

interface HostAnswerKeyDrawerProps {
  open: boolean;
  onClose: () => void;
  game: GameData;
  playedClues: Record<string, boolean>;
  liveKey: string | null;
  currency: string;
  aiHostEnabled?: boolean;
  activeClueRevealed?: boolean;
  finalAnswerRevealed?: boolean;
  onOpenClue: (roundIdx: number, catIdx: number, clueIdx: number) => void;
}

/**
 * Printable black-on-white full Answer Key rendered outside the drawer so
 * window.print() always produces a clean sheet even when the drawer is closed.
 */
function PrintableAnswerKey({
  game,
  currency,
  playedClues,
  liveKey,
  activeClueRevealed,
  finalAnswerRevealed,
  playedOnly,
}: {
  game: GameData;
  currency: string;
  playedClues: Record<string, boolean>;
  liveKey: string | null;
  activeClueRevealed: boolean;
  finalAnswerRevealed: boolean;
  playedOnly: boolean;
}) {
  const canShowClue = (key: string) =>
    !playedOnly || Boolean(playedClues[key]) || (liveKey === key && activeClueRevealed);

  return (
    <div className="hidden bg-white p-6 text-[#111] print:block">
      <div className="mb-5 border-b-2 border-[#111] pb-3">
        <h1 className="font-display text-2xl font-bold text-[#111]">
          {game.title} {game.titleAccent} — Host Answer Key
          {playedOnly ? " (Played Only)" : ""}
        </h1>
        {game.subtitle && (
          <p className="mt-0.5 text-sm font-semibold text-[#444]">{game.subtitle}</p>
        )}
      </div>

      <div className="space-y-6">
        {game.rounds.map((r, rIdx) => (
          <section key={r.id || rIdx} className="space-y-3">
            <h2 className="border-b border-[#999] pb-1 font-display text-lg font-bold text-[#111]">
              {r.accentPrefix ? `${r.accentPrefix} ` : ""}
              {r.name}
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {r.categories.map((cat, cIdx) => (
                <div
                  key={cIdx}
                  className="break-inside-avoid rounded border border-[#bbb] p-2.5"
                >
                  <h3 className="mb-1.5 border-b border-[#ddd] pb-1 text-xs font-black tracking-wider text-[#111] uppercase">
                    {cat.title}
                  </h3>
                  <ul className="space-y-1.5 text-xs">
                    {cat.clues.map((clue, qIdx) => {
                      const key = `${rIdx}:${cIdx}:${qIdx}`;
                      const visible = canShowClue(key);
                      return (
                        <li key={qIdx} className="leading-snug">
                          <div className="flex items-baseline gap-1.5">
                            <span className="font-mono font-bold text-[#222]">
                              {formatCurrency(clue.value, currency)}
                            </span>
                            {visible ? (
                              <>
                                <span className="font-bold text-[#111]">{clue.answer}</span>
                                {clue.dailyDouble && (
                                  <span className="rounded border border-[#111] px-1 text-[9px] font-black uppercase">
                                    DD
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-[#666] italic">Hidden until played</span>
                            )}
                          </div>
                          {visible && clue.clue && (
                            <p className="mt-0.5 pl-1 text-[11px] text-[#444]">
                              {formatClueText(clue.clue)}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ))}

        {game.finalJeopardy && (
          <section className="break-inside-avoid rounded border-2 border-[#111] p-3">
            <div className="text-xs font-black tracking-widest text-[#111] uppercase">
              Final Jeopardy · {game.finalJeopardy.category}
            </div>
            {!playedOnly || finalAnswerRevealed ? (
              <>
                <p className="mt-1 text-xs text-[#333]">{formatClueText(game.finalJeopardy.clue)}</p>
                <p className="mt-1.5 text-sm font-bold text-[#111]">
                  Answer: {game.finalJeopardy.answer}
                </p>
              </>
            ) : (
              <p className="mt-1.5 text-xs text-[#666] italic">Hidden until revealed</p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * Slide-over searchable Answer Key drawer with live-clue auto-scroll,
 * click-to-open clue navigation, and an always-ready printable sheet.
 */
export function HostAnswerKeyDrawer({
  open,
  onClose,
  game,
  playedClues,
  liveKey,
  currency,
  aiHostEnabled = false,
  activeClueRevealed = false,
  finalAnswerRevealed = false,
  onOpenClue,
}: HostAnswerKeyDrawerProps) {
  const [search, setSearch] = useState("");
  const [showCluesInKey, setShowCluesInKey] = useState(true);
  const [answerScope, setAnswerScope] = useState<"played" | "all">(
    aiHostEnabled ? "played" : "all"
  );
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLLIElement | null>>({});

  useEffect(() => {
    setAnswerScope(aiHostEnabled ? "played" : "all");
  }, [aiHostEnabled]);

  const playedOnly = answerScope === "played";
  const canRevealClue = (key: string) =>
    !playedOnly || Boolean(playedClues[key]) || (liveKey === key && activeClueRevealed);

  useEffect(() => {
    if (!open || !liveKey) return;
    const frame = requestAnimationFrame(() => {
      const el = itemRefs.current[liveKey];
      const container = listRef.current;
      if (el && container) {
        const cRect = container.getBoundingClientRect();
        const eRect = el.getBoundingClientRect();
        const targetTop =
          container.scrollTop +
          (eRect.top - cRect.top) -
          container.clientHeight / 2 +
          eRect.height / 2;
        container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [open, liveKey]);

  const qLower = search.trim().toLowerCase();

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        title="Answer Key"
        widthClass="max-w-md"
        zIndexClass="no-print z-40"
        bodyClassName="flex flex-col min-h-0 overflow-hidden"
      >
        {/* Search & Controls */}
        <div className="space-y-2 border-b border-white/10 bg-pine-deep/80 px-4 py-2.5 shrink-0">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-sage-muted" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={playedOnly ? "Search categories or played…" : "Search clues…"}
                className="w-full rounded-xl border border-white/15 bg-black/30 py-1.5 pr-2.5 pl-8 text-xs font-bold text-white placeholder-sage-dim outline-none focus:border-gold"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowCluesInKey((v) => !v)}
              aria-pressed={showCluesInKey}
              className="shrink-0 rounded-xl border border-white/15 bg-white/8 px-2.5 py-1.5 text-xs font-extrabold text-sage-bright transition hover:bg-white/15 cursor-pointer"
            >
              {showCluesInKey ? "Answers" : "Clues"}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-gold/40 bg-gold/15 px-2.5 py-1.5 text-xs font-extrabold text-gold-light transition hover:bg-gold/25 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
          </div>

          <SegmentedControl
            value={answerScope}
            onChange={setAnswerScope}
            size="sm"
            fullWidth
            options={[
              {
                value: "played",
                label: (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    Played Only
                  </>
                ),
              },
              {
                value: "all",
                label: (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    All Answers
                  </>
                ),
              },
            ]}
          />
        </div>

        {/* Clue List */}
        <div ref={listRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          {game.rounds.map((r, rIdx) => {
            const visibleCategories = r.categories
              .map((cat, cIdx) => {
                const matched = cat.clues
                  .map((clue, qIdx) => ({ clue, qIdx }))
                  .filter(({ clue, qIdx }) => {
                    if (!qLower) return true;
                    if (cat.title.toLowerCase().includes(qLower)) return true;
                    const key = `${rIdx}:${cIdx}:${qIdx}`;
                    if (!canRevealClue(key)) return false;
                    return (
                      (clue.clue || "").toLowerCase().includes(qLower) ||
                      (clue.answer || "").toLowerCase().includes(qLower)
                    );
                  });
                return { cat, cIdx, matched };
              })
              .filter(({ matched }) => matched.length > 0);

            if (!visibleCategories.length) return null;

            return (
              <div key={r.id || rIdx} className="space-y-3">
                <h3 className="border-b border-gold/30 pb-1 font-display text-sm font-bold text-white">
                  {r.accentPrefix && (
                    <span className="mr-1.5 text-gold">{r.accentPrefix}</span>
                  )}
                  {r.name}
                </h3>

                <div className="space-y-3">
                  {visibleCategories.map(({ cat, cIdx, matched }) => (
                    <div
                      key={cIdx}
                      className="overflow-hidden rounded-xl border border-white/10 bg-pine-deep/70"
                    >
                      <div className="bg-board-cat-via/90 px-3 py-1.5 text-[11px] font-extrabold tracking-wider text-white uppercase">
                        {cat.title}
                      </div>
                      <ul className="divide-y divide-white/8">
                        {matched.map(({ clue, qIdx }) => {
                          const key = `${rIdx}:${cIdx}:${qIdx}`;
                          const isPlayed = Boolean(playedClues[key]);
                          const isLive = liveKey === key;
                          const revealThis = canRevealClue(key);
                          return (
                            <li
                              key={key}
                              ref={(el) => {
                                itemRefs.current[key] = el;
                              }}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  onOpenClue(rIdx, cIdx, qIdx);
                                  onClose();
                                }}
                                className={`w-full cursor-pointer px-3 py-2.5 text-left transition ${
                                  isLive
                                    ? "bg-surface-active/85 shadow-[inset_4px_0_0_var(--color-gold)]"
                                    : isPlayed
                                      ? playedOnly
                                        ? "hover:bg-white/6"
                                        : "opacity-45 hover:bg-white/5 hover:opacity-80"
                                      : playedOnly
                                        ? "opacity-60 hover:bg-white/6 hover:opacity-90"
                                        : "hover:bg-white/6"
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="shrink-0 rounded-md bg-gold/20 px-1.5 py-0.5 font-display text-xs font-bold text-gold-light">
                                    {formatCurrency(clue.value, currency)}
                                  </span>
                                  {revealThis ? (
                                    <span className="min-w-0 flex-1 text-sm font-extrabold text-white">
                                      {clue.answer}
                                    </span>
                                  ) : (
                                    <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold text-sage-dim italic">
                                      <EyeOff className="h-3 w-3 shrink-0" />
                                      Hidden until played
                                    </span>
                                  )}
                                  {revealThis && clue.dailyDouble && (
                                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-crimson px-1.5 py-0.5 text-[9px] font-black text-white uppercase">
                                      <Sparkles className="h-2.5 w-2.5" />
                                      DD
                                    </span>
                                  )}
                                  {isLive ? (
                                    <span className="shrink-0 text-[10px] font-black tracking-wider text-emerald-300 uppercase">
                                      Open
                                    </span>
                                  ) : isPlayed ? (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-sage-muted" />
                                  ) : null}
                                </div>
                                {revealThis && showCluesInKey && clue.clue && (
                                  <p className="mt-1 pl-11 text-xs leading-snug font-medium text-sage">
                                    {formatClueText(clue.clue)}
                                  </p>
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          {game.finalJeopardy && (
            <div className="rounded-xl border border-gold/50 bg-pine-deep p-3.5">
              <div className="text-[11px] font-extrabold tracking-widest text-gold uppercase">
                Final Jeopardy · {game.finalJeopardy.category}
              </div>
              {!playedOnly || finalAnswerRevealed ? (
                <>
                  {showCluesInKey && (
                    <p className="mt-1.5 text-xs font-semibold text-sage">
                      {formatClueText(game.finalJeopardy.clue)}
                    </p>
                  )}
                  <p className="mt-2 font-display text-base font-bold text-white">
                    {game.finalJeopardy.answer}
                  </p>
                </>
              ) : (
                <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-sage-dim italic">
                  <EyeOff className="h-3.5 w-3.5 shrink-0" />
                  Hidden until revealed
                </p>
              )}
            </div>
          )}

          {qLower &&
            game.rounds.every((r, rIdx) =>
              r.categories.every((cat, cIdx) =>
                cat.clues.every((clue, qIdx) => {
                  if (cat.title.toLowerCase().includes(qLower)) return false;
                  const key = `${rIdx}:${cIdx}:${qIdx}`;
                  if (!canRevealClue(key)) return true;
                  return (
                    !(clue.clue || "").toLowerCase().includes(qLower) &&
                    !(clue.answer || "").toLowerCase().includes(qLower)
                  );
                })
              )
            ) && (
              <p className="py-8 text-center text-xs font-semibold text-sage-muted italic">
                No clues match “{search.trim()}”.
              </p>
            )}
        </div>
      </Drawer>

      <PrintableAnswerKey
        game={game}
        currency={currency}
        playedClues={playedClues}
        liveKey={liveKey}
        activeClueRevealed={activeClueRevealed}
        finalAnswerRevealed={finalAnswerRevealed}
        playedOnly={playedOnly}
      />
    </>
  );
}
