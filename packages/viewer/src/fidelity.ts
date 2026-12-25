import * as THREE from "three";

export type FidelityReport = {
  pctWithin: number; // % of model pixels within tolerance of the intended colour
  avgError: number; // mean Euclidean RGB error over model pixels (0–441)
  tolerance: number; // per-channel fraction, e.g. 0.005 = 0.5%
  worst: { name: string; pixels: number; avgError: number }[]; // materials ranked by error
  width: number;
  height: number;
  ms: number; // how long the analysis took
};

// Reference passes must resolve depth exactly like the real frame — same faces, same coplanar
// tie-break bias, same depth writes — or they pick different winners and report false errors.
function copyDepth(m: THREE.Material, src: THREE.Material) {
  m.side = src.side;
  m.depthWrite = src.depthWrite;
  m.depthTest = src.depthTest;
  m.polygonOffset = src.polygonOffset;
  m.polygonOffsetFactor = src.polygonOffsetFactor;
  m.polygonOffsetUnits = src.polygonOffsetUnits;
}

// Analysis renders reuse these per source material instead of creating/disposing them every run.
const intendedCache = new WeakMap<THREE.Material, THREE.MeshBasicMaterial>();
const idCache = new WeakMap<THREE.Material, THREE.MeshBasicMaterial>();
const SAMPLE_WIDTH = 320;

type Swappable = THREE.Mesh & { material: THREE.Material };

// Compares what is on screen with what the file specifies, pixel by pixel.
//  shown    = the normal frame (lights, shadows, tone mapping, everything)
//  intended = same view, every surface unlit in its own colour × texture (no light, no shine)
//  id       = same view, each material in a unique flat colour, to attribute error per material
// Runs in a small corner viewport (≤320px wide) of the real screen pipeline — same lights, tone curve
// and colour conversion, ~40× fewer pixels than full screen — so it doesn't hitch the walkthrough.
// Full-resolution passes + readbacks stalled the GPU ~once a second (visible hiccups).
export function analyseColourFidelity(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  tolerance = 0.005
): FidelityReport {
  const t0 = performance.now();
  const gl = renderer.getContext();
  const full = renderer.getSize(new THREE.Vector2()); // CSS px
  const scale = Math.min(1, SAMPLE_WIDTH / full.x);
  const vw = Math.max(1, Math.floor(full.x * scale));
  const vh = Math.max(1, Math.floor(full.y * scale));
  const w = Math.max(1, Math.floor(vw * renderer.getPixelRatio()));
  const h = Math.max(1, Math.floor(vh * renderer.getPixelRatio()));
  renderer.setViewport(0, 0, vw, vh);
  renderer.setScissor(0, 0, vw, vh);
  renderer.setScissorTest(true);
  const read = () => {
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); // same task as render: no preserveDrawingBuffer needed
    return px;
  };

  const meshes: Swappable[] = [];
  scene.traverse((o) => {
    const m = o as Swappable;
    if (m.isMesh && m.visible && m.material && !Array.isArray(m.material)) meshes.push(m);
  });
  const originals = meshes.map((m) => m.material);
  const unique = [...new Set(originals)];

  // 1) shown
  renderer.render(scene, camera);
  const shown = read();

  // 2) intended: unlit colour × texture; toneMapped:false so it's the file's colour, sRGB-encoded
  for (const src of unique) {
    const s = src as THREE.MeshStandardMaterial;
    let m = intendedCache.get(src);
    if (!m) intendedCache.set(src, (m = new THREE.MeshBasicMaterial({ toneMapped: false })));
    // refresh each run in case the source changed (e.g. a reloaded model reuses nothing, but settings may)
    m.color.copy(s.color ?? new THREE.Color(1, 1, 1));
    m.map = s.map ?? null;
    m.vertexColors = s.vertexColors;
    m.transparent = s.transparent;
    m.opacity = s.opacity;
    m.alphaTest = s.alphaTest;
    copyDepth(m, src);
  }
  meshes.forEach((m, i) => (m.material = intendedCache.get(originals[i])!));
  renderer.render(scene, camera);
  const intended = read();

  // 3) material ids, written as raw bytes (linear output, black background = "not the model")
  unique.forEach((src, i) => {
    const id = i + 1;
    let m = idCache.get(src);
    if (!m) idCache.set(src, (m = new THREE.MeshBasicMaterial({ toneMapped: false })));
    m.color.setRGB((id & 255) / 255, ((id >> 8) & 255) / 255, 0);
    copyDepth(m, src);
  });
  const bg = scene.background;
  const outSpace = renderer.outputColorSpace;
  scene.background = null;
  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  meshes.forEach((m, i) => (m.material = idCache.get(originals[i])!));
  renderer.render(scene, camera);
  const ids = read();

  // restore and redraw the real frame at full size
  meshes.forEach((m, i) => (m.material = originals[i]));
  scene.background = bg;
  renderer.outputColorSpace = outSpace;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, full.x, full.y);
  renderer.render(scene, camera);

  // compare
  const limit = tolerance * 255;
  const perMat = new Map<number, { pixels: number; err: number }>();
  let pixels = 0, within = 0, errSum = 0;
  for (let p = 0; p < w * h * 4; p += 4) {
    const id = ids[p] + (ids[p + 1] << 8);
    if (id === 0) continue; // background
    const dr = Math.abs(shown[p] - intended[p]);
    const dg = Math.abs(shown[p + 1] - intended[p + 1]);
    const db = Math.abs(shown[p + 2] - intended[p + 2]);
    const worstCh = Math.max(dr, dg, db);
    const e = Math.hypot(dr, dg, db);
    pixels++;
    errSum += e;
    if (worstCh <= limit) within++;
    const s = perMat.get(id) ?? { pixels: 0, err: 0 };
    s.pixels++;
    s.err += e;
    perMat.set(id, s);
  }

  const worst = [...perMat.entries()]
    .map(([id, s]) => ({ name: unique[id - 1]?.name || `material ${id}`, pixels: s.pixels, avgError: +(s.err / s.pixels).toFixed(1) }))
    .sort((a, b) => b.avgError * b.pixels - a.avgError * a.pixels)
    .slice(0, 5);

  return {
    pctWithin: pixels ? +((within / pixels) * 100).toFixed(1) : 100,
    avgError: pixels ? +(errSum / pixels).toFixed(2) : 0,
    tolerance,
    worst,
    width: w,
    height: h,
    ms: +(performance.now() - t0).toFixed(1)
  };
}
