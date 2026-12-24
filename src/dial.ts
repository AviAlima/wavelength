/* The game's centrepiece: a half-circle dial with a needle, a scoring wedge and a shutter that hides it.
   Values run 0 (far left) to 100 (far right); on screen that is -90deg to 90deg from straight up. */

const NS = "http://www.w3.org/2000/svg";
const CX = 200;
const CY = 205;
const FACE = 184;
const TIP = 174;
/** Wide enough for the bullseye and its number, too small for the whole target. */
const SPY_R = 46;
/* half-widths in dial units; they must follow pointsFor */
const BANDS = [
  { pts: 1, half: 30, at: 25 },
  { pts: 2, half: 20, at: 16 },
  { pts: 3, half: 12, at: 9 },
  { pts: 4, half: 6, at: 0 },
];

const angle = (v: number): number => (v - 50) * 1.8;
const point = (r: number, deg: number): string => {
  const a = (deg * Math.PI) / 180;
  return `${(CX + r * Math.sin(a)).toFixed(2)} ${(CY - r * Math.cos(a)).toFixed(2)}`;
};
const sector = (r: number, half: number): string =>
  `M${CX} ${CY} L${point(r, -half)} A${r} ${r} 0 0 1 ${point(r, half)} Z`;

const svg = (tag: string, attrs: Record<string, string | number> = {}, ...children: (Element | string)[]): SVGElement => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
};

export interface DialOptions {
  /** Where the needle points; leave out for a dial without one. */
  needle?: number;
  /** Shown at the tip of the needle. */
  icon?: string;
  /** Only pass this when this player may know it: it ends up in the page. */
  target?: number;
  /** closed: hidden behind the shutter. peek: the shutter opens as the dial appears. open: no shutter.
      spy: closed, but holding a finger on it opens a small spyhole; needs `spyLabel`. */
  shutter: "closed" | "peek" | "open" | "spy";
  spyLabel?: string;
  guesses?: { value: number; icon: string; label: string }[];
}

export interface Dial {
  el: HTMLElement;
  bar: HTMLElement;
  needle: SVGElement | null;
  target: SVGElement | null;
  setNeedle: (v: number) => void;
}

let serial = 0;

const tip = (icon: string, r: number): SVGElement => {
  const text = svg("text", { x: CX, y: CY - r, "text-anchor": "middle", "dominant-baseline": "central", "font-size": 25 }, icon);
  const g = svg("g", { class: "dial-tip" }, svg("circle", { cx: CX, cy: CY - r, r: 21 }), text);
  g.style.transformOrigin = `${CX}px ${CY - r}px`;
  return g;
};

const targetWedge = (v: number): SVGElement => {
  const g = svg("g", { class: "dial-target" });
  for (const b of BANDS) g.append(svg("path", { class: `band band-${b.pts}`, "data-band": b.pts, d: sector(FACE + 4, b.half * 1.8) }));
  for (const b of BANDS) {
    for (const side of b.at ? [-1, 1] : [1]) {
      const label = svg("text", { x: CX, y: CY - 128, "text-anchor": "middle", class: "band-label" }, String(b.pts));
      label.setAttribute("transform", `rotate(${side * b.at * 1.8} ${CX} ${CY})`);
      g.append(label);
    }
  }
  g.style.setProperty("--ang", `${angle(v)}deg`);
  return g;
};

export const createDial = (o: DialOptions): Dial => {
  const id = `dial${++serial}`;
  const root = svg("svg", { viewBox: "0 0 400 236", "aria-hidden": "true" });
  root.append(
    svg("defs", {},
      svg("clipPath", { id: `${id}c` }, svg("path", { d: sector(FACE, 90) })),
      svg("linearGradient", { id: `${id}g`, x1: 0, x2: 1, y1: 0, y2: 0 },
        svg("stop", { offset: 0, class: "stop-a" }), svg("stop", { offset: 1, class: "stop-b" })),
    ),
    svg("path", { class: "dial-rim", d: `${sector(198, 90)}` }),
  );
  const inside = svg("g", { "clip-path": `url(#${id}c)` }, svg("path", { class: "dial-face", d: sector(FACE, 90) }));
  for (let i = 1; i < 20; i++) {
    inside.append(svg("path", { class: "dial-tick", d: `M${point(FACE, i * 9 - 90)} L${point(i % 5 ? 172 : 160, i * 9 - 90)}` }));
  }
  const target = o.target === undefined ? null : targetWedge(o.target);
  if (target) inside.append(target);
  if (o.shutter !== "open") {
    const shutter = svg("g", { class: "dial-shutter" }, svg("path", { d: sector(FACE + 3, 90), fill: `url(#${id}g)` }));
    for (const r of [60, 88, 116, 144, 172]) shutter.append(svg("path", { class: "shutter-ring", d: `M${point(r, -90)} A${r} ${r} 0 0 1 ${point(r, 90)}` }));
    /* turn so that the side holding the target is uncovered last */
    shutter.style.setProperty("--open", `${(o.target ?? 50) >= 50 ? 180 : -180}deg`);
    if (o.shutter === "spy") {
      shutter.setAttribute("mask", `url(#${id}m)`);
      root.append(svg("mask", { id: `${id}m`, maskUnits: "userSpaceOnUse", x: 0, y: 0, width: 400, height: 236 },
        svg("rect", { width: 400, height: 236, fill: "#fff" }),
        svg("g", { class: "spy-at" }, svg("circle", { class: "spy-hole", r: SPY_R, fill: "#000" }))));
    }
    inside.append(shutter);
    if (o.shutter === "spy") inside.append(svg("g", { class: "spy-at" }, svg("circle", { class: "spy-hole spy-ring", r: SPY_R })));
  }
  root.append(inside);

  const stacked: number[] = [];
  for (const g of o.guesses ?? []) {
    const r = TIP - 40 * stacked.filter((v) => Math.abs(v - g.value) < 8).length;
    stacked.push(g.value);
    const mark = svg("g", { class: "player-guess" },
      svg("title", {}, g.label),
      svg("path", { class: "guess-line", d: `M${CX} ${CY} L${CX} ${CY - r}` }), tip(g.icon, r));
    mark.style.setProperty("--ang", `${angle(g.value)}deg`);
    root.append(mark);
  }

  let needle: SVGElement | null = null;
  if (o.needle !== undefined) {
    needle = svg("g", { class: "dial-needle" }, svg("path", { class: "needle-body", d: `M${CX - 8} ${CY} L${CX - 2.5} ${CY - TIP} L${CX + 2.5} ${CY - TIP} L${CX + 8} ${CY} Z` }));
    if (o.icon) needle.append(tip(o.icon, TIP));
    root.append(needle);
  }
  root.append(svg("circle", { class: "dial-hub", cx: CX, cy: CY, r: 25 }), svg("circle", { class: "dial-hub-dot", cx: CX, cy: CY, r: 9 }));

  const bar = document.createElement("div");
  bar.className = "dial-bar";
  bar.append(root);
  const el = document.createElement("div");
  el.className = `dial ${o.shutter === "peek" ? "peek" : ""}`;
  el.append(bar);
  const setNeedle = (v: number) => {
    if (!needle) return;
    needle.style.setProperty("--ang", `${angle(v)}deg`);
    needle.dataset.value = String(Math.round(v));
  };
  if (o.needle !== undefined) setNeedle(o.needle);
  if (o.shutter === "spy") bindSpyhole(el, bar, o.target ?? 50, o.spyLabel ?? "");
  return { el, bar, needle, target, setNeedle };
};

/** Hold a finger on the closed dial and a small hole follows it; letting go closes it. Silent on purpose. */
const bindSpyhole = (el: HTMLElement, bar: HTMLElement, target: number, label: string): void => {
  el.classList.add("spy");
  const place = (x: number, y: number) =>
    bar.querySelectorAll(".spy-at").forEach((g) => g.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`));
  const follow = (e: PointerEvent) => {
    const r = bar.getBoundingClientRect();
    const scale = 400 / r.width;
    /* above the finger, which would cover it otherwise */
    const lift = e.pointerType === "touch" ? 62 : 0;
    place((e.clientX - r.left) * scale, Math.max(SPY_R / 2, Math.min(CY - 10, (e.clientY - r.top) * scale - lift)));
  };
  const show = (on: boolean) => el.classList.toggle("spying", on);
  let pointer: number | null = null;
  bar.addEventListener("pointerdown", (e) => {
    if (pointer !== null || e.button !== 0) return;
    pointer = e.pointerId;
    bar.setPointerCapture(e.pointerId);
    follow(e);
    show(true);
  });
  bar.addEventListener("pointermove", (e) => { if (e.pointerId === pointer) follow(e); });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    show(false);
  };
  bar.addEventListener("pointerup", end);
  bar.addEventListener("pointercancel", end);
  bar.addEventListener("contextmenu", (e) => e.preventDefault());

  bar.tabIndex = 0;
  bar.setAttribute("role", "button");
  bar.setAttribute("aria-label", label);
  bar.addEventListener("keydown", (e) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    const a = (angle(target) * Math.PI) / 180;
    place(CX + 128 * Math.sin(a), CY - 128 * Math.cos(a));
    show(true);
  });
  bar.addEventListener("keyup", () => show(false));
  bar.addEventListener("blur", () => show(false));
};

export const moveTarget = (dial: Dial, v: number): void => dial.target?.style.setProperty("--ang", `${angle(v)}deg`);

/** Let the needle hunt around the dial before it settles on `to`. */
export const swingNeedle = (dial: Dial, to: number, ms: number): void => {
  const { needle } = dial;
  if (!needle) return;
  dial.setNeedle(to);
  const stops = [50, 18, 84, 30, 74, to > 50 ? to - 16 : to + 16, to];
  const frames = (sign: number) => stops.map((v) => ({ transform: `rotate(${sign * angle(v)}deg)`, easing: "ease-in-out" }));
  needle.animate(frames(1), { duration: ms });
  needle.querySelector(".dial-tip")?.animate(frames(-1), { duration: ms });
};

interface BindOptions {
  enabled: () => boolean;
  onMove: (v: number) => void;
  onTick: () => void;
  onRelease?: () => void;
  /** Accessible name; when set, the dial itself is a keyboard slider. */
  label?: string;
}

/** Turn the needle by dragging or tapping anywhere on the dial. A tap springs into place; a drag follows the finger. */
export const bindDial = (dial: Dial, o: BindOptions): void => {
  const { bar } = dial;
  dial.el.classList.add("guessing");
  let pointer: number | null = null;
  let last = -1;
  const set = (v: number) => {
    o.onMove(v);
    bar.setAttribute("aria-valuenow", String(Math.round(v)));
    const tick = Math.round(v / 4);
    if (tick !== last) o.onTick();
    last = tick;
  };
  const move = (e: PointerEvent) => {
    const r = bar.getBoundingClientRect();
    const scale = 400 / r.width;
    const dx = (e.clientX - r.left) * scale - CX;
    const dy = CY - (e.clientY - r.top) * scale;
    if (Math.hypot(dx, dy) < 22) return;
    const deg = (Math.atan2(dx, Math.max(0, dy)) * 180) / Math.PI;
    set(Math.max(0, Math.min(100, 50 + deg / 1.8)));
  };
  bar.addEventListener("pointerdown", (e) => {
    if (pointer !== null || !o.enabled()) return;
    pointer = e.pointerId;
    bar.setPointerCapture(e.pointerId);
    move(e);
  });
  bar.addEventListener("pointermove", (e) => {
    if (e.pointerId !== pointer || !o.enabled()) return;
    bar.classList.add("dragging");
    move(e);
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    bar.classList.remove("dragging");
    o.onRelease?.();
  };
  bar.addEventListener("pointerup", end);
  bar.addEventListener("pointercancel", end);
  if (!o.label) return;
  bar.tabIndex = 0;
  bar.setAttribute("role", "slider");
  bar.setAttribute("aria-label", o.label);
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  bar.setAttribute("aria-valuenow", dial.needle?.dataset.value ?? "50");
  bar.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (!step || !o.enabled()) return;
    e.preventDefault();
    set(Math.max(0, Math.min(100, Number(dial.needle?.dataset.value ?? 50) + step)));
  });
};
