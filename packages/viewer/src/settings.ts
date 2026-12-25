// Which readouts the stats panel can show (debug only).
export const STATS = [
  { key: "fps", label: "FPS" },
  { key: "calls", label: "Draw calls" },
  { key: "tris", label: "Triangles" },
  { key: "pos", label: "Position" },
  { key: "ground", label: "Ground" },
  { key: "fidelity", label: "Colour match" },
  { key: "look", label: "Looking at" }
] as const;
export type StatKey = (typeof STATS)[number]["key"];

export type ViewerSettings = {
  walkSpeed: number; // multiplier on walking speed
  maxResolution: number; // cap on render width, physical pixels
  shadows: "off" | "low" | "high";
  fov: number; // degrees
  lookSensitivity: number; // mouse-look multiplier
  antialias: boolean; // applied when the viewer next loads (needs a new WebGL context)
  stats: StatKey[]; // readouts shown in the stats panel; empty = panel hidden
  heatmap: boolean; // overlay showing where on-screen colour differs from the file
  // exact = even light, every surface shows its file colour (≤0.5%); realistic = environment light +
  // sun with shading and reflections (colour varies with direction by design; ~2× shading cost)
  lighting: "exact" | "realistic";
  gloss: number; // realistic only: 0 = fully matte … 1 = the file's own (mirror-like, from IfcConvert) finish
  timeOfDay: number; // realistic only: hour 0–24 (local solar time); sun and moon from real astronomy
  dayOfYear: number; // realistic only: 1–365, the season (sun's path) and the moon's phase
  seasons: boolean; // realistic only: when time flows past midnight, the date advances too
  timeSpeed: number; // realistic only: 0 = paused … 100; 1× = one game-hour per real minute
};

export const DEFAULT_SETTINGS: ViewerSettings = {
  walkSpeed: 1,
  maxResolution: 1920,
  shadows: "high",
  fov: 72,
  lookSensitivity: 1,
  antialias: true,
  stats: [],
  heatmap: false,
  lighting: "exact",
  gloss: 0.4, // = minimum roughness 0.6, the calibrated value
  timeOfDay: 14,
  dayOfYear: todayOfYear(),
  seasons: false,
  timeSpeed: 0
};

// pure helpers here (not in sky.ts) so the settings menu doesn't pull three.js/suncalc into the page chunk
function todayOfYear(date = new Date()) {
  return Math.min(365, Math.floor((date.getTime() - new Date(date.getFullYear(), 0, 1).getTime()) / 86400e3) + 1);
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function formatDay(day: number) {
  const d = new Date(Date.UTC(2026, 0, day));
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}
export function formatHour(hour: number) {
  const minutes = Math.round(hour * 60) % (24 * 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

const KEY = "rais-viewer-settings";
const clamp = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

// localStorage is user-editable, so everything read back is validated before it reaches the engine
export function sanitize(s: Partial<ViewerSettings>, base: ViewerSettings = DEFAULT_SETTINGS): ViewerSettings {
  return {
    walkSpeed: clamp(s.walkSpeed, 0.25, 4, base.walkSpeed),
    maxResolution: clamp(s.maxResolution, 640, 3840, base.maxResolution),
    shadows: s.shadows === "off" || s.shadows === "low" || s.shadows === "high" ? s.shadows : base.shadows,
    fov: clamp(s.fov, 40, 110, base.fov),
    lookSensitivity: clamp(s.lookSensitivity, 0.1, 4, base.lookSensitivity),
    antialias: typeof s.antialias === "boolean" ? s.antialias : base.antialias,
    // older saved values: "accurate" was today's realistic; "auto"/"fast" fold into exact
    gloss: clamp(s.gloss, 0, 1, base.gloss),
    timeOfDay: clamp(s.timeOfDay, 0, 24, base.timeOfDay),
    dayOfYear: Math.round(clamp(s.dayOfYear, 1, 365, base.dayOfYear)),
    seasons: typeof s.seasons === "boolean" ? s.seasons : base.seasons,
    timeSpeed: Math.round(clamp(s.timeSpeed, 0, 100, base.timeSpeed)),
    heatmap: typeof s.heatmap === "boolean" ? s.heatmap : base.heatmap,
    lighting: (s.lighting as string) === "realistic" || (s.lighting as string) === "accurate" ? "realistic"
      : (s.lighting as string) === "exact" || (s.lighting as string) === "fast" || (s.lighting as string) === "auto" ? "exact"
      : base.lighting,
    stats: Array.isArray(s.stats) ? STATS.map((x) => x.key).filter((k) => s.stats!.includes(k)) : base.stats
  };
}

export function loadSettings(defaults: ViewerSettings): ViewerSettings {
  try {
    return sanitize(JSON.parse(localStorage.getItem(KEY) ?? "{}"), defaults);
  } catch {
    return defaults;
  }
}

export function saveSettings(s: ViewerSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // private mode / storage full: settings just won't persist
  }
}

export function clearSettings() {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}
