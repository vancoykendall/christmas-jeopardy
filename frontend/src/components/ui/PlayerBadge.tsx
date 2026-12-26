import { Crown, Target } from "lucide-react";
import { formatCurrency } from "@/utils/api";

export interface ScoreValueProps {
  amount: number;
  currency?: string;
  className?: string;
  positiveClassName?: string;
  negativeClassName?: string;
}

export function ScoreValue({
  amount,
  currency = "$",
  className = "",
  positiveClassName = "text-gold-light",
  negativeClassName = "text-rose-300",
}: ScoreValueProps) {
  const n = Math.round(Number(amount) || 0);
  return (
    <span
      className={`tabular-nums font-extrabold ${
        n < 0 ? negativeClassName : positiveClassName
      } ${className}`}
    >
      {formatCurrency(n, currency)}
    </span>
  );
}

export interface PlayerBadgeProps {
  name: string;
  avatar?: string;
  online?: boolean;
  showOfflineTag?: boolean;
  isLeader?: boolean;
  isChooser?: boolean;
  score?: number;
  currency?: string;
  compact?: boolean;
  className?: string;
}

export function PlayerBadge({
  name,
  avatar = "🎄",
  online = true,
  showOfflineTag = false,
  isLeader = false,
  isChooser = false,
  score,
  currency = "$",
  compact = false,
  className = "",
}: PlayerBadgeProps) {
  return (
    <span className={`inline-flex items-center gap-1.5 min-w-0 ${className}`}>
      <span className="relative shrink-0">
        <span className={compact ? "text-base" : "text-lg"}>{avatar}</span>
        <span
          className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-pine-deep ${
            online ? "bg-emerald-400" : "bg-slate-500"
          }`}
          title={online ? "Online" : "Offline"}
        />
      </span>
      <span className="font-bold text-white truncate">{name}</span>
      {isLeader && <Crown className="w-3.5 h-3.5 text-gold-light shrink-0" />}
      {isChooser && <Target className="w-3.5 h-3.5 text-emerald-300 shrink-0" />}
      {showOfflineTag && !online && (
        <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-slate-600/50 shrink-0">
          Offline
        </span>
      )}
      {typeof score === "number" && (
        <ScoreValue amount={score} currency={currency} className="ml-auto pl-2 shrink-0" />
      )}
    </span>
  );
}
