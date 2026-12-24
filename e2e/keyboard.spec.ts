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
