import { test, expect, type Page } from "@playwright/test";
import { createRoom, joinRoom, deleteRoom, openHome, roomUrl } from "./helpers";
import { SPECTRA_BY_CATEGORY } from "../src/spectra.js";

function pointsFor(guess: number, target: number): number {
  const d = Math.abs(guess - target);
  if (d < 6) return 4;
  if (d < 12) return 3;
  if (d < 20) return 2;
  if (d < 30) return 1;
  return 0;
}

const num = (v: Record<string, string> | undefined): number =>
  Number(v?.doubleValue ?? v?.integerValue);

test("full round flow: clue -> guess -> reveal -> next round with alternating giver", async ({ browser }) => {
  const ctxHost = await browser.newContext();
  const ctxGuest = await browser.newContext();
  const host = await ctxHost.newPage();
  const guest = await ctxGuest.newPage();
  const codes: string[] = [];

  try {
    await openHome(host, "Avi");
    const code = await createRoom(host);
    codes.push(code);
    await openHome(guest, "Babi");
    await joinRoom(guest, code);
    await expect(host.locator("#btn-start")).toBeEnabled();
    await host.click("#btn-start");

    await expect(host.locator("#screen-game")).toBeVisible();
    await expect(guest.locator("#screen-game")).toBeVisible();

    const hostIsGiver = await host.locator("#giver-panel").isVisible();
    const guestIsGiver = await guest.locator("#giver-panel").isVisible();
    expect(hostIsGiver !== guestIsGiver).toBeTruthy();

    const giver = hostIsGiver ? host : guest;
    const guesser = hostIsGiver ? guest : host;

    await expect(giver.locator("#game-status")).toHaveAttribute("data-tone", "action");
    await expect(guesser.locator("#game-status")).toHaveAttribute("data-tone", "waiting");
    await expect(giver.locator("#clue-input-wrap")).toBeVisible();
    await expect(giver.locator("#target-marker")).toBeVisible();
    await expect(guesser.locator("#guess-wait")).toBeVisible();
    const specLeft = await giver.textContent("#spec-left");
    await expect(guesser.locator("#spec-left")).toHaveText(specLeft!);

    await giver.fill("#clue-input", "banana");
    await giver.click("#btn-send");

    await expect(guesser.locator("#guess-dial")).toBeVisible();
    await expect(guesser.locator("#game-status")).toHaveAttribute("data-tone", "action");
    await expect(giver.locator("#game-status")).toHaveAttribute("data-tone", "waiting");
    await expect(guesser.locator("#clue-box")).toContainText("banana");
    await expect(giver.locator("#giver-wait")).toBeVisible();

    const dial = guesser.locator("#dial-bar");
    await dial.click({ position: { x: 350, y: 27 } });
    await guesser.click("#btn-lock");

    await expect(guesser.locator("#reveal-panel")).toBeVisible();
    // the guesser's screen updates before the server does; the giver's proves the guess was saved
    await expect(giver.locator("#reveal-panel")).toBeVisible();
    await expect(guesser.locator("#reveal-clue")).toContainText("banana");
    await expect(guesser.locator("#reveal-points")).toBeVisible();

    const room = (await (await fetch(roomUrl(code))).json()).fields;
    const guess = num(room.round.mapValue.fields.guess);
    const target = num(room.round.mapValue.fields.target);
    const expected = pointsFor(guess, target);

    const giverRound1 = await host.textContent("#round-info");
    await host.click("#btn-next");

    await expect(host.locator("#round-num")).toHaveText("2");
    await expect(guesser.locator("#round-num")).toHaveText("2");
    const giverRound2 = await host.textContent("#round-info");
    expect(giverRound1).not.toBe(giverRound2);

    await expect(host.locator("#score")).toHaveText(String(expected));
    await expect(guesser.locator("#guess-arrow")).toBeHidden();
  } finally {
    for (const c of codes) await deleteRoom(c);
    await ctxHost.close();
    await ctxGuest.close();
  }
});

test("round summary after N questions, then continue with accumulated score", async ({ browser }) => {
  const ctxHost = await browser.newContext();
  const ctxGuest = await browser.newContext();
  const host = await ctxHost.newPage();
  const guest = await ctxGuest.newPage();
  const codes: string[] = [];

  try {
    await openHome(host, "Avi");
    const code = await createRoom(host);
    codes.push(code);
    await host.locator('.qpr-option[data-value="1"]').click();
    await expect(host.locator("#qpr-input")).toHaveValue("1");
    await expect(host.locator('.qpr-option[data-value="1"]')).toHaveClass(/selected/);

    await openHome(guest, "Babi");
    await joinRoom(guest, code);
    await expect(guest.locator("#lobby-qpr")).toContainText("Clues per player: 1");
    await expect(host.locator("#qpr-total")).toContainText("2 questions for 2 players");

    await host.click("#btn-start");
    await expect(host.locator("#screen-game")).toBeVisible();
    await expect(host.locator("#round-group")).toHaveText("1");

    let expectedScore = 0;
    for (let question = 1; question <= 2; question++) {
      await expect(host.locator("#round-num")).toHaveText(String(question));
      const hostIsGiver = await host.locator("#giver-panel").isVisible();
      const giver = hostIsGiver ? host : guest;
      const guesser = hostIsGiver ? guest : host;
      await giver.fill("#clue-input", "banana");
      await giver.click("#btn-send");
      await guesser.locator("#dial-bar").click({ position: { x: 350, y: 27 } });
      await guesser.click("#btn-lock");
      await expect(giver.locator("#reveal-panel")).toBeVisible();
      const state = (await (await fetch(roomUrl(code))).json()).fields;
      expectedScore += pointsFor(num(state.round.mapValue.fields.guess), num(state.round.mapValue.fields.target));
      await expect(host.locator("#btn-next")).toHaveText(question === 2 ? "Finish round" : "Next question");
      await host.click("#btn-next");
    }

    await expect(host.locator("#screen-summary")).toBeVisible();
    await expect(guest.locator("#screen-summary")).toBeVisible();
    await expect(host.locator("#summary-title")).toHaveText("Round 1 complete!");
    await expect(host.locator("#btn-continue")).toBeVisible();
    await expect(guest.locator("#summary-wait")).toBeVisible();

    const totalBefore = (await host.textContent("#summary-total"))!;
    const room = (await (await fetch(roomUrl(code))).json()).fields;
    const roundScore = num(room.roundScore);
    expect(roundScore).toBe(expectedScore);
    await host.click("#btn-continue");
    await expect(host.locator("#screen-game")).toBeVisible();
    await expect(host.locator("#round-num")).toHaveText("3");
    await expect(host.locator("#round-group")).toHaveText("2");
    const totalAfter = (await host.textContent("#score"))!;
    expect(totalAfter).toBe(totalBefore.replace("Total score: ", ""));
  } finally {
    for (const c of codes) await deleteRoom(c);
    await ctxHost.close();
    await ctxGuest.close();
  }
});

test("host can limit the game to chosen categories; every spectrum is from them", async ({ browser }) => {
  const ctxHost = await browser.newContext();
  const ctxGuest = await browser.newContext();
  const host = await ctxHost.newPage();
  const guest = await ctxGuest.newPage();
  const codes: string[] = [];

  try {
    await openHome(host, "Avi");
    const code = await createRoom(host, ["Animals"]);
    codes.push(code);
    await expect(host.locator("#lobby-cats")).toContainText("1 categories selected");

    await openHome(guest, "Babi");
    await joinRoom(guest, code);
    await expect(guest.locator("#lobby-cats")).toContainText("1 categories selected");

    await host.click("#btn-start");
    await expect(host.locator("#screen-game")).toBeVisible();

    const animalPairs = SPECTRA_BY_CATEGORY["Animals"].map((p) => [p.left, p.right].join("|"));
    for (let q = 0; q < 3; q++) {
      const room = (await (await fetch(roomUrl(code))).json()).fields;
      const left = room.round.mapValue.fields.left.stringValue;
      const right = room.round.mapValue.fields.right.stringValue;
      expect(animalPairs).toContain(`${left}|${right}`);

      const hostIsGiver = await host.locator("#giver-panel").isVisible();
      const giver = hostIsGiver ? host : guest;
      const guesser = hostIsGiver ? guest : host;
      await giver.fill("#clue-input", `clue ${q}`);
      await giver.click("#btn-send");
      await guesser.locator("#dial-bar").click({ position: { x: 350, y: 27 } });
      await guesser.click("#btn-lock");
      await expect(host.locator("#reveal-panel")).toBeVisible();
      await host.click("#btn-next");
      await expect(host.locator("#round-num")).toHaveText(String(q + 2));
    }
  } finally {
    for (const c of codes) await deleteRoom(c);
    await ctxHost.close();
    await ctxGuest.close();
  }
});

test("leave buttons ask for confirmation before leaving", async ({ page }) => {
  await openHome(page, "Avi");
  const code = await createRoom(page);
  try {
    await expect(page.locator("#screen-lobby")).toBeVisible();

    await page.click("#btn-leave");
    await expect(page.locator("#leave-confirm")).toBeVisible();
    await page.click("#btn-stay");
    await expect(page.locator("#leave-confirm")).toBeHidden();
    await expect(page.locator("#screen-lobby")).toBeVisible();

    await page.click("#btn-leave");
    await expect(page.locator("#leave-confirm")).toBeVisible();
    await page.click("#btn-confirm-leave");
    await expect(page.locator("#leave-confirm")).toBeHidden();
    await expect(page.locator("#screen-home")).toBeVisible();
  } finally {
    await deleteRoom(code);
  }
});

test("version footer is displayed", async ({ page }: { page: Page }) => {
  await openHome(page, "Avi");
  await expect(page.locator("#version")).toHaveText("1.22.0");
  const update = page.getByRole("button", { name: "Update version" });
  await expect(update).toBeVisible();
  await update.click();
  await page.waitForURL(/\?refresh=\d+$/);
  await expect(page.locator("#version")).toHaveText("1.22.0");
});
