import { test, expect } from "@playwright/test";
import { PROJECT, assertNoOldLabels, waitModel, waitState } from "./helpers";

test("home lists the studio name and the sample project", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect(page.locator('a[href*="/project/sample-house"]').first()).toBeVisible();
});

test("project page has a viewer and Preview, and no upload control", async ({ page }) => {
  await page.goto(PROJECT);
  await expect(page.getByRole("button", { name: "Preview" })).toBeVisible();
  await expect(page.locator("input[type=file]")).toHaveCount(0);
});

test("design rule: no secondary labels, every control named", async ({ page }) => {
  await page.goto("/");
  await assertNoOldLabels(page);
  expect(await page.locator("main, section").locator(".font-mono, figcaption, dt").count(), "small caption text on the home page").toBe(0);
  await page.goto(PROJECT);
  await assertNoOldLabels(page);
});

test("design rule: the open settings menu has no secondary labels", async ({ page }) => {
  await page.goto(PROJECT);
  await page.getByRole("button", { name: "Click to load walkthrough" }).click();
  await waitModel(page);
  await page.getByRole("button", { name: "Settings" }).dispatchEvent("click"); // software GL starves rAF: no actionability wait
  await expect(page.getByRole("dialog", { name: "Viewer settings" })).toBeVisible();
  await assertNoOldLabels(page);
});

// Regression: links into a project were client-side, so the second viewer in one session reloaded
// the page and swallowed the visitor's click. A project opens with a full page load.
test("opening a project from the home page is a full page load", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => ((window as any).__mark = true));
  await page.locator('a[href*="/project/sample-house"]').first().click();
  await page.waitForURL(/\/project\/sample-house\/$/);
  expect(await page.evaluate(() => (window as any).__mark === true), "kept the old page's JavaScript context").toBe(false);
});

// The image is the resting state; hovering plays the tour in place; leaving brings the image back.
test("hover preview: plays in place on hover, image returns on leave, no pop-up", async ({ page }) => {
  await page.goto(PROJECT);
  const poster = page.locator("article img").first();
  await expect(poster).toBeVisible();
  await page.mouse.move(2, 2);
  expect(await page.evaluate(() => (window as any).__viewer), "nothing loads before the pointer arrives").toBeFalsy();
  const box = (await page.locator("[data-rais-viewer]").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await waitModel(page);
  await waitState(page, "playing");
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toHaveCount(0);
  await page.mouse.move(2, 2);
  await waitState(page, "idle");
  await expect(poster).toBeVisible();
});

test("pages that have not been clicked do not download three.js", async ({ page }) => {
  const scripts: string[] = [];
  page.on("response", async (r) => {
    if (r.url().endsWith(".js")) scripts.push(await r.text().catch(() => ""));
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(scripts.some((s) => s.includes("WebGLRenderer")), "home page loaded the three.js renderer").toBe(false);
});

// Clicking a project animates: the row's image and the project page's image carry the same transition name.
test("project click animation: the home image and the project image are one shared element", async ({ page }) => {
  await page.goto("/");
  const row = page.locator('a[href*="/project/sample-house"]').first();
  const name = await row.locator("div.relative").evaluate((el) => getComputedStyle(el).viewTransitionName);
  expect(name).toBe("p-sample-house");
  const rule = await page.evaluate(() =>
    Array.from(document.styleSheets).some((s) => Array.from(s.cssRules).some((r) => r.cssText.startsWith("@view-transition"))));
  expect(rule, "cross-page view transitions are switched on").toBe(true);
  await row.click();
  await page.waitForURL(/\/project\/sample-house\/$/);
  expect(await page.locator("article > div").first().evaluate((el) => getComputedStyle(el).viewTransitionName)).toBe(name);
});

test("the browser tab reads the studio's name and its statement", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Rais Design Studio — The leader in design");
});

// The hero box is its own layer (it carries a transition name), and the Preview dialog lives inside it:
// the page's header, title and facts must all end up underneath the dialog and its backdrop.
test("Preview: nothing of the page paints over the dialog or its backdrop", async ({ page }) => {
  await page.goto(PROJECT);
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeVisible({ timeout: 60_000 });
  const onTop = await page.evaluate(() => {
    const hero = document.querySelector("article > div")!;
    const points: Record<string, [number, number]> = { "backdrop corner": [3, innerHeight - 3] };
    for (const [k, sel] of [["header mark", "header a"], ["header section link", "header nav a"], ["title", "h1"], ["facts", "[data-facts]"]]) {
      const r = document.querySelector(sel)!.getBoundingClientRect();
      points[k] = [r.left + r.width / 2, r.top + r.height / 2];
    }
    // what is topmost at each point: must be the dialog or its backdrop, both inside the hero box
    return Object.entries(points).filter(([, [x, y]]) => !hero.contains(document.elementFromPoint(x, y))).map(([k]) => k);
  });
  expect(onTop, "page elements showing above the Preview").toEqual([]);
});
