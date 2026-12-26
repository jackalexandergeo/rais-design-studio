import { test, expect, type Page } from "@playwright/test";
import { PROJECT, tour, waitModel, waitState } from "./helpers";

async function openPreview(page: Page) {
  await page.goto(PROJECT);
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeVisible({ timeout: 60_000 });
  await waitModel(page);
  await waitState(page, "playing");
}

test("Preview opens dialog, plays auto tour in a single viewer, Esc restores focus", async ({ page }) => {
  await openPreview(page);
  expect((await tour(page)).tourId).toBe("auto");
  await expect(page.locator("[data-rais-viewer] canvas")).toHaveCount(1);
  await expect.poll(async () => (await tour(page)).stopIndex, { timeout: 120_000 }).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Preview" })).toBeFocused();
});

// The owner's rule: no Settings in the Preview at any point; it comes once the visitor has clicked in.
test("no Settings control in the Preview: playing, paused, ended, nor on the poster after closing", async ({ page }) => {
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  const menu = page.getByRole("dialog", { name: "Viewer settings" });
  const absent = async (when: string) => {
    await page.mouse.click(640, 360, { button: "middle" }); // the shortcut must not open the menu either
    await expect(settings, when).toHaveCount(0);
    await expect(menu, when).toHaveCount(0);
  };
  await openPreview(page);
  await absent("playing");
  await page.getByRole("button", { name: "Pause tour" }).click();
  await absent("paused");
  await page.evaluate(() => (window as any).__viewer.goToTourStop(99)); // the last stop: the tour runs out from there
  await page.getByRole("button", { name: "Play tour" }).click();
  await waitState(page, "paused");
  await absent("ended");
  await page.mouse.move(2, 2); // off the viewer's place on the page: no hover preview once the pop-up closes
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeHidden();
  await expect(settings, "closed, never clicked in").toHaveCount(0);
});

test("a click outside the pop-up closes it and the tour plays on in place", async ({ page }) => {
  await openPreview(page);
  await expect.poll(async () => (await tour(page)).stopIndex, { timeout: 120_000 }).toBeGreaterThan(0);
  const before = await tour(page);
  await page.mouse.click(5, 5); // the backdrop
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Preview" })).toBeFocused();
  await page.mouse.move(300, 5); // the pointer is still outside the viewer: that is not "leaving" a hover preview
  await page.waitForTimeout(500);
  const after = await tour(page);
  expect(after.state).toBe("playing");
  expect(after.tourId).toBe(before.tourId);
  expect(after.stopIndex).toBeGreaterThanOrEqual(before.stopIndex);
  expect(after.tMs).toBeGreaterThan(before.tMs);
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
});

test("Pause/Play, Next stop, Previous stop", async ({ page }) => {
  await openPreview(page);
  await page.getByRole("button", { name: "Pause tour" }).click();
  expect((await tour(page)).state).toBe("paused");
  await page.getByRole("button", { name: "Play tour" }).click();
  expect((await tour(page)).state).toBe("playing");
  // stepping is tested with the clock stopped, from the first stop: on a slow machine the playing tour
  // can reach its last stop (where Next is rightly disabled) before the click lands
  await page.getByRole("button", { name: "Pause tour" }).click();
  await page.evaluate(() => (window as any).__viewer.goToTourStop(0));
  await expect.poll(async () => (await tour(page)).stopIndex).toBe(0);
  const before = 0;
  await page.getByRole("button", { name: "Next stop" }).click();
  await expect.poll(async () => (await tour(page)).stopIndex, { timeout: 30_000 }).toBeGreaterThan(before);
  const mid = (await tour(page)).stopIndex;
  await page.getByRole("button", { name: "Previous stop" }).click();
  await expect.poll(async () => (await tour(page)).stopIndex, { timeout: 30_000 }).toBeLessThan(mid);
});

test("take-over with W, then Resume tour", async ({ page }) => {
  await openPreview(page);
  await page.keyboard.down("w");
  await expect.poll(async () => (await tour(page)).state, { timeout: 30_000 }).toBe("user");
  await page.keyboard.up("w");
  await page.getByRole("button", { name: "Resume tour" }).click();
  await waitState(page, "playing");
});

test("tour pace is real time even at low fps", async ({ page }) => {
  await openPreview(page);
  // both clocks are read inside the page: a slow round trip to the test process must not count as tour time
  // (and a frame that takes seconds to draw delays the check itself, so the two clocks are compared, not timed)
  const read = () => ({ t: (window as any).__viewer.tour.tMs as number, w: performance.now() });
  const start = await page.evaluate(read);
  await page.waitForFunction((s) => (window as any).__viewer.tour.tMs >= s + 3000, start.t, { timeout: 60_000, polling: 50 });
  const end = await page.evaluate(read);
  expect(end.t - start.t).toBeGreaterThanOrEqual(3000);
  expect(Math.abs(end.t - start.t - (end.w - start.w)), "tour clock vs wall clock, ms").toBeLessThan(250);
});

test("reduced motion: cuts between stops, no intermediate poses", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPreview(page);
  // Sample positions for a while; each sample must equal one of a small set of stop positions.
  const seen = new Set<string>();
  const end = Date.now() + 25_000;
  while (Date.now() < end) {
    const p = await page.evaluate(() => (window as any).__viewer.getPose());
    seen.add(JSON.stringify(p.pos ?? p.position ?? p).slice(0, 80));
    await page.waitForTimeout(100);
  }
  const t = await tour(page);
  // A glide would produce many distinct positions; cuts produce at most one per stop (auto tour: ≤5).
  expect(seen.size, `distinct poses sampled: ${seen.size} (stopIndex ${t.stopIndex})`).toBeLessThanOrEqual(5);
});

// One click on Preview is enough however long the model takes: the dialog opens at once, the tour starts when loaded.
const slowModel = (page: Page) => page.route("**/*.glb", async (route) => { await new Promise((r) => setTimeout(r, 6000)); await route.continue(); });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Tour preview" });

test("slow load: one click on Preview opens the dialog at once and the tour starts by itself", async ({ page }) => {
  await slowModel(page);
  await page.goto(PROJECT);
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(dialog(page)).toBeVisible();
  expect((await tour(page))?.state ?? "idle", "still loading: no tour yet").toBe("idle"); // no engine yet reads as null
  await waitModel(page);
  await waitState(page, "playing"); // no second click
  await expect(dialog(page)).toBeVisible();
});

test("slow load: closing the dialog while loading means nothing starts later", async ({ page }) => {
  await slowModel(page);
  await page.goto(PROJECT);
  await page.mouse.move(2, 2); // no hover preview over the inline viewer
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await waitModel(page); // the load carries on in the background
  await page.waitForTimeout(3000);
  expect(await tour(page)).toMatchObject({ state: "idle" });
});

// The tour is one continuous playback, small in place or large in the dialog; resizing never restarts it.
async function sampleTour(page: Page, during: () => Promise<void>) {
  await page.evaluate(() => {
    const w = window as any;
    w.__samples = [];
    w.__sampler = setInterval(() => w.__samples.push({ ...w.__viewer.tour, pos: w.__viewer.getPose().pos }), 50);
  });
  await during();
  await page.waitForTimeout(500);
  const samples: { state: string; tourId: string; tMs: number; stopIndex: number; pos: number[] }[] =
    await page.evaluate(() => { clearInterval((window as any).__sampler); return (window as any).__samples; });
  expect(samples.length).toBeGreaterThan(4); // software GL under a full run samples slowly
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    expect(b.state).toBe("playing");
    expect(b.tourId).toBe(a.tourId);
    expect(b.tMs, `sample ${i}`).toBeGreaterThanOrEqual(a.tMs);
    expect(Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]), `camera jump at ${i}`).toBeLessThan(5);
  }
  expect(samples[0].tMs).toBeGreaterThan(0);
}

test("video-like: playing in the dialog → click outside → Preview again, one continuous tour", async ({ page }) => {
  await openPreview(page);
  await expect.poll(async () => (await tour(page)).tMs, { timeout: 120_000 }).toBeGreaterThan(500);
  await sampleTour(page, async () => {
    await page.mouse.click(5, 5); // the backdrop
    await expect(dialog(page)).toBeHidden();
    await page.mouse.move(300, 5);
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Preview" }).click();
    await expect(dialog(page)).toBeVisible();
  });
});

test("video-like: hover preview → Preview opens the dialog on the same tour and position", async ({ page }) => {
  await page.goto(PROJECT);
  await page.mouse.move(2, 2);
  const box = (await page.locator("[data-rais-viewer]").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await waitModel(page);
  await waitState(page, "playing");
  await expect.poll(async () => (await tour(page)).tMs, { timeout: 120_000 }).toBeGreaterThan(500);
  await sampleTour(page, async () => {
    await page.getByRole("button", { name: "Preview" }).click();
    await expect(dialog(page)).toBeVisible();
  });
});

// The bar is a slider: a click or drag seeks (playing carries on, paused stays), the keyboard works.
test("the progress bar seeks like a video scrubber", async ({ page }) => {
  await openPreview(page);
  const bar = page.getByRole("slider", { name: "Tour progress" });
  const box = (await bar.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(24);
  const dur = Number(await bar.getAttribute("max"));
  const clickAt = (f: number) => page.mouse.click(box.x + box.width * f, box.y + box.height / 2);
  const tol = dur * 0.05;

  await clickAt(0.75);
  let t = (await tour(page)).tMs;
  expect(Math.abs(t - dur * 0.75)).toBeLessThan(tol);
  expect((await tour(page)).state).toBe("playing");
  await expect.poll(async () => (await tour(page)).tMs).toBeGreaterThan(t + 300); // keeps going from there

  await page.getByRole("button", { name: "Pause tour" }).click();
  await clickAt(0.2); // backwards
  t = (await tour(page)).tMs;
  expect(Math.abs(t - dur * 0.2)).toBeLessThan(tol);
  await page.waitForTimeout(500);
  expect(await tour(page)).toMatchObject({ state: "paused", tMs: t });

  await bar.focus();
  await page.keyboard.press("ArrowRight");
  expect((await tour(page)).tMs).toBeGreaterThan(t + 4000);
  expect((await tour(page)).state).toBe("paused"); // an arrow key on the bar scrubs; it does not take the tour over
  await page.keyboard.press("End");
  expect((await tour(page)).tMs).toBeGreaterThanOrEqual(dur - 50);
  await page.keyboard.press("Home");
  expect((await tour(page)).tMs).toBeLessThan(50);
});
