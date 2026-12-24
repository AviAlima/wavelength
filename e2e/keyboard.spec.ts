import { test, expect, type Page } from "@playwright/test";
import { createRoom, joinRoom, deleteRoom, openHome } from "./helpers";

/**
 * Phones slide the keyboard over the page: only the visual viewport shrinks (and may shift),
 * while the page keeps its size. No emulator does that, so the test plays the browser's part.
 */
async function fakeKeyboard(page: Page) {
  await page.addInitScript(() => {
    const view = new EventTarget() as EventTarget & Record<string, unknown>;
    let covered = 0;
    let top = 0;
    Object.defineProperties(view, {
      height: { get: () => window.innerHeight - covered },
      width: { get: () => window.innerWidth },
      offsetTop: { get: () => top },
      scale: { get: () => 1 },
    });
    Object.defineProperty(window, "visualViewport", { value: view });
    (window as any).setKeyboard = (height: number, shift = 0) => {
      covered = height;
      top = shift;
      view.dispatchEvent(new Event("resize"));
    };
  });
}

const setKeyboard = (page: Page, height: number, shift = 0) =>
  page.evaluate(([h, s]) => (window as any).setKeyboard(h, s), [height, shift]);

test("with the phone keyboard open, the dial, the clue and Send all stay in sight", async ({ browser }) => {
  const phone = { viewport: { width: 375, height: 660 }, hasTouch: true, isMobile: true };
  const ctxHost = await browser.newContext(phone);
  const ctxGuest = await browser.newContext(phone);
  const host = await ctxHost.newPage();
  const guest = await ctxGuest.newPage();
  let code: string | undefined;
  try {
    await fakeKeyboard(host);
    await openHome(host, "Avi");
    code = await createRoom(host, null, { collective: true });
    await openHome(guest, "Babi");
    await joinRoom(guest, code);
    await host.tap("#btn-start");

    const card = host.locator("#collect-list .q-card:not(.q-ghost)");
    const input = card.locator("input");
    const send = card.locator(".btn.primary");
    await input.tap();
    await expect(host.locator("html")).not.toHaveClass(/typing/);
    await setKeyboard(host, 320, 90);
    await expect(host.locator("html")).toHaveClass(/typing/);

    const inSight = async () => {
      for (const part of [card.locator(".badge"), card.locator(".dial-bar"), card.locator(".spec-labels"), input, send]) {
        await expect.poll(async () => {
          const box = (await part.boundingBox())!;
          return box.y >= 90 && box.y + box.height <= 90 + 340 && box.x >= 0 && box.x + box.width <= 375;
        }).toBe(true);
      }
    };
    await inSight();

    /* the keyboard and the layout carry over to the next clue */
    await input.fill("first");
    await send.tap();
    await expect(host.locator("#collect-progress")).toHaveText(/Spectrum 2 of/);
    await expect(input).toBeFocused();
    await expect(host.locator("html")).toHaveClass(/typing/);
    await inSight();

    /* a tap outside puts the keyboard away and brings the full screen back */
    await input.fill("half");
    await card.locator(".dial-bar").tap();
    await expect(input).not.toBeFocused();
    await setKeyboard(host, 0);
    await expect(host.locator("html")).not.toHaveClass(/typing/);
    await expect(card.locator(".card-actions .btn").nth(1)).toBeVisible();
    await expect(input).toHaveValue("half");
  } finally {
    await ctxHost.close();
    await ctxGuest.close();
    if (code) await deleteRoom(code);
  }
});

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

test("on iPhone the game brings its own keyboard and never focuses a form field", async ({ browser }) => {
  const phone = { viewport: { width: 375, height: 660 }, hasTouch: true, isMobile: true };
  const ctxHost = await browser.newContext({ ...phone, userAgent: IPHONE });
  const ctxGuest = await browser.newContext(phone);
  const host = await ctxHost.newPage();
  const guest = await ctxGuest.newPage();
  let code: string | undefined;
  try {
    await openHome(host, "Avi");
    code = await createRoom(host, null, { collective: true });
    await openHome(guest, "Babi");
    await joinRoom(guest, code);
    await host.tap("#btn-start");

    const card = host.locator("#collect-list .q-card:not(.q-ghost)");
    const field = card.locator(".clue-field");
    const line = field.locator(".clue-line");
    const input = card.locator("input");
    const send = card.locator(".btn.primary");
    const keys = host.locator(".clue-keys");
    const key = (k: string) => keys.locator(`.key[data-key="${k}"]`);
    const type = async (text: string) => { for (const k of text) await key(k).tap(); };
    const noNativeKeyboard = async () =>
      expect(await host.evaluate(() => document.activeElement?.matches("input, textarea, select, [contenteditable]"))).toBe(false);

    await expect(input).toBeHidden();
    await expect(keys).toHaveCount(0);
    await field.tap();
    await expect(keys).toBeVisible();
    await noNativeKeyboard();

    const inSight = async () => {
      for (const part of [card.locator(".badge"), card.locator(".dial-bar"), card.locator(".spec-labels"), field, send]) {
        await expect.poll(async () => {
          const box = (await part.boundingBox())!;
          const top = (await keys.boundingBox())!.y;
          return box.y >= 0 && box.y + box.height <= top && box.x >= 0 && box.x + box.width <= 375;
        }).toBe(true);
      }
    };
    await inSight();

    /* English: a capital first letter, then symbols and back, then Hebrew in the same clue */
    await type("hi");
    await key("symbols").tap();
    await type("5! ");
    await key("lang").tap();
    await type("שלום");
    await expect(input).toHaveValue("Hi5! שלום");
    await expect(line).toHaveText("Hi5! שלום");
    await key("<").tap();
    await expect(input).toHaveValue("Hi5! שלו");

    /* a held delete key empties the field */
    const del = (await key("<").boundingBox())!;
    await host.mouse.move(del.x + del.width / 2, del.y + del.height / 2);
    await host.mouse.down();
    await expect(input).toHaveValue("");
    await host.mouse.up();
    await expect(send).toBeDisabled();

    /* a tap inside the text moves the caret there */
    await key("lang").tap();
    await type("cat");
    const start = await line.evaluate((el) => {
      const range = document.createRange();
      range.setStart(el.firstChild!, 0);
      range.setEnd(el.firstChild!, 1);
      const box = range.getBoundingClientRect();
      return { x: box.left + 1, y: box.top + box.height / 2 };
    });
    await host.touchscreen.tap(start.x, start.y);
    await type("a ");
    await expect(input).toHaveValue(/^a cat$/i);

    /* no more than the input allows */
    await type("x".repeat(60));
    expect((await input.inputValue()).length).toBe(60);

    /* sending from the keyboard moves on to the next clue with the keys still open */
    await key("send").tap();
    await expect(host.locator("#collect-progress")).toHaveText(/Spectrum 2 of/);
    await expect(keys).toBeVisible();
    await expect(field).toHaveClass(/active/);
    await expect(input).toHaveValue("");
    await inSight();
    await noNativeKeyboard();

    /* a tap outside puts the keyboard away and keeps the draft */
    await type("half");
    await card.locator(".dial-bar").tap();
    await expect(keys).toHaveCount(0);
    await expect(host.locator("html")).not.toHaveClass(/typing/);
    await expect(input).toHaveValue(/^half$/i);

    /* it also leaves with its screen */
    await field.tap();
    await expect(keys).toBeVisible();
    await guest.locator("#btn-leave-collect").tap();
    await guest.locator("#btn-confirm-leave").tap();
    await expect(host.locator("#screen-collect")).toBeHidden();
    await expect(keys).toHaveCount(0);
  } finally {
    await ctxHost.close();
    await ctxGuest.close();
    if (code) await deleteRoom(code);
  }
});
