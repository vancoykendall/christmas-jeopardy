import { useEffect, useRef } from "react";
import {
  BookOpen,
  Bot,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  HelpCircle,
  Loader2,
  Menu,
  Mic,
  Palette,
  RotateCcw,
  SkipForward,
  Snowflake,
  Type,
  Volume2,
  VolumeX,
} from "lucide-react";
import { SegmentedControl, StepperControl } from "@/components/ui";
import { VoiceReadinessControl } from "@/features/ai-host/components/VoiceReadinessControl";
import { FONT_LIBRARY } from "@/styles/fonts";
import { DISPLAY_THEMES, isFestiveTheme } from "@/styles/themes";
import { api, formatRoundLabel } from "@/utils/api";
import type { GameData, GameSnapshot } from "@/types";

export interface NextPhaseInfo {
  label: string;
  description: string;
  toastMsg: string;
}

export function getNextPhaseInfo(
  view: string,
  game: GameData,
  activeRoundIdx: number,
): NextPhaseInfo | null {
  const round = game.rounds[activeRoundIdx] || game.rounds[0];
  if (view === "round") {
    const currentLabel = formatRoundLabel(round, activeRoundIdx);
    if (activeRoundIdx + 1 < game.rounds.length) {
      const nextLabel = formatRoundLabel(game.rounds[activeRoundIdx + 1], activeRoundIdx + 1);
      return {
        label: nextLabel,
        description: `Skip the rest of ${currentLabel} and advance to ${nextLabel}? Any unplayed clues will be skipped and the lowest-scoring player will pick first.`,
        toastMsg: `Started ${nextLabel}`,
      };
    }
    if (game.finalJeopardy) {
      return {
        label: "Final Jeopardy",
        description: `Skip the rest of ${currentLabel} and advance to Final Jeopardy? Players will be asked to enter their wagers.`,
        toastMsg: "Started Final Jeopardy",
      };
    }
    return {
      label: "Final Results",
      description: `Skip the rest of ${currentLabel} and show Final Results?`,
      toastMsg: "Showed Final Results",
    };
  }
  if (view === "final") {
    return {
      label: "Final Results",
      description: "Skip the rest of Final Jeopardy and show Final Results?",
      toastMsg: "Showed Final Results",
    };
  }
  return null;
}

interface HostSettingsMenuProps {
  snapshot: GameSnapshot;
  isGameActive: boolean;
  open: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  nextPhaseInfo: NextPhaseInfo | null;
  onPrepareVoice: (deckId: string) => void;
  onToggleAiHost: () => void;
  onOpenLibrary: () => void;
  onOpenGuide: () => void;
  onOpenSkipConfirm: () => void;
  onOpenEndGameConfirm: () => void;
}

export function HostSettingsMenu({
  snapshot,
  isGameActive,
  open,
  onToggleOpen,
  onClose,
  nextPhaseInfo,
  onPrepareVoice,
  onToggleAiHost,
  onOpenLibrary,
  onOpenGuide,
  onOpenSkipConfirm,
  onOpenEndGameConfirm,
}: HostSettingsMenuProps) {
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open, onClose]);

  const questionMode = snapshot.questionMode ?? "standard";
  const wordRevealMs = snapshot.wordRevealMs ?? 220;
  const aiHostEnabled = Boolean(snapshot.aiHostEnabled);
  const activeDeckVoice = snapshot.activeDeckVoice ?? null;
  const localStt = snapshot.localSttStatus ?? {
    available: false,
    ready: false,
    downloading: false,
    error: null,
  };
  const rawAiSttModel =
    snapshot.aiSttModel && snapshot.aiSttModel !== "browser:web-speech"
      ? snapshot.aiSttModel
      : "google:gemini-3.5-flash-lite";
  const aiSttModel =
    rawAiSttModel === "local:mlx-whisper" && !localStt.ready
      ? "google:gemini-3.5-flash-lite"
      : rawAiSttModel;
  const aiCardPickModel = snapshot.aiCardPickModel ?? "google-decisions:gemini-decision-2";
  const aiJudgeModel =
    snapshot.aiJudgeModel === "google-decisions:gemini-decision-2" ||
    snapshot.aiJudgeModel === "google:gemini-3.5-flash-lite"
      ? snapshot.aiJudgeModel
      : "google-decisions:gemini-decision-2";
  const aiAnswerWindowSeconds = snapshot.aiAnswerWindowSeconds ?? 5;
  const aiGeminiKeyConfigured = Boolean(snapshot.aiGeminiKeyConfigured);
  const buzzDelaySeconds = snapshot.buzzDelaySeconds ?? 0;
  const showBuzzCountdown = snapshot.showBuzzCountdown ?? true;

  return (
    <div ref={menuContainerRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={onToggleOpen}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold shadow-[0_2px_6px_rgba(0,0,0,0.28)] transition cursor-pointer ${
          open
            ? "border-gold bg-gold text-gold-ink"
            : "border-white/10 bg-pine-control text-cream hover:bg-pine"
        }`}
      >
        <Menu className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Menu</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute top-full right-0 z-50 mt-2 max-h-[calc(100vh-70px)] w-80 overflow-y-auto rounded-2xl border border-gold/35 bg-pine-surface p-2 shadow-elevated"
        >
          {/* Display & Audio */}
          <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-black tracking-[0.14em] text-sage-muted uppercase">
            Display &amp; Audio
          </div>
          <div className="flex flex-col gap-0.5">
            {isFestiveTheme(snapshot.displayTheme) && (
              <button
                type="button"
                role="menuitem"
                aria-pressed={snapshot.snowEnabled}
                onClick={() =>
                  api.POST("/api/host/settings", {
                    body: { snowEnabled: !snapshot.snowEnabled },
                  })
                }
                className="flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-extrabold text-sage-bright transition hover:bg-white/10 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Snowflake className="h-3.5 w-3.5 text-sky-300" />
                  Snow
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                    snapshot.snowEnabled
                      ? "bg-sky-500/25 text-sky-200"
                      : "bg-white/10 text-sage-muted"
                  }`}
                >
                  {snapshot.snowEnabled ? "ON" : "OFF"}
                </span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              aria-pressed={snapshot.soundEnabled}
              onClick={() =>
                api.POST("/api/host/settings", {
                  body: { soundEnabled: !snapshot.soundEnabled },
                })
              }
              className="flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-extrabold text-sage-bright transition hover:bg-white/10 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                {snapshot.soundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 text-gold" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 text-sage-muted" />
                )}
                Sound
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                  snapshot.soundEnabled
                    ? "bg-gold/20 text-gold-light"
                    : "bg-white/10 text-sage-muted"
                }`}
              >
                {snapshot.soundEnabled ? "ON" : "OFF"}
              </span>
            </button>

            <div className="mt-1 rounded-xl bg-white/[0.04] px-2.5 py-2">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-extrabold text-sage-bright">
                  <Palette className="h-3.5 w-3.5 text-gold" />
                  Theme
                </span>
                <span className="text-[10px] font-bold text-sage-muted">
                  Live across TV &amp; phones
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {DISPLAY_THEMES.map((theme) => {
                  const active = (snapshot.displayTheme ?? "christmas") === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        api.POST("/api/host/settings", {
                          body: { displayTheme: theme.id },
                        })
                      }
                      className={`flex items-center justify-between gap-2.5 rounded-xl border px-2.5 py-2 text-left transition cursor-pointer ${
                        active
                          ? "border-gold bg-gold/18 text-white shadow-[0_2px_8px_rgba(0,0,0,0.3)]"
                          : "border-white/10 bg-black/25 text-sage-bright hover:border-white/25 hover:bg-white/8"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs leading-tight font-extrabold text-white">
                          {theme.label}
                        </div>
                        <div className="text-[10px] font-semibold text-sage-muted">
                          {theme.subtitle}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1" aria-hidden="true">
                        {theme.swatches.map((hex, i) => (
                          <span
                            key={i}
                            className="h-4 w-4 rounded-full border border-white/25 shadow-[0_1px_3px_rgba(0,0,0,0.45)]"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-1 rounded-xl bg-white/[0.04] px-2.5 py-2">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-extrabold text-sage-bright">
                  <Type className="h-3.5 w-3.5 text-gold" />
                  Display Font
                </span>
                <span className="text-[10px] font-bold text-sage-muted">
                  Live across TV &amp; phones
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {FONT_LIBRARY.map((font) => {
                  const active = (snapshot.displayFont ?? "festive") === font.id;
                  return (
                    <button
                      key={font.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        api.POST("/api/host/settings", {
                          body: { displayFont: font.id },
                        })
                      }
                      className={`flex flex-col items-start rounded-xl border px-2.5 py-1.5 text-left transition cursor-pointer ${
                        active
                          ? "border-gold bg-gold/18 text-white shadow-[0_2px_8px_rgba(0,0,0,0.3)]"
                          : "border-white/10 bg-black/25 text-sage-bright hover:border-white/25 hover:bg-white/8"
                      }`}
                    >
                      <div className="flex w-full items-baseline justify-between gap-1">
                        <span
                          className="text-sm leading-tight font-bold text-white"
                          style={{ fontFamily: font.displayFamily }}
                        >
                          {font.name}
                        </span>
                        <span
                          className={`text-xs font-bold ${
                            active ? "text-gold-light" : "text-gold/75"
                          }`}
                          style={{ fontFamily: font.displayFamily }}
                        >
                          {font.sample}
                        </span>
                      </div>
                      <span className="text-[10px] font-semibold text-sage-muted">
                        {font.tagline}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-1 rounded-xl bg-white/[0.04] px-2.5 py-2">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-extrabold text-sage-bright">
                  <BookOpen className="h-3.5 w-3.5 text-gold" />
                  Question Mode
                </span>
              </div>

              <SegmentedControl
                value={questionMode}
                onChange={(mode) =>
                  api.POST("/api/host/settings", { body: { questionMode: mode } })
                }
                size="xs"
                fullWidth
                options={[
                  { value: "standard", label: "Standard" },
                  { value: "word_by_word", label: "Word-by-Word" },
                ]}
              />

              {questionMode === "standard" ? (
                <>
                  <StepperControl
                    className="mt-2.5"
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-amber-300" />
                        Buzz Delay
                      </span>
                    }
                    valueDisplay={buzzDelaySeconds === 0 ? "Instant" : `${buzzDelaySeconds}s`}
                    canDecrement={buzzDelaySeconds > 0}
                    canIncrement={buzzDelaySeconds < 30}
                    onDecrement={() =>
                      api.POST("/api/host/settings", {
                        body: { buzzDelaySeconds: Math.max(0, buzzDelaySeconds - 1) },
                      })
                    }
                    onIncrement={() =>
                      api.POST("/api/host/settings", {
                        body: { buzzDelaySeconds: Math.min(30, buzzDelaySeconds + 1) },
                      })
                    }
                  />
                  <div className="mt-2 grid grid-cols-4 gap-1">
                    {[0, 3, 5, 8].map((sec) => {
                      const active = buzzDelaySeconds === sec;
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() =>
                            api.POST("/api/host/settings", { body: { buzzDelaySeconds: sec } })
                          }
                          className={`rounded-md py-1 text-[10px] font-black transition cursor-pointer ${
                            active
                              ? "bg-gold/25 text-gold-light ring-1 ring-gold/60"
                              : "bg-white/5 text-sage-muted hover:bg-white/10 hover:text-white"
                          }`}
                        >
                          {sec}s
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={showBuzzCountdown}
                    onClick={() =>
                      api.POST("/api/host/settings", {
                        body: { showBuzzCountdown: !showBuzzCountdown },
                      })
                    }
                    className="mt-2 flex w-full items-center justify-between rounded-lg border border-white/8 bg-black/20 px-2 py-1.5 text-[11px] font-extrabold text-sage transition hover:bg-white/10 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {showBuzzCountdown ? (
                        <Eye className="h-3.5 w-3.5 text-gold" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5 text-sage-muted" />
                      )}
                      Show Countdown
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                        showBuzzCountdown
                          ? "bg-gold/20 text-gold-light"
                          : "bg-white/10 text-sage-muted"
                      }`}
                    >
                      {showBuzzCountdown ? "SHOWN" : "HIDDEN"}
                    </span>
                  </button>
                </>
              ) : (
                <>
                  <StepperControl
                    className="mt-2.5"
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-amber-300" />
                        Word Pace
                      </span>
                    }
                    valueDisplay={`${wordRevealMs}ms`}
                    canDecrement={wordRevealMs > 100}
                    canIncrement={wordRevealMs < 600}
                    onDecrement={() =>
                      api.POST("/api/host/settings", {
                        body: { wordRevealMs: Math.max(100, wordRevealMs - 25) },
                      })
                    }
                    onIncrement={() =>
                      api.POST("/api/host/settings", {
                        body: { wordRevealMs: Math.min(600, wordRevealMs + 25) },
                      })
                    }
                  />
                  <div className="mt-2 grid grid-cols-2 gap-1">
                    {(
                      [
                        { label: "Fast", ms: 150 },
                        { label: "Normal", ms: 220 },
                        { label: "Relaxed", ms: 300 },
                        { label: "Slow", ms: 400 },
                      ] as const
                    ).map((preset) => {
                      const active = wordRevealMs === preset.ms;
                      return (
                        <button
                          key={preset.ms}
                          type="button"
                          onClick={() =>
                            api.POST("/api/host/settings", {
                              body: { wordRevealMs: preset.ms },
                            })
                          }
                          className={`rounded-md py-1 text-[10px] font-black tabular-nums transition cursor-pointer ${
                            active
                              ? "bg-gold/25 text-gold-light ring-1 ring-gold/60"
                              : "bg-white/5 text-sage-muted hover:bg-white/10 hover:text-white"
                          }`}
                        >
                          {preset.label} {preset.ms}ms
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-[10px] leading-snug font-semibold text-sage-muted">
                    Reveals one word at a time; buzzers open on the last word.
                  </p>
                </>
              )}
            </div>
          </div>

          {/* AI Host Mode */}
          <div className="my-2 border-t border-white/10" />
          <div className="flex items-center justify-between gap-2 px-2.5 pb-1">
            <span className="text-[10px] font-black tracking-[0.14em] text-sage-muted uppercase">
              AI Host Mode
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                aiGeminiKeyConfigured
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-amber-500/20 text-amber-200"
              }`}
            >
              {aiGeminiKeyConfigured ? "Gemini API ✓" : "Needs GEMINI_API_KEY"}
            </span>
          </div>
          <div className="rounded-xl bg-white/[0.04] px-2.5 py-2">
            <VoiceReadinessControl
              status={activeDeckVoice}
              deckId={snapshot.gameId}
              variant="compact"
              isGameActive={isGameActive}
              onPrepare={onPrepareVoice}
            />

            <button
              type="button"
              role="menuitem"
              aria-pressed={aiHostEnabled}
              disabled={!aiHostEnabled && !activeDeckVoice?.ready}
              onClick={onToggleAiHost}
              className="flex w-full items-center justify-between rounded-lg px-0.5 py-1 text-xs font-extrabold text-sage-bright transition hover:text-white disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Bot className="h-3.5 w-3.5 text-gold" />
                AI Host Mode
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                  aiHostEnabled ? "bg-gold/25 text-gold-light" : "bg-white/10 text-sage-muted"
                }`}
              >
                {aiHostEnabled ? "ON" : "OFF"}
              </span>
            </button>
            {!activeDeckVoice?.ready && (
              <p className="mt-1 px-0.5 text-[10px] leading-snug font-semibold text-sage-muted">
                {isGameActive
                  ? "End game to prepare voice assets for this deck."
                  : "Prepare voice assets for this deck first."}
              </p>
            )}

            {aiHostEnabled && (
              <div className="mt-2.5 flex flex-col gap-2.5 border-t border-white/10 pt-2.5">
                <StepperControl
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <Mic className="h-3.5 w-3.5 text-amber-300" />
                      Answer Window
                    </span>
                  }
                  valueDisplay={`${aiAnswerWindowSeconds}s`}
                  canDecrement={aiAnswerWindowSeconds > 3}
                  canIncrement={aiAnswerWindowSeconds < 15}
                  onDecrement={() =>
                    api.POST("/api/host/settings", {
                      body: { aiAnswerWindowSeconds: Math.max(3, aiAnswerWindowSeconds - 1) },
                    })
                  }
                  onIncrement={() =>
                    api.POST("/api/host/settings", {
                      body: { aiAnswerWindowSeconds: Math.min(15, aiAnswerWindowSeconds + 1) },
                    })
                  }
                />

                <div className="flex flex-col gap-1.5">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] font-extrabold tracking-wide text-sage-muted uppercase">
                      STT Model
                    </span>
                    <select
                      value={aiSttModel}
                      onChange={(e) =>
                        api.POST("/api/host/settings", { body: { aiSttModel: e.target.value } })
                      }
                      className="rounded-lg border border-white/15 bg-pine-deep px-2.5 py-1.5 text-[11px] font-bold text-cream outline-none focus:border-gold"
                    >
                      <option value="local:mlx-whisper" disabled={!localStt.ready}>
                        {localStt.ready
                          ? "Local MLX Whisper (On-Device · ~0.2s · Ready)"
                          : localStt.downloading
                            ? "Local MLX Whisper (Downloading…)"
                            : localStt.available
                              ? "Local MLX Whisper (Needs Setup)"
                              : "Local MLX Whisper (Not Installed)"}
                      </option>
                      <option value="google:gemini-3.5-flash-lite">
                        gemini-3.5-flash-lite (Fastest)
                      </option>
                      <option value="google:gemini-3.5-flash">
                        gemini-3.5-flash (Balanced)
                      </option>
                    </select>
                  </label>

                  {localStt.available && !localStt.ready && (
                    <div className="flex flex-col gap-1.5 rounded-lg border border-white/10 bg-pine-deep/75 px-2.5 py-2">
                      {localStt.downloading ? (
                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-gold-light">
                          <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                          <span>Downloading &amp; warming up Whisper…</span>
                        </div>
                      ) : (
                        <>
                          <p className="text-[10px] leading-snug font-semibold text-sage-muted">
                            On-device Whisper (~140 MB) needs a one-time download before use.
                          </p>
                          {localStt.error && (
                            <p className="text-[10px] leading-snug font-semibold text-amber-300">
                              {localStt.error}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              api.POST("/api/host/ai/prepare-whisper", {
                                body: { autoSelect: true },
                              })
                            }
                            className="inline-flex w-fit items-center gap-1 rounded-md bg-gold px-2.5 py-1 text-[10px] font-black text-gold-ink transition hover:bg-gold-hover cursor-pointer"
                          >
                            <Download className="h-3 w-3" />
                            {localStt.error ? "Retry Download" : "Download & Enable"}
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {localStt.ready && aiSttModel === "local:mlx-whisper" && (
                    <div className="flex items-center gap-1.5 px-0.5 text-[10px] font-bold text-emerald-300">
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                      <span>On-device Whisper ready (~0.2s, zero cloud STT latency)</span>
                    </div>
                  )}
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-extrabold tracking-wide text-sage-muted uppercase">
                    Card Selector Model
                  </span>
                  <select
                    value={aiCardPickModel}
                    onChange={(e) =>
                      api.POST("/api/host/settings", {
                        body: { aiCardPickModel: e.target.value },
                      })
                    }
                    className="rounded-lg border border-white/15 bg-pine-deep px-2.5 py-1.5 text-[11px] font-bold text-cream outline-none focus:border-gold"
                  >
                    <option value="google-decisions:gemini-decision-2">
                      gemini-decision-2 (~0.4s)
                    </option>
                    <option value="google-decisions:gemini-decision-1">
                      gemini-decision-1
                    </option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-extrabold tracking-wide text-sage-muted uppercase">
                    Judge Model
                  </span>
                  <select
                    value={aiJudgeModel}
                    onChange={(e) =>
                      api.POST("/api/host/settings", { body: { aiJudgeModel: e.target.value } })
                    }
                    className="rounded-lg border border-white/15 bg-pine-deep px-2.5 py-1.5 text-[11px] font-bold text-cream outline-none focus:border-gold"
                  >
                    <option value="google-decisions:gemini-decision-2">
                      gemini-decision-2 (Default · ~0.4s · fallback: 3.5-flash-lite)
                    </option>
                    <option value="google:gemini-3.5-flash-lite">
                      gemini-3.5-flash-lite (~2.2s · fallback: decision-2)
                    </option>
                  </select>
                </label>
              </div>
            )}
          </div>

          {/* Game */}
          <div className="my-2 border-t border-white/10" />
          <div className="px-2.5 pb-1 text-[10px] font-black tracking-[0.14em] text-sage-muted uppercase">
            Game
          </div>
          <div className="flex flex-col gap-0.5">
            {!isGameActive && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onOpenLibrary();
                }}
                className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-extrabold text-gold-light transition hover:bg-white/10 cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Choose Game Deck…
              </button>
            )}
            <a
              role="menuitem"
              href="/"
              target="_blank"
              rel="noreferrer"
              onClick={onClose}
              className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-extrabold text-sage-bright transition hover:bg-white/10"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open TV Display
            </a>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onOpenGuide();
              }}
              className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-extrabold text-sage-bright transition hover:bg-white/10 cursor-pointer"
            >
              <HelpCircle className="h-3.5 w-3.5 text-gold" />
              Host Guide
            </button>
            {nextPhaseInfo && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onOpenSkipConfirm();
                }}
                className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-extrabold text-gold-light transition hover:bg-white/10 cursor-pointer"
              >
                <SkipForward className="h-3.5 w-3.5 text-gold" />
                Skip to {nextPhaseInfo.label}…
              </button>
            )}
          </div>

          {/* Danger Zone */}
          {isGameActive && (
            <>
              <div className="my-2 border-t border-white/10" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onOpenEndGameConfirm();
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-extrabold text-rose-300 transition hover:bg-crimson/50 hover:text-white cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                End Game
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
