import { CheckCircle2, Loader2, Send, Trophy, Unlock } from "lucide-react";
import { api, formatClueText } from "@/utils/api";
import { hapticTap, vibratePattern } from "@/utils/haptics";
import type { GameSnapshot } from "@/types";

interface FinalAnswerCardProps {
  snapshot: GameSnapshot;
  playerId: string;
  answerInput: string;
  setAnswerInput: (v: string) => void;
  answerMsg: string;
  setAnswerMsg: (v: string) => void;
}

export function FinalAnswerCard({
  snapshot,
  playerId,
  answerInput,
  setAnswerInput,
  answerMsg,
  setAnswerMsg,
}: FinalAnswerCardProps) {
  const answerLocked = snapshot.final.answerSubmittedIds.includes(playerId);
  const isFinalJudging = snapshot.aiState?.status === "judging";
  const waitingAnswers = snapshot.players.filter(
    (p) => !snapshot.final.answerSubmittedIds.includes(p.id),
  );

  return (
    <div className="my-auto flex flex-col gap-3.5">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (answerLocked || !answerInput.trim()) return;
          vibratePattern([40, 30, 60]);
          const { data: res } = await api.POST("/api/player/final-answer", {
            body: { playerId, answer: answerInput.trim() },
          });
          if (res?.ok) setAnswerMsg(answerInput.trim());
        }}
        className="flex flex-col gap-4 rounded-3xl border-2 border-gold bg-pine-surface/95 p-6 shadow-2xl"
      >
        <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-gold px-4 py-1 text-xs font-black tracking-widest text-gold-ink uppercase">
          <Trophy className="h-3.5 w-3.5" />
          Final Jeopardy · Step 2
        </div>
        <h2 className="text-center font-display text-xl font-bold text-gold-light">
          {snapshot.final.category}
        </h2>
        <div className="rounded-2xl border border-control-border bg-pine-deep/80 p-3.5 text-base leading-snug font-semibold text-white">
          {formatClueText(snapshot.final.clue)}
        </div>

        {answerLocked ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-control-border-active bg-control-accent-soft px-4 py-4 text-center">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-widest text-control-accent-text uppercase">
                <CheckCircle2 className="h-4 w-4 text-control-accent" />
                Final Answer Locked In
              </div>
              {(answerMsg || answerInput) && (
                <p className="text-base font-bold text-white">“{answerMsg || answerInput}”</p>
              )}
            </div>
            <button
              type="button"
              disabled={isFinalJudging}
              onClick={async () => {
                if (isFinalJudging) return;
                hapticTap(25);
                await api.POST("/api/player/final-answer/unlock", { body: { playerId } });
                setAnswerMsg("");
              }}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/8 py-3 text-sm font-extrabold text-cream transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer"
            >
              {isFinalJudging ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-gold-light" />
                  <span>Judging answers…</span>
                </>
              ) : (
                <>
                  <Unlock className="h-4 w-4 text-gold-light" />
                  <span>Unlock to Edit Answer</span>
                </>
              )}
            </button>
          </div>
        ) : (
          <>
            <textarea
              rows={3}
              maxLength={160}
              required
              placeholder="Type your final answer…"
              value={answerInput}
              onChange={(e) => setAnswerInput(e.target.value)}
              className="w-full resize-none rounded-2xl border-2 border-control-border bg-pine-deep p-3.5 text-base font-bold text-white outline-none focus:border-gold"
            />
            <button
              type="submit"
              className="action-primary-btn inline-flex w-full items-center justify-center gap-2 rounded-2xl py-4 text-lg font-black transition hover:brightness-105 active:translate-y-0.5 disabled:opacity-45 cursor-pointer"
            >
              <Send className="h-5 w-5" />
              Lock In Final Answer
            </button>
          </>
        )}
      </form>

      <div className="rounded-2xl border border-control-border bg-pine-surface/90 px-4 py-3">
        <div className="mb-2 flex items-center justify-between text-[11px] font-extrabold tracking-widest text-sage-muted uppercase">
          <span>{waitingAnswers.length === 0 ? "All Answers Locked In" : "Still Writing"}</span>
          <span className="text-gold-light">
            {snapshot.final.answerSubmittedIds.length} / {snapshot.players.length}
          </span>
        </div>
        {waitingAnswers.length === 0 ? (
          <div className="flex items-center gap-2 text-xs font-bold text-control-accent-text">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-control-accent" />
            <span>All answers locked in — eyes on the TV!</span>
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {waitingAnswers.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-2.5 py-1 text-xs font-bold text-sage-bright"
              >
                <span>{p.avatar}</span>
                <span>
                  {p.name}
                  {p.id === playerId ? " (You)" : ""}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
