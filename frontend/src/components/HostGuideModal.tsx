import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  HelpCircle,
  History,
  Keyboard,
  LayoutGrid,
  Shield,
  Sparkles,
  Trophy,
  Users,
  X,
} from "lucide-react";

interface HostGuideModalProps {
  open: boolean;
  onClose: () => void;
}

const SECTIONS = [
  { id: "setup", label: "Setup" },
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
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#eeb42f] font-[var(--font-display)] text-sm font-bold text-[#1f1300]">
        {number}
      </span>
      <h3 className="inline-flex items-center gap-2 font-[var(--font-display)] text-lg font-bold text-white sm:text-xl">
        <span className="text-[#eeb42f]">{icon}</span>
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
      <div className="overflow-hidden rounded-xl border border-white/15 bg-[#06180f] shadow-[0_12px_28px_rgba(0,0,0,0.5)]">
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="block h-auto w-full object-cover"
        />
      </div>
      <figcaption className="mt-2 text-center text-[11px] font-semibold text-[#9ec0ae]">
        {caption}
      </figcaption>
    </figure>
  );
}

export function HostGuideModal({ open, onClose }: HostGuideModalProps) {
  const [activeSection, setActiveSection] = useState<SectionId>("setup");
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Record<SectionId, HTMLElement | null>>({
    setup: null,
    board: null,
    judging: null,
    dd: null,
    history: null,
    key: null,
    final: null,
  });

  useEffect(() => {
    if (!open) return;
    setActiveSection("setup");
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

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

  if (!open) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-5"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="host-guide-title"
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#eeb42f]/45 bg-[#092417] text-[#f8f6ec] shadow-[0_20px_50px_rgba(0,0,0,0.65)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 bg-[#071c12] px-5 py-3.5">
          <div className="min-w-0">
            <h2
              id="host-guide-title"
              className="inline-flex items-center gap-2 font-[var(--font-display)] text-xl font-bold text-[#f9d16b]"
            >
              <HelpCircle className="h-5 w-5 shrink-0 text-[#eeb42f]" />
              <span>Host Guide</span>
            </h2>
            <p className="mt-0.5 text-xs font-semibold text-[#9ec0ae]">
              Step-by-step walkthrough for running Christmas Jeopardy from the Host Desk
            </p>
          </div>
          <button
            type="button"
            aria-label="Close Host Guide"
            onClick={onClose}
            className="shrink-0 rounded-full bg-white/10 p-1.5 text-[#f8f6ec] transition hover:bg-[#b32025]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sticky Section Jump Pills */}
        <nav
          aria-label="Host Guide sections"
          className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-white/10 bg-[#071c12]/85 px-4 py-2.5 sm:px-5"
        >
          {SECTIONS.map((sec) => {
            const isActive = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => jumpTo(sec.id)}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold transition ${
                  isActive
                    ? "bg-[#eeb42f] text-[#1f1300]"
                    : "border border-white/10 bg-white/5 text-[#c5d9cc] hover:bg-white/12 hover:text-white"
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
          {/* Privacy Notice */}
          <div className="flex items-start gap-3 rounded-xl border border-[#eeb42f]/40 bg-[#071c12] px-4 py-3 text-xs leading-relaxed font-semibold text-[#d7e2d9]">
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#eeb42f]" />
            <p>
              <strong className="text-[#f9d16b]">Keep /host private!</strong> The TV Board (
              <code className="text-[#f9d16b]">/</code>) and Phone Buzzers (
              <code className="text-[#f9d16b]">/buzzer</code>) never receive answers or Daily
              Double locations — only your Host Desk and Answer Key drawer display them.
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
            <p className="text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              Open the <strong className="text-white">TV Board</strong> on your living-room TV so
              players can scan the Christmas QR code on their phones. To open the Host Desk on a
              phone or tablet without typing the IP address, click the subtle{" "}
              <strong className="text-[#f9d16b]">Host Link</strong> button on the Setup screen and
              scan its QR code (or click <strong className="text-white">Copy Link</strong>). Both
              QR codes are generated dynamically from your current Wi-Fi IP.
            </p>
            <ul className="space-y-1.5 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Deck Picker:</strong> Click{" "}
                  <code className="rounded bg-[#071c12] px-1.5 py-0.5 text-xs text-[#f9d16b]">
                    Deck: …
                  </code>{" "}
                  to select a saved SQLite deck or drag-and-drop a new{" "}
                  <code className="text-[#f9d16b]">.json</code> deck (older schemas migrate
                  automatically).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Connected Players:</strong> Players appear
                  automatically as they join. Add phone-free players from the bottom strip or
                  remove anyone with <code className="text-[#f9d16b]">×</code>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Start Game:</strong> Click{" "}
                  <strong className="text-[#f9d16b]">Start Game</strong> once everyone is in.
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

          {/* 2. Board & Menu */}
          <section
            ref={(el) => {
              sectionRefs.current.board = el;
            }}
            className="scroll-mt-4 space-y-4"
          >
            <SectionHeading
              number={2}
              title="Board & Menu Controls"
              icon={<LayoutGrid className="h-4 w-4" />}
            />
            <ul className="space-y-2 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Spoiler-Free Board Tiles:</strong> Mirrors the
                  TV layout with <strong className="text-white">answers and Daily Double markers hidden</strong>{" "}
                  so players glancing over your shoulder see nothing spoiled.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Top Phase Stepper:</strong> Read-only progress
                  indicator (<code className="text-[#f9d16b]">Setup → Jeopardy → Double Jeopardy → Final Jeopardy → Results</code>).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Menu Dropdown:</strong> Houses{" "}
                  <strong className="text-white">Snow</strong>,{" "}
                  <strong className="text-white">Sound</strong>,{" "}
                  <strong className="text-white">Buzz Delay (0–30s)</strong> so buzzers stay
                  locked while you read, <strong className="text-white">Show Countdown</strong>{" "}
                  (hide seconds/bar on TV &amp; phones for pure reaction buzzing),{" "}
                  <strong className="text-white">Skip to Next Phase…</strong>, and{" "}
                  <strong className="text-white">End Game</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Bottom Player Strip:</strong> Click any player
                  pill to open <strong className="text-white">Edit Score</strong> — nudge by{" "}
                  <code className="text-[#f9d16b]">−$100</code> /{" "}
                  <code className="text-[#f9d16b]">+$100</code>, enter an exact score, or hand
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

          {/* 3. Judging Clues */}
          <section
            ref={(el) => {
              sectionRefs.current.judging = el;
            }}
            className="scroll-mt-4 space-y-4"
          >
            <SectionHeading
              number={3}
              title="Running a Clue & Judging Buzzers"
              icon={<Keyboard className="h-4 w-4" />}
            />
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              <li>
                <strong className="text-white">Read the Clue:</strong> Your Host Desk displays
                both <strong className="text-white">Clue on TV</strong> and your{" "}
                <strong className="text-[#f9d16b]">Private Answer</strong> right underneath.
              </li>
              <li>
                <strong className="text-white">Buzzer Strip &amp; Delay:</strong> With a Buzz
                Delay set, click <strong className="text-white">Open Now</strong> (
                <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-[#f9d16b]">
                  B
                </kbd>
                ) to unlock early or <strong className="text-white">Lock</strong> to pause.
                Buzzes queue in exact arrival order with{" "}
                <code className="text-[#f9d16b]">+0.XXs</code> delay badges.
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
                <strong className="text-[#f9d16b]">Back to Board</strong> (
                <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-[#f9d16b]">
                  Enter
                </kbd>
                ).
              </li>
            </ol>

            {/* Keyboard Shortcuts Cheat Sheet */}
            <div className="rounded-xl border border-[#eeb42f]/35 bg-[#071c12] p-4">
              <div className="mb-2.5 inline-flex items-center gap-1.5 text-[11px] font-black tracking-[0.14em] text-[#eeb42f] uppercase">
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
                    className="flex items-center gap-2.5 rounded-lg border border-white/8 bg-[#092417] px-3 py-2 text-xs font-semibold text-[#d7e2d9]"
                  >
                    <kbd className="min-w-[3rem] rounded-md border border-[#eeb42f]/45 bg-[#071c12] px-2 py-0.5 text-center font-mono text-[11px] font-bold text-[#f9d16b]">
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

          {/* 4. Daily Doubles */}
          <section
            ref={(el) => {
              sectionRefs.current.dd = el;
            }}
            className="scroll-mt-4 space-y-3"
          >
            <SectionHeading
              number={4}
              title="Handling Daily Doubles"
              icon={<Sparkles className="h-4 w-4" />}
            />
            <p className="text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              When you open a Daily Double tile, buzzers stay locked and only the player with
              board control plays:
            </p>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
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
                Click <strong className="text-[#f9d16b]">Show Clue on TV</strong>, read the clue,
                then click <strong className="text-emerald-300">Correct</strong> or{" "}
                <strong className="text-rose-300">Wrong</strong> to apply their exact wager.
              </li>
            </ol>
          </section>

          <hr className="border-white/10" />

          {/* 5. Undo & History */}
          <section
            ref={(el) => {
              sectionRefs.current.history = el;
            }}
            className="scroll-mt-4 space-y-4"
          >
            <SectionHeading
              number={5}
              title="Undo & Event History"
              icon={<History className="h-4 w-4" />}
            />
            <ul className="space-y-2 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Quick 1-Step Undo:</strong> Click{" "}
                  <strong className="text-[#f9d16b]">Undo</strong> in the top bar (or{" "}
                  <strong className="text-white">Undo Last</strong> inside the drawer) to revert
                  exact scores, played tiles, board control, and the TV&apos;s Last Card banner.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Multi-Event Rollback:</strong> Click{" "}
                  <strong className="text-[#f9d16b]">History</strong> and hover over{" "}
                  <strong className="text-white">Undo to here</strong> on any earlier event —
                  every affected row, node, and rail highlights in{" "}
                  <strong className="text-rose-300">rose</strong> before you confirm in the
                  dialog.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Protected Origin Anchor:</strong>{" "}
                  <code className="text-[#f9d16b]">Started game</code> cannot be undone — use{" "}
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

          {/* 6. Answer Key */}
          <section
            ref={(el) => {
              sectionRefs.current.key = el;
            }}
            className="scroll-mt-4 space-y-4"
          >
            <SectionHeading
              number={6}
              title="Using the Private Answer Key"
              icon={<BookOpen className="h-4 w-4" />}
            />
            <p className="text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              Click <strong className="text-[#f9d16b]">Answer Key</strong> in the top bar anytime
              to search every round, category, clue, answer, and Daily Double marker in one
              scrollable drawer — automatically highlighting and scrolling to the currently open
              clue. Use <strong className="text-white">Print</strong> for a clean black-on-white
              printed sheet.
            </p>
            <Shot
              src="/guide/host_answer_key.png"
              alt="Host private searchable Answer Key drawer"
              caption="Searchable Answer Key drawer with Daily Double badges and Print button"
            />
          </section>

          <hr className="border-white/10" />

          {/* 7. Final Jeopardy */}
          <section
            ref={(el) => {
              sectionRefs.current.final = el;
            }}
            className="scroll-mt-4 space-y-4"
          >
            <SectionHeading
              number={7}
              title="Running Final Jeopardy & Final Results"
              icon={<Trophy className="h-4 w-4" />}
            />
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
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
                <strong className="text-[#f9d16b]">Final Results Podium</strong> on TV and phones,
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

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/10 bg-[#071c12] px-5 py-3">
          <span className="text-xs font-semibold text-[#9ec0ae]">
            Press{" "}
            <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-[#f9d16b]">
              Esc
            </kbd>{" "}
            anytime to close
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-[#eeb42f] px-5 py-2 text-xs font-black text-[#1f1300] shadow-[0_3px_10px_rgba(0,0,0,0.35)] transition hover:bg-[#f6c54f]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
