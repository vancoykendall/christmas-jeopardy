import { useState } from "react";
import { Hand, Mic, Sparkles } from "lucide-react";
import { SegmentedControl } from "@/components/ui";
import { isFestiveTheme } from "@/styles/themes";
import { VoicePickCard } from "./VoicePickCard";
import { TouchpadPickCard } from "./TouchpadPickCard";
import type { WarmMicController } from "@/features/ai-host/hooks/useWarmMic";
import type { LocalMicPermState } from "@/features/ai-host/hooks/useMicPermission";
import type { AiHostState, GameSnapshot } from "@/types";

type PickInputMode = "voice" | "touchpad";

const PICK_MODE_STORAGE_KEY = "xmas_jeopardy_pick_mode";

function loadSavedPickMode(): PickInputMode {
  try {
    const raw = localStorage.getItem(PICK_MODE_STORAGE_KEY);
    if (raw === "touchpad" || raw === "voice") return raw;
  } catch {}
  return "voice";
}

interface CardPickStageProps {
  snapshot: GameSnapshot;
  playerId: string;
  currency: string;
  warmMic: WarmMicController;
  micPermState: LocalMicPermState;
  onPermissionChange: (state: LocalMicPermState) => void;
  aiSttModel: string;
  aiState: AiHostState | null;
}

export function CardPickStage({
  snapshot,
  playerId,
  currency,
  warmMic,
  micPermState,
  onPermissionChange,
  aiSttModel,
  aiState,
}: CardPickStageProps) {
  const [mode, setMode] = useState<PickInputMode>(loadSavedPickMode);

  const handleModeChange = (next: PickInputMode) => {
    setMode(next);
    try {
      localStorage.setItem(PICK_MODE_STORAGE_KEY, next);
    } catch {}
  };

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="flex flex-col items-center gap-2">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-control-border-active bg-control-accent-soft px-4 py-1 text-xs font-extrabold tracking-[0.14em] text-control-accent-text uppercase">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Your Turn — Pick a Card</span>
        </div>

        <SegmentedControl<PickInputMode>
          value={mode}
          onChange={handleModeChange}
          fullWidth
          options={[
            {
              value: "voice",
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <Mic className="h-3.5 w-3.5" />
                  <span>Voice</span>
                </span>
              ),
            },
            {
              value: "touchpad",
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <Hand className="h-3.5 w-3.5" />
                  <span>Touchpad</span>
                </span>
              ),
            },
          ]}
        />
      </div>

      {mode === "touchpad" ? (
        <TouchpadPickCard snapshot={snapshot} playerId={playerId} currency={currency} />
      ) : (
        <VoicePickCard
          playerId={playerId}
          warmMic={warmMic}
          micPermState={micPermState}
          onPermissionChange={onPermissionChange}
          sttModel={aiSttModel}
          aiState={aiState}
          isFestive={isFestiveTheme(snapshot.displayTheme)}
        />
      )}
    </div>
  );
}
