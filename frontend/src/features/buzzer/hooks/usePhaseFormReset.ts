import { useEffect, useMemo, useState } from "react";
import { formatCurrency } from "@/utils/api";
import type { GameSnapshot } from "@/types";

export function usePhaseFormReset(snapshot: GameSnapshot | null) {
  const [ddWagerInput, setDdWagerInput] = useState("200");
  const [ddLockedMsg, setDdLockedMsg] = useState("");
  const [fjWagerInput, setFjWagerInput] = useState("0");
  const [fjWagerMsg, setFjWagerMsg] = useState("");
  const [fjAnswerInput, setFjAnswerInput] = useState("");
  const [fjAnswerMsg, setFjAnswerMsg] = useState("");
  const [lastPhaseKey, setLastPhaseKey] = useState("");

  const phaseKey = useMemo(() => {
    if (!snapshot) return "";
    if (snapshot.phase === "daily_double_wager") {
      return `dd:${snapshot.dailyDouble?.key}:${snapshot.dailyDouble?.playerId}`;
    }
    if (snapshot.phase === "final_wager") return `fw:${snapshot.final.category}`;
    if (snapshot.phase === "final_clue") return `fc:${snapshot.final.clue}`;
    return snapshot.phase;
  }, [snapshot]);

  useEffect(() => {
    if (!snapshot || phaseKey === lastPhaseKey) return;
    setLastPhaseKey(phaseKey);
    if (snapshot.phase === "daily_double_wager" && snapshot.dailyDouble) {
      const dd = snapshot.dailyDouble;
      const def =
        dd.submitted && dd.wager != null
          ? dd.wager
          : Math.min(Math.max(dd.minWager, 200), dd.maxWager);
      setDdWagerInput(String(def));
      setDdLockedMsg(
        dd.submitted && dd.wager != null ? `Wager locked: ${formatCurrency(dd.wager)}` : "",
      );
    } else if (snapshot.phase === "final_wager") {
      setFjWagerInput("0");
      setFjWagerMsg("");
    } else if (snapshot.phase === "final_clue") {
      setFjAnswerInput("");
      setFjAnswerMsg("");
    }
  }, [phaseKey, lastPhaseKey, snapshot]);

  return {
    ddWagerInput,
    setDdWagerInput,
    ddLockedMsg,
    setDdLockedMsg,
    fjWagerInput,
    setFjWagerInput,
    fjWagerMsg,
    setFjWagerMsg,
    fjAnswerInput,
    setFjAnswerInput,
    fjAnswerMsg,
    setFjAnswerMsg,
  };
}
