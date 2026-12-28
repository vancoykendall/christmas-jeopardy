import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  EyeOff,
  Pencil,
  RotateCcw,
  Trophy,
  X,
  XCircle,
} from "lucide-react";
import { SegmentedControl } from "@/components/ui";
import { api, formatClueText, formatCurrency } from "@/utils/api";
import type { GameSnapshot } from "@/types";

interface HostFinalJeopardyStageProps {
  snapshot: GameSnapshot;
  transitionCountdown: number;
  onOpenAnswerKey: () => void;
  onOpenEndGameConfirm: () => void;
}

interface FinalWagerEditorProps {
  playerId: string;
  wager: number;
  maxW: number;
  wagerSubmitted: boolean;
  aiHostEnabled: boolean;
  currency: string;
}

function FinalWagerEditor({
  playerId,
  wager,
  maxW,
  wagerSubmitted,
  aiHostEnabled,
  currency,
}: FinalWagerEditorProps) {
  const [draft, setDraft] = useState(String(wager));
  const [focused, setFocused] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(wager));
    }
  }, [wager, focused]);

  useEffect(() => {
    if (!wagerSubmitted) {
      setEditing(false);
    }
  }, [wagerSubmitted]);

  const commitWager = () => {
    const parsed = Number(draft);
    const next = Number.isFinite(parsed) ? Math.max(0, Math.min(maxW, Math.round(parsed))) : 0;
    setDraft(String(next));
    if (next !== wager || !wagerSubmitted) {
      void api.POST("/api/host/final/wager", {
        body: { playerId, wager: next },
      });
    }
    if (aiHostEnabled && wagerSubmitted) {
      setEditing(false);
    }
  };

  if (maxW === 0 && !wagerSubmitted) {
    return (
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-sage-muted">Wager (max {formatCurrency(maxW, currency)}):</span>
        <button
          type="button"
          onClick={() =>
            api.POST("/api/host/final/wager", {
              body: { playerId, wager: 0 },
            })
          }
          className="rounded-lg border border-white/10 bg-pine-control px-2.5 py-1 text-xs font-bold text-cream transition hover:bg-pine cursor-pointer"
        >
          Lock $0
        </button>
      </div>
    );
  }

  if (aiHostEnabled && wagerSubmitted && !editing) {
    return (
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-sage-muted">Wager hidden in AI Host Mode</span>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-950/70 px-2 py-0.5 text-[10px] font-black text-emerald-300">
            <Check className="h-3 w-3" />
            Locked
          </span>
          <button
            type="button"
            onClick={() => {
              setDraft(String(wager));
              setEditing(true);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/8 px-2 py-0.5 text-[10px] font-extrabold text-sage-bright transition hover:bg-white/15 hover:text-white cursor-pointer"
          >
            <Pencil className="h-2.5 w-2.5" />
            Edit
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="text-sage-muted">Wager (max {formatCurrency(maxW, currency)}):</span>
        <input
          type="number"
          min={0}
          max={maxW}
          disabled={maxW === 0}
          value={draft}
          onFocus={() => setFocused(true)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setFocused(false);
            commitWager();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              setDraft(String(wager));
              setEditing(false);
              e.currentTarget.blur();
            }
          }}
          className="w-24 rounded-lg border border-gold/40 bg-pine-deep px-2.5 py-1.5 font-mono font-bold text-gold-light outline-none focus:border-gold-light disabled:opacity-40"
        />
      </div>
      {wagerSubmitted ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-950/70 px-2 py-0.5 text-[10px] font-black text-emerald-300">
          <Check className="h-3 w-3" />
          Locked
        </span>
      ) : (
        <span className="text-[11px] font-semibold text-sage-muted italic">Waiting…</span>
      )}
    </div>
  );
}

export function HostFinalJeopardyStage({
  snapshot,
  transitionCountdown,
  onOpenAnswerKey,
  onOpenEndGameConfirm,
}: HostFinalJeopardyStageProps) {
  const { game, players, final: fin, aiHostEnabled } = snapshot;
  const currency = game?.currency || "$";

  const answeredFinalCount = players.filter((p) => Boolean(fin.answers[p.id])).length;
  const scoredFinalCount = players.filter((p) => Boolean(fin.scored[p.id])).length;
  const finalTelemetry =
    fin.step === "category"
      ? `${fin.wagerSubmittedIds.length}/${players.length} wagers in`
      : fin.step === "clue"
        ? `${answeredFinalCount}/${players.length} answers in`
        : `${scoredFinalCount}/${players.length} scored`;

  const allWagersIn =
    players.length === 0 || players.every((p) => fin.wagerSubmittedIds.includes(p.id));
  const missingWagers = players.filter((p) => !fin.wagerSubmittedIds.includes(p.id));
  const allAnswersIn =
    players.length > 0 && players.every((p) => fin.answerSubmittedIds.includes(p.id));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      {/* Wizard Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="inline-flex items-center gap-2 font-display text-2xl font-bold text-gold-light">
            <Trophy className="h-5 w-5" />
            Final Jeopardy
          </h2>
          <span className="rounded-full border border-emerald-400/40 bg-emerald-950/55 px-2.5 py-0.5 text-xs font-extrabold text-emerald-200">
            {finalTelemetry}
          </span>
        </div>

        <SegmentedControl
          value={fin.step}
          size="sm"
          onChange={(step) =>
            api.POST("/api/host/view", {
              body: { view: "final", finalStep: step },
            })
          }
          options={[
            { value: "category", label: "1. Wagers" },
            {
              value: "clue",
              label: "2. Clue",
              disabled: !allWagersIn,
              title: !allWagersIn ? "All players must lock in their wager first" : undefined,
            },
            {
              value: "answer",
              label: "3. Reveal & Score",
              disabled: !allWagersIn,
              title: !allWagersIn ? "All players must lock in their wager first" : undefined,
            },
          ]}
        />
      </div>

      {/* Category / Clue / Answer Card */}
      <div className="overflow-hidden rounded-2xl border border-gold/45 bg-pine-dark shadow-card">
        <div className="px-5 py-4">
          <div className="text-[11px] font-extrabold tracking-[0.16em] text-sage-muted uppercase">
            {fin.category}
          </div>
          {!aiHostEnabled || fin.step !== "category" ? (
            <p className="mt-1.5 text-base font-semibold text-sage-bright sm:text-lg">
              {formatClueText(fin.clue)}
            </p>
          ) : (
            <p className="mt-1.5 flex items-center gap-2 text-sm font-semibold text-sage-muted italic">
              <EyeOff className="h-3.5 w-3.5 shrink-0" />
              Clue hidden in AI Host Mode until wagers are locked
            </p>
          )}
        </div>
        {!aiHostEnabled || fin.step === "answer" ? (
          <div className="border-t border-gold/35 bg-pine-deep px-5 py-3">
            <div className="text-[11px] font-extrabold tracking-[0.16em] text-gold uppercase">
              {aiHostEnabled ? "Revealed Answer" : "Private Answer"}
            </div>
            <p className="mt-0.5 font-display text-xl font-bold text-gold-light">{fin.answer}</p>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 border-t border-white/10 bg-pine-deep/90 px-5 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-sage-muted">
              <EyeOff className="h-3.5 w-3.5 shrink-0 text-sage-muted" />
              <span>Answer hidden in AI Host Mode until reveal</span>
            </div>
            <button
              type="button"
              onClick={onOpenAnswerKey}
              className="shrink-0 rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] font-extrabold text-sage-bright transition hover:bg-white/15 hover:text-white cursor-pointer"
            >
              Answer Key
            </button>
          </div>
        )}
      </div>

      {/* Step-Relevant Player Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {players.map((p) => {
          const maxW = Math.max(0, p.score);
          const wager = fin.wagers[p.id] ?? 0;
          const ans = fin.answers[p.id];
          const scored = fin.scored[p.id];
          const wagerSubmitted = fin.wagerSubmittedIds.includes(p.id);
          const aiVerdict = fin.aiFinalResults?.[p.id] ?? null;

          return (
            <div
              key={p.id}
              className="flex flex-col gap-2.5 rounded-2xl border border-white/12 bg-pine-surface p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-extrabold text-white">
                  <span className="text-lg">{p.avatar}</span>
                  <span className="truncate">{p.name}</span>
                </span>
                <span
                  className={`shrink-0 font-display font-bold ${
                    p.score < 0 ? "text-rose-300" : "text-gold-light"
                  }`}
                >
                  {formatCurrency(p.score, currency)}
                </span>
              </div>

              {fin.step === "category" && (
                <FinalWagerEditor
                  playerId={p.id}
                  wager={wager}
                  maxW={maxW}
                  wagerSubmitted={wagerSubmitted}
                  aiHostEnabled={Boolean(aiHostEnabled)}
                  currency={currency}
                />
              )}

              {fin.step === "clue" && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-pine-deep px-3 py-2 text-xs">
                  <span className={ans ? "font-bold text-[#ffe4a1]" : "text-sage-muted italic"}>
                    {ans
                      ? aiHostEnabled
                        ? "Answer locked in"
                        : `“${ans}”`
                      : "Waiting for answer…"}
                  </span>
                  {ans && <Check className="h-4 w-4 shrink-0 text-emerald-400" />}
                </div>
              )}

              {fin.step === "answer" && (
                <>
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-pine-deep px-3 py-2 text-xs">
                    <span className={ans ? "font-bold text-[#ffe4a1]" : "text-sage-muted italic"}>
                      {ans ? `“${ans}”` : "No answer submitted"}
                    </span>
                    <span className="shrink-0 font-mono font-bold text-sage-muted">
                      Wager {formatCurrency(wager, currency)}
                    </span>
                  </div>
                  {aiVerdict && (
                    <div
                      className={`flex items-start gap-2 rounded-xl border px-3 py-1.5 text-[11px] font-semibold ${
                        aiVerdict.verdict === "correct"
                          ? "border-emerald-400/40 bg-emerald-950/50 text-emerald-100"
                          : "border-rose-400/40 bg-rose-950/45 text-rose-100"
                      }`}
                    >
                      {aiVerdict.verdict === "correct" ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                      )}
                      <div className="min-w-0 leading-snug">
                        <span className="mr-1.5 font-black uppercase">
                          AI: {aiVerdict.verdict === "correct" ? "Correct" : "Incorrect"} (
                          {Math.round(aiVerdict.confidence * 100)}%)
                        </span>
                        <span>{aiVerdict.reason}</span>
                      </div>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        api.POST("/api/host/final/score", {
                          body: { playerId: p.id, correct: true },
                        })
                      }
                      className={`inline-flex flex-1 items-center justify-center gap-1 rounded-xl py-2 text-xs font-black transition cursor-pointer ${
                        scored === "correct"
                          ? "bg-emerald-500 text-[#052411]"
                          : "border border-emerald-500/45 bg-[#166534]/50 text-emerald-100 hover:bg-[#166534]"
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />+{formatCurrency(wager, currency)}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        api.POST("/api/host/final/score", {
                          body: { playerId: p.id, correct: false },
                        })
                      }
                      className={`inline-flex flex-1 items-center justify-center gap-1 rounded-xl py-2 text-xs font-black transition cursor-pointer ${
                        scored === "wrong"
                          ? "bg-rose-500 text-white"
                          : "border border-rose-500/45 bg-crimson/45 text-rose-100 hover:bg-crimson"
                      }`}
                    >
                      <X className="h-3.5 w-3.5" />−{formatCurrency(wager, currency)}
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Step Advance Footer */}
      {fin.step !== "answer" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {(fin.step === "category" ? allWagersIn : allAnswersIn) ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-950/60 px-3 py-1 text-xs font-extrabold text-emerald-200">
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              {fin.step === "category"
                ? transitionCountdown > 0
                  ? `All wagers locked — clue in ${transitionCountdown}s…`
                  : "All players locked in — ready to show the clue!"
                : "All answers locked in — ready to reveal!"}
            </span>
          ) : (
            <span className="text-xs font-semibold text-sage-muted">
              {fin.step === "category"
                ? `Waiting on wagers from: ${missingWagers.map((p) => p.name).join(", ")}`
                : "Waiting for remaining answers (you can reveal anytime)."}
            </span>
          )}
          <button
            type="button"
            disabled={fin.step === "category" && !allWagersIn}
            onClick={() =>
              api.POST("/api/host/view", {
                body: {
                  view: "final",
                  finalStep: fin.step === "category" ? "clue" : "answer",
                },
              })
            }
            className="inline-flex items-center gap-2 rounded-xl bg-gold px-5 py-2.5 text-sm font-black text-gold-ink shadow-[0_3px_12px_rgba(0,0,0,0.32)] transition hover:bg-gold-hover active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
          >
            {fin.step === "category" ? "Next: Show Clue" : "Next: Reveal & Score"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={onOpenEndGameConfirm}
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-pine-control px-4 py-2.5 text-sm font-bold text-cream shadow-[0_2px_8px_rgba(0,0,0,0.28)] transition hover:bg-pine cursor-pointer"
          >
            <RotateCcw className="h-4 w-4 text-sage-muted" />
            End Game
          </button>
          <div className="flex flex-wrap items-center gap-3">
            {transitionCountdown > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/50 bg-pine-deep px-3.5 py-1 text-xs font-extrabold text-gold-light">
                <Clock className="h-3.5 w-3.5" />
                <span>Final Results in {transitionCountdown}s…</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => api.POST("/api/host/view", { body: { view: "game_over" } })}
              className="inline-flex items-center gap-2 rounded-xl bg-gold px-6 py-3 text-sm font-black text-gold-ink shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition hover:bg-gold-hover active:translate-y-[1px] cursor-pointer"
            >
              <Trophy className="h-4 w-4" />
              Show Final Results
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
