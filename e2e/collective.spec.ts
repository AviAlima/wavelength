import { test, expect, type Page } from "@playwright/test";
import { createRoom, joinRoom, deleteRoom, openHome, roomUrl, dialPoint } from "./helpers";

const num = (v: Record<string, string> | undefined): number =>
  Number(v?.doubleValue ?? v?.integerValue);

function pointsFor(target: number, guess: number): number {
  const d = Math.abs(target - guess);
  if (d < 6) return 4;
  if (d < 12) return 3;
  if (d < 20) return 2;
  if (d < 30) return 1;
  return 0;
}

async function sendClue(page: Page, clue: string) {
  const card = page.locator("#collect-list .q-card").first();
  await card.locator("input").fill(clue);
  await card.locator("button.btn.primary").click();
}

async function lockGuess(page: Page, x: number) {
  const card = page.locator("#collect-list .q-card").first();
  await card.locator(".dial-bar").click({ position: { x, y: 27 } });
  await card.locator("button.btn.primary").click();
}

test("up-front flow: spectra one at a time, turns alternate, recap shows on both screens", async ({ browser }) => {
  const ctxHost = await browser.newContext();
  const ctxGuest = await browser.newContext();
  const host = await ctxHost.newPage();
  const guest = await ctxGuest.newPage();
  const codes: string[] = [];

  try {
    await openHome(host, "Avi");
    const code = await createRoom(host, null, { collective: true });
    codes.push(code);
    await host.locator('.qpr-option[data-value="2"]').click();
    await expect(host.locator("#qpr-input")).toHaveValue("2");

    await openHome(guest, "Babi");
    await joinRoom(guest, code);
    await expect(guest.locator("#lobby-collective")).toContainText("Party mode");

    await host.click("#btn-start");
    await expect(host.locator("#screen-collect")).toBeVisible();
    await expect(guest.locator("#screen-collect")).toBeVisible();

    // clue stage — one spectrum at a time, secret target marked
    await expect(host.locator("#collect-progress")).toHaveText("Spectrum 1 of 2 — write a clue");
    await expect(host.locator("#collect-status")).toHaveAttribute("data-tone", "action");
    await expect(host.locator("#collect-list .q-card .dial-target")).toHaveCount(1);
    await expect(host.locator("#collect-list .q-card .badge")).toHaveText(/Target: \d+/);
    const guestClue = guest.locator("#collect-list .q-card input");
    await guestClue.fill("spicy");
    await expect(guestClue).toBeFocused();
    await sendClue(host, "sunny");
    await expect(host.locator("#collect-progress")).toHaveText("Spectrum 2 of 2 — write a clue");
    await sendClue(host, "cloudy");
    await expect(host.locator("#collect-done")).toContainText(/waiting for Babi/i);
    await expect(host.locator("#collect-status")).toHaveAttribute("data-tone", "waiting");

    // A remote update must not replace the input currently being edited.
    await expect(guestClue).toBeFocused();
    await expect(guestClue).toHaveValue("spicy");

    await expect(guest.locator("#collect-progress")).toHaveText("Spectrum 1 of 2 — write a clue");
    await sendClue(guest, "spicy");
    await expect(guest.locator("#collect-progress")).toHaveText("Spectrum 2 of 2 — write a clue");
    await sendClue(guest, "hot");

    // guessing — host first, then alternating question by question
    await expect(host.locator("#collect-title")).toHaveText("Your turn — guess the targets", { timeout: 15000 });
    await expect(host.locator("#collect-progress")).toHaveText("Guessing 1 of 2");
    await expect(host.locator("#collect-list .q-card .clue-box")).toContainText("spicy");
    await expect(guest.locator("#waiting-title")).toHaveText("Avi is answering…");
    await expect(guest.locator(".waiting-dots span")).toHaveCount(3);
    await expect(guest.locator("#collect-list .dial.spy")).toHaveCount(1);

    await lockGuess(host, 350);

    // both sides immediately see whether the guess landed
    await expect(host.locator("#collect-title")).toHaveText("How did you do?", { timeout: 5000 });
    // Snapshot/timer renders must let the reveal finish rather than restart it.
    await expect(host.locator("#collect-list .points")).toContainText(/\+[0-4] points/, { timeout: 3000 });
    await expect(host.locator("#collect-list .q-card .q-pts")).toContainText(/You guessed \d+ — target was \d+ → \+?\d+ pts/);
    await expect(guest.locator("#collect-title")).toHaveText("How did you do?");
    await expect(guest.locator("#collect-list .q-card .q-pts")).toContainText(/Avi guessed \d+ — target was \d+ → \+?\d+ pts/);

    // guest's first turn
    await expect(guest.locator("#collect-title")).toHaveText("Your turn — guess the targets", { timeout: 15000 });
    await expect(guest.locator("#collect-progress")).toHaveText("Guessing 1 of 2");
    await expect(host.locator("#waiting-title")).toHaveText("Babi is answering…");
    await lockGuess(guest, 200);

    // back to the host — the second question
    await expect(host.locator("#collect-title")).toHaveText("Your turn — guess the targets", { timeout: 15000 });
    await expect(host.locator("#collect-progress")).toHaveText("Guessing 2 of 2");
    await expect(guest.locator("#waiting-title")).toHaveText("Avi is answering…");
    await lockGuess(host, 400);
    await expect(guest.locator("#collect-title")).toHaveText("Your turn — guess the targets", { timeout: 15000 });
    await expect(guest.locator("#collect-progress")).toHaveText("Guessing 2 of 2");
    await lockGuess(guest, 250);

    // the last result can be skipped; then one recap screen on both sides, continued by the host only
    await guest.getByRole("button", { name: "Continue" }).click();
    await expect(host.locator("#collect-title")).toHaveText("Review — how close were you?", { timeout: 15000 });
    await expect(guest.locator("#collect-title")).toHaveText("Review — how close were you?");
    await expect(host.locator(".recap-row")).toHaveCount(4);
    await expect(guest.locator(".recap-row")).toHaveCount(4);
    await expect(guest.getByRole("button", { name: "See results" })).toHaveCount(0);
    await host.getByRole("button", { name: "See results" }).click();

    // summary with accumulated score matching the DB
    await expect(host.locator("#screen-summary")).toBeVisible({ timeout: 15000 });
    await expect(guest.locator("#screen-summary")).toBeVisible();
    await expect(host.locator("#summary-round")).toContainText("4 questions played");

    const room = (await (await fetch(roomUrl(code))).json()).fields;
    const items = Object.values(room.setup.mapValue.fields.q.mapValue.fields) as Record<string, string>[];
    let expected = 0;
    for (const it of items) {
      const f = it.mapValue.fields;
      expected += pointsFor(num(f.target), num(f.answer));
    }
    const dbScore = Number(room.score.integerValue ?? room.score.doubleValue);
    expect(dbScore).toBe(expected);
    await expect(host.locator("#summary-total")).toContainText("Total score: " + expected);

    await host.click("#btn-continue");
    await expect(host.locator("#collect-round")).toHaveText("Round 2");
    await expect(host.locator("#collect-progress")).toHaveText("Spectrum 1 of 2 — write a clue");
    await expect(host.locator("#collect-list .q-card input")).toHaveValue("");
    await expect(guest.locator("#collect-progress")).toHaveText("Spectrum 1 of 2 — write a clue");

    const room2 = (await (await fetch(roomUrl(code))).json()).fields;
    expect(Number(room2.score.integerValue ?? room2.score.doubleValue)).toBe(expected);
  } finally {
    await ctxHost.close();
    await ctxGuest.close();
    for (const c of codes) await deleteRoom(c);
  }
});

test("skipping a spectrum deals a fresh one in its place — the question count is preserved", async ({ browser }) => {
  const ctxHost = await browser.newContext();
  const ctxGuest = await browser.newContext();
  const host = await ctxHost.newPage();
  const guest = await ctxGuest.newPage();
  const codes: string[] = [];

  try {
    await openHome(host, "Avi");
    const code = await createRoom(host, null, { collective: true });
    codes.push(code);
    await host.locator('.qpr-option[data-value="2"]').click();
    await expect(host.locator("#qpr-input")).toHaveValue("2");

    await openHome(guest, "Babi");
    await joinRoom(guest, code);
    await host.click("#btn-start");
    await expect(host.locator("#screen-collect")).toBeVisible();

    // host skips their first spectrum — a fresh one arrives instead of dropping it
    await expect(host.locator("#skip-dots .skip-dot:not(.used)")).toHaveCount(2);
    const labelsBefore = await host.locator("#collect-list .q-card .spec-labels").innerText();
    await host.locator("#collect-list .q-card button.btn:not(.primary)").click();
    await expect(host.locator("#skip-confirm")).toBeVisible();
    await host.click("#btn-cancel-skip");
    await expect(host.locator("#skip-dots .skip-dot:not(.used)")).toHaveCount(2);
    await expect(host.locator("#collect-list .q-card .spec-labels")).toHaveText(labelsBefore, { useInnerText: true });
    await host.locator("#collect-list .q-card button.btn:not(.primary)").click();
    await host.click("#btn-confirm-skip");
    await expect(host.locator("#skip-dots .skip-dot:not(.used)")).toHaveCount(1);
    await expect(host.locator("#collect-progress")).toHaveText("Spectrum 1 of 2 — write a clue");
    await expect(host.locator("#collect-list .q-card .spec-labels")).not.toHaveText(labelsBefore, { useInnerText: true });
    await sendClue(host, "sunny");
    await expect(host.locator("#collect-progress")).toHaveText("Spectrum 2 of 2 — write a clue");
    await sendClue(host, "cloudy");
    await expect(host.locator("#collect-done")).toContainText(/waiting for Babi/i);

    // guest skips twice — each time the spectrum is replaced, still 2 to answer
    await expect(guest.locator("#collect-progress")).toHaveText("Spectrum 1 of 2 — write a clue");
    await guest.locator("#collect-list .q-card button.btn:not(.primary)").click();
    await guest.click("#btn-confirm-skip");
    await expect(guest.locator("#skip-dots .skip-dot:not(.used)")).toHaveCount(1);
    await expect(guest.locator("#collect-progress")).toHaveText("Spectrum 1 of 2 — write a clue");
    await guest.locator("#collect-list .q-card button.btn:not(.primary)").click();
    await guest.click("#btn-confirm-skip");
    await expect(guest.locator("#skip-dots .skip-dot:not(.used)")).toHaveCount(0);
    await expect(guest.locator("#collect-progress")).toHaveText("Spectrum 1 of 2 — write a clue");
    await sendClue(guest, "spicy");
    await expect(guest.locator("#collect-progress")).toHaveText("Spectrum 2 of 2 — write a clue");
    await sendClue(guest, "hot");

    // all 4 questions still get played and scored
    await expect(host.locator("#collect-title")).toHaveText("Your turn — guess the targets", { timeout: 15000 });
    await expect(host.locator("#collect-progress")).toHaveText("Guessing 1 of 2");
    await lockGuess(host, 350);
    await expect(guest.locator("#collect-title")).toHaveText("Your turn — guess the targets", { timeout: 15000 });
    await expect(guest.locator("#collect-progress")).toHaveText("Guessing 1 of 2");
    await lockGuess(guest, 200);
    await expect(host.locator("#collect-title")).toHaveText("Your turn — guess the targets", { timeout: 15000 });
    await expect(host.locator("#collect-progress")).toHaveText("Guessing 2 of 2");
    await lockGuess(host, 400);
    await expect(guest.locator("#collect-title")).toHaveText("Your turn — guess the targets", { timeout: 15000 });
    await expect(guest.locator("#collect-progress")).toHaveText("Guessing 2 of 2");
    await lockGuess(guest, 250);

    // the recap covers all 4 — skipping replaced, never dropped
    await expect(host.locator("#collect-title")).toHaveText("Review — how close were you?", { timeout: 15000 });
    await expect(host.locator(".recap-row")).toHaveCount(4);
    await host.getByRole("button", { name: "See results" }).click();

    await expect(host.locator("#screen-summary")).toBeVisible({ timeout: 15000 });
    await expect(host.locator("#summary-round")).toContainText("4 questions played");

    const room = (await (await fetch(roomUrl(code))).json()).fields;
    const items = Object.values(room.setup.mapValue.fields.q.mapValue.fields) as Record<string, string>[];
    let expected = 0;
    for (const it of items) {
      const f = it.mapValue.fields;
      expected += pointsFor(num(f.target), num(f.answer));
    }
    const dbScore = Number(room.score.integerValue ?? room.score.doubleValue);
    expect(dbScore).toBe(expected);
    await expect(host.locator("#summary-total")).toContainText("Total score: " + expected);
  } finally {
    await ctxHost.close();
    await ctxGuest.close();
    for (const c of codes) await deleteRoom(c);
  }
});

test("typing a clue survives the partner's updates; the score stays hidden until the target lands", async ({ browser }) => {
  const ctxHost = await browser.newContext();
  const ctxGuest = await browser.newContext();
  const host = await ctxHost.newPage();
  const guest = await ctxGuest.newPage();
  const codes: string[] = [];

  try {
    await openHome(host, "Avi");
    const code = await createRoom(host, null, { collective: true });
    codes.push(code);
    await host.locator('.qpr-option[data-value="1"]').click();
    await expect(host.locator("#qpr-input")).toHaveValue("1");
    await openHome(guest, "Babi");
    await joinRoom(guest, code);
    await host.click("#btn-start");

    const input = host.locator("#collect-list .q-card input");
    await input.click();
    await host.keyboard.type("half a");
    const before = await input.elementHandle();
    await sendClue(guest, "spicy");
    await expect(guest.locator("#collect-done")).toContainText(/waiting for Avi/i);
    await host.waitForTimeout(1000);
    await host.keyboard.type(" clue");
    await expect(input).toHaveValue("half a clue");
    await expect(input).toBeFocused();
    expect(await before!.evaluate((el) => el.isConnected)).toBe(true);
    await host.keyboard.press("Enter");

    await expect(host.locator("#collect-title")).toHaveText("Your turn — guess the targets", { timeout: 15000 });
    const room = (await (await fetch(roomUrl(code))).json()).fields;
    const items = Object.values(room.setup.mapValue.fields.q.mapValue.fields) as any[];
    const target = num(items.find((it) => it.mapValue.fields.clue.stringValue === "spicy").mapValue.fields.target);
    /* measure the dial only once its card has finished sliding in */
    await host.locator("#collect-list .q-card.enter").evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)));
    const bar = (await host.locator("#collect-list .dial-bar").boundingBox())!;
    const start = dialPoint(bar, 50);
    const aim = dialPoint(bar, target);
    /* the target must not be in the guesser's page before the reveal */
    await expect(host.locator("#collect-list .dial-target")).toHaveCount(0);
    await host.mouse.move(bar.x + start.x, bar.y + start.y);
    await host.mouse.down();
    await host.mouse.move(bar.x + aim.x, bar.y + aim.y, { steps: 5 });
    await host.mouse.up();
    await expect(host.locator("#collect-list .dial-needle")).toHaveAttribute("data-value", String(target));
    await host.locator("#collect-list .q-card .btn.primary").click();

    await expect(host.locator("#collect-title")).toHaveText("How did you do?");
    expect(await host.textContent("#collect-score")).toBe("0");
    await expect(host.locator("#collect-list .points")).toHaveText("Bullseye! +4 points");
    await expect(host.locator("#collect-score")).toHaveText("0 (+4)");
  } finally {
    await ctxHost.close();
    await ctxGuest.close();
    for (const c of codes) await deleteRoom(c);
  }
});

test("a reaction floats up on the other player's screen without disturbing their typing", async ({ browser }) => {
  const ctxHost = await browser.newContext();
  const ctxGuest = await browser.newContext();
  const host = await ctxHost.newPage();
  const guest = await ctxGuest.newPage();
  let code: string | undefined;
  try {
    await openHome(host, "Avi");
    code = await createRoom(host, null, { collective: true });
    await openHome(guest, "Babi");
    await joinRoom(guest, code);
    await host.click("#btn-start");
    const input = guest.locator("#collect-list .q-card input");
    await input.fill("half a");
    const floated = guest.waitForSelector(".reaction");
    await host.locator("#screen-collect .react-btn", { hasText: "🔥" }).click();
    expect(await (await floated).textContent()).toContain("🔥");
    await expect(host.locator(".reaction")).toHaveCount(0, { timeout: 5000 });
    await expect(input).toHaveValue("half a");
    await expect(input).toBeFocused();
  } finally {
    await ctxHost.close();
    await ctxGuest.close();
    if (code) await deleteRoom(code);
  }
});

test("mute is remembered across reloads", async ({ page }) => {
  await openHome(page, "Avi");
  await page.locator("#screen-home .sound-btn").click();
  await expect(page.locator("#screen-home .sound-btn")).toHaveAttribute("aria-label", "Turn sound on");
  await page.reload();
  await expect(page.locator("#screen-home .sound-btn")).toHaveAttribute("aria-label", "Turn sound on");
});
