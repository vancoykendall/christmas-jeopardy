import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Bot,
  Cpu,
  HelpCircle,
  History,
  Keyboard,
  LayoutGrid,
  Palette,
  Shield,
  Sparkles,
  Trophy,
  Users,
} from "lucide-react";
import { Modal } from "@/components/ui";
import { isFestiveTheme } from "@/styles/themes";

interface HostGuideModalProps {
  open: boolean;
  onClose: () => void;
  isFestive?: boolean;
}

const SECTIONS = [
  { id: "setup", label: "Setup" },
  { id: "ai-host", label: "AI Host" },
  { id: "ai-models", label: "AI Models" },
  { id: "themes", label: "Themes & QR" },
  { id: "board", label: "Board & Menu" },
  { id: "judging", label: "Judging Clues" },
  { id: "dd", label: "Daily Doubles" },
  { id: "history", label: "Undo & History" },
  { id: "key", label: "Answer Key" },
  { id: "final", label: "Final Jeopardy" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function SectionHeading({
  number,
  title,
  icon,
}: {
  number: number;
  title: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gold font-display text-sm font-bold text-gold-ink">
        {number}
      </span>
      <h3 className="inline-flex items-center gap-2 font-display text-lg font-bold text-white sm:text-xl">
        <span className="text-gold">{icon}</span>
        <span>{title}</span>
      </h3>
    </div>
  );
}

function Shot({
  src,
  alt,
  caption,
  maxWidthClass = "w-full",
}: {
  src: string;
  alt: string;
  caption: string;
  maxWidthClass?: string;
}) {
  return (
    <figure className={`mx-auto ${maxWidthClass}`}>
      <div className="overflow-hidden rounded-xl border border-white/15 bg-stage-well shadow-[0_12px_28px_rgba(0,0,0,0.5)]">
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="block h-auto w-full object-cover"
        />
      </div>
      <figcaption className="mt-2 text-center text-[11px] font-semibold text-sage-muted">
        {caption}
      </figcaption>
    </figure>
  );
}

export function HostGuideModal({ open, onClose, isFestive }: HostGuideModalProps) {
  const resolvedFestive =
    isFestive ??
    (typeof document !== "undefined"
      ? isFestiveTheme(document.documentElement.dataset.theme)
      : true);
  const [activeSection, setActiveSection] = useState<SectionId>("setup");
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Record<SectionId, HTMLElement | null>>({
    setup: null,
    "ai-host": null,
    "ai-models": null,
    themes: null,
    board: null,
    judging: null,
    dd: null,
    history: null,
    key: null,
    final: null,
  });

  useEffect(() => {
    if (open) setActiveSection("setup");
  }, [open]);

  const jumpTo = (id: SectionId) => {
    setActiveSection(id);
    const el = sectionRefs.current[id];
    const container = scrollContainerRef.current;
    if (el && container) {
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      container.scrollTo({
        top: Math.max(0, container.scrollTop + (eRect.top - cRect.top) - 16),
        behavior: "smooth",
      });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-4xl"
      zIndexClass="no-print z-50"
      panelClassName="rounded-2xl border-gold/45 bg-pine-surface text-cream"
      headerClassName="bg-pine-deep border-white/10 py-3.5"
      bodyClassName="flex flex-col min-h-0 overflow-hidden"
      title={
        <span className="inline-flex items-center gap-2">
          <HelpCircle className="h-5 w-5 shrink-0 text-gold" />
          <span>Host Guide</span>
        </span>
      }
      subtitle={
        resolvedFestive
          ? "Step-by-step walkthrough for running Christmas Jeopardy from the Host Desk"
          : "Step-by-step walkthrough for running Jeopardy! from the Host Desk"
      }
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-sage-muted">
            Press{" "}
            <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-gold-light">
              Esc
            </kbd>{" "}
            anytime to close
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-gold px-5 py-2 text-xs font-black text-gold-ink shadow-[0_3px_10px_rgba(0,0,0,0.35)] transition hover:bg-gold-hover cursor-pointer"
          >
            Done
          </button>
        </div>
      }
    >
      {/* Sticky Section Jump Pills */}
      <nav
        aria-label="Host Guide sections"
        className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-white/10 bg-pine-deep/85 px-4 py-2.5 sm:px-5"
      >
        {SECTIONS.map((sec) => {
          const isActive = activeSection === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => jumpTo(sec.id)}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold transition cursor-pointer ${
                isActive
                  ? "bg-gold text-gold-ink"
                  : "border border-white/10 bg-white/5 text-sage hover:bg-white/12 hover:text-white"
              }`}
            >
              {sec.label}
            </button>
          );
        })}
      </nav>

      {/* Scrollable Content */}
      <div
        ref={scrollContainerRef}
        className="min-h-0 flex-1 space-y-8 overflow-y-auto px-5 py-6 sm:px-7"
      >
        <div className="flex items-start gap-3 rounded-xl border border-gold/40 bg-pine-deep px-4 py-3 text-xs leading-relaxed font-semibold text-sage-bright">
          <Shield className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
          <p>
            <strong className="text-gold-light">Keep /host private!</strong> The TV Board (
            <code className="text-gold-light">/</code>) and Phone Buzzers (
            <code className="text-gold-light">/buzzer</code>) never receive answers or Daily
            Double locations — only your Host Desk (and Answer Key drawer) can access them. In{" "}
            <strong className="text-white">AI Host Mode</strong>, unrevealed answers stay hidden
            on the Host Desk too so you can play along.
          </p>
        </div>

        {/* 1. Setup */}
        <section
          ref={(el) => {
            sectionRefs.current.setup = el;
          }}
          className="scroll-mt-4 space-y-4"
        >
          <SectionHeading
            number={1}
            title="Setup & Getting Players Connected"
            icon={<Users className="h-4 w-4" />}
          />
          <p className="text-sm leading-relaxed font-semibold text-sage-bright">
            Open the <strong className="text-white">TV Board</strong> on your living-room TV so
            players can scan the {resolvedFestive ? "Christmas " : ""}QR code on their phones. To
            open the Host Desk on a
            phone or tablet without typing the IP address, click the subtle{" "}
            <strong className="text-gold-light">Host Link</strong> button on the Setup screen and
            scan its QR code (or click <strong className="text-white">Copy Link</strong>). Both
            QR codes are generated dynamically from your current Wi-Fi IP.
          </p>
          <ul className="space-y-1.5 text-sm leading-relaxed font-semibold text-sage-bright">
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Deck Picker:</strong> Click{" "}
                <code className="rounded bg-pine-deep px-1.5 py-0.5 text-xs text-gold-light">
                  Deck: …
                </code>{" "}
                to select a saved SQLite deck or drag-and-drop a new{" "}
                <code className="text-gold-light">.json</code> deck (older schemas migrate
                automatically).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Connected Players:</strong> Players appear
                automatically as they join. Add phone-free players from the bottom strip or
                remove anyone with <code className="text-gold-light">×</code>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Start Game:</strong> Click{" "}
                <strong className="text-gold-light">Start Game</strong> once everyone is in.
              </span>
            </li>
          </ul>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Shot
              src="/guide/host_setup.png"
              alt="Host Game Setup screen with connected players and deck picker"
              caption="Host Game Setup screen"
              maxWidthClass="w-full max-w-sm"
            />
            <Shot
              src="/guide/host_qr_modal.png"
              alt="Host Desk Access QR code modal with Copy Link button"
              caption="Host Desk Access QR modal"
              maxWidthClass="w-full max-w-sm"
            />
          </div>
        </section>

        <hr className="border-white/10" />

        {/* 2. AI Host Mode & Voice Prep */}
        <section
          ref={(el) => {
            sectionRefs.current["ai-host"] = el;
          }}
          className="scroll-mt-4 space-y-3"
        >
          <SectionHeading
            number={2}
            title="AI Host Mode & Voice Prep"
            icon={<Bot className="h-4 w-4" />}
          />
          <p className="text-sm leading-relaxed font-semibold text-sage-bright">
            Let the AI read clues, manage buzzers, and judge spoken answers automatically while
            you join the game or keep an eye on overrides.
          </p>
          <ul className="space-y-2 text-sm leading-relaxed font-semibold text-sage-bright">
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Optional Deck Voice Audio:</strong> Preparing
                a deck&apos;s voice audio and word timings is optional and separate from AI
                Host Mode — bake it in <strong className="text-white">Deck Voice</strong>{" "}
                settings anytime so every clue streams smoothly from disk with Edge TTS.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Automatic Clue Flow &amp; Timers:</strong> Clues
                read aloud with a <strong className="text-white">word-by-word reveal</strong>,
                arming phone buzzers just before narration finishes. A{" "}
                <strong className="text-white">15s no-buzz countdown</strong> (with a{" "}
                <code className="text-gold-light">10s → 0s</code> corner clock) auto-reveals
                if no one buzzes, and clues also auto-reveal when all players miss.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Spoiler-Free Host Escape Hatch:</strong>{" "}
                Answers stay hidden on the Host Desk during AI Host Mode so you can play along
                without spoilers. Use the Host Desk anytime as an escape hatch for undo, score
                overrides, or advancing stuck turns. The Answer Key drawer also includes a{" "}
                <strong className="text-gold-light">Played Only / All Answers</strong> toggle.
              </span>
            </li>
          </ul>
        </section>

        <hr className="border-white/10" />

        {/* 3. AI Models (STT & Judge) */}
        <section
          ref={(el) => {
            sectionRefs.current["ai-models"] = el;
          }}
          className="scroll-mt-4 space-y-3"
        >
          <SectionHeading
            number={3}
            title="AI Models (STT & Judge)"
            icon={<Cpu className="h-4 w-4" />}
          />
          <p className="text-sm leading-relaxed font-semibold text-sage-bright">
            Choose your speech-to-text, card-picking, and answer-judging models in{" "}
            <strong className="text-white">Menu</strong>:
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-gold/30 bg-pine-deep p-3.5 text-xs leading-relaxed font-semibold text-sage-bright">
              <div className="mb-1.5 text-[11px] font-black tracking-[0.12em] text-gold uppercase">
                Speech-to-Text (STT)
              </div>
              <ul className="space-y-1.5">
                <li>
                  <strong className="text-white">Local MLX Whisper:</strong> On-device Apple
                  Silicon (~0.2s, zero cloud STT latency). Gated behind a 1-click{" "}
                  <strong className="text-gold-light">Download &amp; Enable (~140 MB)</strong>{" "}
                  setup in Host Settings.
                </li>
                <li>
                  <strong className="text-white">Cloud Gemini:</strong> Choose{" "}
                  <code className="text-gold-light">gemini-3.5-flash-lite</code> (fastest) or{" "}
                  <code className="text-gold-light">gemini-3.5-flash</code> (balanced).
                </li>
                <li>
                  All STT options use <strong className="text-white">category-context prompting</strong>{" "}
                  and single-shot full-clip transcription for accuracy.
                </li>
              </ul>
            </div>
            <div className="rounded-xl border border-gold/30 bg-pine-deep p-3.5 text-xs leading-relaxed font-semibold text-sage-bright">
              <div className="mb-1.5 text-[11px] font-black tracking-[0.12em] text-gold uppercase">
                Card Picker &amp; Judge
              </div>
              <ul className="space-y-1.5">
                <li>
                  <strong className="text-white">Card Selector:</strong> Defaults to{" "}
                  <code className="text-gold-light">gemini-decision-2</code> (~0.4s) to map
                  spoken picks onto the open board.
                </li>
                <li>
                  <strong className="text-white">Judge:</strong> Pick{" "}
                  <code className="text-gold-light">gemini-decision-2</code> (~0.4s default) or{" "}
                  <code className="text-gold-light">gemini-3.5-flash-lite</code> (~2.2s).
                </li>
                <li>
                  Includes <strong className="text-white">automatic mutual fallback</strong>{" "}
                  between the two Judge models plus JSON retries if a response is malformed.
                </li>
              </ul>
            </div>
          </div>
        </section>

        <hr className="border-white/10" />

        {/* 4. Themes, Display Fonts & Rejoin QR */}
        <section
          ref={(el) => {
            sectionRefs.current.themes = el;
          }}
          className="scroll-mt-4 space-y-3"
        >
          <SectionHeading
            number={4}
            title="Themes, Display Fonts & Rejoin QR"
            icon={<Palette className="h-4 w-4" />}
          />
          <ul className="space-y-2 text-sm leading-relaxed font-semibold text-sage-bright">
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Live Theme Switcher:</strong> Toggle between{" "}
                <strong className="text-white">Christmas</strong> (pine, crimson &amp; gold)
                and <strong className="text-white">Traditional Jeopardy!</strong> (studio royal
                cobalt &amp; amber-gold) — updates live across TV, Host Desk, and Phones.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">6 Display Font Pairings:</strong> Choose{" "}
                <em className="text-gold-light">
                  Festive, Classic, Broadcast, Modern, Storybook,
                </em>{" "}
                or <em className="text-gold-light">Arcade</em> in Menu; typography syncs across
                all connected screens.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Collapsible Rejoin QR:</strong> A compact{" "}
                <strong className="text-gold-light">Show Rejoin QR</strong> toggle sits in the
                bottom-right corner of the TV Display Board (hidden by default) so players who
                close their tab can scan back in mid-game.
              </span>
            </li>
          </ul>
        </section>

        <hr className="border-white/10" />

        {/* 5. Board & Menu */}
        <section
          ref={(el) => {
            sectionRefs.current.board = el;
          }}
          className="scroll-mt-4 space-y-4"
        >
          <SectionHeading
            number={5}
            title="Board & Menu Controls"
            icon={<LayoutGrid className="h-4 w-4" />}
          />
          <ul className="space-y-2 text-sm leading-relaxed font-semibold text-sage-bright">
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Spoiler-Free Board Tiles:</strong> Mirrors the
                TV layout with <strong className="text-white">answers and Daily Double markers hidden</strong>{" "}
                so players glancing over your shoulder see nothing spoiled.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Top Phase Stepper:</strong> Read-only progress
                indicator (<code className="text-gold-light">Setup → Jeopardy → Double Jeopardy → Final Jeopardy → Results</code>).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Menu Dropdown:</strong> Houses{" "}
                <strong className="text-white">Snow</strong>,{" "}
                <strong className="text-white">Sound</strong>,{" "}
                <strong className="text-white">Reveal &amp; Buzz Timing</strong> (adjust
                word-by-word read &amp; reveal speed plus an optional{" "}
                <strong className="text-white">
                  Buzz Delay (-10s to +30s relative to reveal end)
                </strong>
                ),{" "}
                <strong className="text-white">Skip to Next Phase…</strong>, and{" "}
                <strong className="text-white">End Game</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Bottom Player Strip:</strong> Click any player
                pill to open <strong className="text-white">Edit Score</strong> — nudge by{" "}
                <code className="text-gold-light">−$100</code> /{" "}
                <code className="text-gold-light">+$100</code>, enter an exact score, or hand
                them board control. All edits log to Event History.
              </span>
            </li>
          </ul>
          <Shot
            src="/guide/host_board.png"
            alt="Host Desk spoiler-free board view with top bar and player strip"
            caption="Spoiler-free Host Board, read-only phase stepper, and bottom player strip"
          />
        </section>

        <hr className="border-white/10" />

        {/* 6. Judging Clues */}
        <section
          ref={(el) => {
            sectionRefs.current.judging = el;
          }}
          className="scroll-mt-4 space-y-4"
        >
          <SectionHeading
            number={6}
            title="Running a Clue & Judging Buzzers"
            icon={<Keyboard className="h-4 w-4" />}
          />
          <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed font-semibold text-sage-bright">
            <li>
              <strong className="text-white">Read the Clue:</strong> Your Host Desk displays
              both <strong className="text-white">Clue on TV</strong> and your{" "}
              <strong className="text-gold-light">Private Answer</strong> right underneath.
            </li>
            <li>
              <strong className="text-white">Buzzer Strip &amp; Delay:</strong> With a Buzz
              Delay set, click <strong className="text-white">Open Now</strong> (
              <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-gold-light">
                B
              </kbd>
              ) to unlock early or <strong className="text-white">Lock</strong> to pause.
              Buzzes queue in exact arrival order with{" "}
              <code className="text-gold-light">+0.XXs</code> delay badges.
            </li>
            <li>
              <strong className="text-white">Judge the Active Player:</strong>{" "}
              <strong className="text-emerald-300">Correct</strong> awards points, grants board
              control, and reveals the answer;{" "}
              <strong className="text-rose-300">Wrong</strong> deducts points and promotes the
              next player in line;{" "}
              <strong className="text-white">No One Knows · Reveal</strong> reveals with no
              winner. Expand <strong className="text-white">Score a player manually</strong> if
              someone answered without a phone.
            </li>
            <li>
              <strong className="text-white">Return to Board:</strong> Click{" "}
              <strong className="text-gold-light">Back to Board</strong> (
              <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-gold-light">
                Enter
              </kbd>
              ).
            </li>
          </ol>

          <div className="rounded-xl border border-gold/35 bg-pine-deep p-4">
            <div className="mb-2.5 inline-flex items-center gap-1.5 text-[11px] font-black tracking-[0.14em] text-gold uppercase">
              <Keyboard className="h-3.5 w-3.5" />
              Keyboard Shortcuts
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {[
                { key: "B", desc: "Lock / unlock buzzers (or open early)" },
                { key: "N", desc: "Advance to next player in buzz queue" },
                { key: "R", desc: "Clear the buzz queue & re-arm" },
                { key: "Enter", desc: "Return to board after answer is revealed" },
              ].map((s) => (
                <div
                  key={s.key}
                  className="flex items-center gap-2.5 rounded-lg border border-white/8 bg-pine-surface px-3 py-2 text-xs font-semibold text-sage-bright"
                >
                  <kbd className="min-w-[3rem] rounded-md border border-gold/45 bg-pine-deep px-2 py-0.5 text-center font-mono text-[11px] font-bold text-gold-light">
                    {s.key}
                  </kbd>
                  <span>{s.desc}</span>
                </div>
              ))}
            </div>
          </div>

          <Shot
            src="/guide/host_active_clue.png"
            alt="Host active clue view showing private answer, buzzer strip, and judging buttons"
            caption="Active clue presenter card, buzzer queue strip, and Correct / Wrong judging controls"
          />
        </section>

        <hr className="border-white/10" />

        {/* 7. Daily Doubles */}
        <section
          ref={(el) => {
            sectionRefs.current.dd = el;
          }}
          className="scroll-mt-4 space-y-3"
        >
          <SectionHeading
            number={7}
            title="Handling Daily Doubles"
            icon={<Sparkles className="h-4 w-4" />}
          />
          <p className="text-sm leading-relaxed font-semibold text-sage-bright">
            When you open a Daily Double tile, buzzers stay locked and only the player with
            board control plays:
          </p>
          <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed font-semibold text-sage-bright">
            <li>
              Confirm which player has the Daily Double (defaults to the player with board
              control).
            </li>
            <li>
              They enter their wager on their phone buzzer (minimum{" "}
              <strong className="text-white">$5</strong>, up to the greater of their current
              score or the round&apos;s highest tile value — even at $0 or negative). You can
              also override the wager directly on the Host Desk.
            </li>
            <li>
              Click <strong className="text-gold-light">Show Clue on TV</strong>, read the clue,
              then click <strong className="text-emerald-300">Correct</strong> or{" "}
              <strong className="text-rose-300">Wrong</strong> to apply their exact wager.
            </li>
          </ol>
        </section>

        <hr className="border-white/10" />

        {/* 8. Undo & History */}
        <section
          ref={(el) => {
            sectionRefs.current.history = el;
          }}
          className="scroll-mt-4 space-y-4"
        >
          <SectionHeading
            number={8}
            title="Undo & Event History"
            icon={<History className="h-4 w-4" />}
          />
          <ul className="space-y-2 text-sm leading-relaxed font-semibold text-sage-bright">
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Quick 1-Step Undo:</strong> Click{" "}
                <strong className="text-gold-light">Undo</strong> in the top bar (or{" "}
                <strong className="text-white">Undo Last</strong> inside the drawer) to revert
                exact scores, played tiles, board control, and the TV&apos;s Last Card banner.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Multi-Event Rollback:</strong> Click{" "}
                <strong className="text-gold-light">History</strong> and hover over{" "}
                <strong className="text-white">Undo to here</strong> on any earlier event —
                every affected row, node, and rail highlights in{" "}
                <strong className="text-rose-300">rose</strong> before you confirm in the
                dialog.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
              <span>
                <strong className="text-white">Protected Origin Anchor:</strong>{" "}
                <code className="text-gold-light">Started game</code> cannot be undone — use{" "}
                <strong className="text-white">Menu → End Game</strong> to return to Setup.
              </span>
            </li>
          </ul>
          <Shot
            src="/guide/host_history_drawer.png"
            alt="Host Event History timeline drawer showing Undo to here rollback controls"
            caption="Connected Event History timeline anchored down to Started game"
          />
        </section>

        <hr className="border-white/10" />

        {/* 9. Answer Key */}
        <section
          ref={(el) => {
            sectionRefs.current.key = el;
          }}
          className="scroll-mt-4 space-y-4"
        >
          <SectionHeading
            number={9}
            title="Using the Private Answer Key"
            icon={<BookOpen className="h-4 w-4" />}
          />
          <p className="text-sm leading-relaxed font-semibold text-sage-bright">
            Click <strong className="text-gold-light">Answer Key</strong> in the top bar anytime
            to search every round, category, clue, answer, and Daily Double marker in one
            scrollable drawer — automatically highlighting and scrolling to the currently open
            clue. Switch between <strong className="text-white">Played Only</strong> (spoiler-free
            for playing along in AI Host Mode) and{" "}
            <strong className="text-white">All Answers</strong>, or click{" "}
            <strong className="text-white">Print</strong> for a clean black-on-white sheet.
          </p>
          <Shot
            src="/guide/host_answer_key.png"
            alt="Host private searchable Answer Key drawer"
            caption="Searchable Answer Key drawer with Daily Double badges and Print button"
          />
        </section>

        <hr className="border-white/10" />

        {/* 10. Final Jeopardy */}
        <section
          ref={(el) => {
            sectionRefs.current.final = el;
          }}
          className="scroll-mt-4 space-y-4"
        >
          <SectionHeading
            number={10}
            title="Running Final Jeopardy & Final Results"
            icon={<Trophy className="h-4 w-4" />}
          />
          <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed font-semibold text-sage-bright">
            <li>
              <strong className="text-white">Step 1 — Secret Wagers:</strong> The category
              appears on TV while players lock in secret wagers on their phones (up to their
              current score; $0 max if $0 or negative). The advance button unlocks once all
              players lock in.
            </li>
            <li>
              <strong className="text-white">Step 2 — Clue &amp; Secret Answers:</strong>{" "}
              Reveal the clue on TV and wait for players to submit their responses on their
              phones.
            </li>
            <li>
              <strong className="text-white">Step 3 — Reveal &amp; Score:</strong> Reveal the
              official answer and mark each player{" "}
              <strong className="text-emerald-300">Correct</strong> or{" "}
              <strong className="text-rose-300">Wrong</strong> (their wager is applied
              automatically).
            </li>
            <li>
              <strong className="text-white">Show Final Results:</strong> Display the{" "}
              <strong className="text-gold-light">Final Results Podium</strong> on TV and phones,
              then click <strong className="text-white">New Game / Back to Setup</strong> when
              ready to play again.
            </li>
          </ol>

          <Shot
            src="/guide/host_final_jeopardy.png"
            alt="Host Final Jeopardy 3-step controls showing wager lock status"
            caption="3-step Final Jeopardy host wizard"
          />
          <Shot
            src="/guide/tv_final_results.png"
            alt="TV Final Results podium celebrating top three players"
            caption="Final Results podium on the TV display"
          />
        </section>
      </div>
    </Modal>
  );
}
