import { useCallback } from "react";
import {
  sfxBuzz,
  sfxCorrect,
  sfxDailyDouble,
  sfxOpenClue,
  sfxReveal,
  sfxWrong,
} from "@/utils/sound";
import type { GameSnapshot, StreamEventMeta } from "@/types";

export function useTvSoundEffects() {
  return useCallback((st: GameSnapshot, meta: StreamEventMeta) => {
    if (meta.type === "buzz" && meta.event) {
      sfxBuzz(st.soundEnabled, meta.event.status === "active");
    } else if (meta.type === "open_clue" && meta.event) {
      if (meta.event.isDailyDouble) sfxDailyDouble(st.soundEnabled);
      else sfxOpenClue(st.soundEnabled);
    } else if (meta.type === "judge" && meta.event) {
      if (meta.event.correct) sfxCorrect(st.soundEnabled);
      else sfxWrong(st.soundEnabled);
    } else if (
      meta.type === "reveal" ||
      (meta.type === "view" && meta.event?.finalStep === "answer")
    ) {
      sfxReveal(st.soundEnabled);
    } else if (meta.type === "dd_confirmed") {
      sfxOpenClue(st.soundEnabled);
    }
  }, []);
}
