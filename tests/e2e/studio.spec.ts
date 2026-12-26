import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { STUDIO, tour, waitModel, waitState } from "./helpers";

test("studio editor: add, XSS-safe caption, reorder, delete, persist, export, preview draft", async ({ page }) => {
  let dialogs = 0;
  page.on("dialog", (d) => { dialogs++; d.dismiss(); });
  await page.goto(STUDIO);
  await page.evaluate(() => localStorage.removeItem("rais-studio:sample-house"));
  await page.reload();
  const add = page.getByRole("button", { name: "Add stop" });
  await expect(add).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Click to load walkthrough" }).click(); // nothing loads without a click
  await waitModel(page);

  for (let i = 0; i < 3; i++) await add.click();
  for (const n of [1, 2, 3]) await expect(page.getByRole("listitem", { name: `Stop ${n}` })).toBeVisible();

  const evil = "<img src=x onerror=alert(1)>";
  await page.getByLabel("Caption 3").fill(evil);
  await expect(page.getByLabel("Caption 3")).toHaveValue(evil);
  await page.getByLabel("Caption 1").fill("first");

  // Move stop 3 up: it becomes stop 2 (caption follows)
  await page.getByRole("button", { name: "Move stop 3 up" }).click();
  await expect(page.getByLabel("Caption 2")).toHaveValue(evil);
  expect(await page.locator("img[src='x']").count()).toBe(0);
  expect(dialogs).toBe(0);

  // Draft survives reload
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(page.getByRole("listitem", { name: "Stop 3" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel("Caption 2")).toHaveValue(evil);

  // Preview plays the unsaved draft, not "auto"
  await page.getByRole("button", { name: "Preview" }).click();
  await waitState(page, "playing");
  const tr = await tour(page);
  expect(tr.tourId).not.toBe("auto");
  expect(tr.tourId).toMatch(/^[a-z0-9-]{1,40}$/);
  await page.keyboard.press("Escape");

  // Export
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
  const proj = JSON.parse(readFileSync((await dl.path())!, "utf8"));
  expect(proj.slug).toBe("sample-house");
  expect(Array.isArray(proj.tours)).toBe(true);
  const t = proj.tours[0];
  expect(t.version).toBe(1);
  expect(t.id).toMatch(/^[a-z0-9-]{1,40}$/);
  expect(t.stops).toHaveLength(3);
  for (const s of t.stops) {
    expect(s.pos).toHaveLength(3);
    expect(s.pos.every(Number.isFinite)).toBe(true);
    expect(s.holdMs).toBeGreaterThanOrEqual(0);
    expect(s.travelMs).toBeLessThanOrEqual(60000);
  }
  expect(t.stops[1].caption).toBe(evil);

  // Delete stop 1
  await page.getByRole("button", { name: "Delete stop 1" }).click();
  await expect(page.getByRole("listitem", { name: "Stop 3" })).toHaveCount(0);
  await expect(page.getByRole("listitem", { name: "Stop 2" })).toBeVisible();
  expect(dialogs).toBe(0);
});

// Regression: a rejected import said nothing, so the owner saw no change and no reason.
test("studio import: a bad file shows why it was rejected and leaves the draft alone", async ({ page }) => {
  await page.goto("/studio/?project=sample-house");
  await expect(page.getByLabel("Title")).toHaveValue("Sample House");
  for (const body of ["not json", "[1,2,3]", JSON.stringify({ slug: "sample-house", title: "x", description: "", modelUrl: "javascript:alert(1)", tours: [] })]) {
    await page.getByLabel("Import").setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from(body) });
    await expect(page.locator("p.error[role=alert]")).toBeVisible();
    await expect(page.locator("p.error[role=alert]")).not.toHaveText("");
    await expect(page.getByLabel("Title")).toHaveValue("Sample House");
  }
});

// Regression: an unknown or malformed ?project= value opened an empty editor.
test("studio: a malformed project slug shows the list, not an editor", async ({ page }) => {
  await page.goto("/studio/?project=..%2Fx%22%3E");
  await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveCount(0);
});

// The editor has no login: no search engine lists it, and no page links to it.
test("studio: not indexed and not linked from the home page", async ({ page }) => {
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
  await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);

  await page.goto("/");
  await expect(page.locator("a[href*='/login'], a[href*='/studio']")).toHaveCount(0);
});
