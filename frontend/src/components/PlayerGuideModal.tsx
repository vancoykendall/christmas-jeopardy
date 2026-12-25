import { useEffect } from "react";
import {
  Bell,
  HelpCircle,
  Lock,
  Smartphone,
  Sparkles,
  Trophy,
  Wifi,
  X,
} from "lucide-react";

interface PlayerGuideModalProps {
  open: boolean;
  onClose: () => void;
}

function StepHeading({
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

function PhoneShot({ src, alt, caption }: { src: string; alt: string; caption: string }) {
  return (
    <figure className="mx-auto w-full max-w-[240px]">
      <div className="overflow-hidden rounded-2xl border border-white/15 bg-[#06180f] shadow-[0_12px_28px_rgba(0,0,0,0.5)]">
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="block h-auto w-full object-cover object-top"
        />
      </div>
      <figcaption className="mt-2 text-center text-[11px] font-semibold text-[#9ec0ae]">
        {caption}
      </figcaption>
    </figure>
  );
}

function LandscapeShot({ src, alt, caption }: { src: string; alt: string; caption: string }) {
  return (
    <figure className="w-full">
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

export function PlayerGuideModal({ open, onClose }: PlayerGuideModalProps) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="player-guide-title"
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#eeb42f]/45 bg-[#092417] text-[#f8f6ec] shadow-[0_20px_50px_rgba(0,0,0,0.65)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 bg-[#071c12] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2
              id="player-guide-title"
              className="inline-flex items-center gap-2 font-[var(--font-display)] text-xl font-bold text-[#f9d16b]"
            >
              <HelpCircle className="h-5 w-5 shrink-0 text-[#eeb42f]" />
              <span>How to Play</span>
            </h2>
            <p className="mt-0.5 text-xs font-semibold text-[#9ec0ae]">
              No app download or account required
            </p>
          </div>
          <button
            type="button"
            aria-label="Close How to Play guide"
            onClick={onClose}
            className="shrink-0 rounded-full bg-white/10 p-1.5 text-[#f8f6ec] transition hover:bg-[#b32025]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-5 sm:px-5">
          {/* Section 1: Join */}
          <section className="space-y-3">
            <StepHeading
              number={1}
              title="Join from Your Phone"
              icon={<Smartphone className="h-4 w-4" />}
            />
            <ol className="space-y-2 pl-1 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              <li className="flex items-start gap-2">
                <Wifi className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>
                  Make sure your phone is on the{" "}
                  <strong className="text-white">same Wi-Fi network</strong> as the TV.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  Point your phone&apos;s camera at the{" "}
                  <strong className="text-white">Christmas QR code</strong> on the TV screen
                  (or type the URL shown underneath it).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  Enter your <strong className="text-white">name</strong>, pick a{" "}
                  <strong className="text-white">festive avatar icon</strong>, and tap{" "}
                  <strong className="text-[#f9d16b]">Join Game</strong>.
                </span>
              </li>
            </ol>

            <LandscapeShot
              src="/guide/tv_setup.png"
              alt="TV Game Setup screen with Christmas QR code"
              caption="Scan the QR code on the TV screen"
            />
            <PhoneShot
              src="/guide/phone_join.png"
              alt="Phone buzzer join screen with name input and festive avatar picker"
              caption="Enter your name and choose an icon"
            />

            <div className="rounded-xl border border-[#eeb42f]/30 bg-[#071c12]/80 px-3.5 py-2.5 text-xs leading-relaxed font-semibold text-[#c5d9cc]">
              <span className="font-extrabold text-[#f9d16b]">Tip:</span> Phone went to sleep?
              Just wake it up or refresh the page — your phone remembers you and reconnects
              straight to your score.
            </div>
          </section>

          <hr className="border-white/10" />

          {/* Section 2: Picking & Buzzing */}
          <section className="space-y-3">
            <StepHeading
              number={2}
              title="Picking Cards & Buzzing In"
              icon={<Bell className="h-4 w-4" />}
            />
            <ul className="space-y-2 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#eeb42f]" />
                <span>
                  <strong className="text-white">Picking a Card:</strong> Whoever answered the
                  last clue correctly has <strong className="text-[#f9d16b]">Board Control</strong>.
                  Call out a category and dollar amount (e.g.,{" "}
                  <em>&ldquo;Holiday Classics for $200&rdquo;</em>).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Lock className="mt-1 h-3.5 w-3.5 shrink-0 text-[#9ec0ae]" />
                <span>
                  <strong className="text-white">Waiting to Buzz:</strong> While the host reads
                  the clue, your buzzer stays <strong className="text-white">LOCKED</strong> (a
                  countdown or <em>&ldquo;Listen to the clue…&rdquo;</em> appears depending on
                  host settings).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                <span>
                  <strong className="text-white">Buzzing In:</strong> The moment it unlocks, tap
                  the big buzzer! First in lights up green (
                  <strong className="text-emerald-300">YOU&apos;RE UP!</strong>) — answer out
                  loud. If someone beats you, your exact spot (<code className="text-[#f9d16b]">#2</code>,{" "}
                  <code className="text-[#f9d16b]">#3</code>) and gap (
                  <code className="text-[#f9d16b]">+0.14s</code>) show up so you&apos;re ready
                  for rebounds.
                </span>
              </li>
            </ul>

            <PhoneShot
              src="/guide/phone_buzzer_active.png"
              alt="Phone buzzer turned green showing YOU'RE UP and 1st to buzz"
              caption="Tap fast when unlocked — #1 turns green and the press order appears below"
            />
          </section>

          <hr className="border-white/10" />

          {/* Section 3: Daily Doubles */}
          <section className="space-y-3">
            <StepHeading
              number={3}
              title="Daily Doubles"
              icon={<Sparkles className="h-4 w-4" />}
            />
            <p className="text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              If you pick a card and <strong className="text-[#f9d16b]">DAILY DOUBLE!</strong>{" "}
              flashes on the TV, only <strong className="text-white">you</strong> get to answer:
            </p>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              <li>
                Your phone switches to the{" "}
                <strong className="text-white">Daily Double Wager</strong> screen.
              </li>
              <li>
                Enter your bet (minimum <strong className="text-white">$5</strong>, up to your
                current score — or up to the round&apos;s highest tile value if your score is
                lower or negative) and lock it in.
              </li>
              <li>Listen to the clue and give your answer out loud!</li>
            </ol>
          </section>

          <hr className="border-white/10" />

          {/* Section 4: Final Jeopardy */}
          <section className="space-y-3">
            <StepHeading
              number={4}
              title="Final Jeopardy Secret Wager & Answer"
              icon={<Lock className="h-4 w-4" />}
            />
            <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              <li>
                <strong className="text-white">Secret Wager:</strong> Check the Final Jeopardy
                category on the TV, type your wager (or tap{" "}
                <code className="rounded bg-[#071c12] px-1.5 py-0.5 text-xs text-[#f9d16b]">$0</code>
                ,{" "}
                <code className="rounded bg-[#071c12] px-1.5 py-0.5 text-xs text-[#f9d16b]">Half</code>
                , or{" "}
                <code className="rounded bg-[#071c12] px-1.5 py-0.5 text-xs text-[#f9d16b]">All In</code>
                ), and tap <strong className="text-[#f9d16b]">Lock In Secret Wager</strong>.
                Changed your mind? Tap <strong className="text-white">Unlock</strong> before the
                clue drops.
              </li>
              <li>
                <strong className="text-white">Secret Answer:</strong> Once the host reveals the
                clue, type your response on your phone and lock it in.
              </li>
            </ol>

            <PhoneShot
              src="/guide/phone_final_wager.png"
              alt="Phone Final Jeopardy secret wager screen with preset buttons"
              caption="Lock in your secret wager and see who is still deciding"
            />
          </section>

          <hr className="border-white/10" />

          {/* Section 5: Final Results */}
          <section className="space-y-3">
            <StepHeading
              number={5}
              title="Final Results"
              icon={<Trophy className="h-4 w-4" />}
            />
            <p className="text-sm leading-relaxed font-semibold text-[#d7e2d9]">
              Watch the TV as the host reveals everyone&apos;s secret answers, tallies the
              wagers, and crowns the champion on the{" "}
              <strong className="text-[#f9d16b]">Final Results Podium</strong>!
            </p>
            <LandscapeShot
              src="/guide/tv_final_results.png"
              alt="TV Final Results podium displaying 1st, 2nd, and 3rd place players"
              caption="Final standings and the podium appear on both the TV and your phone"
            />
          </section>
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-white/10 bg-[#071c12] px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl bg-[#eeb42f] py-2.5 text-sm font-black text-[#1f1300] shadow-[0_3px_10px_rgba(0,0,0,0.35)] transition hover:bg-[#f6c54f] active:translate-y-[1px]"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
}
