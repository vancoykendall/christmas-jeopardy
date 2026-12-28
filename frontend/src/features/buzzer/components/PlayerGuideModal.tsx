import {
  Bell,
  HelpCircle,
  Lock,
  Mic,
  Smartphone,
  Sparkles,
  Trophy,
  Wifi,
} from "lucide-react";
import { Modal } from "@/components/ui";
import { isFestiveTheme } from "@/styles/themes";

interface PlayerGuideModalProps {
  open: boolean;
  onClose: () => void;
  isFestive?: boolean;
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

function PhoneShot({ src, alt, caption }: { src: string; alt: string; caption: string }) {
  return (
    <figure className="mx-auto w-full max-w-[240px]">
      <div className="overflow-hidden rounded-2xl border border-white/15 bg-stage-well shadow-[0_12px_28px_rgba(0,0,0,0.5)]">
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="block h-auto w-full object-cover object-top"
        />
      </div>
      <figcaption className="mt-2 text-center text-[11px] font-semibold text-sage-muted">
        {caption}
      </figcaption>
    </figure>
  );
}

function LandscapeShot({ src, alt, caption }: { src: string; alt: string; caption: string }) {
  return (
    <figure className="w-full">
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

export function PlayerGuideModal({ open, onClose, isFestive }: PlayerGuideModalProps) {
  const resolvedFestive =
    isFestive ??
    (typeof document !== "undefined"
      ? isFestiveTheme(document.documentElement.dataset.theme)
      : true);
  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      zIndexClass="no-print z-50"
      panelClassName="rounded-2xl border-gold/45 bg-pine-surface text-cream"
      headerClassName="bg-pine-deep border-white/10 py-3.5"
      bodyClassName="space-y-6 px-4 py-5 sm:px-5"
      title={
        <span className="inline-flex items-center gap-2">
          <HelpCircle className="h-5 w-5 shrink-0 text-gold" />
          <span>How to Play</span>
        </span>
      }
      subtitle="No app download or account required"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="w-full rounded-xl bg-gold py-2.5 text-sm font-black text-gold-ink shadow-[0_3px_10px_rgba(0,0,0,0.35)] transition hover:bg-gold-hover active:translate-y-[1px] cursor-pointer"
        >
          Got It
        </button>
      }
    >
      {/* Section 1: Join */}
      <section className="space-y-3">
        <StepHeading
          number={1}
          title="Join from Your Phone"
          icon={<Smartphone className="h-4 w-4" />}
        />
        <ol className="space-y-2 pl-1 text-sm leading-relaxed font-semibold text-sage-bright">
          <li className="flex items-start gap-2">
            <Wifi className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>
              Make sure your phone is on the{" "}
              <strong className="text-white">same Wi-Fi network</strong> as the TV.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
            <span>
              Point your phone&apos;s camera at the{" "}
              <strong className="text-white">{resolvedFestive ? "Christmas " : ""}QR code</strong>{" "}
              on the TV screen (or type the URL shown underneath it).
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
            <span>
              Enter your <strong className="text-white">name</strong>, pick a{" "}
              <strong className="text-white">
                {resolvedFestive ? "festive " : "fun "}avatar icon
              </strong>
              , and tap <strong className="text-gold-light">Join Game</strong>.
            </span>
          </li>
        </ol>

        <LandscapeShot
          src="/guide/tv_setup.png"
          alt={`TV Game Setup screen with ${resolvedFestive ? "Christmas " : ""}QR code`}
          caption="Scan the QR code on the TV screen"
        />
        <PhoneShot
          src="/guide/phone_join.png"
          alt={`Phone buzzer join screen with name input and ${resolvedFestive ? "festive " : ""}avatar picker`}
          caption="Enter your name and choose an icon"
        />

        <div className="rounded-xl border border-gold/30 bg-pine-deep/80 px-3.5 py-2.5 text-xs leading-relaxed font-semibold text-sage">
          <span className="font-extrabold text-gold-light">Lost Your Tab?</span> Phone went to
          sleep or accidentally closed the browser? Ask the host to tap{" "}
          <strong className="text-white">Show Rejoin QR</strong> in the bottom-right corner of
          the TV Board and scan it in the <strong className="text-white">same browser</strong> —
          your player profile, score, and turn restore automatically.
        </div>
      </section>

      <hr className="border-white/10" />

      {/* Section 2: Test Mic & STT */}
      <section className="space-y-3">
        <StepHeading
          number={2}
          title="Test Mic Before the Round"
          icon={<Mic className="h-4 w-4" />}
        />
        <p className="text-sm leading-relaxed font-semibold text-sage-bright">
          Playing in <strong className="text-white">AI Host Mode</strong>? Tap the{" "}
          <strong className="text-gold-light">Test Mic</strong> button in the buzzer header
          before the round starts to check microphone capture, see the active speech-to-text
          (STT) model, and measure transcription latency.
        </p>
      </section>

      <hr className="border-white/10" />

      {/* Section 3: Picking & Buzzing */}
      <section className="space-y-3">
        <StepHeading
          number={3}
          title="Picking Cards & Buzzing In"
          icon={<Bell className="h-4 w-4" />}
        />
        <ul className="space-y-2 text-sm leading-relaxed font-semibold text-sage-bright">
          <li className="flex items-start gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
            <span>
              <strong className="text-white">Picking Cards (Touchpad &amp; Voice):</strong>{" "}
              Whoever answered the last clue correctly has{" "}
              <strong className="text-gold-light">Board Control</strong>. In AI Host Mode, use
              the <strong className="text-white">Voice / Touchpad</strong> toggle — drag across
              the touchpad to highlight any tile on the TV and tap to confirm, or use voice to
              call a category and amount (e.g.,{" "}
              <em>
                &ldquo;{resolvedFestive ? "Holiday Classics for $200" : "World Capitals for $200"}
                &rdquo;
              </em>
              ).
            </span>
          </li>
          <li className="flex items-start gap-2">
            <Lock className="mt-1 h-3.5 w-3.5 shrink-0 text-sage-muted" />
            <span>
              <strong className="text-white">Waiting to Buzz &amp; Warm Mic:</strong> While the
              clue is being read, your buzzer stays <strong className="text-white">LOCKED</strong>{" "}
              (with a countdown or <em>&ldquo;Listen to the clue…&rdquo;</em> depending on host
              settings). In AI Host Mode your mic stays warmed up so you won&apos;t get repeated
              mid-game permission prompts.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
            <span>
              <strong className="text-white">Buzzing &amp; Answering:</strong> The moment it
              unlocks, tap the big buzzer! Winning <code className="text-gold-light">#1</code>{" "}
              (or getting promoted on a rebound) triggers a quick{" "}
              <strong className="text-white">phone haptic pulse</strong> and lights up green (
              <strong className="text-emerald-300">YOU&apos;RE UP!</strong>). If someone beats
              you, your race position (<code className="text-gold-light">#2</code>,{" "}
              <code className="text-gold-light">#3</code>) and gap (
              <code className="text-gold-light">+0.14s</code>) show below.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <Mic className="mt-1 h-3.5 w-3.5 shrink-0 text-gold" />
            <span>
              <strong className="text-white">Spoken Answers in AI Host Mode:</strong> Speak
              clearly after buzzing in — you get <strong className="text-white">1 extra chance</strong>{" "}
              if your first clip is unintelligible, and your{" "}
              <strong className="text-white">spoken transcript</strong> appears right on the
              verdict card.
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

      {/* Section 4: Daily Doubles */}
      <section className="space-y-3">
        <StepHeading
          number={4}
          title="Daily Doubles"
          icon={<Sparkles className="h-4 w-4" />}
        />
        <p className="text-sm leading-relaxed font-semibold text-sage-bright">
          If you pick a card and <strong className="text-gold-light">DAILY DOUBLE!</strong>{" "}
          flashes on the TV, only <strong className="text-white">you</strong> get to answer:
        </p>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed font-semibold text-sage-bright">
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

      {/* Section 5: Final Jeopardy */}
      <section className="space-y-3">
        <StepHeading
          number={5}
          title="Final Jeopardy Secret Wager & Answer"
          icon={<Lock className="h-4 w-4" />}
        />
        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed font-semibold text-sage-bright">
          <li>
            <strong className="text-white">Secret Wager:</strong> Check the Final Jeopardy
            category on the TV, type your wager (or tap{" "}
            <code className="rounded bg-pine-deep px-1.5 py-0.5 text-xs text-gold-light">$0</code>
            ,{" "}
            <code className="rounded bg-pine-deep px-1.5 py-0.5 text-xs text-gold-light">Half</code>
            , or{" "}
            <code className="rounded bg-pine-deep px-1.5 py-0.5 text-xs text-gold-light">All In</code>
            ), and tap <strong className="text-gold-light">Lock In Secret Wager</strong>.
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

      {/* Section 6: Final Results */}
      <section className="space-y-3">
        <StepHeading
          number={6}
          title="Final Results"
          icon={<Trophy className="h-4 w-4" />}
        />
        <p className="text-sm leading-relaxed font-semibold text-sage-bright">
          Watch the TV as the host reveals everyone&apos;s secret answers, tallies the
          wagers, and crowns the champion on the{" "}
          <strong className="text-gold-light">Final Results Podium</strong>!
        </p>
        <LandscapeShot
          src="/guide/tv_final_results.png"
          alt="TV Final Results podium displaying 1st, 2nd, and 3rd place players"
          caption="Final standings and the podium appear on both the TV and your phone"
        />
      </section>
    </Modal>
  );
}
