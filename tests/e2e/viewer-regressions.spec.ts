// One case per viewer bug found in QA/review (letters as in the fix list). Engine internals are reached through
// window.__viewer where no visible control exposes the behaviour.
import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PROJECT, STUDIO, tour, waitModel, waitState } from "./helpers";

const project = JSON.parse(readFileSync(resolve(__dirname, "../../apps/web/content/projects/sample-house.json"), "utf8"));
const SPAWN: [number, number, number] = project.spawn;
const INTENT_KEY = "rais-viewer:intent";
const pose = (page: Page) => page.evaluate(() => (window as any).__viewer.getPose().pos as [number, number, number]);
const ready = (page: Page) => page.waitForFunction(() => (window as any).__viewer?.ready === true, null, { timeout: 180_000 });

async function loadInline(page: Page, url = PROJECT) {
  await page.goto(url);
  await page.getByRole("button", { name: "Click to load walkthrough" }).click();
  await page.mouse.move(2, 2); // off the viewer: a resting pointer would start the project page's hover preview
  await ready(page);
}

// the pointer comes to rest in the middle of the viewer (spec §4a hover preview)
async function hoverViewer(page: Page, url = PROJECT) {
  await page.goto(url);
  await page.mouse.move(2, 2);
  const box = (await page.locator("[data-rais-viewer]").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  return box;
}

async function openPreview(page: Page) {
  await page.goto(PROJECT);
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeVisible({ timeout: 60_000 });
  await waitModel(page);
  await waitState(page, "playing");
}

async function studioWithStops(page: Page) {
  await page.goto(STUDIO);
  await page.evaluate(() => localStorage.removeItem("rais-studio:sample-house"));
  await page.reload();
  await page.getByRole("button", { name: "Click to load walkthrough" }).click();
  await ready(page);
  const add = page.getByRole("button", { name: "Add stop" });
  await add.click();
  await add.click();
  await expect(page.getByRole("listitem", { name: "Stop 2" })).toBeVisible();
}

const plainTour = { version: 1, id: "plain", title: "Plain", stops: [{ pos: SPAWN, yaw: 0, pitch: 0, holdMs: 60000, travelMs: 0 }] };

test("A: the automatic tour circles the house at the visitor's eye height, with ground under it where there is any", async ({ page }) => {
  await loadInline(page);
  const stops = await page.evaluate(() => (window as any).__viewer.autoTour().stops);
  const outside = stops.slice(0, -1);
  for (const s of outside) {
    expect(s.pos[1]).toBeCloseTo(SPAWN[1], 5); // was the box bottom + 1.7 (−5.8: under the floor)
    expect(Math.hypot(s.pos[0] - SPAWN[0], s.pos[2] - SPAWN[2])).toBeLessThan(25); // was a ~39 m ring round a stray tree
  }
  const grounded = await page.evaluate((ps) => ps.filter((p: number[]) => (window as any).__viewer.castRay(p, [0, -1, 0]).length > 0).length,
    outside.map((s: any) => s.pos));
  expect(grounded).toBeGreaterThanOrEqual(2);
});

test("B: taking over at a stop with nothing below starts at the spawn instead of falling", async ({ page }) => {
  await openPreview(page);
  await page.evaluate(() => (window as any).__viewer.startTour({ version: 1, id: "void", title: "Void",
    stops: [{ pos: [500, 40, 500], yaw: 0, pitch: 0, holdMs: 60000, travelMs: 0 }] }, false));
  await expect.poll(async () => (await pose(page))[0]).toBeGreaterThan(400);
  await page.getByRole("dialog", { name: "Tour preview" }).focus();
  await page.keyboard.press("w");
  await waitState(page, "user");
  await page.waitForTimeout(1500);
  const p = await pose(page);
  expect(Math.hypot(p[0] - SPAWN[0], p[2] - SPAWN[2])).toBeLessThan(3);
  expect(Math.abs(p[1] - SPAWN[1])).toBeLessThan(2);
});

test("C: after a keyboard take-over, closing the preview stops the keys walking the hidden camera", async ({ page }) => {
  await openPreview(page);
  await page.keyboard.down("w");
  await waitState(page, "user");
  await page.keyboard.up("w");
  await page.mouse.move(2, 2); // so no hover preview starts over the inline viewer once the pop-up closes
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeHidden();
  await page.waitForTimeout(1000); // let the visitor settle onto the floor
  const before = await pose(page);
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(1000);
  await page.keyboard.up("ArrowUp");
  const after = await pose(page);
  expect(Math.hypot(after[0] - before[0], after[2] - before[2])).toBeLessThan(0.01);
});

test("C: w/a/s/d typed into a studio text field never walk the camera", async ({ page }) => {
  await loadInline(page, STUDIO);
  await page.evaluate(() => (window as any).__viewer.setActive(true)); // as if walking had been left on
  await page.waitForTimeout(1000);
  const before = await pose(page);
  await page.getByLabel("Title").focus();
  for (const key of ["w", "a", "s", "d"]) {
    await page.keyboard.down(key);
    await page.waitForTimeout(300);
    await page.keyboard.up(key);
  }
  const after = await pose(page);
  expect(Math.hypot(after[0] - before[0], after[2] - before[2])).toBeLessThan(0.01);
});

test("D: a Preview click interrupted by the clean-context reload is carried out after it, once", async ({ page }) => {
  await page.goto(PROJECT);
  await page.evaluate(([k, src]) => sessionStorage.setItem(k, JSON.stringify({ src, preview: true })), [INTENT_KEY, project.modelUrl]);
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeVisible({ timeout: 60_000 });
  await waitState(page, "playing");
  expect(await page.evaluate((k) => sessionStorage.getItem(k), INTENT_KEY)).toBeNull();
});

test("D: a remembered click for another model is dropped, not replayed", async ({ page }) => {
  await page.goto(PROJECT);
  await page.evaluate((k) => sessionStorage.setItem(k, JSON.stringify({ src: "/models/other.glb", preview: false })), INTENT_KEY);
  await page.reload();
  await expect(page.getByRole("button", { name: "Click to load walkthrough" })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => !!(window as any).__viewer)).toBe(false);
  expect(await page.evaluate((k) => sessionStorage.getItem(k), INTENT_KEY)).toBeNull();
});

test("E: three.js is not downloaded before the visitor clicks", async ({ page }) => {
  const MARK = "THREE.WebGLRenderer: Context Lost"; // a log string three.js keeps through minification
  const scripts: Promise<string>[] = [];
  page.on("response", (r) => { if (r.request().resourceType() === "script") scripts.push(r.text().catch(() => "")); });
  await page.goto(PROJECT);
  await page.waitForLoadState("networkidle");
  const before = await Promise.all(scripts);
  expect(before.length).toBeGreaterThan(0);
  expect(before.filter((t) => t.includes(MARK)).length).toBe(0);
  await page.getByRole("button", { name: "Click to load walkthrough" }).click();
  await waitModel(page);
  expect((await Promise.all(scripts)).some((t) => t.includes(MARK))).toBe(true); // the marker does find three.js
});

test("F: a frame is drawn after the canvas is resized by leaving the pop-up", async ({ page }) => {
  await openPreview(page);
  await page.evaluate(() => {
    const w = window as any, r = w.__viewer.renderer;
    w.__draws = [];
    for (const name of ["setSize", "render"]) {
      const orig = r[name].bind(r);
      r[name] = (...a: unknown[]) => { w.__draws.push(name); return orig(...a); };
    }
  });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1500);
  const draws: string[] = await page.evaluate(() => (window as any).__draws);
  const lastResize = draws.lastIndexOf("setSize");
  expect(lastResize).toBeGreaterThanOrEqual(0); // the pop-up → inline switch did resize the canvas (it clears it)
  expect(draws.slice(lastResize + 1)).toContain("render");
});

test("G: switching from a tour with a sky to one without gives the visitor's time of day back", async ({ page }) => {
  // the visitor's own sky with time flowing: its reports are what the echo filter skipped
  await page.addInitScript(() => localStorage.setItem("rais-viewer-settings", JSON.stringify({ lighting: "realistic", timeSpeed: 1, timeOfDay: 14 })));
  await loadInline(page);
  await page.waitForFunction(() => (window as any).__viewer.reports.length > 0, null, { timeout: 60_000 });
  await page.getByRole("button", { name: "Preview" }).click();
  await waitState(page, "playing");
  await expect.poll(() => page.evaluate(() => (window as any).__viewer.sunHour)).toBe(8); // the auto tour's first stop
  const r = await page.evaluate((t) => {
    const v = (window as any).__viewer;
    v.startTour(t, false);
    return { hour: v.sunHour, visitor: v.settings.timeOfDay };
  }, plainTour);
  expect(r.hour).not.toBe(8);
  expect(r.hour).toBe(r.visitor);
});

test("I: the viewer brings its own spinner keyframes", async ({ page }) => {
  await page.goto(PROJECT);
  const has = await page.evaluate(() => [...document.styleSheets].some((s) => {
    try { return [...s.cssRules].some((r) => r instanceof CSSKeyframesRule && r.name === "rais-spin"); } catch { return false; }
  }));
  expect(has).toBe(true);
});

test("J: replacing the engine releases the pointer-lock controls' document listeners", async ({ page }) => {
  await loadInline(page);
  await page.evaluate(() => {
    const w = window as any, orig = document.removeEventListener.bind(document);
    w.__removed = [];
    w.__old = w.__viewer;
    document.removeEventListener = ((type: string, ...rest: any[]) => { w.__removed.push(type); return (orig as any)(type, ...rest); }) as any;
  });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("switch", { name: "Smooth edges" }).click();
  await page.getByRole("button", { name: "Re-render" }).click(); // new WebGL context: the old engine is disposed
  await page.waitForFunction(() => { const w = window as any; return w.__viewer && w.__viewer !== w.__old && w.__viewer.ready; }, null, { timeout: 180_000 });
  const removed: string[] = await page.evaluate(() => (window as any).__removed);
  expect(removed).toContain("pointerlockchange");
  expect(removed).toContain("mousemove");
});

test("K: a hidden tab pauses the tour clock and a visible one resumes it (only if it was playing)", async ({ page }) => {
  await openPreview(page);
  const setHidden = (hidden: boolean) => page.evaluate((h) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await setHidden(true);
  const t0 = await tour(page);
  expect(t0.state).toBe("paused");
  await page.waitForTimeout(2000);
  expect((await tour(page)).tMs).toBe(t0.tMs);
  await setHidden(false);
  expect((await tour(page)).state).toBe("playing");
  // paused by the visitor: the tab coming back must not start it
  await page.getByRole("button", { name: "Pause tour" }).click();
  await setHidden(true);
  await setHidden(false);
  expect((await tour(page)).state).toBe("paused");
});

test("L: keys on a pop-up control never take over; the page behind the pop-up is inert", async ({ page }) => {
  await openPreview(page);
  const inert = await page.evaluate(() => ({
    dialog: !!document.querySelector('[role="dialog"][aria-label="Tour preview"]')!.closest("[inert]"),
    title: !!document.querySelector("h1")?.closest("[inert]"),
  }));
  expect(inert).toEqual({ dialog: false, title: true });

  await page.getByRole("button", { name: "Pause tour" }).click();
  await page.getByRole("button", { name: "Play tour" }).focus();
  for (const key of ["ArrowRight", "ArrowLeft", "w"]) await page.keyboard.press(key);
  expect((await tour(page)).state).toBe("paused");
  await page.getByRole("dialog", { name: "Tour preview" }).focus(); // the dialog body: keys do take over
  await page.keyboard.press("w");
  await waitState(page, "user");

  await page.getByRole("button", { name: "Close preview" }).click();
  expect(await page.evaluate(() => document.querySelectorAll("[inert]").length)).toBe(0);
});

test("M1: the editor's column labels sit over their fields, desktop and 390 px wide", async ({ page }) => {
  await studioWithStops(page);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const col of ["Caption", "Hold", "Travel"]) {
      const head = await page.getByText(col, { exact: true }).boundingBox();
      const field = await page.getByLabel(`${col} 1`, { exact: true }).boundingBox();
      expect(Math.abs(head!.x - field!.x), `${col} at ${width} px`).toBeLessThanOrEqual(1);
    }
  }
});

test("M2: a cleared Hold field stays empty while typing and commits a clamped number", async ({ page }) => {
  await studioWithStops(page);
  const hold = page.getByLabel("Hold 1", { exact: true });
  await hold.fill("");
  await expect(hold).toHaveValue(""); // no snap to 0 while focused
  await hold.pressSequentially("25");
  await expect(hold).toHaveValue("25"); // was "025"
  await hold.press("Enter");
  await expect(hold).toHaveValue("25");
  await hold.fill("99999");
  await page.getByLabel("Caption 1", { exact: true }).click(); // blur commits
  await expect(hold).toHaveValue("60000");
});

test("hover: movement keys don't take over a hover preview; a click on the canvas does", async ({ page }) => {
  const box = await hoverViewer(page);
  await ready(page);
  await waitState(page, "playing");
  for (const key of ["w", "ArrowUp"]) await page.keyboard.press(key);
  expect((await tour(page)).state).toBe("playing");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await expect(settings).toHaveCount(0); // no Settings over a preview
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await waitState(page, "user");
  // having clicked in, Settings is there once the mouse is free (pointer moved off: headless misplaces it on release)
  await page.evaluate(() => document.exitPointerLock());
  await page.mouse.move(2, 2);
  await expect(settings).toBeVisible();
});

test("hover: leaving while the model loads lets the load finish but plays nothing", async ({ page }) => {
  await hoverViewer(page);
  await page.waitForFunction(() => !!(window as any).__viewer); // the resting pointer started the load
  expect(await page.evaluate(() => (window as any).__viewer.ready)).toBe(false);
  await page.mouse.move(2, 2);
  await ready(page);
  await page.waitForTimeout(1500);
  expect((await tour(page)).state).toBe("idle");
});

test("hover: the Preview button still opens the pop-up, which plays its own tour", async ({ page }) => {
  await hoverViewer(page);
  await ready(page);
  await waitState(page, "playing");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("dialog", { name: "Tour preview" })).toBeVisible();
  await waitState(page, "playing");
  await expect(page.getByRole("button", { name: "Pause tour" })).toBeVisible(); // transport controls: the pop-up's only
});

test("hover: prefers-reduced-motion cuts between stops, as in the pop-up", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await hoverViewer(page);
  await ready(page);
  await waitState(page, "playing");
  expect(await page.evaluate(() => (window as any).__viewer.play.cut)).toBe(true);
});

// The studio passes no hoverPreview today; this pins the rule (never in the editor) whatever the page passes.
test("hover: never in the tour editor", async ({ page }) => {
  await hoverViewer(page, STUDIO);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => !!(window as any).__viewer)).toBe(false);
});

test.describe("touch screen, 390 px wide", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const atLeast44 = async (loc: Locator, name: string) => {
    const b = await loc.boundingBox();
    expect(b, name).not.toBeNull();
    expect(b!.width, `${name} width`).toBeGreaterThanOrEqual(44);
    expect(b!.height, `${name} height`).toBeGreaterThanOrEqual(44);
  };

  // A phone gets a still picture: the model is never requested, no WebGL, no control of any kind (it runs out of memory there).
  test("a phone: the viewer is a still picture; a tap loads nothing and nothing is offered", async ({ page }) => {
    const modelRequests: string[] = [];
    page.on("request", (r) => { if (r.url().includes(project.modelUrl)) modelRequests.push(r.url()); });
    await page.goto(PROJECT);
    expect(await page.evaluate(() => matchMedia("(hover: none) and (pointer: coarse)").matches)).toBe(true); // or this test proves nothing
    const viewer = page.locator("[data-rais-viewer]");
    for (const name of ["Preview", "Click to load walkthrough", "Settings"]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
      expect(await page.locator("button", { hasText: name }).count(), `${name} not merely hidden`).toBe(0);
    }
    await expect(viewer.locator("img")).toBeVisible();
    await expect(viewer.locator("img")).toHaveCSS("opacity", "1");
    const box = (await viewer.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await page.waitForTimeout(2000);
    expect(modelRequests, "no request for the model").toEqual([]);
    await expect(viewer.locator("canvas")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(/Could not load|hardware acceleration/)).toHaveCount(0);
    await expect(viewer.locator("img")).toBeVisible();
    // a click remembered across the clean-context reload is dropped here too: no pop-up on nothing
    await page.evaluate(([k, src]) => sessionStorage.setItem(k, JSON.stringify({ src, preview: true })), [INTENT_KEY, project.modelUrl]);
    await page.reload();
    await page.waitForTimeout(1000);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(modelRequests).toEqual([]);
  });

  test("hover: a touch screen never hover-plays", async ({ page }) => {
    await hoverViewer(page);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => !!(window as any).__viewer)).toBe(false);
  });

  // the studio cannot load the model on touch (and so cannot add stops): no touch path to these buttons is left
  test.skip("M3: tour editor Go/↑/↓/✕ have 44 px hit boxes", async ({ page }) => {
    await studioWithStops(page);
    for (const name of ["Go to stop 1", "Move stop 1 up", "Move stop 1 down", "Delete stop 1"]) await atLeast44(page.getByRole("button", { name }), name);
  });
});

test("N: the engine says it is not ready until the model is loaded and the visitor placed", async ({ page }) => {
  // the 500 KB model loads in milliseconds: hold it back so "not ready yet" can be seen
  await page.route("**/*.glb", async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.continue(); });
  await page.goto(PROJECT);
  await page.getByRole("button", { name: "Click to load walkthrough" }).click();
  await page.waitForFunction(() => !!(window as any).__viewer);
  expect(await page.evaluate(() => (window as any).__viewer.ready)).toBe(false);
  await ready(page);
  expect(await page.evaluate(() => (window as any).__viewer.modelObjects.length)).toBeGreaterThan(0);
});

// Regression: a load click left the pointer resting on the viewer, so the hover preview flew a tour
// the moment the model was in, instead of letting the visitor walk.
test("hover: a click to load means walking; no tour starts under the resting pointer", async ({ page }) => {
  await page.goto(PROJECT);
  await page.getByRole("button", { name: "Click to load walkthrough" }).click(); // the pointer stays where it clicked
  await ready(page);
  await page.waitForTimeout(1500);
  expect((await page.evaluate(() => (window as any).__viewer.tour)).state).toBe("idle");
});
