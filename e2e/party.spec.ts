import { test, expect, type Page } from "@playwright/test";
import { createRoom, joinRoom, openHome, deleteRoom, roomUrl } from "./helpers";

async function guess(page: Page, value: number) {
  const slider = page.locator("#party-guess");
  await slider.evaluate((node, v) => {
    (node as HTMLInputElement).value = String(v);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
  await page.click("#party-lock");
}

for (const mode of ["cooperative", "competitive"] as const) {
  test(`${mode}: six player locks score once and a full rotation ends the round`, async ({ browser }) => {
    test.setTimeout(300000);
    const size = mode === "competitive" ? 6 : 3;
    const contexts = await Promise.all(Array.from({ length: size }, () => browser.newContext()));
    const pages = await Promise.all(contexts.map((ctx) => ctx.newPage()));
    const host = pages[0];
    let code: string | undefined;
    try {
      await Promise.all(pages.map((p, i) => openHome(p, `Player${i + 1}`)));
      code = await createRoom(host);
      const cluesEach = mode === "cooperative" ? 2 : 1;
      await host.locator(`.qpr-option[data-value="${cluesEach}"]`).click();
      await expect(host.locator("#qpr-input")).toHaveValue(String(cluesEach));
      await host.locator(`[data-capacity="${size}"]`).click();
      await expect(host.locator(`[data-capacity="${size}"]`)).toHaveAttribute("aria-pressed", "true");
      await host.locator(`[data-scoring="${mode}"]`).click();
      await expect(host.locator(`[data-scoring="${mode}"]`)).toHaveAttribute("aria-pressed", "true");
      await expect(host.locator("#party-settings")).toHaveAttribute("aria-busy", "false");
      await Promise.all(pages.slice(1).map((p) => joinRoom(p, code!)));
      await expect(host.locator(".player-row")).toHaveCount(size);
      await expect(host.locator('[data-capacity="2"]')).toBeDisabled();
      if (mode === "competitive") {
        const extraContext = await browser.newContext();
        contexts.push(extraContext);
        const extra = await extraContext.newPage();
        await openHome(extra, "Seventh");
        await extra.fill("#join-input", code!);
        const denied = extra.waitForEvent("dialog");
        await extra.click("#btn-join");
        const dialog = await denied;
        expect(dialog.message()).toBe("Room is full");
        await dialog.dismiss();
        await expect(host.locator(".player-row")).toHaveCount(6);
      }
      const read = async () => (await (await fetch(roomUrl(code!))).json()).fields;
      const before = await read();
      const ids = pages.map((_, i) => Object.keys(before.players.mapValue.fields).find((id) => before.players.mapValue.fields[id].mapValue.fields.name.stringValue === `Player${i + 1}`)!);
      await host.click("#btn-start");
      // Two complete rotations verify each giver receives two clues.
      const turns = mode === "cooperative" ? size * cluesEach : 1;
      const clueCounts = Object.fromEntries(ids.map((id) => [id, 0]));
      for (let turn = 0; turn < turns; turn++) {
        await expect(host.locator("#party-progress")).toContainText(`clue ${turn + 1} of`);
        const state = await read();
        const giverId = state.party.mapValue.fields.round.mapValue.fields.giver.stringValue;
        clueCounts[giverId]++;
        const giver = pages[ids.indexOf(giverId)];
        await expect(giver.locator("#party-clue")).toBeVisible();
        const target = Number(state.party.mapValue.fields.round.mapValue.fields.target.integerValue);
        await giver.fill("#party-clue", `clue ${turn}`);
        await giver.click("#party-send");
        const guessers = pages.filter((page) => page !== giver);
        await expect(guessers[0].locator("#party-guess")).toBeVisible();
        await expect(giver.locator("#party-content .dial.spy")).toHaveCount(1);
        await guessers[1].locator("#party-guess").focus();
        await guess(guessers[0], target);
        await expect(guessers[0].locator("#party-lock")).toBeDisabled();
        await expect(guessers[1].locator("#party-guess")).toBeFocused();
        await expect(host.locator(".party-reveal")).toHaveCount(0);
        await Promise.all(guessers.slice(1).map((p) => guess(p, target)));
        // Concurrent locks retry on the same Firestore document. A click returns
        // before those transactions commit; allow their bounded retry window.
        await expect(host.locator(".party-reveal")).toBeVisible({ timeout: 30000 });
        await expect(host.locator(".player-guess")).toHaveCount(size - 1);
        const revealed = await read();
        const numeric = (field: { integerValue?: string; doubleValue?: number }) => Number(field.integerValue ?? field.doubleValue);
        expect(numeric(revealed.score)).toBe((turn + 1) * 4);
        const scores = revealed.party.mapValue.fields.scores.mapValue.fields;
        for (const id of ids) expect(numeric(scores[id])).toBe((turn + 1) * 4);
        if (mode === "competitive") {
          await expect(host.locator("#party-scores .party-standing")).toHaveCount(size);
          await host.reload();
          await host.locator("#lang-en").click();
          await host.fill("#join-input", code!);
          await host.click("#btn-join");
          await expect(host.locator(".party-reveal")).toBeVisible();
          expect(numeric((await read()).score)).toBe(4);
        } else {
          await expect(host.locator("#party-scores .party-standing")).toHaveCount(0);
          await host.click("#party-next");
        }
      }
      if (mode === "cooperative") {
        expect(Object.values(clueCounts)).toEqual([2, 2, 2]);
        await expect(host.locator("#screen-summary")).toBeVisible();
        await host.click("#btn-continue");
        await expect(host.locator("#party-clue")).toHaveValue("");
        await expect(host.locator("#party-progress")).toContainText("Round 2");
      }
    } finally {
      await Promise.all(contexts.map((ctx) => ctx.close()));
      if (code) await deleteRoom(code);
    }
  });
}
test("competitive requires three actual players and resets when room size becomes two", async ({ browser }) => {
  const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
  const pages = await Promise.all(contexts.map((ctx) => ctx.newPage()));
  const host = pages[0];
  let code: string | undefined;
  try {
    await Promise.all(pages.map((p, i) => openHome(p, `Player${i}`)));
    code = await createRoom(host);
    await expect(host.locator(".qpr-option")).toHaveText(["1", "2", "3", "4", "5"]);
    await expect(host.locator('[data-scoring="competitive"]')).toBeDisabled();
    await host.click('[data-capacity="3"]');
    await expect(host.locator('[data-scoring="competitive"]')).toBeEnabled();
    await host.click('[data-scoring="competitive"]');
    await expect(host.locator('[data-scoring="competitive"]')).toHaveAttribute("aria-pressed", "true");
    await host.click('[data-capacity="2"]');
    await expect(host.locator('[data-scoring="cooperative"]')).toHaveAttribute("aria-pressed", "true");
    await expect(host.locator('[data-scoring="competitive"]')).toBeDisabled();
    await host.click('[data-capacity="3"]');
    await expect(host.locator('[data-scoring="competitive"]')).toBeEnabled();
    await host.click('[data-scoring="competitive"]');
    await expect(host.locator('[data-scoring="competitive"]')).toHaveAttribute("aria-pressed", "true");
    await joinRoom(pages[1], code);
    await expect(host.locator(".player-row")).toHaveCount(2);
    await expect(host.locator("#btn-start")).toBeDisabled();
    await joinRoom(pages[2], code);
    await expect(host.locator("#btn-start")).toBeEnabled();
  } finally {
    await Promise.all(contexts.map((ctx) => ctx.close()));
    if (code) await deleteRoom(code);
  }
});

test("room settings respond before the server does, and a failed save restores the old choice", async ({ page }) => {
  let code: string | undefined;
  try {
    await openHome(page, "Avi");
    code = await createRoom(page);
    let refuse = false;
    await page.route(/documents:(commit|batchGet)/, async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      if (refuse) await route.fulfill({ status: 403, contentType: "application/json", body: '{"error":{"code":403,"status":"PERMISSION_DENIED","message":"no"}}' });
      else await route.continue();
    });
    const pressed = (selector: string) => expect(page.locator(selector)).toHaveAttribute("aria-pressed", "true", { timeout: 400 });
    await page.click('[data-capacity="4"]');
    await pressed('[data-capacity="4"]');
    await page.click('[data-scoring="competitive"]');
    await pressed('[data-scoring="competitive"]');
    await page.click('.qpr-option[data-value="5"]');
    await pressed('.qpr-option[data-value="5"]');
    await expect(page.locator("#party-settings")).toHaveAttribute("aria-busy", "false", { timeout: 15000 });
    const saved = (await (await fetch(roomUrl(code))).json()).fields;
    expect([Number(saved.maxPlayers.integerValue), saved.scoringMode.stringValue, Number(saved.questionsPerPlayer.integerValue)]).toEqual([4, "competitive", 5]);

    refuse = true;
    const failed = page.waitForEvent("dialog").then((d) => d.accept());
    await page.click('[data-capacity="6"]');
    await pressed('[data-capacity="6"]');
    await failed;
    await expect(page.locator('[data-capacity="4"]')).toHaveAttribute("aria-pressed", "true");
  } finally {
    await page.close();
    if (code) await deleteRoom(code);
  }
});
