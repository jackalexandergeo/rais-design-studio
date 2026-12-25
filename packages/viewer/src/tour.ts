// Tours: the contract in docs/tours-spec.md §3. Pure functions only (no three.js), so they unit-test in node.

export type TourStop = {
  pos: [number, number, number];
  yaw: number;
  pitch: number;
  timeOfDay?: number;
  dayOfYear?: number;
  caption?: string;
  holdMs: number;
  travelMs: number;
};
export type Tour = { version: 1; id: string; title: string; stops: TourStop[] };
export type TourPose = {
  pos: [number, number, number];
  yaw: number;
  pitch: number;
  timeOfDay?: number;
  dayOfYear?: number;
  stopIndex: number;
  done: boolean;
};
export type Bounds = { min: [number, number, number]; max: [number, number, number] };
type Vec3 = [number, number, number];
export type CastRay = (origin: Vec3, dir: Vec3) => number[]; // distance of every surface the ray crosses, nearest first

export const HOLD_MS = 3000;
export const TRAVEL_MS = 4000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const inRange = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

// Project files are content from outside the code: everything is checked, and only known fields come back.
export function validateTour(x: unknown): Tour {
  const fail = (msg: string): never => { throw new Error(`Invalid tour: ${msg}`); };
  if (!isObject(x)) return fail("not an object");
  if (x.version !== 1) fail("version must be 1");
  if (typeof x.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(x.id)) fail("id must match /^[a-z0-9-]{1,40}$/");
  if (typeof x.title !== "string") fail("title must be a string");
  if (!Array.isArray(x.stops) || x.stops.length < 1 || x.stops.length > 50) fail("stops must be a list of 1–50 stops");
  const stops = (x.stops as unknown[]).map((s, i): TourStop => {
    const at = `stop ${i + 1}`;
    if (!isObject(s)) return fail(`${at} is not an object`);
    if (!Array.isArray(s.pos) || s.pos.length !== 3 || !s.pos.every((v) => inRange(v, -Infinity, Infinity))) fail(`${at}: pos must be 3 finite numbers`);
    if (!inRange(s.yaw, -Infinity, Infinity) || !inRange(s.pitch, -Infinity, Infinity)) fail(`${at}: yaw and pitch must be finite numbers`);
    if (s.timeOfDay !== undefined && !inRange(s.timeOfDay, 0, 24)) fail(`${at}: timeOfDay must be 0–24`);
    if (s.dayOfYear !== undefined && !inRange(s.dayOfYear, 1, 365)) fail(`${at}: dayOfYear must be 1–365`);
    if (s.caption !== undefined && (typeof s.caption !== "string" || s.caption.length > 140)) fail(`${at}: caption must be text of at most 140 characters`);
    if (!inRange(s.holdMs, 0, 60000) || !inRange(s.travelMs, 0, 60000)) fail(`${at}: holdMs and travelMs must be 0–60000`);
    const pos = s.pos as number[];
    return {
      pos: [pos[0], pos[1], pos[2]], yaw: s.yaw as number, pitch: s.pitch as number,
      ...(s.timeOfDay !== undefined ? { timeOfDay: s.timeOfDay as number } : {}),
      ...(s.dayOfYear !== undefined ? { dayOfYear: s.dayOfYear as number } : {}),
      ...(s.caption !== undefined ? { caption: s.caption as string } : {}),
      holdMs: s.holdMs as number, travelMs: s.travelMs as number
    };
  });
  return { version: 1, id: x.id as string, title: x.title as string, stops };
}

// Timeline: stop 0 holds, then each later stop glides in (its travelMs) and holds. Stop 0's travelMs is ignored.
export function tourDurationMs(tour: Tour): number {
  return tour.stops.reduce((sum, s, i) => sum + s.holdMs + (i > 0 ? s.travelMs : 0), 0);
}

const ease = (k: number) => k * k * (3 - 2 * k); // smoothstep: soft start and landing
const turn = (from: number, to: number) => { // signed shortest turn, −π…π
  const d = (to - from) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
};
const sky = (s: TourStop) => ({
  ...(s.timeOfDay !== undefined ? { timeOfDay: s.timeOfDay } : {}),
  ...(s.dayOfYear !== undefined ? { dayOfYear: s.dayOfYear } : {})
});
const rest = (s: TourStop, stopIndex: number, done: boolean): TourPose =>
  ({ pos: [s.pos[0], s.pos[1], s.pos[2]], yaw: s.yaw, pitch: s.pitch, ...sky(s), stopIndex, done });

// While gliding into stop i, stopIndex is already i (so it never decreases) and the sky is stop i's.
export function poseAt(tour: Tour, tMs: number): TourPose {
  const { stops } = tour;
  let t = Math.max(0, tMs);
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i];
    const travel = i > 0 ? s.travelMs : 0;
    if (t < travel) {
      const a = stops[i - 1], k = ease(t / travel);
      const pos = [0, 1, 2].map((j) => a.pos[j] + (s.pos[j] - a.pos[j]) * k) as [number, number, number];
      return { pos, yaw: a.yaw + turn(a.yaw, s.yaw) * k, pitch: a.pitch + turn(a.pitch, s.pitch) * k, ...sky(s), stopIndex: i, done: false };
    }
    t -= travel;
    // t === 0: the arrival at a stop with no hold still belongs to it, or Next/Previous could never land on it
    if (t < s.holdMs || (t === 0 && i < stops.length - 1)) return rest(s, i, false);
    t -= s.holdMs;
  }
  return rest(stops[stops.length - 1], stops.length - 1, true);
}

// When the camera arrives at stop n (where Next/Previous jump to): everything before it, plus its own travel.
export const arrivalMs = (tour: Tour, n: number) => tourDurationMs({ ...tour, stops: tour.stops.slice(0, n + 1) }) - tour.stops[n].holdMs;

// Four views from outside, then inside at the spawn. Compass as in sky.ts: north = −z, east = +x.
// Melbourne's sun is in the north, so the ring starts there and goes round clockwise (N, E, S, W).
export function autoTour(bounds: Bounds, spawn: [number, number, number]): Tour {
  const { min, max } = bounds;
  const c = [0, 1, 2].map((i) => (min[i] + max[i]) / 2);
  // beyond the box's corner on every bearing, with room to see the whole building
  const r = Math.hypot(max[0] - min[0], max[2] - min[2]) * 0.65 + 2;
  // the visitor's eye on the entry floor: the box's bottom can be a terrain body metres below the ground
  const y = spawn[1];
  const hours = [8, 10, 12, 14.5, 17];
  const stops: TourStop[] = [0, 90, 180, 270].map((deg, i) => {
    const a = (deg * Math.PI) / 180;
    const pos: [number, number, number] = [c[0] + r * Math.sin(a), y, c[2] - r * Math.cos(a)];
    const dx = c[0] - pos[0], dz = c[2] - pos[2];
    // camera looks along −z at yaw 0 (Walkthrough.getPose convention); level, at the centre at eye height
    return { pos, yaw: Math.atan2(-dx, -dz), pitch: 0, timeOfDay: hours[i], holdMs: HOLD_MS, travelMs: i ? TRAVEL_MS : 0 };
  });
  stops.push({ pos: [spawn[0], spawn[1], spawn[2]], yaw: 0, pitch: 0, timeOfDay: hours[4], holdMs: HOLD_MS, travelMs: TRAVEL_MS });
  return { version: 1, id: "auto", title: "Tour", stops };
}

const GAP_M = 8; // open ground this wide between two surfaces: what lies beyond is not the building

// The building around the spawn, not the whole model: a stray tree or a deep terrain body drags a model's
// bounding box far out. Level rays from the eye and 1 m above it; along each, surfaces count until the
// first gap wider than GAP_M. null when no ray hits anything.
export function buildingBounds(spawn: Vec3, castRay: CastRay, rays = 32): Bounds | null {
  const min: Vec3 = [Infinity, spawn[1], Infinity], max: Vec3 = [-Infinity, spawn[1] + 1, -Infinity];
  for (const up of [0, 1]) {
    const origin: Vec3 = [spawn[0], spawn[1] + up, spawn[2]];
    for (let i = 0; i < rays; i++) {
      const a = (2 * Math.PI * i) / rays, dir: Vec3 = [Math.sin(a), 0, -Math.cos(a)];
      const hits = castRay(origin, dir);
      if (!hits.length) continue;
      let reach = hits[0];
      for (const d of hits) {
        if (d - reach > GAP_M) break;
        reach = d;
      }
      const x = origin[0] + dir[0] * reach, z = origin[2] + dir[2] * reach;
      min[0] = Math.min(min[0], x); max[0] = Math.max(max[0], x);
      min[2] = Math.min(min[2], z); max[2] = Math.max(max[2], z);
    }
  }
  return min[0] === Infinity ? null : { min, max };
}

const GROUND_STEP_M = 0.5;

// An exterior stop over nothing (past the edge of the model's ground) moves in along its bearing to the
// furthest point with ground, but stays at least 2 m outside the box. No ground on that side: it stays
// where it is (the tour camera flies; a take-over there starts at the spawn).
export function settleOnGround(tour: Tour, bounds: Bounds, castRay: CastRay): Tour {
  const { min, max } = bounds;
  const cx = (min[0] + max[0]) / 2, cz = (min[2] + max[2]) / 2, hx = (max[0] - min[0]) / 2, hz = (max[2] - min[2]) / 2;
  const hasGround = (x: number, y: number, z: number) => castRay([x, y, z], [0, -1, 0]).length > 0;
  const stops = tour.stops.map((s, i): TourStop => {
    const [x, y, z] = s.pos, r = Math.hypot(x - cx, z - cz);
    if (i === tour.stops.length - 1 || !r || hasGround(x, y, z)) return s; // the last stop is the spawn, inside
    const ux = (x - cx) / r, uz = (z - cz) / r;
    const inner = Math.min(ux ? hx / Math.abs(ux) : Infinity, uz ? hz / Math.abs(uz) : Infinity) + 2; // box edge + 2 m
    for (let d = r - GROUND_STEP_M; d >= inner; d -= GROUND_STEP_M) {
      if (hasGround(cx + ux * d, y, cz + uz * d)) return { ...s, pos: [cx + ux * d, y, cz + uz * d] };
    }
    return s;
  });
  return { ...tour, stops };
}
