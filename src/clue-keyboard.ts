/*
 * iPhone browsers draw a bar with arrows and a "done" tick above the system keyboard, and a page
 * cannot remove it. It shows up for any focused form field, so on iPhone the clue input stays
 * hidden and is never focused: a look-alike field shows its text and these keys edit its value.
 */
import { getLang, t } from "./i18n.js";

export const usesOwnKeyboard = /iPhone|iPod/.test(navigator.userAgent);

type Layout = "he" | "en" | "symbols";

/* physical left-to-right order, as on the iPhone keyboard; "<" is backspace and "^" is shift */
const LETTERS: Record<Layout, string[]> = {
  he: ["קראטוןםפ'<", "שדגכעיחלךף", "זסבהנמצתץ"],
  en: ["qwertyuiop", "asdfghjkl", "^zxcvbnm<"],
  symbols: ["1234567890", "-/:;()₪&@\"", ".,?!'%+<"],
};
const REPEAT_DELAY = 420;
const REPEAT_EVERY = 65;

const root = document.documentElement;

interface Field {
  input: HTMLInputElement;
  wrap: HTMLElement;
  /** Shows the value again, with the caret before the character at this index. */
  paint: (at?: number) => void;
  caret: () => number;
}

const fields = new WeakMap<HTMLElement, Field>();
let active: Field | null = null;
let letters: "he" | "en" | null = null;
let layout: Layout = "he";
let shift = false;
let repeat = 0;

/* ---------- editing ---------- */

const setValue = (field: Field, value: string, caret: number) => {
  field.input.value = value;
  field.paint(caret);
  field.input.dispatchEvent(new Event("input", { bubbles: true }));
};

const insert = (text: string) => {
  if (!active) return;
  const { value, maxLength } = active.input;
  if (maxLength > 0 && value.length + text.length > maxLength) return;
  const at = active.caret();
  setValue(active, value.slice(0, at) + text + value.slice(at), at + text.length);
};

const erase = () => {
  if (!active) return;
  const { value } = active.input;
  const at = active.caret();
  if (at > 0) setValue(active, value.slice(0, at - 1) + value.slice(at), at - 1);
};

const stopRepeat = () => clearTimeout(repeat);

const startErasing = () => {
  erase();
  const again = () => {
    erase();
    repeat = window.setTimeout(again, REPEAT_EVERY);
  };
  stopRepeat();
  repeat = window.setTimeout(again, REPEAT_DELAY);
};

/* ---------- keys ---------- */

const board = document.createElement("div");
board.className = "clue-keys";
board.dir = "ltr";
board.setAttribute("role", "group");

const setLayout = (next: Layout) => {
  layout = next;
  if (next !== "symbols") letters = next;
  shift = next === "en" && !active?.input.value;
  drawKeys();
};

const press = (key: string) => {
  if (key === "<") erase();
  else if (key === "^") { shift = !shift; paintShift(); }
  else if (key === "symbols") setLayout(layout === "symbols" ? letters! : "symbols");
  else if (key === "lang") setLayout(letters === "he" ? "en" : "he");
  else if (key === "send") active?.wrap.closest("form, .q-card, #clue-input-wrap")?.querySelector<HTMLElement>(".btn.primary")?.click();
  else {
    insert(shift ? key.toUpperCase() : key);
    if (shift) { shift = false; paintShift(); }
    /* back to the letters after the character that ends a visit to the symbols */
    if (layout === "symbols" && (key === " " || key === "'")) setLayout(letters!);
  }
};

const makeKey = (key: string, face: string, cls = "", label = face) => {
  const el = document.createElement("button");
  el.type = "button";
  el.className = `key ${cls}`;
  el.dataset.key = key;
  el.setAttribute("aria-label", label);
  const cap = document.createElement("span");
  cap.textContent = face;
  el.append(cap);
  return el;
};

const paintShift = () => {
  board.classList.toggle("shifted", shift);
  board.querySelector('[data-key="^"]')?.setAttribute("aria-pressed", String(shift));
};

const drawKeys = () => {
  const rows = LETTERS[layout].map((keys) => {
    const row = document.createElement("div");
    row.className = "key-row";
    row.append(...[...keys].map((key) =>
      key === "<" ? makeKey(key, "⌫", "wide dim", t("Delete", "מחיקה"))
      : key === "^" ? makeKey(key, "⇧", "wide dim", t("Shift", "אות גדולה"))
      : makeKey(key, key, "char")));
    return row;
  });
  const last = document.createElement("div");
  last.className = "key-row";
  const symbols = layout === "symbols";
  const other = letters === "he" ? "EN" : "עב";
  last.append(
    makeKey("symbols", symbols ? (letters === "he" ? "אבג" : "ABC") : "123", "side dim", symbols ? t("Letters", "אותיות") : t("Numbers and symbols", "מספרים וסימנים")),
    makeKey("lang", other, "side dim", letters === "he" ? "English" : "עברית"),
    makeKey(" ", letters === "he" ? "רווח" : "space", "space"),
    makeKey("send", t("Send", "שליחה"), "send", t("Send clue", "שליחת הרמז")),
  );
  board.replaceChildren(...rows, last);
  board.setAttribute("aria-label", t("Keyboard", "מקלדת"));
  paintShift();
};

const keyOf = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>(".key") : null);

/* keys act when touched, not when released, so fast typing with two thumbs loses nothing */
let touchedAt = -Infinity;
board.addEventListener("pointerdown", (e) => {
  const el = keyOf(e);
  if (!el || e.button !== 0) return;
  const key = el.dataset.key!;
  stopRepeat();
  /* sending waits for the click: the card must not change under a finger that is still down */
  if (key === "send") return;
  touchedAt = e.timeStamp;
  el.classList.add("down");
  if (key === "<") startErasing();
  else press(key);
});
const release = (e: Event) => {
  stopRepeat();
  if (keyOf(e)) touchedAt = e.timeStamp;
  board.querySelectorAll(".down").forEach((el) => el.classList.remove("down"));
};
window.addEventListener("pointerup", release);
window.addEventListener("pointercancel", release);
/* other keys answer a click only with no touch before it: VoiceOver or a hardware keyboard */
board.addEventListener("click", (e) => {
  const key = keyOf(e)?.dataset.key;
  if (key && (key === "send" || e.timeStamp - touchedAt > 600)) press(key);
});
board.addEventListener("contextmenu", (e) => e.preventDefault());

/* ---------- open and close ---------- */

/** The page is sized to what the keys leave free; the rest of the typing layout is in the CSS. */
const measure = () => {
  if (!active) return;
  root.style.setProperty("--visible-h", `${window.innerHeight - board.offsetHeight}px`);
  root.style.setProperty("--visible-top", "0px");
};

/* the clue was sent, skipped or taken away with its screen */
const gone = new MutationObserver(() => {
  if (active && !active.wrap.getClientRects().length) close();
});

const open = (field: Field, caret = field.input.value.length) => {
  const fresh = !active;
  active?.wrap.classList.remove("active");
  active = field;
  field.wrap.classList.add("active");
  if (fresh || !field.input.value) setLayout(letters ?? getLang());
  if (fresh) {
    document.body.append(board);
    root.classList.add("typing");
    window.scrollTo(0, 0);
    gone.observe(document.getElementById("app")!, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  }
  measure();
  field.paint(caret);
};

const close = () => {
  stopRepeat();
  gone.disconnect();
  active?.wrap.classList.remove("active");
  active = null;
  board.remove();
  root.classList.remove("typing");
};

export const isTypingIn = (el: HTMLElement): boolean => !!active && el.contains(active.wrap);

/** Moves the open keyboard on to the clue field inside `el`, if there is one. */
export const typeIn = (el: HTMLElement): void => {
  const wrap = el.querySelector<HTMLElement>(".clue-field");
  const field = wrap && fields.get(wrap);
  if (field) open(field);
};

/* ---------- the field ---------- */

const isHebrew = (ch: string) => /[\u0590-\u05ff]/.test(ch);

/** The caret index nearest to a tap, for text that may mix both writing directions. */
const caretAt = (texts: Text[], x: number, rtl: boolean): number => {
  let best = 0;
  let nearest = Infinity;
  let offset = 0;
  const range = document.createRange();
  for (const node of texts) {
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const box = range.getBoundingClientRect();
      const ch = node.data[i];
      const backwards = isHebrew(ch) || (rtl && !/[a-z0-9]/i.test(ch));
      for (const [edge, after] of [[box.left, backwards], [box.right, !backwards]] as const) {
        const far = Math.abs(edge - x);
        if (far < nearest) {
          nearest = far;
          best = offset + i + (after ? 1 : 0);
        }
      }
    }
    offset += node.length;
  }
  return best;
};

/** The element to place on the page for a clue input: on iPhone, a field that works with these keys. */
export const clueField = (input: HTMLInputElement): HTMLElement => {
  if (!usesOwnKeyboard) return input;
  const wrap = document.createElement("div");
  wrap.className = "clue-field";
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "textbox");
  const before = document.createTextNode("");
  const after = document.createTextNode("");
  const caret = document.createElement("i");
  const line = document.createElement("div");
  line.className = "clue-line";
  line.append(before, caret, after);
  const placeholder = document.createElement("span");
  placeholder.className = "clue-placeholder";

  let at = input.value.length;
  const paint = (next = at) => {
    const { value } = input;
    at = Math.min(next, value.length);
    before.data = value.slice(0, at);
    after.data = value.slice(at);
    placeholder.textContent = input.placeholder;
    placeholder.hidden = !!value;
    wrap.setAttribute("aria-label", `${input.getAttribute("aria-label") ?? t("Your clue", "הרמז שלך")}: ${value || input.placeholder}`);
    /* a clue longer than the field scrolls along with the caret */
    const box = line.getBoundingClientRect();
    const mark = caret.getBoundingClientRect();
    if (mark.left < box.left) line.scrollLeft -= box.left - mark.left + 12;
    else if (mark.right > box.right) line.scrollLeft += mark.right - box.right + 12;
  };
  const field: Field = { input, wrap, paint, caret: () => at };
  fields.set(wrap, field);

  input.hidden = true;
  input.addEventListener("input", () => paint());
  wrap.addEventListener("click", (e) => {
    /* inside a <label>, the tap would go on to the hidden input */
    e.preventDefault();
    open(field, e.detail ? caretAt([before, after], e.clientX, getComputedStyle(line).direction === "rtl") : undefined);
  });

  const slot = document.createComment("");
  input.replaceWith(slot);
  wrap.append(line, placeholder, input);
  slot.replaceWith(wrap);
  paint();
  return wrap;
};

export const watchOwnKeyboard = () => {
  window.addEventListener("resize", measure);
  /* Safari only sends taps on plain content to listeners below <body> */
  document.getElementById("app")!.addEventListener("click", (e) => {
    if (active && !(e.target as Element).closest("button, .clue-field")) close();
  });
};
