import { CheckCircle2, Lock, Sparkles } from "lucide-react";
import { api, formatCurrency } from "@/utils/api";
import { hapticTap } from "@/utils/haptics";
import type { DailyDoubleSummary } from "@/types";

interface DailyDoubleWagerCardProps {
  dailyDouble: DailyDoubleSummary;
  playerId: string;
  meScore: number;
  currency: string;
  wagerInput: string;
  setWagerInput: (v: string) => void;
  lockedMsg: string;
  setLockedMsg: (v: string) => void;
}

export function DailyDoubleWagerCard({
  dailyDouble,
  playerId,
  meScore,
  currency,
  wagerInput,
  setWagerInput,
  lockedMsg,
  setLockedMsg,
}: DailyDoubleWagerCardProps) {
  if (dailyDouble.playerId !== playerId) {
    return (
      <div className="my-auto flex flex-col items-center gap-3 rounded-3xl border-2 border-gold/60 bg-pine-surface/92 p-7 text-center shadow-2xl">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-gold px-4 py-1 text-xs font-black tracking-widest text-gold-ink uppercase">
          <Sparkles className="h-3.5 w-3.5" />
          Daily Double
        </span>
        <h2 className="font-display text-2xl font-bold text-gold-light">{dailyDouble.category}</h2>
        <p className="text-base font-semibold text-sage">
          {dailyDouble.submitted && dailyDouble.wager != null ? (
            <>
              <strong className="text-white">{dailyDouble.playerName}</strong> wagered{" "}
              <strong className="text-gold-light">
                {formatCurrency(dailyDouble.wager, currency)}
              </strong>
              !
            </>
          ) : (
            <>
              Waiting for <strong className="text-white">{dailyDouble.playerName}</strong> to lock
              in their wager…
            </>
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="my-auto">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const val = Math.max(
            dailyDouble.minWager,
            Math.min(dailyDouble.maxWager, Math.round(Number(wagerInput) || 0)),
          );
          setWagerInput(String(val));
          hapticTap(45);
          const { data: res } = await api.POST("/api/player/dd-wager", {
            body: { playerId, wager: val },
          });
          if (res?.ok && res.wager !== null && res.wager !== undefined) {
            setLockedMsg(`Wager locked in: ${formatCurrency(res.wager, currency)}`);
          }
        }}
        className="flex flex-col gap-4 rounded-3xl border-2 border-gold bg-pine-surface/95 p-6 shadow-2xl"
      >
        <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-gold px-4 py-1 text-xs font-black tracking-widest text-gold-ink uppercase">
          <Sparkles className="h-3.5 w-3.5" />
          Daily Double
        </div>
        <h2 className="text-center font-display text-2xl font-bold text-gold-light">
          {dailyDouble.category}
        </h2>
        <p className="text-center text-sm font-semibold text-sage">
          Your turn! Allowed wager:{" "}
          <strong className="text-white">
            {formatCurrency(dailyDouble.minWager, currency)} –{" "}
            {formatCurrency(dailyDouble.maxWager, currency)}
          </strong>
          {meScore <= 0 && " (board max applies even at $0 or negative)"}
        </p>

        <input
          type="number"
          inputMode="numeric"
          min={dailyDouble.minWager}
          max={dailyDouble.maxWager}
          step={1}
          required
          value={wagerInput}
          onChange={(e) => setWagerInput(e.target.value)}
          className="w-full rounded-2xl border-2 border-[#255a41] bg-pine-deep py-4 text-center font-display text-3xl font-bold text-white outline-none focus:border-gold"
        />

        <div className="grid grid-cols-3 gap-2">
          {[
            { label: `Min (${formatCurrency(dailyDouble.minWager, currency)})`, val: dailyDouble.minWager },
            {
              label: "Half",
              val: Math.max(dailyDouble.minWager, Math.round(dailyDouble.maxWager / 2 / 50) * 50),
            },
            { label: `Max (${formatCurrency(dailyDouble.maxWager, currency)})`, val: dailyDouble.maxWager },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              onClick={() => setWagerInput(String(b.val))}
              className="rounded-xl border border-gold/45 bg-gold/15 py-2.5 text-xs font-extrabold text-gold-light cursor-pointer"
            >
              {b.label}
            </button>
          ))}
        </div>

        <button
          type="submit"
          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#d82634] to-[#a71923] py-4 text-lg font-black text-white shadow-lg transition hover:brightness-105 active:translate-y-0.5 disabled:opacity-45 cursor-pointer"
        >
          <Lock className="h-5 w-5" />
          Lock In Wager
        </button>

        {lockedMsg && (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-400/50 bg-emerald-950/60 px-3 py-2.5 text-sm font-extrabold text-emerald-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            <span>{lockedMsg}</span>
          </div>
        )}
      </form>
    </div>
  );
}
