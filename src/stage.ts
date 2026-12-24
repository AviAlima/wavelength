/* Everything around the dial: colour worlds, the two background waves and full-screen moments. No game state lives here. */
import { reducedMotion } from "./fx.js";

/* ---------- colour worlds ---------- */

const THEMES = [
  { bg: "#2a1163", deep: "#160738", a: "#ffb52e", b: "#ff4f8b" },
  { bg: "#07405c", deep: "#04202f", a: "#2ee6c0", b: "#ffd23f" },
  { bg: "#5a1238", deep: "#2c071b", a: "#ff8a4c", b: "#6fe3ff" },
  { bg: "#0a4a3f", deep: "#04261f", a: "#c3f04a", b: "#ff7ab8" },
  { bg: "#1a2c8f", deep: "#0b1447", a: "#55c8ff", b: "#ff9d3c" },
  { bg: "#47125c", deep: "#22062e", a: "#c98bff", b: "#58efb0" },
];
let theme = THEMES[0];

const applyTheme = (next: (typeof THEMES)[number]) => {
  theme = next;
  const s = document.documentElement.style;
  s.setProperty("--bg", next.bg);
  s.setProperty("--deep", next.deep);
  s.setProperty("--a", next.a);
  s.setProperty("--b", next.b);
};

/** Every question gets its own colours, and all players see the same ones. */
export const themeFor = (seed: string): void => {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  applyTheme(THEMES[h % THEMES.length]);
};
export const homeTheme = (): void => applyTheme(THEMES[0]);

/* ---------- the two waves: out of step, until the players are in sync ---------- */

const canvas = document.getElementById("waves") as HTMLCanvasElement;
const g = canvas.getContext("2d");
let sync = 0;
let syncGoal = 0;
let energy = 0;
let phase = 0;
let lastFrame = 0;

const resize = () => {
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
};

const drawWaves = () => {
  if (!g) return;
  const { width: w, height: h } = canvas;
  g.clearRect(0, 0, w, h);
  const amp = h * (0.13 + 0.1 * energy + 0.07 * sync);
  const apart = 1 - sync;
  g.lineCap = "round";
  g.lineWidth = Math.max(4, w / 90) * (1 + sync * 0.5);
  [theme.a, theme.b].forEach((color, i) => {
    const dir = i ? 1 : -1;
    g.strokeStyle = color;
    g.beginPath();
    for (let s = 0; s <= 48; s++) {
      const x = (s / 48) * w;
      const k = (s / 48) * Math.PI * 2;
      const y = h / 2 + dir * apart * h * 0.09 + amp * Math.sin(k * (1.6 + dir * apart * 0.35) + phase * (1 + dir * apart * 0.3) + dir * apart * 1.1);
      if (s) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  });
};

const frame = (now: number) => {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  phase += dt * (1.1 + energy * 5);
  energy = Math.max(0, energy - dt * 1.4);
  sync += (syncGoal - sync) * Math.min(1, dt * 4);
  drawWaves();
  requestAnimationFrame(frame);
};

resize();
window.addEventListener("resize", () => { resize(); drawWaves(); });
if (reducedMotion()) drawWaves();
else requestAnimationFrame(frame);

/** 0: each wave on its own. 1: one shared wave. */
export const setWaveSync = (v: number): void => { syncGoal = v; };
export const stirWaves = (v: number): void => { energy = Math.min(1, energy + v); };

/* ---------- full-screen moments: they never block taps and always clean up ---------- */

const overlay = (cls: string, ms: number, ...children: Node[]): void => {
  if (reducedMotion() || document.hidden) return;
  document.querySelectorAll(`.${cls}`).forEach((el) => el.remove());
  const el = document.createElement("div");
  el.className = `overlay ${cls}`;
  el.setAttribute("aria-hidden", "true");
  el.append(...children);
  document.body.append(el);
  setTimeout(() => el.remove(), ms);
};

const el = (cls: string, text = ""): HTMLElement => {
  const node = document.createElement("div");
  node.className = cls;
  node.textContent = text;
  return node;
};

export const bigMoment = (text: string): void => overlay("moment", 1500, el("rays"), el("moment-text", text));

export const flash = (): void => overlay("flash", 500);

export const intro = (icons: string[], title: string): void => {
  const row = el("intro-cast");
  icons.forEach((icon, i) => {
    const a = el("intro-avatar", icon);
    a.style.setProperty("--i", String(i));
    a.style.setProperty("--from", i % 2 ? "60vw" : "-60vw");
    row.append(a);
  });
  overlay("intro", 1900, row, el("intro-title", title));
};

export const toast = (text: string): void => overlay("toast", 2200, el("toast-text", text));

export const clearOverlays = (): void => document.querySelectorAll(".overlay").forEach((node) => node.remove());

/** Send a "+4" from the dial up to the score. */
export const flyPoints = (from: Element, to: Element, text: string): void => {
  if (reducedMotion() || document.hidden) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const node = el("fly", text);
  document.body.append(node);
  const at = (r: DOMRect) => `translate(${r.left + r.width / 2}px, ${r.top + r.height / 2}px) translate(-50%, -50%)`;
  node.animate(
    [
      { transform: `${at(a)} scale(.6)`, opacity: 0 },
      { transform: `${at(a)} translateY(-30px) scale(1.5)`, opacity: 1, offset: 0.35 },
      { transform: `${at(b)} scale(.5)`, opacity: 0.9 },
    ],
    { duration: 650, easing: "cubic-bezier(.5,0,.4,1)" },
  ).onfinish = () => node.remove();
};

/** A reaction that floats up the screen with the face of whoever sent it. */
export const floatReaction = (emoji: string, avatar: string): void => {
  if (document.hidden) return;
  const node = el("reaction", emoji);
  node.append(el("reaction-from", avatar));
  node.style.left = `${15 + Math.random() * 70}%`;
  document.body.append(node);
  if (reducedMotion()) {
    setTimeout(() => node.remove(), 1500);
    return;
  }
  const drift = Math.random() * 90 - 45;
  node.animate(
    [
      { transform: "translate(-50%, 40px) scale(.2) rotate(-20deg)", opacity: 0 },
      { transform: `translate(calc(-50% + ${drift / 2}px), -90px) scale(1.25) rotate(10deg)`, opacity: 1, offset: 0.2 },
      { transform: `translate(calc(-50% - ${drift / 2}px), -38vh) scale(1) rotate(-8deg)`, opacity: 1, offset: 0.7 },
      { transform: `translate(calc(-50% + ${drift}px), -58vh) scale(.9) rotate(6deg)`, opacity: 0 },
    ],
    { duration: 2400, easing: "ease-out" },
  ).onfinish = () => node.remove();
};
