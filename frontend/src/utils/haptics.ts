/**
 * Progressive haptic feedback for mobile phones:
 * - Android (Chrome/Edge/Firefox): Web Vibration API with distinct patterns
 * - iOS 17.4+ Safari / WebKit: synchronous Taptic tap via hidden `<input type="checkbox" switch>`
 *   label click (must be invoked directly inside a user gesture handler)
 * - Unsupported browsers: silent no-op
 */

let iosSwitchLabel: HTMLLabelElement | null = null;

function isIosWebKit(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return (
    /iP(hone|ad|od)/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function triggerIosTapticTap(): void {
  if (typeof document === "undefined" || !isIosWebKit()) return;
  try {
    if (!iosSwitchLabel) {
      const id = "jeopardy-ios-haptic-switch";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = id;
      input.setAttribute("switch", "");
      input.setAttribute("aria-hidden", "true");
      input.tabIndex = -1;
      input.style.cssText =
        "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;";

      const label = document.createElement("label");
      label.htmlFor = id;
      label.setAttribute("aria-hidden", "true");
      label.style.cssText =
        "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;";

      document.body.appendChild(input);
      document.body.appendChild(label);
      iosSwitchLabel = label;
    }
    iosSwitchLabel.click();
  } catch {
    // Ignore on browsers that reject synthetic switch clicks
  }
}

export function vibratePattern(pattern: number | number[]): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(pattern);
      return;
    } catch {
      // Fall through silently
    }
  }
}

/** Crisp tactile tap inside a direct user gesture (Android vibrate + iOS 17.4+ Taptic click). */
export function hapticTap(durationMs = 25): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    vibratePattern(durationMs);
  } else {
    triggerIosTapticTap();
  }
}

/** Celebratory double-pulse when winning #1 in the buzzer race or getting promoted to active. */
export function hapticWinBuzz(): void {
  vibratePattern([45, 35, 95]);
}

/** Subtle pulse when landing #2/#3 in the buzz queue. */
export function hapticQueueBuzz(): void {
  vibratePattern(25);
}

/** Upbeat triple-pulse when AI Host rules your answer Correct. */
export function hapticCorrect(): void {
  vibratePattern([35, 30, 35, 30, 75]);
}

/** Distinct double-thud when AI Host rules your answer Incorrect. */
export function hapticWrong(): void {
  vibratePattern([85, 45, 85]);
}
