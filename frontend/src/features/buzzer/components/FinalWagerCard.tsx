import { CheckCircle2, Lock, Trophy, Unlock } from "lucide-react";
import { api, formatCurrency } from "@/utils/api";
import { hapticTap } from "@/utils/haptics";
import type { GameSnapshot } from "@/types";

interface FinalWagerCardProps {
  snapshot: GameSnapshot;
  playerId: string;
  meScore: number;
  currency: string;
  wagerInput: string;
  setWagerInput: (v: string) => void;
  wagerMsg: string;
  setWagerMsg: (v: string) => void;
  transitionCountdown: number;
}

export function FinalWagerCard({
  snapshot,
  playerId,
  meScore,
  currency,
  wagerInput,
  setWagerInput,
  wagerMsg,
  setWagerMsg,
  transitionCountdown,
}: FinalWagerCardProps) {
  const myMax = Math.max(0, snapshot.final.maxWagers[playerId] ?? meScore);
  const locked = snapshot.final.wagerSubmittedIds.includes(playerId);
  const waitingPlayers = snapshot.players.filter(
    (p) => !snapshot.final.wagerSubmittedIds.includes(p.id),
  );

  return (
    <div className="my-auto flex flex-col gap-3.5">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (locked) return;
          const val =
            myMax === 0 ? 0 : Math.max(0, Math.min(myMax, Math.round(Number(wagerInput) || 0)));
          setWagerInput(String(val));
          hapticTap(45);
          const { data: res } = await api.POST("/api/player/final-wager", {
            body: { playerId, wager: val },
          });
          if (res?.ok && res.wager !== null && res.wager !== undefined) {
            setWagerMsg(formatCurrency(res.wager, currency));
          }
        }}
        className="flex flex-col gap-4 rounded-3xl border-2 border-gold bg-pine-surface/95 p-6 shadow-2xl"
      >
        <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-gold px-4 py-1 text-xs font-black tracking-widest text-gold-ink uppercase">
          <Trophy className="h-3.5 w-3.5" />
          Final Jeopardy · Step 1
        </div>
        <h2 className="text-center font-display text-2xl font-bold text-gold-light">
          {snapshot.final.category}
        </h2>

        {locked ? (
          <div className="flex flex-col items-center gap-4 pt-1">
            <div className="flex w-full flex-col items-center gap-1 rounded-2xl border border-emerald-400/50 bg-emerald-950/55 px-4 py-5 text-center">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-widest text-emerald-300 uppercase">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                Secret Wager Locked In
              </div>
              <div className="font-display text-4xl font-bold text-white">
                {wagerMsg || formatCurrency(myMax === 0 ? 0 : Number(wagerInput) || 0, currency)}
              </div>
            </div>

            {myMax > 0 && (
              <button
                type="button"
                onClick={async () => {
                  hapticTap(25);
                  await api.POST("/api/player/final-wager/unlock", { body: { playerId } });
                  setWagerMsg("");
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/8 py-3 text-sm font-extrabold text-cream transition hover:bg-white/15 cursor-pointer"
              >
                <Unlock className="h-4 w-4 text-gold-light" />
                Unlock to Edit Wager
              </button>
            )}
          </div>
        ) : myMax === 0 ? (
          <>
            <p className="text-center text-sm font-semibold text-sage">
              Your score is $0 or below, so your max wager is{" "}
              <strong className="text-white">$0</strong> — you can still play along and submit an
              answer for fun!
            </p>
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#d82634] to-[#a71923] py-4 text-lg font-black text-white shadow-lg transition hover:brightness-105 active:translate-y-0.5 disabled:opacity-45 cursor-pointer"
            >
              <CheckCircle2 className="h-5 w-5" />
              Ready ($0 Wager)
            </button>
          </>
        ) : (
          <>
            <p className="text-center text-sm font-semibold text-sage">
              Secret wager:{" "}
              <strong className="text-white">$0 – {formatCurrency(myMax, currency)}</strong>
            </p>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={myMax}
              required
              value={wagerInput}
              onChange={(e) => setWagerInput(e.target.value)}
              className="w-full rounded-2xl border-2 border-[#255a41] bg-pine-deep py-4 text-center font-display text-3xl font-bold text-white outline-none focus:border-gold"
            />
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: "$0", val: 0 },
                { label: "Half", val: Math.round(myMax / 2 / 50) * 50 },
                { label: `All In (${formatCurrency(myMax, currency)})`, val: myMax },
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
              Lock In Secret Wager
            </button>
          </>
        )}
      </form>

      <div className="rounded-2xl border border-[#255a41] bg-pine-surface/90 px-4 py-3">
        <div className="mb-2 flex items-center justify-between text-[11px] font-extrabold tracking-widest text-sage-muted uppercase">
          <span>{waitingPlayers.length === 0 ? "All Wagers Locked In" : "Still Deciding"}</span>
          <span className="text-gold-light">
            {snapshot.final.wagerSubmittedIds.length} / {snapshot.players.length}
          </span>
        </div>
        {waitingPlayers.length === 0 ? (
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              {transitionCountdown > 0
                ? `All wagers locked — clue in ${transitionCountdown}s…`
                : "Everyone is locked in — waiting for the host to reveal the clue!"}
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {waitingPlayers.map((p) => (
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
