/*
 * Phone browsers slide the keyboard over the page and leave its layout alone, so the dial
 * scrolls away while a clue is being written. While the keyboard is open during play, the
 * page is sized to the part that is still visible: `html.typing`, --visible-h and --visible-top.
 */

import { usesOwnKeyboard, watchOwnKeyboard } from "./clue-keyboard.js";

/** Smaller changes are the browser's own bars coming and going. */
const KEYBOARD_MIN = 120;

const root = document.documentElement;
const view = window.visualViewport;

const clueInput = (): HTMLInputElement | null => {
  const el = document.activeElement;
  return el instanceof HTMLInputElement && el.matches(".screen input:not([type])") && el.closest("#screen-game, #screen-collect, #screen-party") ? el : null;
};

export const watchKeyboard = () => {
  if (usesOwnKeyboard) return watchOwnKeyboard();
  if (!view || !window.matchMedia("(any-pointer: coarse)").matches) return;
  const visible = () => view.height * view.scale;
  let width = window.innerWidth;
  let tallest = Math.max(window.innerHeight, visible());

  const update = () => {
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      tallest = 0;
    }
    /* innerHeight shrinks with the keyboard in some browsers, so remember the tallest seen */
    tallest = Math.max(tallest, window.innerHeight, visible());
    const open = tallest - visible() > KEYBOARD_MIN;
    const typing = open && view.scale < 1.05 && clueInput() !== null;
    root.style.setProperty("--visible-h", `${view.height}px`);
    root.style.setProperty("--visible-top", `${view.offsetTop}px`);
    if (typing === root.classList.contains("typing")) return;
    root.classList.toggle("typing", typing);
    window.scrollTo(0, 0);
  };

  view.addEventListener("resize", update);
  view.addEventListener("scroll", update);
  document.addEventListener("focusin", update);
  /* the next clue takes the focus over right away; wait for it before leaving the typing layout */
  document.addEventListener("focusout", () => setTimeout(update, 80));

  /* a tap on a button must not close the keyboard first: the layout would move from under the finger */
  document.addEventListener("mousedown", (e) => {
    if (root.classList.contains("typing") && (e.target as Element).closest("button")) e.preventDefault();
  });
  /* a tap anywhere else puts the keyboard away */
  document.addEventListener("click", (e) => {
    if (root.classList.contains("typing") && !(e.target as Element).closest("button, input, label, .modal")) clueInput()?.blur();
  });
};
