import { Check, CheckCircle2, Clock, Crown, Trophy, Volume2, XCircle } from "lucide-react";
import { formatClueText, formatCurrency } from "@/utils/api";
import type { FinalState, Player } from "@/types";
import type { WordToken } from "@/features/ai-host/utils/wordTimings";

interface TvFinalJeopardyViewProps {
  final: FinalState;
  players: Player[];
  leaderScore: number | null;
  currency: string;
  transitionCountdown: number;
  isFinalAiReading: boolean;
  readingWordTokens: WordToken[];
  revealedWordCount: number;
}

export function TvFinalJeopardyView({
  final: fin,
  players,
  leaderScore,
  currency,
  transitionCountdown,
  isFinalAiReading,
  readingWordTokens,
  revealedWordCount,
}: TvFinalJeopardyViewProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <div className="relative flex w-full max-w-5xl flex-col items-center gap-6 rounded-3xl border-2 border-gold/55 bg-pine-surface/90 px-12 py-10 shadow-2xl backdrop-blur">
        <div className="inline-flex items-center gap-2 text-xs font-extrabold tracking-[0.2em] text-gold uppercase">
          <Trophy className="h-4 w-4" />
          <span>Final Jeopardy</span>
        </div>

        {fin.step === "category" && (
          <>
            <h2 className="font-display text-5xl font-bold text-gold-light sm:text-6xl">
              {fin.category}
            </h2>
            <p className="max-w-2xl text-xl font-semibold text-sage-bright">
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
                        ? "border-control-border-active bg-control-accent-soft text-control-accent-text"
                        : "border-white/15 bg-black/25 text-sage"
                    }`}
                  >
                    <span className="text-2xl">{p.avatar}</span>
                    <div className="text-left">
                      <div className="font-extrabold text-white">{p.name}</div>
                      <div className="text-xs font-bold">
                        {locked ? "Wager locked in" : "Entering wager…"}
                      </div>
                    </div>
                    {locked && <Check className="h-5 w-5 text-control-accent" />}
                  </div>
                );
              })}
            </div>
            {transitionCountdown > 0 && (
              <div className="inline-flex items-center gap-2 rounded-full border border-gold/60 bg-pine-deep/90 px-5 py-2 text-sm font-extrabold text-gold-light shadow-[0_6px_16px_rgba(0,0,0,0.35)]">
                <Clock className="h-4 w-4" />
                <span>All wagers locked — clue in {transitionCountdown}s…</span>
              </div>
            )}
          </>
        )}

        {fin.step === "clue" && (
          <>
            <h2 className="-mt-3 font-display text-2xl font-bold tracking-wide text-gold-light uppercase sm:text-3xl">
              {fin.category}
            </h2>
            <p className="max-w-4xl font-display text-3xl leading-snug font-bold text-white sm:text-4xl lg:text-5xl">
              {isFinalAiReading
                ? readingWordTokens.map((tok, idx) => (
                    <span
                      key={idx}
                      className={`inline transition-opacity duration-150 ${
                        idx < revealedWordCount ? "opacity-100" : "opacity-0"
                      }`}
                    >
                      {formatClueText(tok.word)}
                      {idx < readingWordTokens.length - 1 ? " " : ""}
                    </span>
                  ))
                : formatClueText(fin.clue)}
            </p>
            {isFinalAiReading && (
              <div className="inline-flex items-center gap-2 rounded-full border border-gold/50 bg-pine-deep/85 px-4 py-1.5 text-xs font-extrabold text-gold-light">
                <Volume2 className="h-4 w-4" />
                <span>AI Host reading clue…</span>
              </div>
            )}
            <div className="mt-2 flex flex-wrap justify-center gap-3">
              {players.map((p) => {
                const done = fin.answerSubmittedIds.includes(p.id);
                return (
                  <span
                    key={p.id}
                    className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-extrabold ${
                      done
                        ? "border-control-border-active bg-control-accent-soft text-control-accent-text"
                        : "border-white/15 bg-black/25 text-sage-muted"
                    }`}
                  >
                    <span>{p.avatar}</span>
                    <span>{p.name}</span>
                    {done ? <Check className="h-4 w-4 text-control-accent" /> : <span>…</span>}
                  </span>
                );
              })}
            </div>
          </>
        )}

        {fin.step === "answer" && (
          <>
            <div className="text-xs font-extrabold tracking-[0.2em] text-sage-muted uppercase">
              Correct Answer
            </div>
            <h2 className="font-display text-4xl font-bold text-gold-light sm:text-5xl">
              {fin.answer}
            </h2>
            <div className="mt-2 grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[...players]
                .sort((a, b) => b.score - a.score)
                .map((p) => {
                  const ans = fin.answers[p.id];
                  const wager = fin.wagers[p.id] ?? 0;
                  const status = fin.scored[p.id];
                  const aiVerdict = fin.aiFinalResults?.[p.id] ?? null;
                  const isLeader = leaderScore !== null && p.score === leaderScore;
                  return (
                    <div
                      key={p.id}
                      className={`flex flex-col gap-2 rounded-2xl border p-4 text-left ${
                        status === "correct"
                          ? "border-green-500/70 bg-[#14532d]/55"
                          : status === "wrong"
                            ? "border-rose-400/60 bg-rose-950/40"
                            : isLeader
                              ? "border-gold bg-surface-active/85"
                              : "border-white/15 bg-pine-card"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-extrabold text-white">
                          <span className="text-xl">{p.avatar}</span>
                          <span className="truncate">{p.name}</span>
                        </div>
                        {isLeader && <Crown className="h-4 w-4 text-gold" />}
                      </div>
                      <div className="rounded-xl border border-gold/35 bg-black/25 px-3 py-2 text-base font-bold text-[#ffe4a1]">
                        {ans ? (
                          `“${ans}”`
                        ) : (
                          <span className="text-sage-muted italic">No answer submitted</span>
                        )}
                      </div>
                      {aiVerdict && (
                        <div
                          className={`flex items-start gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-semibold ${
                            aiVerdict.verdict === "correct"
                              ? "border-green-500/45 bg-[#14532d]/50 text-green-100"
                              : "border-rose-400/40 bg-rose-950/45 text-rose-100"
                          }`}
                        >
                          {aiVerdict.verdict === "correct" ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-300" />
                          ) : (
                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                          )}
                          <span className="leading-snug">{aiVerdict.reason}</span>
                        </div>
                      )}
                      <div className="flex items-baseline justify-between pt-1">
                        <span className="text-xs font-bold text-sage-muted">
                          Wager: {formatCurrency(wager, currency)}
                        </span>
                        <span
                          className={`font-display text-2xl font-bold ${
                            p.score < 0 ? "text-score-negative" : "text-score-positive"
                          }`}
                        >
                          {formatCurrency(p.score, currency)}
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>
            {transitionCountdown > 0 && (
              <div className="inline-flex items-center gap-2 rounded-full border border-gold/60 bg-pine-deep/90 px-5 py-2 text-sm font-extrabold text-gold-light shadow-[0_6px_16px_rgba(0,0,0,0.35)]">
                <Clock className="h-4 w-4" />
                <span>Final Results in {transitionCountdown}s…</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
