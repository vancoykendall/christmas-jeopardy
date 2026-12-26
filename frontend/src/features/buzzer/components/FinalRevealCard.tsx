import { Clock, Trophy } from "lucide-react";

interface FinalRevealCardProps {
  transitionCountdown: number;
}

export function FinalRevealCard({ transitionCountdown }: FinalRevealCardProps) {
  return (
    <div className="my-auto flex flex-col items-center gap-3 rounded-3xl border-2 border-gold bg-pine-surface/92 p-8 text-center shadow-2xl">
      <Trophy className="h-12 w-12 text-gold" />
      <h2 className="font-display text-3xl font-bold text-white">Eyes on the TV!</h2>
      <p className="text-base font-semibold text-sage">
        The host is revealing Final Jeopardy answers and crowning the winner.
      </p>
      {transitionCountdown > 0 && (
        <div className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-gold/50 bg-pine-deep px-4 py-1.5 text-xs font-extrabold text-gold-light">
          <Clock className="h-3.5 w-3.5" />
          <span>Final Results in {transitionCountdown}s…</span>
        </div>
      )}
    </div>
  );
}
