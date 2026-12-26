import type { CSSProperties } from "react";
import { SnowCap } from "@/components/festive/SnowCap";
import { ClueIllustration } from "@/components/festive/BuiltInIllustrations";
import { formatClueText } from "@/utils/api";
import {
  CLUE_FLIP_BLEED_PX,
  CLUE_FLIP_BORDER_PX,
  type ClueFlipAnim,
} from "../hooks/useClueFlipAnimation";

interface TvClueFlipLayerProps {
  flipAnim: ClueFlipAnim;
  snowEnabled: boolean;
}

export function TvClueFlipLayer({ flipAnim, snowEnabled }: TvClueFlipLayerProps) {
  return (
    <div
      aria-hidden="true"
      className="clue-flip-perspective pointer-events-none fixed inset-0 z-40 flex items-center justify-center overflow-hidden"
    >
      {flipAnim.phase === "flipping" && (
        <div className="animate-clue-backdrop-in fixed inset-0 bg-[radial-gradient(circle_at_50%_40%,#195c3a_0%,#114029_56%,#071c12_100%)]" />
      )}

      <div
        className={
          flipAnim.phase === "handoff"
            ? "animate-clue-handoff-out relative shrink-0"
            : "relative shrink-0"
        }
        style={{
          width: `${flipAnim.targetW}px`,
          height: `${flipAnim.targetH}px`,
        }}
      >
        <div
          key={flipAnim.key}
          className="clue-flip-card relative h-full w-full"
          style={
            flipAnim.phase === "handoff"
              ? {
                  animation: "none",
                  transform: "translate3d(0, 0, 0) scale(1, 1) rotateY(180deg)",
                }
              : ({
                  "--flip-dx": `${flipAnim.dx}px`,
                  "--flip-dy": `${flipAnim.dy}px`,
                  "--flip-sx": `${flipAnim.sx}`,
                  "--flip-sy": `${flipAnim.sy}`,
                } as CSSProperties)
          }
        >
          {/* FRONT FACE: exact gold $value board tile */}
          <div
            className="clue-flip-face clue-flip-front flex items-center justify-center border-[8px] border-gold-light/65 bg-gradient-to-b from-[#f7c854] via-gold to-[#d69614] text-[#281600] shadow-[0_28px_72px_rgba(0,0,0,0.62)]"
            style={{ borderRadius: `${flipAnim.frontRadiusPx}px` }}
          >
            <span
              className="whitespace-nowrap font-display font-bold tracking-tight drop-shadow-[0_2px_0_rgba(255,255,255,0.45)]"
              style={{
                fontSize: `${flipAnim.tileFontPx / flipAnim.sy}px`,
                transform: `scaleX(${flipAnim.sy / flipAnim.sx})`,
              }}
            >
              {flipAnim.valueLabel}
            </span>
          </div>

          {/* BACK FACE: full-bleed deep-green card */}
          <div
            className="clue-flip-face clue-flip-back rounded-3xl border-gold-light/85 bg-pine-deep shadow-[0_30px_80px_rgba(0,0,0,0.7)]"
            style={{ borderWidth: `${CLUE_FLIP_BORDER_PX}px` }}
          >
            <div
              className="absolute flex flex-col bg-[radial-gradient(circle_at_50%_40%,#195c3a_0%,#114029_56%,#071c12_100%)] px-8 pt-8 pb-[clamp(64px,8.5vh,98px)]"
              style={{ inset: `${CLUE_FLIP_BLEED_PX - CLUE_FLIP_BORDER_PX}px` }}
            >
              {flipAnim.isDailyDoubleCover ? (
                <div className="relative flex flex-1 flex-col items-center justify-center">
                  <div className="relative rounded-3xl border-4 border-gold-light bg-gradient-to-b from-crimson to-[#6f0f15] px-14 py-7 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
                    <SnowCap enabled={snowEnabled} variant={1} className="-top-[10px] h-[24px]" />
                    <div className="font-display text-6xl font-bold tracking-wider text-white drop-shadow sm:text-7xl">
                      DAILY <span className="text-gold-light">DOUBLE!</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col justify-between gap-6">
                  <div className="flex items-center justify-center gap-4">
                    <span className="rounded-full border border-gold/40 bg-[#4b1216] px-6 py-2 text-base font-extrabold tracking-widest text-gold-light uppercase shadow">
                      {flipAnim.category}
                    </span>
                    <span className="rounded-full border border-gold-light/50 bg-gold/20 px-6 py-2 font-display text-2xl font-bold text-gold-light">
                      {flipAnim.metaLabel}
                    </span>
                  </div>
                  <div
                    className={`flex min-h-0 flex-1 items-center justify-center gap-10 ${
                      flipAnim.image && flipAnim.imagePosition === "left"
                        ? "flex-row-reverse"
                        : "flex-row"
                    }`}
                  >
                    <div className="flex max-w-4xl flex-1 flex-col items-center gap-6 text-center">
                      <p
                        className={`font-display leading-snug font-bold text-white drop-shadow-[0_4px_14px_rgba(0,0,0,0.45)] ${
                          flipAnim.hideClueOnBackFace ? "opacity-0" : ""
                        } ${
                          flipAnim.clue.length > 110
                            ? "text-3xl sm:text-4xl lg:text-[2.75rem]"
                            : "text-4xl sm:text-5xl lg:text-6xl"
                        }`}
                      >
                        {formatClueText(flipAnim.clue)}
                      </p>
                    </div>
                    {flipAnim.image && (
                      <div className="w-[38%] max-w-md shrink-0 rounded-2xl border-2 border-gold/40 bg-black/25 p-3 shadow-2xl">
                        <ClueIllustration src={flipAnim.image} />
                      </div>
                    )}
                  </div>
                  {!flipAnim.isDailyDouble && <div className="h-[62px] shrink-0" />}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
