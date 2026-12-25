#!/usr/bin/env node
import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

// default: real Revit 2021 export (6,277 meshes, 42 materials), a local-only private project on the static build
const URL = process.env.VIEWER_URL || "http://localhost:4173/project/local-revit-sample/";
const HEADLESS = process.env.HEADLESS !== "false";
// QUICK=1: 640×360 @1x (~4× fewer pixels), skips the wall-clock walk scenarios and the 2560×1440
// fullscreen simulation — both only meaningful on a real GPU. Use the full run before shipping.
const QUICK = process.env.QUICK === "1";
// the viewer's own events ("[viewer]" console lines): the static site has no /api/log to write a file
const viewerEvents = [];

const SNAP_DELTA_METERS = 1.0;
const MIN_FPS = 30;
const FLOOR_LIMIT_Y = -10;
const PHASE_LIMITS_MS = {
  "fetch+parse": 20000,
  "merge": 10000,
  "octree": 10000,
  "shadow-setup": 2000
};

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function poll(page, fn, timeoutMs = 15000, intervalMs = 100) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await page.evaluate(fn);
    if (v) return v;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error("poll timeout");
}

async function waitEngineReady(page) {
  // fps>0 means Walkthrough.start() fired its first measurement window (≥0.5s of ticks)
  return poll(page, () => {
    const s = window.__viewer?.getStats?.();
    return s && s.fps > 0 ? s : null;
  }, 60000);
}

// Colour fidelity, judged against the colour the ARCHITECT specified. IfcConvert writes IFC/Revit
// colours (sRGB, e.g. Revit RGB 78,100,75 → 0.306,0.392,0.294) into glTF's baseColorFactor, which glTF
// defines as LINEAR — so shown as-is they come out ~2× too light (avg error 74/441, worst 28.7%).
// Intended on-screen colour = factor × 255 for IfcConvert files, sRGB(factor) × 255 otherwise.
async function intendedColours(file) {
  const glb = await fs.readFile(path.resolve(file));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"));
  const fromIfc = /IfcOpenShell|IfcConvert/i.test(json.asset?.generator ?? "");
  const toS = (l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
  const byName = {};
  for (const m of json.materials) {
    const c = m.pbrMetallicRoughness?.baseColorFactor;
    if (c) byName[m.name] = c.slice(0, 3).map((v) => Math.round((fromIfc ? v : toS(v)) * 255));
  }
  // IfcConvert's invented IfcSite colour (pale green) is replaced by Revit's no-material grey
  if (fromIfc && byName.IfcSite) byName.IfcSite = [127, 127, 127];
  return { fromIfc, byName };
}

// 1) every loaded material's colour must equal the intended colour (±1 per channel)
async function loadedMaterialColours(page, intended) {
  const loaded = await page.evaluate(() => window.__viewer.modelObjects.filter((o) => o.material)
    .map((o) => ({ name: o.material.name, hex: o.material.color.getHexString() })));
  let worst = 0;
  const bad = [];
  for (const { name, hex } of loaded) {
    const want = intended.byName[name];
    if (!want) continue;
    const got = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const d = Math.max(...got.map((v, i) => Math.abs(v - want[i])));
    worst = Math.max(worst, d);
    if (d > 1) bad.push({ name, want, got });
  }
  return { checked: loaded.length, worstChannel: worst, bad: bad.slice(0, 3) };
}

// 2) on screen: a test panel takes each LOADED material (so the loader's handling is included),
// posed as a wall and as a floor; Exact must hit the intended colour within 0.5% per channel.
async function colourFidelity(page, intended) {
  return page.evaluate((intendedByName) => {
    const v = window.__viewer;
    v.stop();
    const sources = v.modelObjects.filter((o) => o.material && !o.material.transparent && intendedByName[o.material.name]);
    for (const o of v.modelObjects) o.visible = false;
    const batch = v.modelObjects[1];
    const Mesh = Object.getPrototypeOf(Object.getPrototypeOf(batch)).constructor;
    const geo = new batch.geometry.constructor();
    const Attr = batch.geometry.getAttribute("position").constructor;
    geo.setAttribute("position", new Attr(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setAttribute("normal", new Attr(new Float32Array(Array(6).fill([0, 0, 1]).flat()), 3));
    const panel = new Mesh(geo, sources[0].material.clone());
    v.scene.add(panel);
    const sunOffset = v.sun.position.clone().sub(v.sun.target.position).normalize().multiplyScalar(50);
    const pose = (floor) => {
      panel.position.set(0, 50, floor ? 0 : -1.5); panel.rotation.set(floor ? -Math.PI / 2 : 0, 0, 0); panel.updateMatrixWorld();
      v.camera.position.set(0, floor ? 51.5 : 50, 0); v.camera.rotation.set(floor ? -Math.PI / 2 : 0, 0, 0); v.camera.updateMatrixWorld();
      v.sun.position.copy(panel.position).add(sunOffset); v.sun.target.position.copy(panel.position); v.sun.target.updateMatrixWorld();
    };
    const gl = v.renderer.getContext(), px = new Uint8Array(4);
    const out = {};
    for (const mode of ["exact", "realistic"]) {
      const cfg = { ...JSON.parse(localStorage.getItem("rais-viewer-settings") || "{}"), lighting: mode, shadows: "off", gloss: 0.4 };
      v.applySettings(cfg);
      for (const floor of [false, true]) {
        pose(floor);
        let sum = 0, worst = 0;
        for (const src of sources) {
          panel.material.copy(src.material);
          panel.material.userData = {};
          v.applySettings(cfg); // re-applies the roughness floor to the panel's freshly copied material
          v.renderer.render(v.scene, v.camera);
          gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const want = intendedByName[src.material.name];
          const d = want.map((c, i) => Math.abs(px[i] - c));
          sum += Math.hypot(...d); worst = Math.max(worst, ...d);
        }
        out[`${mode}/${floor ? "floor" : "wall"}`] = { avg: +(sum / sources.length).toFixed(2), worstPct: +((worst / 255) * 100).toFixed(2) };
      }
    }
    return out;
  }, intended.byName);
}

// Open the settings menu reliably: right after a (re)load the overlay can paint a moment before the
// middle-click handler is attached, so retry until the dialog actually appears.
async function openSettings(page) {
  const dialog = page.getByRole("dialog", { name: "Viewer settings" });
  for (let i = 0; i < 5 && !(await dialog.isVisible()); i++) {
    await middleClickViewer(page);
    await dialog.waitFor({ state: "visible", timeout: 2000 }).catch(() => {});
  }
  return dialog;
}

// Middle-click the visible part of the viewer. In quick mode the window (360px) is shorter than the
// viewer (560px), so its centre can be scrolled off-screen — clicks there land on nothing.
async function middleClickViewer(page) {
  const canvas = page.locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  const vp = page.viewportSize();
  const top = Math.max(box.y, 0), bottom = Math.min(box.y + box.height, vp.height);
  await page.mouse.click(box.x + box.width / 2, (top + bottom) / 2, { button: "middle" });
}

async function readStats(page) {
  return page.evaluate(() => window.__viewer?.getStats?.() ?? null);
}

async function pressFor(page, code, ms) {
  await page.keyboard.down(code);
  await new Promise((r) => setTimeout(r, ms));
  await page.keyboard.up(code);
}

function distance(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

async function sample(page, label, keys, durationMs, intervalMs = 100) {
  const samples = [];
  const anomalies = [];
  const start = Date.now();
  let prev = null;
  while (Date.now() - start < durationMs) {
    const s = await readStats(page);
    if (s) {
      if (prev) {
        const d = distance(prev.pos, s.pos);
        if (d > SNAP_DELTA_METERS) {
          anomalies.push({ kind: "snap", label, delta: d.toFixed(2), from: prev.pos, to: s.pos });
        }
        if (prev.fallResetCount !== s.fallResetCount) {
          anomalies.push({ kind: "fall-reset", label, count: s.fallResetCount });
        }
        if (s.pos[1] < FLOOR_LIMIT_Y) {
          anomalies.push({ kind: "below-floor", label, y: s.pos[1] });
        }
      }
      if (s.fps > 0 && s.fps < MIN_FPS) {
        anomalies.push({ kind: "low-fps", label, fps: s.fps });
      }
      samples.push({ t: Date.now() - start, ...s });
      prev = s;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  const first = samples[0];
  const last = samples[samples.length - 1];
  // wall-clock movement only means something when the browser renders in real time; under CPU
  // rendering (~1 fps) the physics step is clamped and walking crawls. The fixed-step physics test
  // below covers movement deterministically either way.
  const avgFps = samples.reduce((a, s) => a + s.fps, 0) / (samples.length || 1);
  if (avgFps >= 20 && first && last && keys.length > 0 && !keys.every((k) => k === "Space")) {
    const totalMoved = distance(first.pos, last.pos);
    if (totalMoved < 0.3) {
      anomalies.push({ kind: "stuck", label, keys, totalMoved: totalMoved.toFixed(3) });
    }
  }

  return { samples, anomalies };
}

const scenarios = [
  { label: "idle",         keys: [],                   durMs: 1500 },
  { label: "forward",      keys: ["KeyW"],             durMs: 2000 },
  // ice-rink regression: after releasing W the player must stop, not glide
  { label: "coast-after-forward", keys: [],            durMs: 1000, maxMove: 0.2 },
  { label: "back",         keys: ["KeyS"],             durMs: 2000 },
  { label: "left",         keys: ["KeyA"],             durMs: 2000 },
  { label: "right",        keys: ["KeyD"],             durMs: 2000 },
  { label: "jump",         keys: ["Space"],            durMs: 1500 },
  { label: "diag",         keys: ["KeyW", "KeyD"],     durMs: 2000 },
  { label: "walk-long",    keys: ["KeyW"],             durMs: 5000 },
  { label: "sprint-turn",  keys: ["KeyW", "KeyA"],     durMs: 3000 },
  { label: "unlocked-wasd", keys: ["KeyW"],            durMs: 1500, active: false }
];

const consoleErrors = [];
async function main() {
  const browser = await chromium.launch({ headless: HEADLESS });
  // deviceScaleFactor 1.5 mimics Windows 150% display scaling — the case that slipped past the res cap
  const context = await browser.newContext(QUICK
    ? { viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 }
    : { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
  // Test profile via the visitor settings feature: software rendering at 0.1 FPS is useless, so
  // start with shadows off + 720p. Only seeded if absent, so the persistence check below survives reloads.
  await context.addInitScript(() => {
    const k = "rais-viewer-settings";
    if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ shadows: "off", maxResolution: 1280, dayOfYear: 80 })); // fixed date: equinox
  });
  const page = await context.newPage();

  page.on("pageerror", (err) => log("[pageerror]", err.message));
  page.on("console", (msg) => {
    if (msg.text().startsWith("[viewer]")) msg.args()[2]?.jsonValue().then((e) => viewerEvents.push(e), () => {});
    const t = msg.type();
    if (t === "error") { log("[console error]", msg.text()); consoleErrors.push(msg.text()); }
  });
  page.on("requestfailed", (req) => {
    const u = req.url();
    if (u.endsWith(".jpg") || u.endsWith(".ico")) return;
    log("[requestfailed]", u, req.failure()?.errorText);
  });

  const allAnomalies = [];

  // headless Chromium renders WebGL in software → the viewer must refuse to load and say why
  log("goto (expect software-GPU block)", URL);
  await page.goto(URL, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /click to load/i }).click();
  const blocked = await page.getByText("This walkthrough needs hardware acceleration").isVisible();
  const engineCreated = await page.evaluate(() => typeof window.__viewer !== "undefined");
  log("software-GPU blocked", blocked, "engine created", engineCreated);
  if (!blocked || engineCreated) allAnomalies.push({ kind: "software-gpu-not-blocked", blocked, engineCreated });

  // test-only bypass so the walk scenarios can still run on the software renderer
  const bypassUrl = URL + (URL.includes("?") ? "&" : "?") + "allowSoftwareGpu";
  log("goto", bypassUrl);
  await page.goto(bypassUrl, { waitUntil: "networkidle" });

  log("click 'Click to load walkthrough'");
  await page.getByRole("button", { name: /click to load/i }).click();

  log("wait for __viewer to appear on window");
  await poll(page, () => typeof window.__viewer !== "undefined");

  log("wait for engine ready");
  const first = await waitEngineReady(page);
  log("engine ready — pos", first.pos, "fps", first.fps, "calls", first.drawCalls, "tris", first.triangles);

  // spawn indoors: looking down from the spawn point the floor must not be the lawn (was 91% grass)
  if (URL.includes("revit-sample")) {
    const underfoot = await page.evaluate(() => {
      const v = window.__viewer; v.stop();
      const pose = v.getPose();
      v.setPose({ ...pose, pitch: -Math.PI / 2 + 0.001 }); v.camera.updateMatrixWorld();
      const look = v.inspect();
      v.setPose(pose); v.start();
      return { material: look.hit?.material ?? null, distance: look.hit?.distance ?? null };
    });
    log("spawn underfoot:", JSON.stringify(underfoot));
    // standing on a real floor ~eye height below, and not the lawn (grass) or the site pad
    if (!underfoot.material || underfoot.distance > 2.5 || ["IfcSurfaceStyleRendering-74466", "IfcSite"].includes(underfoot.material))
      allAnomalies.push({ kind: "spawn-not-indoors", ...underfoot });
  }

  // draw-call regression: the Revit sample was ~5,540 calls/frame before batching by material
  if (first.drawCalls > 1000) allAnomalies.push({ kind: "too-many-draw-calls", drawCalls: first.drawCalls });

  // Fixed-step physics: drive the player at exactly 60Hz inside the page (synchronous, so rendering
  // speed can't interfere). Each direction: 2s holding the key, then 1s released.
  const physics = await page.evaluate(() => {
    const pl = window.__viewer.player;
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
    const run = (code) => {
      pl.setActive(true);
      const start = pl.getStats().pos;
      let maxStep = 0, prev = start;
      pl.keys = { [code]: true };
      for (let i = 0; i < 120; i++) { pl.update(1 / 60); const p = pl.getStats().pos; maxStep = Math.max(maxStep, dist(p, prev)); prev = p; }
      const released = pl.getStats().pos;
      pl.keys = {};
      for (let i = 0; i < 60; i++) pl.update(1 / 60);
      const end = pl.getStats().pos;
      return { moved: +dist(released, start).toFixed(2), coast: +dist(end, released).toFixed(3), maxStep: +maxStep.toFixed(3),
        resets: pl.getStats().fallResetCount };
    };
    return { W: run("KeyW"), S: run("KeyS"), A: run("KeyA"), D: run("KeyD") };
  });
  log("fixed-step physics", JSON.stringify(physics));
  for (const [key, r] of Object.entries(physics)) {
    if (r.moved < 1) allAnomalies.push({ kind: "stuck", key, ...r });          // ~6.5m expected unless a wall
    if (r.maxStep > 0.2) allAnomalies.push({ kind: "snap", key, ...r });       // 3.5m/s ÷ 60Hz ≈ 0.06m/step
    if (r.coast > 0.5) allAnomalies.push({ kind: "glide", key, ...r }); // ~0.36m = 3.6 m/s ÷ friction 10/s, a natural stop
    if (r.resets > 0) allAnomalies.push({ kind: "fall-reset", key, ...r });
  }

  if (first.triangles === 0) {
    log("[!] 0 triangles rendered on first frame — model not in camera frustum");
  }

  // HUD fps must match an independent rAF count (regression: counter used clamped dt → floored at 20)
  await page.evaluate(() => window.__viewer.setActive(true));
  await page.keyboard.down("KeyW"); // keep camera moving so frames actually render
  const rafFps = await page.evaluate(() => new Promise((res) => {
    let n = 0; const t0 = performance.now();
    const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(n / ((performance.now() - t0) / 1000)); };
    requestAnimationFrame(f);
  }));
  const hudFps = (await readStats(page)).fps;
  await page.keyboard.up("KeyW");
  log("fps check — hud", hudFps, "rAF", rafFps.toFixed(1));
  // 30% or ±1 fps, whichever is looser: a whole-number display can't be within 30% at ~1 fps
  if (Math.abs(hudFps - rafFps) > Math.max(1, rafFps * 0.3)) {
    allAnomalies.push({ kind: "fps-counter-wrong", hud: hudFps, raf: +rafFps.toFixed(1) });
  }

  await page.evaluate(() => window.__viewer.setActive(true));

  const trajectory = [];

  for (const sc of QUICK ? [] : scenarios) {
    const wantActive = sc.active !== false;
    await page.evaluate((v) => window.__viewer.setActive(v), wantActive);
    for (const k of sc.keys) await page.keyboard.down(k);
    log(`scenario '${sc.label}' keys=[${sc.keys.join(",")}] active=${wantActive} dur=${sc.durMs}ms`);
    const { samples, anomalies } = await sample(page, sc.label, sc.keys, sc.durMs);
    for (const k of sc.keys) await page.keyboard.up(k);
    trajectory.push({ label: sc.label, samples });

    if (!wantActive && samples.length > 1) {
      const moved = distance(samples[0].pos, samples[samples.length - 1].pos);
      if (moved > 0.05) {
        allAnomalies.push({ kind: "moved-while-unlocked", label: sc.label, keys: sc.keys, moved: +moved.toFixed(3) });
      }
    } else {
      allAnomalies.push(...anomalies);
      if (sc.maxMove != null && samples.length > 1) {
        const moved = distance(samples[0].pos, samples[samples.length - 1].pos);
        if (moved > sc.maxMove) allAnomalies.push({ kind: "glide", label: sc.label, moved: +moved.toFixed(3), max: sc.maxMove });
      }
    }

    const first = samples[0];
    const last = samples[samples.length - 1];
    if (first && last) {
      const d = distance(first.pos, last.pos).toFixed(2);
      log(`  → moved ${d}m, final pos ${last.pos.map(n => n.toFixed(1)).join(",")} floor=${last.isOnFloor ? "Y" : "N"} fps=${last.fps}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  const final = await readStats(page);
  log("final", final);

  if (!QUICK) {
    // Simulated fullscreen: viewport 2560×1440 at 1.5 DPR, viewer stretched to cover it.
    // Render buffer must stay at the configured cap (test profile = 1280) in physical px.
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.evaluate(() => {
      const container = document.querySelector("canvas")?.parentElement?.parentElement;
      if (container) Object.assign(container.style, { position: "fixed", inset: "0", width: "100vw", height: "100vh", zIndex: "9999" });
    });
    await new Promise((r) => setTimeout(r, 800));
    const big = await readStats(page);
    log("fullscreen-sim bufferWidth", big?.bufferWidth, "fps", big?.fps);
    if (!big || big.bufferWidth > 1280 * 1.01) {
      allAnomalies.push({ kind: "render-res-uncapped", bufferWidth: big?.bufferWidth, cap: 1280 });
    }
  }

  // fidelity: no fog (it tinted distant geometry); view distance must still scale with the model
  const view = await page.evaluate(() => ({ fog: !!window.__viewer.scene.fog, far: window.__viewer.camera.far,
    toneMapping: window.__viewer.renderer.toneMapping, env: !!window.__viewer.scene.environment }));
  log("view", JSON.stringify(view));
  if (view.fog) allAnomalies.push({ kind: "fog-tints-model" });
  if (view.far <= 500) allAnomalies.push({ kind: "far-plane-not-scaled", far: view.far });
  // default lighting is Exact: no tone curve (THREE.NoToneMapping = 0) and no environment light
  if (view.toneMapping !== 0 || view.env) allAnomalies.push({ kind: "default-not-exact-lighting", ...view });

  // Settings menu opened by MIDDLE-CLICK; switch 720p → 1080p live; must persist across reloads.
  const dialog = page.getByRole("dialog", { name: "Viewer settings" });
  await middleClickViewer(page);
  if (!(await dialog.isVisible())) allAnomalies.push({ kind: "middle-click-menu-not-opened" });
  await dialog.getByRole("radio", { name: "1080", exact: true }).click();
  await new Promise((r) => setTimeout(r, 500));
  const hiRes = await readStats(page);
  log("after 1080 setting bufferWidth", hiRes?.bufferWidth);
  const expectRaise = !QUICK; // quick mode's 640px viewport is already under both caps
  if (!hiRes || (expectRaise && hiRes.bufferWidth <= 1280) || hiRes.bufferWidth > 1920 * 1.01) {
    allAnomalies.push({ kind: "settings-resolution-not-applied", bufferWidth: hiRes?.bufferWidth, expected: "1281..1920" });
  }

  // stats: off by default; header switch = all on / all off; one stat on from all-off turns the header on
  const statsPanel = page.locator("dl");
  // design brief: no secondary labels. Every control keeps its accessible name; the only visible text is a
  // row's one primary label (part of that control's name), the control's own text, or a slider's value.
  // No ⓘ "About X" buttons, descriptions or section headings. Checked in Realistic, which shows every row.
  const labelRule = () => dialog.evaluate((el) => {
    const controls = [...el.querySelectorAll('input[type=range], [role=radiogroup], [role=switch]')];
    const named = [...el.querySelectorAll("[aria-label]")];
    const unnamed = controls.filter((c) => !c.getAttribute("aria-label")?.trim()).length;
    const about = el.querySelectorAll('[aria-label^="About "]').length;
    const secondary = [...el.querySelectorAll("*")]
      .filter((n) => n.childElementCount === 0 && n.textContent.trim() && n.getClientRects().length && getComputedStyle(n).visibility !== "hidden")
      .filter((n) => {
        if (n.closest("button, [role=radio], [role=switch]")) return false; // a control's own text
        if (n.parentElement.querySelector(":scope > input")) return false; // a slider's value
        const text = n.textContent.trim().toLowerCase();
        return !named.some((c) => c !== n && n.parentElement.contains(c) && c.getAttribute("aria-label").toLowerCase().includes(text));
      })
      .map((n) => n.textContent.trim());
    return { controls: controls.length, unnamed, about, secondary };
  });

  // fits the width: no horizontal overflow, every settings row on one line, no label cut off (Realistic shows all rows).
  // 3D paused meanwhile: on the CPU test renderer a Realistic frame takes seconds and stalls every hover.
  await page.evaluate(() => window.__viewer.stop());
  await dialog.getByRole("radio", { name: "Realistic" }).click();
  const rowCheck = await labelRule();
  log("settings labels (one primary label, names kept):", JSON.stringify(rowCheck));
  const overflow = async () => dialog.evaluate((el) => {
    const rowsWide = [...el.querySelectorAll("*")].filter((c) => c.getBoundingClientRect().right > el.getBoundingClientRect().right - 1 && c.getBoundingClientRect().width > 0)
      .map((c) => c.getAttribute("aria-label") || c.textContent.slice(0, 20));
    // a settings row: its label (a text-only span) first, then the slot holding its control
    const rows = [...el.querySelectorAll("div")].filter((d) => d.firstElementChild?.matches("span") && !d.firstElementChild.childElementCount
      && d.firstElementChild.textContent.trim() && d.querySelector("input, button"));
    const tall = rows.filter((r) => r.getBoundingClientRect().height > 22).map((r) => r.textContent.slice(0, 24));
    const cut = rows.map((r) => r.firstElementChild).filter((l) => l.scrollWidth > l.clientWidth + 1).map((l) => l.textContent);
    return { scroll: el.scrollWidth - el.clientWidth, rows: rows.length, tall, cut, poking: rowsWide.slice(0, 3) };
  });
  const widths = [{ at: "rest", ...(await overflow()) }];
  // hovering or focusing a row must not change it any more (no description slides in): check again with each control focused
  for (const control of await dialog.locator('input[type=range], [role=switch]').all()) {
    await control.focus();
    await new Promise((r) => setTimeout(r, 220));
    widths.push({ at: await control.getAttribute("aria-label"), ...(await overflow()) });
    await control.evaluate((el) => el.blur());
  }
  const wide = widths.filter((w) => w.scroll > 0 || w.tall.length || w.cut.length || !w.rows);
  log("settings width — states checked:", widths.length, "overflowing:", JSON.stringify(wide));
  if (wide.length) allAnomalies.push({ kind: "settings-overflows-width", wide });
  await dialog.getByRole("radio", { name: "Exact" }).click();
  await page.evaluate(() => window.__viewer.start());
  if (rowCheck.unnamed || rowCheck.about || rowCheck.secondary.length || !rowCheck.controls) allAnomalies.push({ kind: "setting-has-secondary-label-or-no-name", ...rowCheck });
  const header = dialog.getByRole("switch", { name: "Show stats" });
  const panelText = async () => ((await statsPanel.isVisible()) ? (await statsPanel.innerText()).replace(/\s+/g, " ") : "");
  if (await statsPanel.isVisible()) allAnomalies.push({ kind: "stats-visible-by-default" });
  await header.click();
  await new Promise((r) => setTimeout(r, 800));
  const allText = await panelText();
  log("stats (header on):", allText);
  if (!/FPS/.test(allText) || !/Draw calls/.test(allText) || !/x\s*-?\d/.test(allText)) allAnomalies.push({ kind: "stats-header-on-not-all", text: allText });
  await header.click();
  await new Promise((r) => setTimeout(r, 400));
  if (await statsPanel.isVisible()) allAnomalies.push({ kind: "stats-header-off-not-none" });
  await dialog.getByRole("switch", { name: "Ground", exact: true }).click();
  await new Promise((r) => setTimeout(r, 800));
  const oneText = await panelText();
  const headerOn = (await header.getAttribute("aria-checked")) === "true";
  log("stats (only Ground):", oneText, "header on:", headerOn);
  if (!headerOn || !/Ground/.test(oneText) || /FPS/.test(oneText)) allAnomalies.push({ kind: "single-stat-wrong", headerOn, text: oneText });

  // hovering a row's label no longer swaps its switch for a description (the ⓘ slide-outs are gone)
  await dialog.getByText("Draw calls", { exact: true }).hover();
  await new Promise((r) => setTimeout(r, 260)); // the old slide took 200 ms
  const switchStays = await dialog.getByRole("switch", { name: "Draw calls", exact: true }).isVisible();
  const described = (await dialog.getByText("GPU jobs per frame").count()) > 0;
  log("hover a row label — switch still visible:", switchStays, "| description shown:", described);
  if (!switchStays || described) allAnomalies.push({ kind: "setting-row-swaps-on-hover", switchStays, described });
  await page.mouse.move(10, 10);

  // Reload scene: same page (no navigation), model comes back, GPU memory doesn't grow
  const before = await page.evaluate(() => {
    window.__reloadMarker = 1;
    const m = window.__viewer.renderer.info.memory;
    return { geometries: m.geometries, textures: m.textures };
  });
  await dialog.getByRole("button", { name: "Reload scene" }).click();
  await page.waitForFunction(() => window.__viewer?.getStats?.().fps > 0, null, { timeout: 300000 });
  await page.getByRole("button", { name: /click to walk/i }).waitFor({ timeout: 300000 });
  await new Promise((r) => setTimeout(r, 1500)); // let the first post-reload frame upload buffers
  const after = await page.evaluate(() => {
    const m = window.__viewer.renderer.info.memory;
    return { marker: window.__reloadMarker, geometries: m.geometries, textures: m.textures, calls: window.__viewer.getStats().drawCalls };
  });
  log("reload scene — before", JSON.stringify(before), "after", JSON.stringify(after));
  if (after.marker !== 1) allAnomalies.push({ kind: "reload-scene-navigated-page" });
  if (after.geometries > before.geometries * 1.1 + 2 || after.textures > before.textures * 1.1 + 2) {
    allAnomalies.push({ kind: "reload-scene-gpu-leak", before, after });
  }
  if (after.calls === 0 || after.calls > 1000) allAnomalies.push({ kind: "reload-scene-model-wrong", calls: after.calls });
  await openSettings(page); // reopen the menu for the checks below

  // Re-render: greyed until a deferred setting changes; Smooth edges rebuilds the view in place
  const rerenderBtn = dialog.getByRole("button", { name: "Re-render" });
  if (!(await rerenderBtn.isDisabled())) allAnomalies.push({ kind: "rerender-not-greyed-initially" });
  const poseBefore = await page.evaluate(() => window.__viewer.getPose());
  await dialog.getByRole("switch", { name: "Smooth edges" }).click();
  if (await rerenderBtn.isDisabled()) allAnomalies.push({ kind: "rerender-not-enabled-after-change" });
  await rerenderBtn.click();
  await page.waitForFunction((before) => window.__viewer && window.__viewer.getPose && window.__viewer.getStats().fps > 0
    && window.__viewer.renderer.getContextAttributes().antialias === false, poseBefore, { timeout: 300000 });
  await page.getByRole("button", { name: /click to walk/i }).waitFor({ timeout: 300000 });
  const poseAfter = await page.evaluate(() => window.__viewer.getPose());
  const moved = Math.hypot(poseAfter.pos[0] - poseBefore.pos[0], poseAfter.pos[2] - poseBefore.pos[2]);
  log("re-render (smooth edges off) — moved", moved.toFixed(2), "yaw Δ", (poseAfter.yaw - poseBefore.yaw).toFixed(3));
  if (moved > 0.5 || Math.abs(poseAfter.yaw - poseBefore.yaw) > 0.05) allAnomalies.push({ kind: "rerender-lost-position", poseBefore, poseAfter });
  await openSettings(page);
  if (!(await rerenderBtn.isDisabled())) allAnomalies.push({ kind: "rerender-not-greyed-after-apply" });

  // Gloss (Realistic only) is deferred too: no change until Re-render
  await dialog.getByRole("radio", { name: "Realistic" }).click();
  const minRough = () => page.evaluate(() => Math.min(...window.__viewer.modelObjects.filter((o) => o.material).map((o) => o.material.roughness)));
  const roughBefore = await minRough();
  await dialog.getByRole("slider", { name: /Gloss/ }).evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "0.9");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const roughPending = await minRough();
  await rerenderBtn.click();
  await new Promise((r) => setTimeout(r, 500));
  const roughAfter = await minRough();
  log("gloss 0.9 — min roughness before", roughBefore, "pending", roughPending, "after re-render", roughAfter.toFixed(2));
  if (roughPending !== roughBefore) allAnomalies.push({ kind: "gloss-applied-before-rerender", roughBefore, roughPending });
  if (Math.abs(roughAfter - 0.1) > 0.01) allAnomalies.push({ kind: "gloss-not-applied-on-rerender", roughAfter });

  // Time of day (Realistic only, live): sun moves east → west; low sun is dimmer and warmer
  const setTime = (hour) => dialog.getByRole("slider", { name: "Time" }).evaluate((el, h) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(h));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, hour);
  const sunAt = async (hour) => {
    await setTime(hour);
    await new Promise((r) => setTimeout(r, 200));
    return page.evaluate(() => {
      const s = window.__viewer.sun;
      return { x: +(s.position.x - s.target.position.x).toFixed(1), up: +(s.position.y - s.target.position.y).toFixed(1),
        intensity: +s.intensity.toFixed(3), blue: +s.color.b.toFixed(3) };
    });
  };
  const morning = await sunAt(8), noon = await sunAt(12), evening = await sunAt(16);
  // visible sun in the sky: shown in Realistic, exactly along the light direction, moves with the time
  const disc = await page.evaluate(() => {
    const v = window.__viewer, d = v.sunDisc;
    if (!d) return null;
    v.camera.updateMatrixWorld();
    const toDisc = d.position.clone().sub(v.camera.position).normalize();
    const toLight = v.sun.position.clone().sub(v.sun.target.position).normalize();
    return { visible: d.visible, angleDeg: +(Math.acos(Math.min(1, toDisc.dot(toLight))) * 180 / Math.PI).toFixed(2), x: +toDisc.x.toFixed(2) };
  });
  log("sun disc at 16:00:", JSON.stringify(disc));
  if (!disc || !disc.visible) allAnomalies.push({ kind: "sun-disc-missing-in-realistic", disc });
  else if (disc.angleDeg > 1 || disc.x >= 0) allAnomalies.push({ kind: "sun-disc-not-where-the-light-is", ...disc });

  // Time flow: 10× = 10 game-hours per real minute → ~0.5h in 3s; slider follows; Off holds still
  const hourNow = () => page.evaluate(() => window.__viewer.sunHour);
  const setFlow = (x) => dialog.getByRole("slider", { name: "Flow" }).evaluate((el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(v));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, x);
  await setFlow(10);
  const h0 = await hourNow();
  await new Promise((r) => setTimeout(r, 3000));
  // one read: engine and slider from the same moment (at headless 1–2 fps a frame can land between two reads)
  const [h1, slider1] = await page.evaluate(() => [window.__viewer.sunHour, Number(document.querySelector('[role="dialog"] input[aria-label="Time"]').value)]);
  await setFlow(0);
  const h2 = await hourNow();
  await new Promise((r) => setTimeout(r, 1500));
  const h3 = await hourNow();
  const advanced = +(h1 - h0).toFixed(2);
  log("time flow 10× — advanced", advanced, "h in 3s | slider", slider1, "engine", h1.toFixed(2), "| off: held", (h3 - h2).toFixed(3));
  if (advanced < 0.3 || advanced > 0.7) allAnomalies.push({ kind: "time-flow-wrong-rate", advanced });
  // slider steps 0.25 h (rounding ≤ 0.125) + the engine reports every 0.5 s (0.083 h at 10×)
  if (Math.abs(slider1 - h1) > 0.21) allAnomalies.push({ kind: "time-slider-not-following", slider1, engine: h1 });
  if (Math.abs(h3 - h2) > 0.001) allAnomalies.push({ kind: "time-flows-when-off", drift: h3 - h2 });

  // 100×: ~1.67 game-hours per second; starting at 22:00 it must wrap past midnight
  await setTime(22);
  await new Promise((r) => setTimeout(r, 200));
  await setFlow(100);
  // the page's own clock: on the CPU test renderer each timer waits behind multi-second frames
  const { seen, seconds } = await page.evaluate(async () => {
    const out = [], t0 = performance.now();
    for (let i = 0; i < 20; i++) { out.push(window.__viewer.sunHour); await new Promise((r) => setTimeout(r, 150)); }
    return { seen: out, seconds: (performance.now() - t0) / 1000 };
  });
  await setFlow(0);
  const steps = seen.slice(1).map((h, i) => (h - seen[i] + 24) % 24); // forward progress, wrap-aware
  const span = steps.reduce((x, y) => x + y, 0);
  const wrapped = seen.some((h, i) => i > 0 && h < seen[i - 1]);
  log("time flow 100× — advanced", span.toFixed(2), "h in", seconds.toFixed(1) + "s (expect", (seconds * 100 / 60).toFixed(2) + "), wrapped past midnight:", wrapped, "| min/max hour", Math.min(...seen).toFixed(2), Math.max(...seen).toFixed(2));
  // 100× = 100/60 game-hours per real second; samples miss the time before the first and after the last
  if (span < seconds * 100 / 60 * 0.6 || span > seconds * 100 / 60 * 1.15) allAnomalies.push({ kind: "time-flow-100x-wrong-rate", span, seconds });
  if (!wrapped || Math.max(...seen) > 24 || Math.min(...seen) < 0) allAnomalies.push({ kind: "time-does-not-cycle", seen: seen.map((h) => +h.toFixed(2)) });

  // Seasons: Melbourne noon sun ~76° up at the December solstice, ~29° in June
  const sky = await page.evaluate(() => {
    const v = window.__viewer, deg = (r) => +(r * 180 / Math.PI).toFixed(1);
    v.setSky(12, 355); const dec = deg(v.lastSky.sunAlt), noonZ = +v.lastSky.sunDir.z.toFixed(2);
    v.setSky(8, 355); const morningX = +v.lastSky.sunDir.x.toFixed(2);
    v.setSky(12, 172); const jun = deg(v.lastSky.sunAlt);
    // night at the equinox, 0:00
    v.setSky(0, 80);
    const bg = v.scene.background, lum = 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b;
    const night = { sunDisc: v.sunDisc.visible, env: +v.scene.environmentIntensity.toFixed(2), skyLum: +lum.toFixed(3), sunAlt: deg(v.lastSky.sunAlt) };
    // moon phases over a month
    const fr = []; for (let d = 1; d <= 30; d++) { v.setSky(0, d); fr.push(v.lastSky.moonFraction); }
    v.setSky(14, 80);
    return { dec, jun, noonZ, morningX, night, moonMax: +Math.max(...fr).toFixed(2), moonMin: +Math.min(...fr).toFixed(2) };
  });
  log("sky — noon sun Dec", sky.dec + "°", "Jun", sky.jun + "° | noon z", sky.noonZ, "8:00 x", sky.morningX, "| night", JSON.stringify(sky.night), "| moon fraction", sky.moonMin, "→", sky.moonMax);
  if (!(sky.dec > 70 && sky.jun < 35)) allAnomalies.push({ kind: "seasons-wrong-sun-height", ...sky });
  // Southern hemisphere: noon sun due north (−z), morning sun in the east (+x)
  if (!(sky.noonZ < -0.1 && sky.morningX > 0.3)) allAnomalies.push({ kind: "sun-wrong-compass-direction", noonZ: sky.noonZ, morningX: sky.morningX });
  if (sky.night.sunDisc || sky.night.env > 0.3 || sky.night.skyLum > 0.1 || sky.night.sunAlt > 0) allAnomalies.push({ kind: "night-not-dark", ...sky.night });
  if (!(sky.moonMax > 0.95 && sky.moonMin < 0.05)) allAnomalies.push({ kind: "moon-phases-missing", moonMin: sky.moonMin, moonMax: sky.moonMax });

  // Seasons switch: flowing past midnight advances the date only when on
  const crossMidnight = async (isOn) => {
    const sw = dialog.getByRole("switch", { name: "Seasons", exact: true });
    if ((await sw.getAttribute("aria-checked")) !== String(isOn)) await sw.click();
    await setTime(23.5);
    await new Promise((r) => setTimeout(r, 200));
    const before = await page.evaluate(() => window.__viewer.sunDay);
    await setFlow(100);
    await page.waitForFunction(() => window.__viewer.sunHour < 3, null, { timeout: 15000 }).catch(() => {});
    await setFlow(0);
    return { before, after: await page.evaluate(() => window.__viewer.sunDay) };
  };
  // Date: the button opens AND closes a calendar; each day shows its moon phase; picking sets the day
  const dateBtn = dialog.getByRole("button", { name: "Date", exact: true });
  const calendar = dialog.getByRole("group", { name: "Calendar" });
  await dateBtn.click();
  const opened = await calendar.isVisible(), expandedOpen = await dateBtn.getAttribute("aria-expanded");
  const cal = await calendar.evaluate((el) => ({ days: el.querySelectorAll("button[aria-pressed]").length, moons: el.querySelectorAll("button[aria-pressed] svg").length }));
  const menuOverflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
  for (let i = 0; i < 3; i++) await dialog.getByRole("button", { name: "Next month" }).click(); // Mar → Jun
  await dialog.getByRole("button", { name: /^June 21,/ }).click();
  await page.waitForFunction(() => window.__viewer.sunDay === 172, null, { timeout: 3000 }).catch(() => {});
  const picked = await page.evaluate(() => window.__viewer.sunDay);
  const stillOpen = await calendar.isVisible();
  for (let i = 0; i < 3; i++) await dialog.getByRole("button", { name: "Previous month" }).click();
  await dialog.getByRole("button", { name: /^March 21,/ }).click(); // back to the fixed test date (day 80)
  await dateBtn.click();
  await new Promise((r) => setTimeout(r, 200));
  const closed = !(await calendar.isVisible());
  const repicked = await page.evaluate(() => window.__viewer.sunDay);
  log("date calendar — opens", opened, expandedOpen, "| days", cal.days, "moons", cal.moons, "| menu overflow", menuOverflow,
    "| Jun 21 → day", picked, "open after pick", stillOpen, "| second click closes", closed, "| day now", repicked);
  if (!opened || expandedOpen !== "true" || !closed) allAnomalies.push({ kind: "date-calendar-not-toggling", opened, expandedOpen, closed });
  if (cal.days !== 31 || cal.moons !== 31 || menuOverflow > 0) allAnomalies.push({ kind: "date-calendar-layout", ...cal, menuOverflow });
  if (picked !== 172 || repicked !== 80) allAnomalies.push({ kind: "date-calendar-pick", picked, repicked });

  // Moonlight follows the phase, and falls off far faster than the lit fraction (half moon ≈ 1/10 of full)
  const moon = await page.evaluate(() => {
    const v = window.__viewer, rows = [];
    for (let d = 1; d <= 30; d++) { v.setSky(0, d); rows.push([v.lastSky.moonFraction, v.lastSky.moonLight]); }
    v.setSky(14, 80);
    const half = rows.reduce((b, r) => (Math.abs(r[0] - 0.5) < Math.abs(b[0] - 0.5) ? r : b));
    return { full: +Math.max(...rows.map((r) => r[1])).toFixed(2), halfFraction: +half[0].toFixed(2), halfLight: +half[1].toFixed(3) };
  });
  log("moonlight — full", moon.full, "| at fraction", moon.halfFraction, "→", moon.halfLight);
  if (!(moon.full > 0.85 && moon.halfLight < 0.2)) allAnomalies.push({ kind: "moonlight-not-by-phase", ...moon });

  const withSeasons = await crossMidnight(true), withoutSeasons = await crossMidnight(false);
  log("seasons switch — on:", JSON.stringify(withSeasons), "off:", JSON.stringify(withoutSeasons));
  if (withSeasons.after !== (withSeasons.before % 365) + 1) allAnomalies.push({ kind: "seasons-date-not-advancing", ...withSeasons });
  if (withoutSeasons.after !== withoutSeasons.before) allAnomalies.push({ kind: "date-advances-with-seasons-off", ...withoutSeasons });
  log("time of day — sun 8:00", JSON.stringify(morning), "12:00", JSON.stringify(noon), "16:00", JSON.stringify(evening));
  if (!(morning.x > 0 && evening.x < 0)) allAnomalies.push({ kind: "time-of-day-sun-not-moving", morning, evening });
  if (!(morning.intensity < noon.intensity && morning.blue < noon.blue && noon.up > morning.up))
    allAnomalies.push({ kind: "time-of-day-light-not-changing", morning, noon });
  // visible while paused (menu open, not walking): the real canvas must change, and not be dimmed
  await dialog.getByRole("radiogroup", { name: "Shadows" }).getByRole("radio", { name: "High" }).click();
  const shot = async () => { await new Promise((r) => setTimeout(r, 1500)); return page.locator("canvas").screenshot(); };
  await setTime(8); const shotMorning = await shot();
  await setTime(16); const shotEvening = await shot();
  const { PNG } = await import("pngjs").catch(() => ({ PNG: null }));
  let changedPct = null;
  if (PNG) {
    const a = PNG.sync.read(shotMorning), b = PNG.sync.read(shotEvening);
    let n = 0; for (let i = 0; i < a.data.length; i += 4) if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) > 12) n++;
    changedPct = +((100 * n) / (a.data.length / 4)).toFixed(1);
  } else changedPct = shotMorning.equals(shotEvening) ? 0 : 100;
  const scrim = await page.getByRole("button", { name: /click to walk/i }).evaluate((el) => getComputedStyle(el).backgroundColor).catch(() => "none");
  log("time of day while paused — screen changed", changedPct + "%", "| scrim with menu open:", scrim);
  if (changedPct < 1) allAnomalies.push({ kind: "time-of-day-not-visible-while-paused", changedPct });
  if (!/rgba\(0, 0, 0, 0\)|transparent|none/.test(scrim)) allAnomalies.push({ kind: "scrim-dims-view-while-adjusting", scrim });
  await dialog.getByRole("radiogroup", { name: "Shadows" }).getByRole("radio", { name: "Off" }).click();
  await setTime(14);
  await dialog.getByRole("radio", { name: "Exact" }).click();
  if ((await dialog.getByRole("slider", { name: "Time" }).count()) !== 0) allAnomalies.push({ kind: "time-of-day-shown-in-exact" });
  if (await page.evaluate(() => window.__viewer.sunDisc?.visible)) allAnomalies.push({ kind: "sun-disc-shown-in-exact" });


  // accent sampled from the model must stay readable on the settings sheet (WCAG AA small text, 4.5:1)
  const accentCheck = await page.evaluate(() => {
    const host = document.querySelector("canvas")?.parentElement?.parentElement;
    const accent = host ? getComputedStyle(host).getPropertyValue("--accent").trim() : "";
    const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lum = (hex) => { const n = parseInt(hex.slice(1), 16); const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((x) => lin(x / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    if (!/^#[0-9a-f]{6}$/i.test(accent)) return { accent, ratio: null };
    const [hi, lo] = [lum(accent), lum("#f7f5f0")].sort((x, y) => y - x);
    return { accent, ratio: (hi + 0.05) / (lo + 0.05) };
  });
  log("model accent", accentCheck.accent || "(site default)", "contrast", accentCheck.ratio?.toFixed(2));
  if (accentCheck.ratio !== null && accentCheck.ratio < 4.5) allAnomalies.push({ kind: "accent-low-contrast", ...accentCheck });

  // middle-click with the menu open: close it AND go straight back to walking (request pointer lock)
  await page.evaluate(() => { const v = window.__viewer; v.__lockCalls = 0; const orig = v.lock.bind(v); v.lock = () => { v.__lockCalls++; orig(); }; });
  await middleClickViewer(page);
  if (await dialog.isVisible()) allAnomalies.push({ kind: "middle-click-menu-not-closed" });
  const lockCalls = await page.evaluate(() => window.__viewer.__lockCalls);
  log("middle-click to close — walking resumed (lock requested):", lockCalls > 0);
  if (!lockCalls) allAnomalies.push({ kind: "middle-click-close-did-not-resume-walking" });
  // a refused re-lock (Chrome's ~1s cooldown; headless always refuses) must not surface as an error
  await new Promise((r) => setTimeout(r, 300));
  const lockErrors = consoleErrors.filter((t) => /Pointer Lock/i.test(t));
  if (lockErrors.length) allAnomalies.push({ kind: "pointer-lock-console-error", lockErrors });

  await page.reload({ waitUntil: "networkidle" });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("rais-viewer-settings") || "{}"));
  log("persisted settings", JSON.stringify(saved));
  if (saved.maxResolution !== 1920) allAnomalies.push({ kind: "settings-not-persisted", saved });

  // Real fullscreen: the menu must open (middle-click) and render inside the fullscreen element.
  if (!QUICK) await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: /click to load/i }).click();
  await waitEngineReady(page);
  await page.keyboard.press("KeyF");
  await new Promise((r) => setTimeout(r, 500));
  if (await page.evaluate(() => !!document.fullscreenElement)) {
    await middleClickViewer(page); // canvas fills the screen in fullscreen; fixed coords missed in quick mode
    const inside = await page.evaluate(() => !!document.fullscreenElement?.querySelector('[role="dialog"]'));
    log("fullscreen menu visible inside fullscreen element", inside);
    if (!inside) allAnomalies.push({ kind: "menu-missing-in-fullscreen" });
  } else {
    log("[skip] headless browser refused fullscreen; fullscreen menu check not run");
  }
  // Colour-fidelity analysis tool on the REAL view (not a test panel): Exact must put ≥98% of model
  // pixels within 0.5% of the file colour (anti-aliased edges between materials account for the rest).
  const analysis = await page.evaluate(() => {
    const v = window.__viewer;
    const stored = JSON.parse(localStorage.getItem("rais-viewer-settings") || "{}");
    v.applySettings({ ...stored, lighting: "exact" });
    const exact = v.analyseFidelity();
    v.applySettings({ ...stored, lighting: "realistic", gloss: 0.4 });
    const realistic = v.analyseFidelity();
    v.applySettings({ ...stored, lighting: "exact" });
    const pick = (r) => ({ pctWithin: r.pctWithin, avgError: r.avgError, width: r.width, ms: r.ms, worst: r.worst.slice(0, 2) });
    return { exact: pick(exact), realistic: pick(realistic) };
  });
  log("fidelity analysis (real view)", JSON.stringify(analysis));
  if (analysis.exact.pctWithin < 98) allAnomalies.push({ kind: "exact-view-fidelity-low", ...analysis.exact });
  // hiccup guard: analysis must stay on a small sample (full-res passes stalled the GPU once a second)
  const dpr = await page.evaluate(() => window.__viewer.renderer.getPixelRatio());
  if (analysis.exact.width > Math.ceil(320 * dpr)) allAnomalies.push({ kind: "fidelity-analysis-full-res", width: analysis.exact.width });

  // analysis UI: "Colour match" stat shows a percentage; "Heatmap" switch shows the overlay
  const menu = await openSettings(page);
  await menu.getByRole("switch", { name: "Colour match", exact: true }).click();
  await menu.getByRole("switch", { name: "Heatmap", exact: true }).click();
  await new Promise((r) => setTimeout(r, 3000));
  const statText = (await page.locator("dl").isVisible()) ? (await page.locator("dl").innerText()).replace(/\s+/g, " ") : "";
  const isHeatOn = await page.evaluate(() => window.__viewer.heat.value === 1);
  log("analysis UI — stats:", statText, "| heatmap on in engine:", isHeatOn);
  if (!/Colour match\s*[\d.]+%/.test(statText)) allAnomalies.push({ kind: "colour-match-stat-missing", statText });
  if (!isHeatOn) allAnomalies.push({ kind: "heatmap-switch-not-applied" });

  // Looking at: in Exact the on-screen pixel at the aim dot must equal the file colour (±1)
  await menu.getByRole("switch", { name: "Looking at", exact: true }).click();
  const aim = await page.evaluate(() => {
    const v = window.__viewer; const stored = JSON.parse(localStorage.getItem("rais-viewer-settings") || "{}");
    v.applySettings({ ...stored, lighting: "exact", heatmap: false }); v.heat.value = 0;
    const r = []; const pose = v.getPose();
    for (const dy of [-0.3, -0.15, 0, 0.1]) { v.setPose({ ...pose, pitch: dy }); v.camera.updateMatrixWorld(); const s = v.inspect(); if (s.hit && !s.hit.isGlass) r.push({ file: s.hit.fileRgb, screen: s.hit.screenRgb }); }
    v.setPose(pose); v.heat.value = 1;
    return r;
  });
  const aimWorst = Math.max(0, ...aim.flatMap(({ file, screen }) => file.map((c, i) => Math.abs(c - screen[i]))));
  log("looking at — file vs screen at the aim dot (exact):", JSON.stringify(aim), "worst channel", aimWorst);
  if (!aim.length || aimWorst > 1) allAnomalies.push({ kind: "aim-pixel-not-file-colour", aim });
  // clicking the stats panel shows the RGB numbers
  await page.locator("dl").click();
  await new Promise((r) => setTimeout(r, 600));
  const rgbShown = /file\s*\d+ \d+ \d+[\s\S]*screen\s*\d+ \d+ \d+/.test(await page.locator("dl").innerText());
  log("stats click shows RGB:", rgbShown);
  if (!rgbShown) allAnomalies.push({ kind: "stats-click-no-rgb" });
  await page.locator("dl").click();

  // Colour match must re-measure when a setting changes while standing still (it used to keep the
  // old number until the camera moved)
  const colourMatch = async () => {
    await page.waitForFunction(() => /Colour match\s*[\d.]+%/.test(document.querySelector("dl")?.innerText ?? ""), null, { timeout: 30000 }).catch(() => {});
    const m = /Colour match\s*([\d.]+)%/.exec(await page.locator("dl").innerText());
    return m ? Number(m[1]) : null;
  };
  const waitForChange = async (from) => {
    for (let i = 0; i < 60; i++) { const v = await colourMatch(); if (v !== null && v !== from) return v; await new Promise((r) => setTimeout(r, 500)); }
    return from;
  };
  const matchExact = await colourMatch();
  await menu.getByRole("radio", { name: "Realistic" }).click();
  const matchRealistic = await waitForChange(matchExact);
  await menu.getByRole("radio", { name: "Exact" }).click();
  const matchBack = await waitForChange(matchRealistic);
  log("colour match when switching lighting (standing still): exact", matchExact, "→ realistic", matchRealistic, "→ exact", matchBack);
  if (matchRealistic === matchExact) allAnomalies.push({ kind: "colour-match-stale-after-setting-change", matchExact, matchRealistic });
  if (matchBack === null || matchBack < 98) allAnomalies.push({ kind: "colour-match-not-restored", matchBack });

  // no flicker: while the camera moves, the stat keeps its number (dimmed) — never blanks to "…"
  const blanks = await page.evaluate(async () => {
    const v = window.__viewer, pose = v.getPose();
    let n = 0;
    for (let i = 0; i < 20; i++) {
      v.setPose({ ...pose, yaw: pose.yaw + i * 0.02 });
      await new Promise((r) => setTimeout(r, 100));
      if (!/Colour match\s*[\d.]+%/.test(document.querySelector("dl")?.innerText ?? "")) n++;
    }
    v.setPose(pose);
    return n;
  });
  log("colour match blanks while moving:", blanks, "of 20 samples");
  if (blanks > 0) allAnomalies.push({ kind: "colour-match-flickers-while-moving", blanks });

  // Live heatmap must sit exactly on the current view: in Realistic (known off) the share of tinted
  // pixels must match the analysis's share of off pixels — and again IMMEDIATELY after turning the
  // camera (the old 1Hz overlay lagged and slid off the model when turning).
  const sync = await page.evaluate(() => {
    const v = window.__viewer;
    v.stop();
    const stored = JSON.parse(localStorage.getItem("rais-viewer-settings") || "{}");
    v.applySettings({ ...stored, lighting: "realistic", gloss: 0.4 });
    const gl = v.renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const grab = () => { const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
    const tinted = () => {
      v.heat.value = 1; v.renderer.render(v.scene, v.camera); const on = grab();
      v.heat.value = 0; v.renderer.render(v.scene, v.camera); const off = grab();
      v.heat.value = 1;
      let n = 0, total = 0;
      for (let i = 0; i < on.length; i += 4) {
        if (off[i] + off[i + 1] + off[i + 2] === 0) continue;
        total++;
        if (on[i] !== off[i] || on[i + 1] !== off[i + 1] || on[i + 2] !== off[i + 2]) n++;
      }
      return +((n / Math.max(total, 1)) * 100).toFixed(1);
    };
    const before = { tinted: tinted(), off: +(100 - v.analyseFidelity().pctWithin).toFixed(1) };
    const pose = v.getPose();
    v.setPose({ ...pose, yaw: pose.yaw + 1.2 });
    v.camera.updateMatrixWorld();
    const after = { tinted: tinted(), off: +(100 - v.analyseFidelity().pctWithin).toFixed(1) };
    v.setPose(pose);
    v.applySettings({ ...stored, lighting: "exact" });
    v.start();
    return { before, after };
  });
  log("heatmap sync (realistic) — tinted% vs analysis off%:", JSON.stringify(sync));

  // No heatmap flicker: nudge the camera by a sub-pixel amount; frame-to-frame change with the heatmap
  // on must not exceed the picture's own change much (hard thresholds made textured pixels pop on/off).
  const flicker = await page.evaluate(() => {
    const v = window.__viewer;
    v.stop();
    const stored = JSON.parse(localStorage.getItem("rais-viewer-settings") || "{}");
    v.applySettings({ ...stored, lighting: "realistic", gloss: 0.4 });
    const gl = v.renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const pose = v.getPose();
    const frame = (yaw) => {
      v.setPose({ ...pose, yaw }); v.camera.updateMatrixWorld();
      v.renderer.render(v.scene, v.camera);
      const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px;
    };
    const change = (isHeat) => {
      v.heat.value = isHeat ? 1 : 0;
      const a = frame(pose.yaw), b = frame(pose.yaw + 0.0004); // ≈ a quarter pixel
      let sum = 0;
      for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      return sum / (w * h);
    };
    const plain = change(false), heat = change(true);
    v.heat.value = 1;
    v.setPose(pose);
    v.applySettings({ ...stored, lighting: "exact" });
    v.start();
    return { plain: +plain.toFixed(3), heat: +heat.toFixed(3) };
  });
  log("heatmap flicker — avg per-pixel change on sub-pixel nudge, plain vs heatmap:", JSON.stringify(flicker));
  if (flicker.heat > flicker.plain * 1.5 + 0.05) allAnomalies.push({ kind: "heatmap-flickers", ...flicker });
  for (const [when, r] of Object.entries(sync)) {
    // 25 pts: the smooth tint ramp barely changes pixels just over 0.5% (sub-1/255 after rounding), so
    // the tinted count runs under the analysis count; a stale overlay would be off by far more
    if (Math.abs(r.tinted - r.off) > 25) allAnomalies.push({ kind: "heatmap-out-of-sync", when, ...r });
  }

  // Looking through glass: blended pixels have no single file colour and must not count as errors.
  const glass = await page.evaluate(() => {
    const v = window.__viewer;
    const pane = v.modelObjects.find((o) => o.material?.transparent && o.geometry);
    if (!pane) return null;
    v.stop();
    const stored = JSON.parse(localStorage.getItem("rais-viewer-settings") || "{}");
    v.applySettings({ ...stored, lighting: "exact" });
    const pose = v.getPose();
    // aim at the first glass instance's centre from 2m away, level
    pane.computeBoundingSphere();
    const c = pane.getBoundingSphereAt(0, pane.boundingSphere.clone()).center;
    v.camera.position.set(c.x + 2, c.y, c.z);
    v.camera.lookAt(c);
    v.camera.updateMatrixWorld();
    const r = v.analyseFidelity();
    v.setPose(pose);
    v.start();
    return { pctWithin: r.pctWithin, worst: r.worst.slice(0, 2) };
  });
  log("through glass (exact):", JSON.stringify(glass));

  // Glass must tint ONCE per pane. Draw only glass, black at 10% over white: each layer multiplies by
  // 0.9, so the layer count per pixel = log(px/255)/log(0.9). Double-sided IFC glass gave 2 per pane.
  const layers = await page.evaluate(() => {
    const v = window.__viewer; v.stop();
    const pane = v.modelObjects.filter((o) => o.material?.transparent).sort((a, b) => ((b._instanceInfo ?? b._drawInfo)?.length ?? 0) - ((a._instanceInfo ?? a._drawInfo)?.length ?? 0))[0];
    if (!pane) return null;
    pane.computeBoundingSphere();
    const c = pane.getBoundingSphereAt(0, pane.boundingSphere.clone()).center;
    const hidden = v.modelObjects.filter((o) => o !== pane && o.visible);
    hidden.forEach((o) => (o.visible = false));
    const bg = v.scene.background, pose = v.getPose();
    v.scene.background = new (v.sun.color.constructor)(1, 1, 1);
    const m = pane.material, saved = { color: m.color.clone(), opacity: m.opacity };
    m.color.setRGB(0, 0, 0); m.opacity = 0.1;
    const gl = v.renderer.getContext();
    // total layers seen = Σ over pixels; shipped must equal the front-faces-only reference
    // (a sight line can legitimately cross several real panes; it must not cross each pane twice)
    const layersSeen = () => {
      let sum = 0;
      for (const [dx, dz] of [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]]) {
        v.camera.position.set(c.x + dx, c.y, c.z + dz); v.camera.lookAt(c); v.camera.updateMatrixWorld();
        v.renderer.render(v.scene, v.camera);
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        for (let i = 0; i < px.length; i += 4) if (px[i] < 254) sum += Math.round(Math.log(px[i] / 255) / Math.log(0.9));
      }
      return sum;
    };
    const shipped = layersSeen();
    const side = m.side; m.side = 0; m.needsUpdate = true; // THREE.FrontSide
    const reference = layersSeen();
    m.side = side; m.needsUpdate = true;
    const modes = { shipped, reference, ratio: +(shipped / Math.max(reference, 1)).toFixed(2) };
    m.color.copy(saved.color); m.opacity = saved.opacity;
    hidden.forEach((o) => (o.visible = true)); v.scene.background = bg; v.setPose(pose); v.start();
    return modes;
  });
  log("glass layers seen, shipped vs front-faces reference:", JSON.stringify(layers));
  if (layers && layers.ratio > 1.05) allAnomalies.push({ kind: "glass-tints-twice", ...layers });
  if (glass && glass.pctWithin < 98) allAnomalies.push({ kind: "glass-counted-as-colour-error", ...glass });

  // Z-fighting flicker: IFC has exactly coplanar surfaces; without a tie-break 0.23% of surface-interior
  // pixels changed material on quarter-pixel camera nudges. Flat id colour per material, nudge, count.
  const zfight = await page.evaluate(() => {
    const v = window.__viewer; v.stop();
    const objs = v.modelObjects.filter((o) => o.material && o.visible && !o.material.transparent);
    const glass = v.modelObjects.filter((o) => o.material?.transparent && o.visible);
    glass.forEach((o) => (o.visible = false));
    const stored = JSON.parse(localStorage.getItem("rais-viewer-settings") || "{}");
    v.applySettings({ ...stored, lighting: "exact" });
    const saved = objs.map((o) => ({ c: o.material.color.clone(), e: o.material.emissive.clone() }));
    objs.forEach((o, i) => { o.material.color.setRGB(0, 0, 0); o.material.emissive.setRGB(0, ((i + 1) * 5) / 255, 0); });
    const bg = v.scene.background; v.scene.background = null; v.renderer.setClearColor(0, 1);
    const gl = v.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const grab = () => { const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); const ids = new Int32Array(W * H); for (let i = 0; i < W * H; i++) ids[i] = Math.round(px[i * 4 + 1] / 5); return ids; };
    const pose0 = v.getPose();
    let interior = 0, flips = 0;
    for (const pose of [pose0, { ...pose0, yaw: pose0.yaw + 1.6 }, { ...pose0, yaw: pose0.yaw + 3.2 }]) {
      v.setPose(pose); v.camera.updateMatrixWorld(); v.renderer.render(v.scene, v.camera); const a = grab();
      for (const d of [0.0003, -0.0003]) {
        v.setPose({ ...pose, yaw: pose.yaw + d }); v.camera.updateMatrixWorld(); v.renderer.render(v.scene, v.camera); const b = grab();
        for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
          const i = y * W + x, id = a[i];
          if (!id || a[i - 2] !== id || a[i + 2] !== id || a[i - 2 * W] !== id || a[i + 2 * W] !== id) continue;
          interior++;
          if (b[i] && b[i] !== id) flips++;
        }
      }
    }
    objs.forEach((o, i) => { o.material.color.copy(saved[i].c); o.material.emissive.copy(saved[i].e); });
    glass.forEach((o) => (o.visible = true));
    v.scene.background = bg; v.setPose(pose0); v.start();
    return { interior, flips, flipPct: +((100 * flips) / interior).toFixed(3) };
  });
  log("z-fighting — interior pixels changing material on sub-pixel nudge:", JSON.stringify(zfight));

  // The floor between the door and the post (reported flicker + green floor): ground slab (concrete) and
  // the IfcSite pad were exactly coplanar at y = 0. The slab must be on top, with no surface within 0.5 mm.
  if (URL.includes("revit-sample")) {
    const floorSpot = await page.evaluate(() => {
      const v = window.__viewer; v.stop();
      const pose = v.getPose();
      v.setPose({ pos: [32.8, 1.7, -4.7], pitch: -Math.PI / 2 + 0.001, yaw: 0 }); v.camera.updateMatrixWorld();
      const look = v.inspect();
      v.setPose(pose); v.start();
      return { top: look.hit?.material, near: look.near.map((n) => [n.material, n.gapMm]) };
    });
    log("door/post floor — top surface", floorSpot.top, "| within 5 mm:", JSON.stringify(floorSpot.near));
    if (floorSpot.top === "IfcSite" || floorSpot.near.some(([, gap]) => gap < 0.5))
      allAnomalies.push({ kind: "floor-slab-fights-site-pad", ...floorSpot });
  }
  if (zfight.flipPct > 0.05) allAnomalies.push({ kind: "zfighting-flicker", ...zfight });

  const intended = await intendedColours("apps/web/public/models/revit-sample.glb");
  const matCheck = await loadedMaterialColours(page, intended);
  log("loaded material colours vs Revit-intended", JSON.stringify(matCheck), "(IfcConvert file:", intended.fromIfc + ")");
  if (matCheck.worstChannel > 1) allAnomalies.push({ kind: "loaded-colours-not-as-designed", ...matCheck });
  const colour = await colourFidelity(page, intended);
  log("colour fidelity", JSON.stringify(colour));
  for (const [key, r] of Object.entries(colour)) {
    if (key.startsWith("exact/") && r.worstPct > 0.5) allAnomalies.push({ kind: "exact-colour-off-over-0.5pct", key, ...r });
    if (key.startsWith("realistic/") && r.avg > 80) allAnomalies.push({ kind: "realistic-colour-blown", key, ...r }); // was 176 on floors
  }

  await page.evaluate(() => localStorage.removeItem("rais-viewer-settings"));

  await browser.close();

  if (first.triangles === 0) {
    allAnomalies.push({ kind: "nothing-visible", when: "engine-ready", pos: first.pos });
  }
  const maxTris = Math.max(...trajectory.flatMap((t) => t.samples.map((s) => s.triangles)));
  if (maxTris === 0) {
    allAnomalies.push({ kind: "nothing-visible", when: "any-scenario", maxTrisSeen: 0 });
  }

  // physics-cost regression: near Revit window frames the fixed 5 collision substeps cost ~5ms/frame
  const phys = trajectory.flatMap((t) => t.samples.map((s) => s.physicsMs)).filter((v) => v > 0);
  const avgPhys = phys.reduce((a, b) => a + b, 0) / (phys.length || 1);
  log("avg physicsMs during walk", avgPhys.toFixed(2));
  if (avgPhys > 3) allAnomalies.push({ kind: "slow-physics", avgPhysicsMs: +avgPhys.toFixed(2) });

  await checkLoadHealth(allAnomalies);

  log("");
  log("=== SUMMARY ===");
  log(`anomalies: ${allAnomalies.length}`);
  for (const a of allAnomalies.slice(0, 30)) log(" ·", JSON.stringify(a));
  if (allAnomalies.length > 30) log(` ...and ${allAnomalies.length - 30} more`);

  process.exit(allAnomalies.length > 0 ? 1 : 0);
}

async function checkLoadHealth(anomalies) {
  const events = viewerEvents;
  if (!events.some((e) => e.kind === "load-done")) anomalies.push({ kind: "no-viewer-load-events", seen: events.length });

  for (const e of events.filter((x) => x.kind === "load-step")) {
    const limit = PHASE_LIMITS_MS[e.step];
    if (limit && e.ms > limit) {
      anomalies.push({ kind: "slow-load-phase", step: e.step, ms: e.ms, limit });
    }
  }

  const loadDone = events.find((e) => e.kind === "load-done");
  const spawn = events.find((e) => e.kind === "spawn");

  // invisible collision mesh must sit exactly where the visible model is
  if (loadDone?.collisionBboxMin) {
    const off = [...loadDone.bboxMin, ...loadDone.bboxMax].map((v, i) =>
      Math.abs(v - [...loadDone.collisionBboxMin, ...loadDone.collisionBboxMax][i]));
    if (Math.max(...off) > 0.01) {
      anomalies.push({ kind: "collision-mismatch", maxOffset: +Math.max(...off).toFixed(3) });
    }
  }
  if (loadDone && spawn) {
    const [sx, sy, sz] = spawn.pos;
    const [minx, miny, minz] = loadDone.bboxMin;
    const [maxx, maxy, maxz] = loadDone.bboxMax;
    if (sx < minx || sx > maxx || sz < minz || sz > maxz) {
      anomalies.push({ kind: "spawn-outside-bbox-xz", spawn: spawn.pos, bboxMin: loadDone.bboxMin, bboxMax: loadDone.bboxMax });
    }
    if (sy > maxy + 10) {
      anomalies.push({ kind: "spawn-far-above-model", spawnY: sy, bboxMaxY: maxy });
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
