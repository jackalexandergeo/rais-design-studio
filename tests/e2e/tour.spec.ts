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
  await expect(page.locator("canvas")).toHaveCount(1);
  await expect.poll(async () => (await tour(page)).stopIndex, { timeout: 120_000 }).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Preview" })).toBeFocused();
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
