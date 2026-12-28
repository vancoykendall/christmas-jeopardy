import { useEffect, useRef, useState } from "react";
import { HelpCircle, Sparkles } from "lucide-react";
import { isFestiveTheme } from "@/styles/themes";

const ICON_CATEGORIES: Record<string, string[]> = {
  Holiday: ["🎅", "🤶", "🦌", "⛄", "🎄", "🎁", "⭐", "🔔", "🍪", "🧦", "❄️", "🕯️"],
  Faces: ["😎", "🤠", "🥳", "🤓", "😈", "👻", "🤖", "👽", "🧙", "🥷", "👑", "🔥"],
  Animals: ["🦊", "🐻‍❄️", "🐧", "🦉", "🐶", "🐱", "🦄", "🦖", "🐙", "🐝", "🐸", "🦁"],
  Food: ["🍕", "🌮", "🍩", "🧁", "☕", "🍷", "🥨", "🧀", "🍫", "🥧", "🍗", "🌶️"],
  Fun: ["🚀", "🎸", "🎮", "⚡", "💎", "🎯", "🏆", "🎲", "🌈", "🪩", "🎩", "🪄"],
};

interface PlayerJoinFormProps {
  initialName: string;
  initialAvatar: string;
  isFestive?: boolean;
  onSubmit: (name: string, avatar: string) => void;
  onOpenGuide: () => void;
}

export function PlayerJoinForm({
  initialName,
  initialAvatar,
  isFestive,
  onSubmit,
  onOpenGuide,
}: PlayerJoinFormProps) {
  const resolvedFestive =
    isFestive ??
    (typeof document !== "undefined"
      ? isFestiveTheme(document.documentElement.dataset.theme)
      : true);

  const [nameDraft, setNameDraft] = useState(initialName);
  const [avatarDraft, setAvatarDraft] = useState(
    initialAvatar || (resolvedFestive ? "🎅" : "🎯"),
  );
  const [iconTab, setIconTab] = useState<string>(resolvedFestive ? "Holiday" : "Fun");
  const [customEmoji, setCustomEmoji] = useState("");
  const avatarTouchedRef = useRef(Boolean(initialAvatar));
  const tabTouchedRef = useRef(false);

  useEffect(() => {
    if (!avatarTouchedRef.current && !initialAvatar) {
      setAvatarDraft(resolvedFestive ? "🎅" : "🎯");
    }
    if (!tabTouchedRef.current) {
      setIconTab(resolvedFestive ? "Holiday" : "Fun");
    }
  }, [resolvedFestive, initialAvatar]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    const chosenAvatar =
      customEmoji.trim() || avatarDraft || (resolvedFestive ? "🎅" : "🎯");
    onSubmit(trimmed, chosenAvatar);
  };

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-6">
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-5 rounded-3xl border border-gold/45 bg-pine-surface/92 p-6 shadow-2xl backdrop-blur"
      >
        <div className="text-center">
          <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-gold/40 bg-board-cat-via/45 px-3 py-1 text-[11px] font-extrabold tracking-widest text-gold-light uppercase">
            <Sparkles className="h-3.5 w-3.5" />
            Player Setup
          </div>
          <h1 className="font-display text-3xl font-bold text-white">
            {resolvedFestive ? "Join Christmas Jeopardy" : "Join Jeopardy!"}
          </h1>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-extrabold tracking-wider text-sage-muted uppercase">
            Your Name
          </label>
          <input
            type="text"
            maxLength={20}
            required
            autoComplete="off"
            placeholder="e.g. Van"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            className="w-full rounded-2xl border-2 border-control-border bg-pine-deep px-4 py-3.5 text-lg font-extrabold text-white outline-none focus:border-gold"
          />
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <label className="text-xs font-extrabold tracking-wider text-sage-muted uppercase">
              Pick Your Icon
            </label>
            <span className="rounded-lg bg-white/10 px-2.5 py-0.5 text-lg">
              {customEmoji.trim() || avatarDraft}
            </span>
          </div>

          <div className="mb-2.5 flex gap-1 overflow-x-auto pb-1">
            {Object.keys(ICON_CATEGORIES).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  tabTouchedRef.current = true;
                  setIconTab(cat);
                }}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold transition cursor-pointer ${
                  iconTab === cat
                    ? "bg-gold text-gold-ink"
                    : "bg-white/8 text-sage hover:bg-white/15"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-6 gap-1.5">
            {ICON_CATEGORIES[iconTab].map((emo) => {
              const selected = !customEmoji.trim() && avatarDraft === emo;
              return (
                <button
                  key={emo}
                  type="button"
                  onClick={() => {
                    avatarTouchedRef.current = true;
                    setAvatarDraft(emo);
                    setCustomEmoji("");
                  }}
                  className={`rounded-xl border py-2 text-2xl transition cursor-pointer ${
                    selected
                      ? "scale-105 border-gold bg-gold/25"
                      : "border-control-border/80 bg-pine-deep/70 hover:border-white/30"
                  }`}
                >
                  {emo}
                </button>
              );
            })}
          </div>

          <input
            type="text"
            maxLength={4}
            placeholder="Or type any emoji from your keyboard…"
            value={customEmoji}
            onChange={(e) => setCustomEmoji(e.target.value)}
            className="mt-2.5 w-full rounded-xl border border-control-border bg-pine-deep/80 px-3 py-2 text-center text-sm font-bold text-white placeholder:text-sage-muted/70 outline-none focus:border-gold"
          />
        </div>

        <button
          type="submit"
          className="action-primary-btn w-full rounded-2xl py-4 text-lg font-black active:scale-[0.98] cursor-pointer"
        >
          Join Game
        </button>
      </form>

      <button
        type="button"
        onClick={onOpenGuide}
        className="mx-auto mt-4 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-pine-surface/80 px-4 py-2 text-xs font-extrabold text-sage shadow-[0_6px_16px_rgba(0,0,0,0.35)] transition hover:border-gold/50 hover:text-gold-light cursor-pointer"
      >
        <HelpCircle className="h-3.5 w-3.5 text-gold" />
        <span>How to Play</span>
      </button>
    </div>
  );
}
