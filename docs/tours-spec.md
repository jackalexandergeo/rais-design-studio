# Rais Design Studio: product spec (v1)

The single source of truth for every agent. If the spec is wrong or silent, stop and ask the orchestrator; do not guess.

## 1. Product

A public studio website and a studio editor, both built on the `@rais/viewer` component, hosted as a
**static site on GitHub Pages** (no server: no API routes, no login, no server storage).

- Content (projects + their tours) lives in the repo as JSON. A push to `main` deploys it.
- The studio editor runs in the browser: drafts autosave to `localStorage`; **Export** downloads the
  project JSON, which is committed to `apps/web/content/projects/`. The editor is not linked from public pages.

## 2. Design brief (applies to every pixel)

Super clean and simple. Formatting does all the talking: hierarchy comes from size, weight, spacing,
alignment and hairline rules, never from extra words. **No secondary labels anywhere** (website, studio,
viewer): no subtitles, taglines, helper text, section headings, info/ⓘ slide-outs, meta lines
(year · location), muted captions, instructions or unit hints. A control gets one primary label, or none
when its form already says it (a play glyph, a slider showing its value, keycaps for controls).
Accessible names stay in `aria-*` (invisible), so screen readers lose nothing. Editorial palette: paper
`#f7f5f0`, ink `#1a1a1a`, accent `#c25a2a`, rule `#e5e2db`; system font stack; one type scale; generous
whitespace. Tests that encoded old labels are rewritten to the new rule, not deleted.
Tour captions are content written by the studio, not labels; they are allowed.

## 3. Data

```ts
// exported from "@rais/viewer" (packages/viewer/src/tour.ts)
export type TourStop = {
  pos: [number, number, number];
  yaw: number;            // radians, same convention as Walkthrough.getPose()
  pitch: number;          // radians
  timeOfDay?: number;     // 0–24; if any stop sets it, playback uses Realistic lighting and restores after
  dayOfYear?: number;     // 1–365
  caption?: string;       // plain text, ≤ 140 chars, rendered as text (never HTML)
  holdMs: number;         // 0–60000, time resting at this stop
  travelMs: number;       // 0–60000, time gliding from the previous stop (ignored for stop 0)
};
export type Tour = { version: 1; id: string; title: string; stops: TourStop[] }; // id: /^[a-z0-9-]{1,40}$/, 1–50 stops

export function validateTour(x: unknown): Tour;            // throws Error(message) on anything invalid
export function tourDurationMs(tour: Tour): number;
export function poseAt(tour: Tour, tMs: number): {          // PURE. position lerp, yaw/pitch shortest-angle, eased
  pos: [number, number, number]; yaw: number; pitch: number;
  timeOfDay?: number; dayOfYear?: number; stopIndex: number; done: boolean;
};
export function autoTour(                                   // PURE and deterministic: same input → deep-equal output
  bounds: { min: [number, number, number]; max: [number, number, number] },
  spawn: [number, number, number]
): Tour;                                                    // id "auto"
```

`autoTour` rules: 3–4 exterior stops on a ring around the bounds centre, outside the bounding box, eye
height above the ground, each looking at the centre, starting on the sunlit side (north = −z; the site is
in Melbourne); then one interior stop at `spawn`. `timeOfDay` sweeps 8 → 12 → 17 across the stops.
No stop may lie inside the bounding box except the final spawn stop.

Project file, `apps/web/content/projects/<slug>.json` (slug: `/^[a-z0-9-]{1,60}$/`):

```ts
type Project = {
  slug: string; title: string; description: string;
  year?: number;                      // ordering only (newest first); never displayed
  modelUrl: string;                   // site-relative, e.g. "/models/revit-sample.glb" (base path added at render)
  cover?: string;                     // site-relative image
  spawn?: [number, number, number];
  tours: Tour[];                      // tours[0] is the one Preview plays first
};
```

## 4. Viewer component contract (`packages/viewer`)

New props on `<Viewer>` (existing props unchanged):

```ts
tours?: Tour[];                              // configured tours; empty/absent → the component decides (autoTour)
editable?: boolean;                          // shows the tour editor inside the viewer
onToursChange?: (tours: Tour[]) => void;     // fired on every edit when editable
```
`logEndpoint` now defaults to `null` (a static site has no `/api/log`).

Behaviour:
- **Preview** button, visible to everyone with a mouse (not on phones/tablets, see 4b), before and after the model loads. Clicking it is an explicit
  load trigger (click-to-load rule): it loads the model if needed, opens the pop-up and plays.
  One click is enough however long the load takes: the pop-up opens at once and shows the load overlay (poster,
  spinner, percentage); the tour starts by itself when the model is in. Closing the pop-up while it loads
  (✕, Esc, backdrop) starts nothing later; the load carries on, so the next Preview is instant. A failed load
  shows the error state in the pop-up.
- The pop-up is the **same viewer instance** shown as a modal (e.g. the viewer wrapper switches to a
  fixed, centred, backdrop-ed layout). Never a second WebGL context or a second model load.
  `role="dialog"`, `aria-modal="true"`, focus moves in, Esc and ✕ close it, focus returns to Preview.
- Playback: fly camera, physics paused, real elapsed time (low fps must not slow the tour), sky applied
  per stop via the existing sky code, captions shown as text. Progress, Pause/Play, Next, Previous.
  `prefers-reduced-motion`: cut between stops, no glide.
- The progress bar is a slider (`role=slider`, name `Tour progress`, a native range input, 24 px hit height, thin
  line and fill as before): a click or drag seeks to that moment (`seekTour`, via `poseAt`: the camera shows it at
  once); a playing tour plays on from there (it stands still while the thumb is held), a paused one stays paused.
  Arrow keys step 5 s, Home/End go to the start/end; they scrub, they do not take the tour over. Only in the
  pop-up: the in-place preview has no bar.
- Take-over: any movement key or a click on the canvas hands control to the visitor; **Resume tour** returns.
- More than one tour: a picker in the pop-up (tour titles).
- Editor (`editable`): Add stop (records current pose + sky), caption, hold/travel times, reorder, delete,
  go to stop, tour title, add/delete tour. Preview there plays the current unsaved edit.
- Viewer chrome follows the design brief: remove the info ⓘ slide-outs, section headings and hint
  sentences; the public viewer never shows debug UI unless `debug` is passed.

Accessible names (exact; tests use them):
`Preview` (button) · `Tour preview` (dialog) · `Close preview` · `Pause tour` / `Play tour` · `Next stop` ·
`Previous stop` · `Resume tour` · `Tour` (picker, role radiogroup or select) · editor: `Add stop`,
`Stop N` (list item, N from 1), `Caption N`, `Hold N`, `Travel N`, `Move stop N up`, `Move stop N down`,
`Delete stop N`, `Go to stop N`, `Tour title`, `Add tour`, `Delete tour`.

Test hooks on `window.__viewer` (already exists): `tour` → `{ state: "idle" | "playing" | "paused" | "user",
tourId: string | null, stopIndex: number, tMs: number }`, plus existing `getPose()`, `sunHour`, `sunDay`,
`modelObjects`. `?allowSoftwareGpu` keeps working.

> **Clarifications (2026-12-25).** Timeline: hold₀ → travel₁ → hold₁ → …; duration = Σ hold + Σ travel of stops 1…n-1.
> The settings button's accessible name is `Settings`. `window.__viewer.ready` is true once the model is loaded
> and the visitor placed. `autoTour` is fed the building's extent around the spawn (`buildingBounds`), not the
> whole-model box, and exterior stops sit at the spawn's eye height.

### 4a. Hover preview (added 2026-12-25, the owner's explicit choice)

`hoverPreview?: boolean` on `<Viewer>`. The viewer root always carries `data-rais-viewer`.

- Resting state: the `poster` image fills the viewer (also after the model has loaded).
- Only where a pointer can hover: `matchMedia("(hover: hover) and (pointer: fine)")`. Never when `editable`,
  never while the pop-up is open.
- Pointer rests on the viewer for 150 ms → load the model if needed (hover is the load trigger here; this is
  the one exception to click-to-load), then play the tour (`tours[0]`, else the automatic tour) **in place**:
  no dialog, no backdrop, no transport controls; captions show. `__viewer.tour.state` is `"playing"`.
- Pointer leaves (and the visitor is not walking under pointer lock) → `stopTour()`, state `"idle"`, the poster
  covers the canvas again. Leaving while the model is still loading: the load finishes, nothing plays.
- A click on the canvas while it plays takes over and walks from the current view (the existing take-over).
  Movement keys do **not** take over in hover preview (the pointer may only be passing over).
- The **Preview** button stays for keyboard (touch screens: none, see 4b): it opens the pop-up. While a tour runs in place (hover
  preview, or after a click outside) it opens the pop-up on that same tour: same engine, tour, position and
  play/pause state, no restart, no jump of the camera. Pop-up and in-place are one continuous playback shown
  large or small. A hover preview started while the model is still loading plays when the load finishes, only
  if the pointer is still on the viewer.
- A click outside the pop-up (on the backdrop, `data-rais-backdrop`) closes the dialog and the tour **plays on in
  place**, from where it was (same engine, no reload, no restart; a paused tour resumes). From then on it behaves
  as a hover preview: it ends, and the poster returns, once the pointer has come onto the viewer and left again.
  ✕ and Esc still stop the tour and bring the poster back.
- **No Settings in a preview, at any point**: no `Settings` button and no middle-click menu while a tour is
  playing, paused or ended, in the pop-up or in place; no hover preview starts under an open settings menu. On a
  `hoverPreview` viewer the button first appears once the visitor has clicked in (to load or to walk; a take-over
  click counts) and the mouse is free; while walking, middle-click opens the menu as before.
- `prefers-reduced-motion` is honoured exactly as in the pop-up.

### 4b. Phones and tablets: a still picture (2026-12-25, the owner's explicit choice)

- "Phone" = `matchMedia("(hover: none) and (pointer: coarse)")`: the primary input is a finger, whatever the width
  (a narrow desktop window with a mouse is unchanged; a phone in landscape and an iPad count as touch).
- Real phones run out of memory loading the models (one is 51 MB) and the tab crashes, so there the viewer is **the
  poster and nothing else**: the model is never fetched or parsed, no WebGL context is created. No `Preview`, no
  "Click to load walkthrough" overlay, no spinner, no key legend, no `Settings`, no play glyph, no error text; a tap
  does nothing; the poster is at full brightness. A viewer given no poster shows just its dark box (the site always passes a cover).
- One gate: `requestLoad` returns early on touch (click, hover, the studio's `editable` mode, all end there); the
  reload-intent replay is skipped too (it would open a pop-up on nothing). The overlay and `Preview` are not
  rendered on touch; the static HTML still contains them, so `.rais-preview` and `.rais-load` are `display: none`
  under the same query (and `.rais-poster` is full opacity): no flash before hydration, no hydration mismatch.
- The studio editor follows the same rule on touch (it is a desktop tool): nothing loads, so nothing can be recorded.

## 5. Website (`apps/web`), static export

> **2026-12-25: the site is the studio's real website** (moved in from a separate folder: Tailwind,
> `components/Nav.tsx`, home with Works / Contact / About, `/privacy/`). Where this section disagrees:
> the project route is `/project/[slug]/`; a project needs no model (`modelUrl` optional; the page then
> shows its drawing from `lib/renderMap.ts` or its `cover`); `location` is an optional field shown on the
> home row; "no secondary labels" applies to project pages only. The studio keeps its own scoped CSS
> (`app/studio/studio.css`).

`next.config.mjs`: `output: "export"`, `trailingSlash: true`, `images.unoptimized`,
`basePath` from `NEXT_PUBLIC_BASE_PATH` (empty locally and in tests; `/rais-design-studio` on Pages).
Every asset/model URL is prefixed with the base path. No `app/api`.

- `/` — studio name and a grid of projects: cover image (or a typographic card when none) and the title. Nothing else.
- `/projects/[slug]/` — the viewer as the hero, the title, the description. Nothing else.
  Passes `tours` from the project file. No upload bar, no debug.
- `/studio/` — project list + New. `/studio/?project=<slug>` (query param: new projects have no built route) —
  title, description, model (choose a local `.glb` → object URL, or keep `modelUrl`), cover, spawn from
  current view, `<Viewer editable>`; draft autosaves to `localStorage` key `rais-studio:<slug>`;
  **Export** downloads `<slug>.json` (validated `Project`); **Import** loads one; **Discard draft**.
  Accessible names: `New project`, `Title`, `Description`, `Model`, `Cover`, `Set spawn`, `Export`, `Import`, `Discard draft`.
- Seed content: the Revit sample only. Remove the Sponza "Example Pavilion", the hard-coded pavilion
  text, the public `UploadBar`, `app/api/*`.
- Head: `<title>` per page, `X-Frame-Options` is not available on Pages; nothing sensitive is rendered.

## 6. Tests and CI

- Unit (Vitest): `validateTour`, `poseAt`, `tourDurationMs`, `autoTour`, project schema validation.
- E2E (`@playwright/test`, `tests/e2e/`), against the static export served at `http://localhost:4173`
  with an empty base path, `?allowSoftwareGpu`.
- The legacy `scripts/e2e-walk.mjs` suite stays and is updated for renamed/removed labels.
- **Nobody runs E2E during the work.** It runs once at the end (CI: on PR ready-for-review and on `main`).
  During the work: `pnpm typecheck`, lint, unit tests, `next build`.

## 7. File ownership (do not edit outside your area)

| Area | Owner |
|---|---|
| `packages/viewer/**`, `scripts/e2e-walk.mjs` | I1 |
| `apps/web/**` (incl. `content/`, `next.config.mjs`) | D1 |
| `tests/**`, `playwright.config.*`, `vitest.config.*`, root `package.json`, `pnpm-lock.yaml`, `packages/viewer/package.json` test deps | T1 |
| `.github/**`, `docs/**`, merges | orchestrator |

I1 and D1 add **no dependencies**. Need one? Ask the orchestrator.

## 8. Rules for every agent

1. Work only in your worktree and on your branch; commit there; never push, never touch other worktrees.
2. Do not spawn agents. If a helper is truly needed, stop and return a request to the orchestrator:
   reason, exact scope, model. The orchestrator decides.
3. No invented facts. Every claim in your report cites `file:line` or pasted command output.
   Say plainly what you did not verify.
4. Do not run the E2E suites. Verify with typecheck, lint, unit tests and build.
5. Smallest complete change; follow the code's existing patterns; comment only the why.
6. Never weaken or delete a test to make it pass.
