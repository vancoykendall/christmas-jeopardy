let audioCtx: AudioContext | null = null;
let audioUnlocked = false;

function getCtx(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

export function unlockAudioContext(): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  if (!audioUnlocked) {
    audioUnlocked = true;
    try {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    } catch {}
  }
}

function playNotes(
  notes: Array<{ f: number; t: number; d: number; v?: number; type?: OscillatorType }>
): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const n of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = n.type || "triangle";
    osc.frequency.setValueAtTime(n.f, now + n.t);
    gain.gain.setValueAtTime(n.v ?? 0.14, now + n.t);
    gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + n.t);
    osc.stop(now + n.t + n.d + 0.02);
  }
}

export function sfxOpenClue(enabled: boolean): void {
  if (!enabled) return;
  playNotes([
    { f: 523.25, t: 0, d: 0.14, v: 0.11 },
    { f: 659.25, t: 0.07, d: 0.18, v: 0.12 },
  ]);
}

export function sfxBuzz(enabled: boolean, isFirst: boolean): void {
  if (!enabled) return;
  if (isFirst) {
    playNotes([
      { f: 587.33, t: 0, d: 0.25, v: 0.16 },
      { f: 880, t: 0.055, d: 0.3, v: 0.16 },
      { f: 1174.66, t: 0.11, d: 0.38, v: 0.14 },
    ]);
  } else {
    playNotes([{ f: 523.25, t: 0, d: 0.12, v: 0.06, type: "sine" }]);
  }
}

export function sfxDailyDouble(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  // Classic Jeopardy-style shimmering laser + festive chime
  const sweep = [440, 554.37, 659.25, 880, 1108.73, 1318.51];
  sweep.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = i % 2 === 0 ? "sawtooth" : "triangle";
    osc.frequency.setValueAtTime(freq, now + i * 0.08);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.15, now + i * 0.08 + 0.14);
    gain.gain.setValueAtTime(0.09, now + i * 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + i * 0.08);
    osc.stop(now + i * 0.08 + 0.38);
  });
}

export function sfxCorrect(enabled: boolean): void {
  if (!enabled) return;
  playNotes([
    { f: 523.25, t: 0, d: 0.16, v: 0.13 },
    { f: 659.25, t: 0.08, d: 0.16, v: 0.14 },
    { f: 783.99, t: 0.16, d: 0.28, v: 0.15 },
    { f: 1046.5, t: 0.24, d: 0.42, v: 0.15 },
  ]);
}

export function sfxWrong(enabled: boolean): void {
  if (!enabled) return;
  playNotes([
    { f: 220, t: 0, d: 0.2, v: 0.14, type: "sawtooth" },
    { f: 174.61, t: 0.14, d: 0.3, v: 0.13, type: "sawtooth" },
  ]);
}

export function sfxReveal(enabled: boolean): void {
  if (!enabled) return;
  playNotes([
    { f: 440, t: 0, d: 0.16, v: 0.11 },
    { f: 554.37, t: 0.08, d: 0.22, v: 0.12 },
    { f: 659.25, t: 0.16, d: 0.35, v: 0.13 },
  ]);
}
