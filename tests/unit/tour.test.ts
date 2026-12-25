import { describe, expect, it } from "vitest";
import { autoTour, poseAt, tourDurationMs, validateTour, type Tour, type TourStop } from "../../packages/viewer/src/tour";

const stop = (o: Partial<TourStop> = {}): TourStop => ({ pos: [0, 1.6, 0], yaw: 0, pitch: 0, holdMs: 1000, travelMs: 2000, ...o });
const mk = (o: Partial<Tour> = {}): Tour => ({
  version: 1, id: "t-1", title: "T",
  stops: [stop({ pos: [0, 1, 0], travelMs: 999 }), stop({ pos: [10, 1, 0], yaw: 1 })], ...o,
});
const clone = <T,>(x: T): any => JSON.parse(JSON.stringify(x));

describe("validateTour", () => {
  it("accepts a valid tour and returns a Tour", () => {
    const t = validateTour(clone(mk()));
    expect(t.version).toBe(1);
    expect(t.id).toBe("t-1");
    expect(t.stops).toHaveLength(2);
  });
  it("accepts optional fields", () => {
    expect(() => validateTour(mk({ stops: [stop({ timeOfDay: 12, dayOfYear: 100, caption: "hi" })] }))).not.toThrow();
  });
  const bad: [string, (t: any) => void][] = [
    ["wrong version", (t) => (t.version = 2)],
    ["bad id (uppercase)", (t) => (t.id = "Bad")],
    ["bad id (empty)", (t) => (t.id = "")],
    ["bad id (41 chars)", (t) => (t.id = "a".repeat(41))],
    ["0 stops", (t) => (t.stops = [])],
    ["51 stops", (t) => (t.stops = Array.from({ length: 51 }, () => stop()))],
    ["caption over 140", (t) => (t.stops[0].caption = "x".repeat(141))],
    ["non-finite yaw", (t) => (t.stops[0].yaw = Infinity)],
    ["NaN pos", (t) => (t.stops[0].pos[1] = NaN)],
    ["holdMs too big", (t) => (t.stops[0].holdMs = 60001)],
    ["holdMs negative", (t) => (t.stops[0].holdMs = -1)],
    ["travelMs too big", (t) => (t.stops[1].travelMs = 60001)],
    ["travelMs negative", (t) => (t.stops[1].travelMs = -1)],
    ["non-array pos", (t) => (t.stops[0].pos = "0,0,0")],
    ["pos wrong length", (t) => (t.stops[0].pos = [0, 0])],
    ["title not string", (t) => (t.title = 5)],
    ["caption not string", (t) => (t.stops[0].caption = 5)],
    ["pitch string", (t) => (t.stops[0].pitch = "0")],
    ["stops not array", (t) => (t.stops = {})],
  ];
  for (const [name, f] of bad) {
    it(`rejects ${name}`, () => {
      // Infinity/NaN don't survive JSON, so mutate a structured copy
      const t: any = structuredClone(mk());
      f(t);
      expect(() => validateTour(t)).toThrow(Error);
    });
  }
  it("rejects non-objects", () => {
    for (const x of [null, undefined, 5, "x", []]) expect(() => validateTour(x)).toThrow();
  });
  it("accepts boundary values: 140-char caption, 50 stops, 0 and 60000 ms", () => {
    const t = mk({ stops: Array.from({ length: 50 }, () => stop({ holdMs: 0, travelMs: 60000, caption: "x".repeat(140) })) });
    expect(() => validateTour(t)).not.toThrow();
  });
});

describe("tourDurationMs", () => {
  it("sums holds plus travels of stops 1..n, ignoring stop 0's travel", () => {
    expect(tourDurationMs(mk())).toBe(1000 + 2000 + 1000);
  });
});

describe("poseAt", () => {
  const t = mk();
  it("t=0 equals stop 0", () => {
    const p = poseAt(t, 0);
    expect(p.pos).toEqual(t.stops[0].pos);
    expect(p.yaw).toBe(t.stops[0].yaw);
    expect(p.pitch).toBe(t.stops[0].pitch);
    expect(p.stopIndex).toBe(0);
    expect(p.done).toBe(false);
  });
  it("during a hold the pose is exactly the stop", () => {
    expect(poseAt(t, 500).pos).toEqual(t.stops[0].pos);
    const p = poseAt(t, 1000 + 2000 + 500); // stop 1 hold
    expect(p.pos).toEqual(t.stops[1].pos);
    expect(p.yaw).toBe(1);
    expect(p.stopIndex).toBe(1);
  });
  it("stop 0's travelMs is ignored", () => {
    const a = mk(); a.stops[0].travelMs = 0;
    const b = mk(); b.stops[0].travelMs = 50000;
    for (const ms of [0, 500, 1500, 2500, 3500]) expect(poseAt(a, ms)).toEqual(poseAt(b, ms));
  });
  it("mid-travel position is strictly between the stops", () => {
    const p = poseAt(t, 1000 + 1000); // halfway through 2000 travel
    expect(p.pos[0]).toBeGreaterThan(0);
    expect(p.pos[0]).toBeLessThan(10);
    expect(p.done).toBe(false);
  });
  it("yaw takes the shortest way across the ±π wrap", () => {
    const w = mk({ stops: [stop({ yaw: 3 }), stop({ yaw: -3 })] });
    const p = poseAt(w, 1000 + 1000);
    // shortest path from 3 to -3 is via π (≈0.28 rad), so mid yaw is near ±π, not near 0
    expect(Math.abs(Math.abs(p.yaw) - Math.PI)).toBeLessThan(0.5);
  });
  it("done is true at and after the end", () => {
    const end = tourDurationMs(t);
    expect(poseAt(t, end).done).toBe(true);
    expect(poseAt(t, end + 5000).done).toBe(true);
    expect(poseAt(t, end + 5000).pos).toEqual(t.stops[1].pos);
    expect(poseAt(t, end - 1).done).toBe(false);
  });
  it("stopIndex advances and progress is monotonic", () => {
    let last = -1, lastX = -Infinity;
    for (let ms = 0; ms <= tourDurationMs(t); ms += 50) {
      const p = poseAt(t, ms);
      expect(p.stopIndex).toBeGreaterThanOrEqual(last);
      expect(p.pos[0]).toBeGreaterThanOrEqual(lastX - 1e-9);
      last = p.stopIndex; lastX = p.pos[0];
    }
    expect(last).toBe(1);
  });
  it("is pure", () => {
    expect(poseAt(t, 1700)).toEqual(poseAt(t, 1700));
  });
});

describe("autoTour", () => {
  const bounds = { min: [-10, 0, -20] as [number, number, number], max: [30, 8, 20] as [number, number, number] };
  const spawn: [number, number, number] = [5, 1.6, 2];
  const t = new Proxy({} as Tour, { get: (_, k) => (autoTour(bounds, spawn) as any)[k] }); // lazy: build inside each test
  it("is deterministic with id auto", () => {
    expect(autoTour(bounds, spawn)).toEqual(autoTour(bounds, spawn)); // two real calls: `t` is a lazy Proxy, which compares as {}
    expect(t.id).toBe("auto");
  });
  it("has 4–5 stops (3–4 exterior + spawn)", () => {
    expect(t.stops.length).toBeGreaterThanOrEqual(4);
    expect(t.stops.length).toBeLessThanOrEqual(5);
  });
  it("every stop but the last is outside the box in x/z", () => {
    for (const s of t.stops.slice(0, -1)) {
      const outside = s.pos[0] < bounds.min[0] || s.pos[0] > bounds.max[0] || s.pos[2] < bounds.min[2] || s.pos[2] > bounds.max[2];
      expect(outside).toBe(true);
    }
  });
  it("last stop equals spawn", () => {
    expect(t.stops[t.stops.length - 1].pos).toEqual(spawn);
  });
  it("first stop is on the north side (z < centre z)", () => {
    expect(t.stops[0].pos[2]).toBeLessThan((bounds.min[2] + bounds.max[2]) / 2);
  });
  it("timeOfDay is non-decreasing from 8 to 17", () => {
    const h = t.stops.map((s) => s.timeOfDay);
    expect(h.every((x) => typeof x === "number")).toBe(true);
    const n = h as number[];
    expect(n[0]).toBe(8);
    expect(n[n.length - 1]).toBe(17);
    for (let i = 1; i < n.length; i++) expect(n[i]).toBeGreaterThanOrEqual(n[i - 1]);
  });
  it("passes validateTour", () => {
    expect(() => validateTour(t)).not.toThrow();
  });
});

// ---- regressions (viewer QA, 2026-12)
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { arrivalMs, buildingBounds, settleOnGround, type CastRay } from "../../packages/viewer/src/tour";

describe("poseAt with a zero-hold stop (Next/Previous must land on it)", () => {
  const z = mk({ stops: [stop({ holdMs: 3000 }), stop({ pos: [10, 1, 0], holdMs: 0 }), stop({ pos: [20, 1, 0], holdMs: 3000 }), stop({ pos: [30, 1, 0], holdMs: 3000 })] });
  // what the engine does: Next/Previous jump to the arrival at stopIndex ± 1, then the controls read stopIndex back
  const jump = (n: number) => poseAt(z, arrivalMs(z, n)).stopIndex;
  it("stepping Next from stop 0 visits 1, 2, 3", () => {
    const seen: number[] = [];
    for (let i = 0; seen.length < 3; ) seen.push((i = jump(i + 1)));
    expect(seen).toEqual([1, 2, 3]);
  });
  it("Previous from stop 2 goes to stop 1", () => {
    const at2 = jump(2);
    expect(at2).toBe(2);
    expect(jump(at2 - 1)).toBe(1);
  });
  it("the arrival at the zero-hold stop is that stop's pose", () => {
    const p = poseAt(z, arrivalMs(z, 1));
    expect(p.pos).toEqual([10, 1, 0]);
    expect(p.done).toBe(false);
  });
  it("a tour whose last stop has no hold is still done at its end", () => {
    const e = mk({ stops: [stop(), stop({ pos: [10, 1, 0], holdMs: 0 })] });
    expect(poseAt(e, tourDurationMs(e)).done).toBe(true);
    expect(poseAt(e, tourDurationMs(e)).stopIndex).toBe(1);
  });
});

type V3 = [number, number, number];
// level rays against upright boxes [x0, z0, x1, z1] (walls of any height): every face crossed, nearest first
const boxRays = (boxes: [number, number, number, number][]): CastRay => (o, d) => {
  const out: number[] = [];
  for (const [x0, z0, x1, z1] of boxes) {
    let lo = -Infinity, hi = Infinity;
    for (const [p, v, a, b] of [[o[0], d[0], x0, x1], [o[2], d[2], z0, z1]]) {
      if (Math.abs(v) < 1e-12) { if (p < a || p > b) lo = Infinity; continue; }
      const t1 = (a - p) / v, t2 = (b - p) / v;
      lo = Math.max(lo, Math.min(t1, t2));
      hi = Math.min(hi, Math.max(t1, t2));
    }
    if (lo > hi) continue;
    if (lo > 0) out.push(lo);
    if (hi > 0) out.push(hi);
  }
  return out.sort((a, b) => a - b);
};

describe("buildingBounds (auto tour frames the building, not the model's bounding box)", () => {
  const spawn: V3 = [2, 1.7, -1];
  const house: [number, number, number, number] = [-5, -8, 10, 6];
  const pillar: [number, number, number, number] = [-1, -3, 0, 2]; // inside the house
  const tree: [number, number, number, number] = [-31, -2, -29, 0]; // 24 m of garden past the west wall
  it("a box-shaped building with a far outlier yields the building's box", () => {
    const b = buildingBounds(spawn, boxRays([house, pillar, tree]))!;
    expect(b.min[0]).toBeCloseTo(-5, 6);
    expect(b.max[0]).toBeCloseTo(10, 6);
    expect(b.min[2]).toBeCloseTo(-8, 6);
    expect(b.max[2]).toBeCloseTo(6, 6);
  });
  it("is null when no ray hits anything (the caller falls back to the model's box)", () => {
    expect(buildingBounds(spawn, () => [])).toBeNull();
  });
  it("the auto tour on it stays outside the building, at the spawn's eye height, level", () => {
    const b = buildingBounds(spawn, boxRays([house, pillar, tree]))!;
    const t = autoTour(b, spawn);
    for (const s of t.stops.slice(0, -1)) {
      expect(s.pos[0] < -5 || s.pos[0] > 10 || s.pos[2] < -8 || s.pos[2] > 6).toBe(true);
      expect(s.pos[1]).toBe(spawn[1]);
      expect(s.pitch).toBe(0);
    }
  });
});

describe("autoTour eye height", () => {
  it("exterior stops use the spawn's eye height, not the box bottom (a terrain body reached y = −7.5)", () => {
    const t = autoTour({ min: [-30, -7.5, -16], max: [17, 5.7, 15] }, [6, 1.8, -5]);
    for (const s of t.stops.slice(0, -1)) {
      expect(s.pos[1]).toBe(1.8);
      expect(s.pitch).toBe(0); // looks at the centre at that height
    }
  });
});

describe("settleOnGround (exterior stops stand on the model's ground where it has any)", () => {
  const box = { min: [-5, 0, -5] as V3, max: [5, 3, 5] as V3 };
  const spawn: V3 = [0, 1.7, 0];
  // ground under x −9…9 and z −9…5: nothing south of the building's south wall
  const onGround = (x: number, z: number) => x >= -9 && x <= 9 && z >= -9 && z <= 5;
  const down: CastRay = (o, d) => (d[1] < 0 && onGround(o[0], o[2]) ? [o[1]] : []);
  const t = autoTour(box, spawn);
  const g = settleOnGround(t, box, down);
  it("a stop over nothing moves in to the furthest point that has ground, still outside the box", () => {
    for (const i of [0, 1, 3]) { // N, E, W
      const s = g.stops[i];
      expect(down(s.pos, [0, -1, 0]).length).toBeGreaterThan(0);
      expect(Math.max(Math.abs(s.pos[0]), Math.abs(s.pos[2]))).toBeGreaterThan(8.5); // as far out as the ground goes
      expect(Math.abs(s.pos[0]) > 5 || Math.abs(s.pos[2]) > 5).toBe(true);
      expect([s.pos[1], s.yaw, s.pitch]).toEqual([t.stops[i].pos[1], t.stops[i].yaw, t.stops[i].pitch]);
    }
  });
  it("no ground anywhere on that side: the stop stays", () => {
    expect(g.stops[2]).toEqual(t.stops[2]); // S
  });
  it("the spawn stop is never moved; ground everywhere changes nothing", () => {
    expect(g.stops[4]).toEqual(t.stops[4]);
    expect(settleOnGround(t, box, (o, d) => (d[1] < 0 ? [o[1]] : []))).toEqual(t);
  });
  it("never closer than 2 m outside the box", () => {
    const near: CastRay = (o, d) => (d[1] < 0 && Math.abs(o[0]) <= 6.5 && Math.abs(o[2]) <= 6.5 ? [o[1]] : []);
    expect(settleOnGround(t, box, near)).toEqual(t);
  });
});

describe("three.js stays out of the page chunk", () => {
  const src = fileURLToPath(new URL("../../packages/viewer/src/", import.meta.url));
  // static value imports/re-exports only: `import type` is erased, import("./Walkthrough") is the lazy engine chunk
  const deps = (file: string) =>
    [...readFileSync(file, "utf8").matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
  it("nothing the package entry imports eagerly imports three or three-mesh-bvh", () => {
    const seen = new Set<string>(), bad: string[] = [];
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const spec of deps(file)) {
        if (/^three($|\/|-mesh-bvh)/.test(spec)) bad.push(`${file.slice(src.length)} imports ${spec}`);
        else if (spec.startsWith("./")) visit([".ts", ".tsx"].map((e) => src + spec.slice(2) + e).find((f) => existsSync(f))!);
      }
    };
    visit(src + "index.ts");
    expect([...seen].some((f) => f.endsWith("SettingsPanel.tsx"))).toBe(true); // the walk really reached the settings menu
    expect(bad).toEqual([]);
  });
  it("@rais/viewer/tour is a plain module the site can import without the client Viewer", () => {
    const pkg = JSON.parse(readFileSync(src + "../package.json", "utf8"));
    expect(pkg.exports["./tour"]).toEqual({ types: "./src/tour.ts", default: "./src/tour.ts" });
    expect(deps(src + "tour.ts")).toEqual([]);
    expect(readFileSync(src + "tour.ts", "utf8")).not.toMatch(/use client/);
  });
});
