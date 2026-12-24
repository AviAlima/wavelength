/* Game feel: sound, vibration, confetti and small animation helpers. No game state lives here. */

const MUTE_KEY = "wave_muted";

let muted = localStorage.getItem(MUTE_KEY) === "1";
let ctx: AudioContext | null = null;

export const isMuted = (): boolean => muted;

export const setMuted = (v: boolean): void => {
  muted = v;
  localStorage.setItem(MUTE_KEY, v ? "1" : "0");
};

export const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Browsers only allow audio after a user gesture, so call this from input handlers. */
export const unlockAudio = (): void => {
  if (muted) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
  } catch {
    /* no audio support: the game stays silent */
  }
};

interface Tone {
  freq: number;
  to?: number;
  at?: number;
  dur?: number;
  vol?: number;
  type?: OscillatorType;
}

const play = (...tones: Tone[]): void => {
  if (muted || !ctx || ctx.state !== "running" || document.hidden) return;
  for (const { freq, to, at = 0, dur = 0.12, vol = 0.12, type = "sine" } of tones) {
    const start = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, start + dur);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(vol, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }
};

let noiseBuffer: AudioBuffer | null = null;

/** Filtered noise: drum hits and the rush of the shutter. */
const noise = (at: number, dur: number, vol: number, from: number, to = from): void => {
  if (muted || !ctx || ctx.state !== "running" || document.hidden) return;
  if (!noiseBuffer) {
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const start = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(from, start);
  filter.frequency.exponentialRampToValueAtTime(to, start + dur);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(vol, start + Math.min(0.02, dur / 3));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(start);
  src.stop(start + dur + 0.02);
};

const buzz = (pattern: number | number[]): void => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
};

const arpeggio = (freqs: number[], step: number, dur: number): Tone[] =>
  freqs.map((freq, i) => ({ freq, at: i * step, dur, vol: 0.13, type: "triangle" as const }));

const RESULT_TONES: Tone[][] = [
  [{ freq: 260, to: 130, dur: 0.45, type: "triangle" }],
  arpeggio([392, 440], 0.1, 0.18),
  arpeggio([440, 554], 0.1, 0.22),
  arpeggio([523, 659, 784], 0.09, 0.26),
  [
    ...arpeggio([523, 659, 784, 1047, 1319, 1568], 0.07, 0.45),
    ...[523, 659, 784, 1047].map((freq) => ({ freq, at: 0.46, dur: 1.1, vol: 0.09, type: "triangle" as const })),
    { freq: 131, at: 0.46, dur: 0.9, vol: 0.2 },
  ],
];
const RESULT_BUZZ: (number | number[])[] = [60, 25, [25, 40, 25], [25, 40, 40], [30, 40, 30, 40, 90]];

export const fx = {
  tap: () => { play({ freq: 520, to: 360, dur: 0.06, vol: 0.07 }); buzz(8); },
  tick: () => { play({ freq: 1100, dur: 0.025, vol: 0.035, type: "square" }); buzz(4); },
  swap: () => play({ freq: 240, to: 520, dur: 0.14, vol: 0.05 }),
  join: () => { play(...arpeggio([523, 784], 0.1, 0.2)); buzz([20, 40, 20]); },
  turn: () => { play(...arpeggio([659, 880], 0.12, 0.2)); buzz([30, 50, 30]); },
  /** Drum roll that swells until the shutter opens. */
  drum: (ms: number) => {
    const hits = Math.floor(ms / 50);
    for (let i = 0; i < hits; i++) noise(i * 0.05, 0.06, 0.05 + 0.2 * (i / hits) ** 2, 220);
    play({ freq: 70, to: 110, dur: ms / 1000, vol: 0.16, type: "triangle" });
    buzz(Array.from({ length: Math.floor(ms / 80) }, (_, i) => (i % 2 ? 50 : 12)));
  },
  open: (ms: number) => { noise(0, ms / 1000, 0.3, 300, 2600); play({ freq: 160, to: 640, dur: ms / 1000, vol: 0.08, type: "triangle" }); },
  slam: () => { noise(0, 0.25, 0.4, 160, 80); play({ freq: 150, to: 45, dur: 0.35, vol: 0.3 }); buzz([20, 30, 40]); },
  react: () => { play({ freq: 420, to: 900, dur: 0.12, vol: 0.08 }); buzz(12); },
  result: (pts: number) => { play(...RESULT_TONES[pts]); buzz(RESULT_BUZZ[pts]); },
  fanfare: () => { play(...arpeggio([523, 659, 784, 1047], 0.12, 0.45)); buzz([40, 50, 90]); },
};

/** Restart a one-shot CSS animation class. */
export const replay = (el: HTMLElement, cls: string): void => {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
};

export const countUp = (el: HTMLElement, to: number, fmt: (n: number) => string, ms = 600): void => {
  if (to <= 0 || reducedMotion()) {
    el.textContent = fmt(to);
    return;
  }
  const start = performance.now();
  const frame = (now: number) => {
    const p = Math.min(1, Math.max(0, (now - start) / ms));
    el.textContent = fmt(Math.round(to * (1 - (1 - p) ** 3)));
    if (p < 1 && el.isConnected) requestAnimationFrame(frame);
  };
  el.textContent = fmt(0);
  requestAnimationFrame(frame);
};

const CONFETTI_COLORS = ["#ffd23f", "#ff4f8b", "#2ee6c0", "#fff4dc", "#ff8a4c", "#55c8ff"];

/** Burst from the centre of `origin`; every piece removes itself. */
export const confetti = (origin: HTMLElement, count = 44): void => {
  if (reducedMotion() || document.hidden) return;
  const r = origin.getBoundingClientRect();
  for (let i = 0; i < count; i++) {
    const piece = document.createElement("i");
    piece.className = "confetti";
    piece.style.left = `${r.left + r.width / 2}px`;
    piece.style.top = `${r.top + r.height / 2}px`;
    piece.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    document.body.append(piece);
    const angle = Math.random() * Math.PI * 2;
    const dist = 70 + Math.random() * 150;
    const x = Math.cos(angle) * dist;
    const y = Math.sin(angle) * dist - 90;
    const spin = Math.random() * 900 - 450;
    piece.animate(
      [
        { transform: "translate(0, 0) scale(.4)", opacity: 1 },
        { transform: `translate(${x}px, ${y}px) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.4 },
        { transform: `translate(${x * 1.25}px, ${y + 300}px) rotate(${spin}deg)`, opacity: 0 },
      ],
      { duration: 1100 + Math.random() * 700, easing: "cubic-bezier(.15,.7,.4,1)" },
    ).onfinish = () => piece.remove();
  }
};
