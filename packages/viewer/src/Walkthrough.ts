import * as THREE from "three";
import { PointerLockControls } from "three/examples/jsm/controls/PointerLockControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshBVH, StaticGeometryGenerator } from "three-mesh-bvh";
import { isTyping, Player, PlayerStats } from "./Player";
import { loadModel } from "./loadModel";
import { batchByMaterial } from "./batchByMaterial";
import { DEFAULT_SETTINGS, sanitize, type ViewerSettings } from "./settings";
import { dominantColor, readableOn } from "./accent";
import { analyseColourFidelity } from "./fidelity";
import { separateCoplanar } from "./coplanar";
import { createMoonMaterial, skyAt } from "./sky";
import { arrivalMs, autoTour, buildingBounds, poseAt, settleOnGround, tourDurationMs, type Bounds, type Tour } from "./tour";
import type { Logger } from "./log";

// TODO (deferred perf wins, in priority order):
//   1. KTX2/BasisU texture pre-compression at upload time: 4-8× smaller VRAM footprint, decoded
//      in GPU hardware. Needs a server-side CLI (gltf-transform) on the upload endpoint.
//   2. LOD generation via mesh decimation (Quadric Error Metrics) at upload time: pre-build
//      2-3 detail levels per mesh, use THREE.LOD to switch by distance. Cuts far-object cost ~10×.
//   3. Cascaded Shadow Maps for shadow quality on big scenes (replace the single-map sun).
//   4. 3D Tiles streaming — only if ever going city-scale; current approach handles single-building fine.

const round2 = (n: number) => Math.round(n * 100) / 100;

export type Stats = PlayerStats & {
  fps: number;
  dpr: number;
  drawCalls: number;
  triangles: number;
  bufferWidth: number;
  physicsMs: number;
  renderMs: number;
};

const MAX_DPR = 2;
const MOVE_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
// a key pressed on a focused control (a button, the tour picker's radios) is meant for it; only keys on the view or
// the dialog body take over the tour
const onControl = (t: EventTarget | null) => isTyping(t) || (t instanceof Element && !!t.closest("button, a[href]"));

export type TourState = "idle" | "playing" | "paused" | "user";
type Pose = { pos: [number, number, number]; pitch: number; yaw: number };

export class Walkthrough {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private controls: PointerLockControls;
  private sun!: THREE.DirectionalLight;
  private sunDisc!: THREE.Mesh;
  private moonDisc!: THREE.Mesh;
  private moonDir = new THREE.Vector3(0, -1, 0);
  private sunDay = 172;
  private isRealistic = false;
  private seasons = false;
  lastSky: ReturnType<typeof skyAt> | null = null;
  private sunDir = new THREE.Vector3(0, 1, 0);
  private fill: THREE.HemisphereLight;
  private envMap: THREE.Texture | null = null;
  private minRoughness = 0;
  private player: Player;
  private clock = new THREE.Clock();
  private resizeObserver: ResizeObserver;
  private isRunning = false;
  private isDisposed = false;

  private frames = 0;
  private frameTime = 0;
  private fps = 0;
  private dpr = 1;
  private resCap = DEFAULT_SETTINGS.maxResolution;
  // per-frame cost split, averaged over the same 0.5s window as fps
  private lastTickMs = 0;
  private physicsAcc = 0;
  private renderAcc = 0;
  private physicsMs = 0;
  private renderMs = 0;
  private statsLogClock = 0;
  private lastCamMatrix = new Float32Array(16);

  onLockChange: ((isLocked: boolean) => void) | null = null;
  gpu = "unknown";
  private modelObjects: THREE.Object3D[] = [];
  private modelBounds = new THREE.Box3();
  private settings = sanitize({}); // the host's settings, kept so a tour can override lighting and give it back
  private lastLoad: { url: string; spawn?: [number, number, number] } | null = null;
  private bvh: MeshBVH | null = null;
  private ray = new THREE.Ray();
  accent: string | null = null; // UI accent sampled from the model, darkened to be readable; null = site default
  ready = false; // the model is loaded and the visitor placed: before that getPose() is the default camera, not a view

  constructor(
    private container: HTMLElement,
    private logger?: Logger,
    options: { antialias?: boolean } = {}
  ) {
    const width = container.clientWidth;
    const height = container.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeeeae2);

    this.camera = new THREE.PerspectiveCamera(72, width / height, 0.1, 500); // near 0.1: 2× depth precision vs 0.05; body radius 0.35 keeps walls further
    this.camera.rotation.order = "YXZ";

    this.renderer = new THREE.WebGLRenderer({
      antialias: options.antialias ?? true,
      powerPreference: "high-performance"
    });
    this.renderer.setSize(width, height);
    this.applyResolution(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // No tone curve. With lights calibrated to the file, any curve only adds colour error: measured on
    // the Revit sample, Khronos Neutral crushed dark greys (56→31) and capped whites (251→241) for an
    // avg error of ~11/441; ACES ~33. Trade-off: very bright sun-facing surfaces clip instead of rolling off.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.info.autoReset = true;
    container.appendChild(this.renderer.domElement);
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    if (dbg) this.gpu = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));

    // Neutral, calibrated lighting (the file has no lights of its own); see applyLighting for modes.
    this.fill = new THREE.HemisphereLight(0xffffff, 0xbdbdbd, 1);
    this.scene.add(this.fill);

    this.sun = new THREE.DirectionalLight(0xffffff, 1); // white: a warm sun tinted every material
    this.sun.position.set(40, 60, 20);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0002;
    this.scene.add(this.sun);
    // visible sun in the sky (Realistic): a camera-facing disc + soft halo far along the light direction
    const discMat = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, depthWrite: false });
    const haloMat = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, depthWrite: false, transparent: true, opacity: 0.18 });
    this.sunDisc = new THREE.Mesh(new THREE.CircleGeometry(1, 48), discMat);
    this.sunDisc.add(new THREE.Mesh(new THREE.CircleGeometry(2.6, 48), haloMat));
    this.sunDisc.renderOrder = -1;
    this.sunDisc.visible = false;
    this.sunDisc.raycast = () => {}; // never pickable
    this.scene.add(this.sunDisc);
    this.moonDisc = new THREE.Mesh(new THREE.CircleGeometry(1, 48), createMoonMaterial());
    this.moonDisc.renderOrder = -1;
    this.moonDisc.visible = false;
    this.moonDisc.raycast = () => {};
    this.scene.add(this.moonDisc);

    this.controls = new PointerLockControls(this.camera, this.renderer.domElement);
    // Chrome refuses a re-lock within ~1s of releasing (anti-abuse). That's expected — the "click to
    // walk" overlay stays up — so drop three's console.error (Next shows it as an error) and log it.
    const controlsInternals = this.controls as unknown as { _onPointerlockError: () => void };
    document.removeEventListener("pointerlockerror", controlsInternals._onPointerlockError);
    this.scene.add(this.controls.getObject());
    this.controls.addEventListener("lock", () => {
      this.player.setActive(true);
      this.logger?.({ kind: "lock" });
      this.onLockChange?.(true);
    });
    this.controls.addEventListener("unlock", () => {
      this.player.setActive(false);
      this.logger?.({ kind: "unlock" });
      this.onLockChange?.(false);
    });

    this.player = new Player(this.camera, this.logger);

    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(container);
    window.addEventListener("keydown", this.onTourKey);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.renderer.domElement.addEventListener("click", this.onCanvasClick);
  }

  async load(
    url: string,
    spawn?: [number, number, number],
    onProgress?: (progress: number) => void
  ) {
    const mark = (step: string, startMs: number) =>
      this.logger?.({ kind: "load-step", step, ms: Math.round(performance.now() - startMs) });

    this.logger?.({ kind: "load-start", url });

    let t = performance.now();
    const raw = await loadModel(url, onProgress);
    mark("fetch+parse", t);

    this.scene.add(raw);
    this.modelObjects = [raw];
    this.lastLoad = { url, spawn };

    let triangles = 0;
    let meshes = 0;
    raw.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if ((mesh as unknown as { isMesh?: boolean }).isMesh && mesh.geometry) {
        meshes++;
        const idx = mesh.geometry.index;
        const pos = mesh.geometry.attributes.position;
        triangles += idx ? idx.count / 3 : pos ? pos.count / 3 : 0;
      }
    });

    // Build a static merged geometry just for collision — keeps the rendered scene un-merged
    // so per-mesh frustum culling still kicks in. BVH on the merged geometry is O(log n) query.
    t = performance.now();
    const gen = new StaticGeometryGenerator(raw);
    gen.attributes = ["position"];
    const collisionGeo = gen.generate();
    const bvh = new MeshBVH(collisionGeo);
    this.player.setBVH(bvh);
    this.bvh = bvh;
    mark("bvh-build", t);

    const bbox = new THREE.Box3().setFromObject(raw);
    this.modelBounds.copy(bbox);
    collisionGeo.computeBoundingBox();
    const cb = collisionGeo.boundingBox!;

    // Scale view distances and fall-reset to the model instead of fixed metres: a 300m Revit site
    // was fogged out at 80m, and IFC models can sit at real elevations far below y = 0.
    const diagonal = bbox.getSize(new THREE.Vector3()).length();
    this.camera.far = Math.max(500, diagonal * 3);
    this.camera.updateProjectionMatrix();
    this.player.fallResetY = bbox.min.y - 30;

    // after BVH + bbox: both read the original meshes, which batching removes from the scene
    t = performance.now();
    const core = coreBounds(raw, bbox); // before batching: these read the original meshes
    sharpenTextures(raw, this.renderer.capabilities.getMaxAnisotropy());
    const modelColor = dominantColor(raw);
    this.accent = modelColor ? readableOn(modelColor) : null;
    // after the BVH: collision doesn't care about 1 mm. ?noCoplanarFix = audit baseline only
    const skipFix = typeof location !== "undefined" && new URLSearchParams(location.search).has("noCoplanarFix");
    const coplanar = skipFix ? { planes: 0, trianglesMoved: 0, ms: 0 } : separateCoplanar(raw);
    this.logger?.({ kind: "coplanar-separated", ...coplanar });
    const { batches: batchMeshes } = batchByMaterial(raw, this.scene);
    this.modelObjects.push(...batchMeshes);
    const batches = batchMeshes.length;
    mark("batch", t);

    this.logger?.({
      kind: "load-done",
      url,
      gpu: this.gpu,
      modelColor,
      accent: this.accent,
      meshes,
      batches,
      triangles,
      bboxMin: [bbox.min.x, bbox.min.y, bbox.min.z],
      bboxMax: [bbox.max.x, bbox.max.y, bbox.max.z],
      collisionBboxMin: [cb.min.x, cb.min.y, cb.min.z],
      collisionBboxMax: [cb.max.x, cb.max.y, cb.max.z],
      size: [bbox.max.x - bbox.min.x, bbox.max.y - bbox.min.y, bbox.max.z - bbox.min.z]
    });

    if (spawn) this.player.setPosition(new THREE.Vector3(...spawn));

    t = performance.now();
    raw.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if ((mesh as unknown as { isMesh?: boolean }).isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
      obj.matrixAutoUpdate = false;
    });
    raw.updateMatrixWorld(true);
    this.fitShadowToBounds(core);
    this.applyMinRoughness();
    this.installHeatmap();
    this.renderer.shadowMap.needsUpdate = true;
    mark("shadow-setup", t);
    this.ready = true;
  }

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.clock.start();
    this.renderer.setAnimationLoop(this.tick);
  }

  stop() {
    if (!this.isRunning) return;
    this.isRunning = false;
    this.renderer.setAnimationLoop(null);
  }

  lock() {
    const request = this.renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
    request?.catch?.(() => this.logger?.({ kind: "lock-refused", reason: "browser cooldown after unlock" }));
  }

  // Re-download the model and respawn, reusing this renderer/WebGL context (no page reload, no leak).
  async reload(onProgress?: (progress: number) => void) {
    if (!this.lastLoad) return;
    this.ready = false;
    for (const o of this.modelObjects) {
      o.removeFromParent();
      disposeTree(o);
    }
    this.modelObjects = [];
    this.player.setBVH(null);
    this.bvh = null;
    await this.load(this.lastLoad.url, this.lastLoad.spawn, onProgress);
  }

  // where the eye is and looks (the player, or the camera a tour is flying), so a rebuilt view can resume there
  getPose(): Pose {
    const c = this.camera.position;
    return { pos: [c.x, c.y, c.z], pitch: this.camera.rotation.x, yaw: this.camera.rotation.y };
  }

  setPose(p: Pose) {
    this.player.setPosition(new THREE.Vector3(...p.pos), false);
    this.camera.rotation.set(p.pitch, p.yaw, 0);
  }

  // ---- Tours: the camera is flown by poseAt on real elapsed time while physics waits.
  private play: { tour: Tour; state: Exclude<TourState, "idle">; tMs: number; since: number; cut: boolean; keys: boolean; sky: boolean; before: Pose } | null = null;

  // test hook (spec §4) and what the tour controls show
  get tour(): { state: TourState; tourId: string | null; stopIndex: number; tMs: number } {
    const p = this.play;
    if (!p) return { state: "idle", tourId: null, stopIndex: 0, tMs: 0 };
    const tMs = this.tourTime();
    return { state: p.state, tourId: p.tour.id, stopIndex: poseAt(p.tour, tMs).stopIndex, tMs };
  }

  // framed on the building around the spawn, not the model's bounding box (stray trees, terrain bodies)
  autoTour(): Tour {
    const { min, max } = this.modelBounds, s = this.player.spawnPos, spawn: [number, number, number] = [s.x, s.y, s.z];
    const bounds: Bounds = buildingBounds(spawn, this.castRay) ?? { min: [min.x, min.y, min.z], max: [max.x, max.y, max.z] };
    return settleOnGround(autoTour(bounds, spawn), bounds, this.castRay);
  }

  // distance of every model surface along a ray, nearest first (the collision BVH: same geometry, world space)
  private castRay = (origin: [number, number, number], dir: [number, number, number]) => {
    if (!this.bvh) return [];
    this.ray.origin.set(...origin);
    this.ray.direction.set(...dir);
    return this.bvh.raycast(this.ray, THREE.DoubleSide).map((h) => h.distance).sort((a, b) => a - b);
  };

  // cut: prefers-reduced-motion, jump between stops instead of gliding. keys: movement keys take over (not in a hover
  // preview, where the pointer may only be passing over)
  startTour(tour: Tour, cut: boolean, keys = true) {
    // the last tour's sky is not the visitor's: hand theirs back before the next tour decides on its own
    if (this.play?.sky) this.setSky(this.settings.timeOfDay, this.settings.dayOfYear);
    this.resumeOnShow = false;
    this.play = {
      tour, state: "playing", tMs: 0, since: performance.now(), cut, keys,
      // any stop with a time of day: Realistic lighting while the tour is open, the visitor's own setting after
      sky: tour.stops.some((s) => s.timeOfDay !== undefined),
      before: this.play?.before ?? this.getPose() // switching tours keeps the pose to come back to
    };
    this.controls.unlock();
    this.player.setActive(false);
    this.applySettings(this.settings);
  }

  // the pop-up takes over a tour that began in place without keys: same tour, same position
  setTourKeys(keys: boolean) { if (this.play) this.play.keys = keys; }

  pauseTour() {
    const p = this.play;
    if (p?.state !== "playing") return;
    p.tMs = this.tourTime();
    p.state = "paused";
  }

  // play from paused (from the start once finished) or resume after the visitor took over
  playTour() {
    const p = this.play;
    if (!p || p.state === "playing") return;
    if (p.state === "paused" && p.tMs >= tourDurationMs(p.tour)) p.tMs = 0;
    p.state = "playing";
    p.since = performance.now();
    this.controls.unlock();
    this.player.setActive(false);
  }

  // jump to a moment of the tour; playing carries on from there, paused stays there
  seekTour(ms: number) {
    const p = this.play;
    if (!p || p.state === "user") return;
    p.tMs = Math.max(0, Math.min(tourDurationMs(p.tour), ms));
    p.since = performance.now();
  }

  goToTourStop(i: number) {
    if (this.play) this.seekTour(arrivalMs(this.play.tour, Math.max(0, Math.min(this.play.tour.stops.length - 1, i))));
  }

  stopTour() {
    const p = this.play;
    if (!p) return;
    this.play = null;
    if (!document.pointerLockElement) this.player.setActive(false); // a keyboard take-over holds no lock whose release would do this
    this.setPose(p.before);
    if (p.sky) this.setSky(this.settings.timeOfDay, this.settings.dayOfYear);
    this.applySettings(this.settings);
  }

  private tourTime() {
    const p = this.play!;
    const t = p.state === "playing" ? p.tMs + performance.now() - p.since : p.tMs;
    return Math.min(t, tourDurationMs(p.tour));
  }

  // the visitor takes the controls where the camera is; physics starts from there
  private takeOver() {
    const p = this.play!;
    p.tMs = this.tourTime();
    p.state = "user";
    // over nothing (a stop past the edge of the model's ground) the visitor would fall forever: start at the spawn
    const c = this.camera.position, below = this.castRay([c.x, c.y, c.z], [0, -1, 0])[0];
    this.player.setPosition(below !== undefined && below <= 30 ? c : this.player.spawnPos, false);
  }

  // a hidden tab stops the tour clock (real time would run it to the end); it plays on when the tab is back
  private resumeOnShow = false;
  private onVisibility = () => {
    if (document.hidden) {
      if (this.play?.state !== "playing") return;
      this.pauseTour();
      this.resumeOnShow = true;
    } else if (this.resumeOnShow) {
      this.resumeOnShow = false;
      this.playTour();
    }
  };

  private onTourKey = (e: KeyboardEvent) => {
    if (!this.play?.keys || !MOVE_KEYS.has(e.code) || onControl(e.target)) return;
    if (this.play.state !== "user") this.takeOver();
    this.player.setActive(true); // keys walk at once; a click on the view adds mouse look
  };

  private onCanvasClick = () => {
    if (!this.play) return;
    if (this.play.state !== "user") this.takeOver();
    this.lock();
  };

  // on-screen colour vs the file's colours, per pixel (three extra renders — call ~1Hz, not per frame)
  analyseFidelity() {
    const wasOn = this.heat.value;
    this.heat.value = 0; // measure the real picture, not the tint
    const report = analyseColourFidelity(this.renderer, this.scene, this.camera);
    this.heat.value = wasOn;
    if (wasOn) this.renderer.render(this.scene, this.camera);
    return report;
  }

  // Live heatmap drawn by each surface's own shader, so it tracks the camera exactly with no extra
  // passes: the final on-screen colour is compared with the file's colour (colour × texture) for the
  // same pixel; off by >0.5% → amber, >5% → red. Glass/transparent surfaces are skipped (blended).
  private heat = { value: 0 };
  setHeatmap(isOn: boolean) {
    this.heat.value = isOn ? 1 : 0;
    this.lastCamMatrix.fill(NaN); // redraw even if the camera is still
  }
  private installHeatmap() {
    const heat = this.heat;
    const patch = (shader: THREE.WebGLProgramParametersWithUniforms) => {
      shader.uniforms.uHeat = heat;
      shader.fragmentShader = "uniform float uHeat;\n" + shader.fragmentShader.replace(
        "#include <colorspace_fragment>",
        `#include <colorspace_fragment>
        if (uHeat > 0.5 && diffuseColor.a > 0.99) {
          vec3 wanted = sRGBTransferOETF(vec4(diffuseColor.rgb, 1.0)).rgb;
          vec3 d = abs(gl_FragColor.rgb - wanted);
          float off = max(d.r, max(d.g, d.b));
          // smooth ramp, not hard steps: textured pixels near a threshold flipped on/off as the camera
          // moved (flicker). Fades in from 0.5%, amber → red by 5%.
          float k = smoothstep(0.005, 0.05, off);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(vec3(0.94, 0.67, 0.12), vec3(0.86, 0.2, 0.16), k), 0.6 * k);
        }`
      );
    };
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && !Array.isArray(m) && m.isMeshStandardMaterial) m.onBeforeCompile = patch;
    });
  }

  // releases the mouse without leaving fullscreen (Esc would do both)
  unlock() {
    this.controls.unlock();
  }

  // Test hook: bypass pointer-lock gating so e2e can simulate active state without a real user gesture.
  setActive(v: boolean) {
    this.player.setActive(v);
  }

  // Ray from the centre of the view: what it hits, and any other surface within 5 mm behind that hit
  // (two surfaces that close = z-fighting; none = the flicker is edge shimmer). Also the basis for
  // authoring guided tours (position + look direction + look-at point).
  private raycaster = new THREE.Raycaster();
  inspect() {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    this.raycaster.set(this.camera.position, dir);
    this.raycaster.far = this.camera.far;
    // recursive: meshes the batcher can't take (multi-material) stay inside the original model group
    const hits = this.raycaster.intersectObjects(this.modelObjects.filter((o) => o.visible), true)
      .filter((h) => (h.object as THREE.Mesh).material && h.object.visible);
    const surface = (h: THREE.Intersection) => {
      const mats = (h.object as THREE.Mesh).material;
      const m = (Array.isArray(mats) ? mats[h.face?.materialIndex ?? 0] : mats) as THREE.MeshStandardMaterial;
      const rgb = m.color ? m.color.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace) : { r: 0, g: 0, b: 0 };
      return { material: m.name, fileRgb: [rgb.r, rgb.g, rgb.b].map((v) => Math.round(v * 255)) as [number, number, number], isGlass: m.transparent };
    };
    const first = hits.find((h) => !surface(h).isGlass) ?? hits[0];
    const round = (v: THREE.Vector3) => [v.x, v.y, v.z].map((x) => Math.round(x * 100) / 100) as [number, number, number];
    if (!first) return { dir: round(dir), hit: null };
    const near = hits
      .filter((h) => h !== first && !surface(h).isGlass && h.distance - first.distance < 0.005)
      .map((h) => ({ ...surface(h), gapMm: Math.round((h.distance - first.distance) * 10000) / 10 }));
    // the pixel actually on screen at the aim point: render now (the loop skips frames when nothing moves,
    // and the drawing buffer is cleared after each frame) and read it in the same task
    this.renderer.render(this.scene, this.camera);
    const gl = this.renderer.getContext(), px = new Uint8Array(4);
    gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return {
      dir: round(dir),
      hit: { ...surface(first), screenRgb: [px[0], px[1], px[2]] as [number, number, number], point: round(first.point), distance: Math.round(first.distance * 100) / 100 },
      near // other surfaces within 5 mm: candidates fighting the one you see
    };
  }

  getStats(): Stats {
    const info = this.renderer.info.render;
    return {
      ...this.player.getStats(),
      fps: this.fps,
      dpr: this.dpr,
      drawCalls: info.calls,
      triangles: info.triangles,
      bufferWidth: this.renderer.domElement.width,
      physicsMs: this.physicsMs,
      renderMs: this.renderMs
    };
  }

  applySettings(input: Partial<ViewerSettings>) {
    const s = sanitize(input);
    this.settings = s;
    const tourSky = !!this.play?.sky; // a tour's sky wins until it closes
    this.applyLighting(tourSky ? "realistic" : s.lighting, s.gloss);
    this.seasons = s.seasons;
    // skip the engine's own reported time echoed back (rounded to 0.01 h): by the time it arrives the clock has
    // moved on, and re-applying it would jump time backwards (at low fps, every report)
    // several can be in flight at low fps (a frame can outlast the 0.5 s report interval)
    const echo = this.reports.some(([h, d]) => Math.abs(s.timeOfDay - h) < 0.006 && s.dayOfYear === d);
    if (!tourSky && !echo && (Math.abs(s.timeOfDay - this.sunHour) > 0.02 || s.dayOfYear !== this.sunDay)) {
      this.setSky(s.timeOfDay, s.dayOfYear);
      this.reports.length = 0; // the user set the time: an old report must not swallow a later pick
    }
    this.timeSpeed = s.lighting === "realistic" && !tourSky ? s.timeSpeed : 0;
    this.player.speedMultiplier = s.walkSpeed;
    this.resCap = s.maxResolution;
    this.applyResolution(this.container.clientWidth, this.container.clientHeight);
    this.camera.fov = s.fov;
    this.camera.updateProjectionMatrix();
    this.controls.pointerSpeed = s.lookSensitivity;

    const enabled = s.shadows !== "off";
    if (enabled !== this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.enabled = enabled;
      this.sun.castShadow = enabled;
      // toggling shadows after first render needs every material's shader recompiled
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.needsUpdate = true));
      });
    }
    const size = s.shadows === "low" ? 1024 : 2048;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null; // recreated at the new size on next shadow pass
    }
    if (enabled) this.renderer.shadowMap.needsUpdate = true;
    this.lastCamMatrix.fill(NaN); // force a redraw past the camera-didn't-move render skip
  }

  // Measured with rais-tools/calibrate-*.cjs against the Revit file's own materials on a test panel
  // in six orientations (four walls, floor, ceiling):
  //  exact     — even white light at π (three's physically based diffuse divides by π), no sun, no
  //              specular, no tone curve: every surface shows its file colour, worst channel ≈0.2%.
  //  realistic — environment light + sun, Neutral tone curve so highlights roll off instead of
  //              clipping; colour varies with direction by design (avg ≈50/441 over orientations).
  private applyLighting(mode: "exact" | "realistic", gloss: number) {
    const realistic = mode === "realistic";
    if (realistic && !this.envMap) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const room = new RoomEnvironment();
      this.envMap = pmrem.fromScene(room, 0.04).texture;
      room.dispose();
      pmrem.dispose();
    }
    this.fill.groundColor.set(0xffffff);
    this.fill.intensity = Math.PI;
    this.isRealistic = realistic;
    this.applySky();
    // IfcConvert marks most Revit materials mirror-smooth (roughness ≈0.01; Revit shows them matte).
    // Under environment light that made floors mirror the light panels (floor error 176 → 50 with
    // this floor). Only realistic has reflections; exact has no specular so roughness can't matter.
    this.minRoughness = realistic ? 1 - gloss : 0;
    this.applyMinRoughness();

    const next = realistic ? this.envMap : null;
    const toneMapping = realistic ? THREE.NeutralToneMapping : THREE.NoToneMapping;
    if (this.scene.environment === next && this.renderer.toneMapping === toneMapping) return;
    this.scene.environment = next;
    this.renderer.toneMapping = toneMapping;
    this.fill.visible = !realistic;
    // environment / tone curve are compiled into shaders, so every material recompiles once
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.needsUpdate = true));
    });
  }

  private applyMinRoughness() {
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m || Array.isArray(m) || m.roughness === undefined) return;
      m.userData.fileRoughness ??= m.roughness; // remember the file's value so exact can restore it
      m.roughness = Math.max(m.userData.fileRoughness, this.minRoughness);
    });
  }

  // Cap internal render resolution regardless of viewport size (fullscreen on 4K would otherwise
  // be 8M pixels/frame). Cap is user-adjustable via settings.maxResolution.
  private applyResolution(width: number, height: number) {
    const nativeDpr = Math.min(window.devicePixelRatio, MAX_DPR);
    // cap in physical pixels (CSS px × DPR), otherwise Windows display scaling slips past the cap
    this.dpr = Math.min(nativeDpr, this.resCap / Math.max(width, height));
    this.renderer.setPixelRatio(this.dpr);
  }

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.stop();
    this.resizeObserver.disconnect();
    window.removeEventListener("keydown", this.onTourKey);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.controls.dispose(); // its document listeners would keep this whole engine alive
    this.player.dispose();
    disposeTree(this.scene);
    this.envMap?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private tick = () => {
    // physics step is clamped to 50ms; FPS must use real elapsed time or it can never read below 20
    const realDt = this.clock.getDelta();
    const dt = Math.min(realDt, 0.05);
    const now = performance.now();
    if (this.lastTickMs) this.frameTime += (now - this.lastTickMs) / 1000;
    this.lastTickMs = now;
    this.frames++;
    if (this.frameTime >= 0.5) {
      this.fps = Math.round(this.frames / this.frameTime);
      this.physicsMs = round2(this.physicsAcc / this.frames);
      this.renderMs = round2(this.renderAcc / this.frames);
      this.physicsAcc = 0;
      this.renderAcc = 0;
      this.frames = 0;
      this.frameTime = 0;
    }
    if (this.timeSpeed > 0 && this.sunHour >= 0) {
      if (Math.abs(this.flowHour - this.sunHour) > 0.02) this.flowHour = this.sunHour; // slider moved
      // real elapsed time, not the physics dt (capped at 50 ms): slow frames must not slow the clock
      this.flowHour += (Math.min(realDt, 1) * this.timeSpeed) / 60; // 1× = one game-hour per real minute
      if (this.flowHour >= 24) {
        this.flowHour -= 24;
        // midnight: next day, applied and reported at once so a settings echo still holding the old day can't undo it
        this.setSky(this.flowHour, this.seasons ? (this.sunDay % 365) + 1 : this.sunDay);
        this.reportTime();
      }
      // each re-aim re-renders the shadow map: at most per game-minute and 30×/s (100× would be every frame)
      this.sunAimClock += realDt; // real time: at low fps the capped dt would starve these throttles
      if (Math.abs(this.flowHour - this.sunHour) >= 1 / 60 && this.sunAimClock >= 1 / 30) {
        this.sunAimClock = 0;
        this.setSky(this.flowHour, this.sunDay);
      }
      this.flowReportClock += realDt;
      if (this.flowReportClock >= 0.5) { this.flowReportClock = 0; this.reportTime(); }
    }
    const t0 = performance.now();
    const p = this.play;
    if (p && p.state !== "user") {
      const tMs = this.tourTime();
      if (p.state === "playing" && tMs >= tourDurationMs(p.tour)) this.pauseTour(); // rests on the last stop
      const pose = poseAt(p.tour, tMs);
      const at = p.cut ? p.tour.stops[pose.stopIndex] : pose;
      this.camera.position.set(...at.pos);
      this.camera.rotation.set(at.pitch, at.yaw, 0);
      // per stop, so the sun re-aims (one shadow render) only when a stop with its own sky begins
      if (pose.timeOfDay !== undefined) this.setSky(pose.timeOfDay, pose.dayOfYear ?? this.sunDay);
    } else this.player.update(dt);
    const t1 = performance.now();
    this.physicsAcc += t1 - t0;

    this.camera.updateMatrixWorld();
    if (this.sunDisc.visible) {
      // follow the camera so it behaves like an infinitely far sun; ~2.4° across (real sun 0.53°, too small to read)
      const distance = this.camera.far * 0.9;
      this.sunDisc.position.copy(this.camera.position).addScaledVector(this.sunDir, distance);
      this.sunDisc.scale.setScalar(distance * Math.tan(THREE.MathUtils.degToRad(1.2)));
      this.sunDisc.quaternion.copy(this.camera.quaternion);
    }
    if (this.moonDisc.visible) {
      const distance = this.camera.far * 0.88;
      this.moonDisc.position.copy(this.camera.position).addScaledVector(this.moonDir, distance);
      this.moonDisc.scale.setScalar(distance * Math.tan(THREE.MathUtils.degToRad(0.9)));
      this.moonDisc.quaternion.copy(this.camera.quaternion);
      // light the moon from the sun's real direction (view space) → correct phase and lit side
      const light = (this.moonDisc.material as THREE.ShaderMaterial).uniforms.uLight.value as THREE.Vector3;
      light.copy(this.sunDir).transformDirection(this.camera.matrixWorldInverse);
    }
    const m = this.camera.matrixWorld.elements;
    let changed = this.renderer.shadowMap.needsUpdate;
    if (!changed) {
      for (let i = 0; i < 16; i++) {
        if (m[i] !== this.lastCamMatrix[i]) { changed = true; break; }
      }
    }
    if (changed) {
      for (let i = 0; i < 16; i++) this.lastCamMatrix[i] = m[i];
      this.renderer.render(this.scene, this.camera);
    }
    this.renderAcc += performance.now() - t1;

    this.statsLogClock += dt;
    if (this.logger && this.statsLogClock >= 0.1) {
      this.statsLogClock = 0;
      const p = this.player.getStats();
      this.logger({
        kind: "stats",
        pos: [round2(p.pos[0]), round2(p.pos[1]), round2(p.pos[2])],
        vel: [round2(p.vel[0]), round2(p.vel[1]), round2(p.vel[2])],
        floor: p.isOnFloor ? 1 : 0,
        fps: this.fps,
        physicsMs: this.physicsMs,
        renderMs: this.renderMs
      });
    }
  };

  private onResize() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width === 0 || height === 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.applyResolution(width, height);
    this.lastCamMatrix.fill(NaN); // setSize cleared the canvas; a still camera would leave it blank
  }

  // Sun on an east→west arc: 6:00 and 18:00 at the horizon, noon 65° up. Low sun = longer shadows,
  // dimmer and warmer light. Static shadows, so a change costs one shadow-map render, not per frame.
  // shortcut: east = +x and no latitude/season; read IfcGeometricRepresentationContext TrueNorth + site
  // latitude if the friend wants real solar positions.
  private sunCenter = new THREE.Vector3();
  private sunDistance = 50;
  private sunHour = -1;
  setSunTime(hour: number) {
    this.setSky(hour, this.sunDay);
  }
  // Sun and moon from real astronomy (suncalc) for the site, date and local solar time. Night falls
  // through civil twilight; moonlight (by phase) takes over the one shadow-casting light; the sky
  // colour goes day → dusk → night. Exact mode ignores all of it (its own even light).
  setSky(hour: number, day: number) {
    if (hour === this.sunHour && day === this.sunDay) return;
    this.sunHour = hour;
    this.sunDay = day;
    const sky = (this.lastSky = skyAt(day, hour));
    this.sunDir.copy(sky.sunDir);
    this.moonDir.copy(sky.moonDir);
    const deg = THREE.MathUtils.degToRad;
    const daylight = THREE.MathUtils.smoothstep(sky.sunAlt, deg(-6), deg(6)); // 0 night … 1 day
    const sunUp = THREE.MathUtils.smoothstep(sky.sunAlt, deg(-1), deg(3));
    const height = Math.max(0, Math.sin(sky.sunAlt));
    const sunStrength = 0.75 * THREE.MathUtils.clamp(height / Math.sin(deg(53)), 0.3, 1) * sunUp;
    const moonStrength = 0.12 * sky.moonLight * THREE.MathUtils.smoothstep(sky.moonAlt, deg(-1), deg(3)) * (1 - daylight);
    const useMoon = moonStrength > sunStrength;
    const dir = useMoon ? sky.moonDir : sky.sunDir;
    this.sun.position.copy(this.sunCenter).addScaledVector(dir, this.sunDistance);
    this.sun.target.position.copy(this.sunCenter);
    this.sun.target.updateMatrixWorld();
    const warmth = Math.pow(1 - height, 3); // only near the horizon
    if (useMoon) this.sun.color.setRGB(0.75, 0.82, 1);
    else this.sun.color.setRGB(1, 1 - 0.38 * warmth, 1 - 0.65 * warmth);
    this.lightStrength = Math.max(sunStrength, moonStrength);
    this.envStrength = 0.05 + 0.95 * daylight + 0.15 * sky.moonLight * (1 - daylight);
    // sky: night → day, with a dusk glow while the sun is near the horizon
    const duskGlow = Math.max(0, 1 - Math.abs(sky.sunAlt) / deg(8)) * 0.55;
    this.skyColour.setHex(0x0b1020).lerp(new THREE.Color(0xeeeae2), daylight).lerp(new THREE.Color(0xd08a5c), duskGlow);
    (this.sunDisc.material as THREE.MeshBasicMaterial).color.setRGB(1, 1 - 0.3 * warmth, 1 - 0.55 * warmth).multiplyScalar(1.6);
    ((this.sunDisc.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setRGB(1, 1 - 0.38 * warmth, 1 - 0.65 * warmth);
    this.applySky();
    this.renderer.shadowMap.needsUpdate = true;
    this.lastCamMatrix.fill(NaN); // redraw even if the camera is still
  }
  private lightStrength = 0.75;
  private envStrength = 1;
  private skyColour = new THREE.Color(0xeeeae2);
  private applySky() {
    const r = this.isRealistic;
    this.sun.intensity = r ? this.lightStrength : 0;
    this.scene.environmentIntensity = r ? this.envStrength : 1;
    (this.scene.background as THREE.Color).copy(r ? this.skyColour : new THREE.Color(0xeeeae2));
    this.sunDisc.visible = r && (this.lastSky?.sunAlt ?? 1) > -0.02;
    this.moonDisc.visible = r && (this.lastSky?.moonAlt ?? -1) > -0.02;
  }
  private sunScale = 1;
  private timeSpeed = 0;
  private flowHour = 0; // precise running hour; the sun only re-aims once a game-minute has passed
  private flowReportClock = 0;
  private sunAimClock = 0;
  onTimeChange: ((hour: number, day: number) => void) | null = null;
  private reports: [hour: number, day: number][] = []; // recent time reports, to recognise their echo
  private reportTime() {
    this.reports.push([this.flowHour, this.sunDay]);
    if (this.reports.length > 4) this.reports.shift();
    this.onTimeChange?.(this.flowHour, this.sunDay);
  }

  private fitShadowToBounds(bbox: THREE.Box3) {
    const sizeX = bbox.max.x - bbox.min.x;
    const sizeY = bbox.max.y - bbox.min.y;
    const sizeZ = bbox.max.z - bbox.min.z;
    const radius = Math.sqrt(sizeX * sizeX + sizeY * sizeY + sizeZ * sizeZ) * 0.5;
    const center = new THREE.Vector3();
    bbox.getCenter(center);

    const cam = this.sun.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 0.5;
    cam.far = radius * 4;
    cam.updateProjectionMatrix();

    this.sunCenter.copy(center);
    this.sunDistance = radius * 2;
    const hour = this.sunHour;
    this.sunHour = -1;
    this.setSky(hour < 0 ? 14 : hour, this.sunDay); // re-aim at the new model
  }
}

// Frees GPU memory for everything under root. material.dispose() doesn't release textures,
// so texture-typed properties are disposed explicitly.
function disposeTree(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    // BatchedMesh owns internal data textures (instance matrices etc.); only its own dispose() frees them
    if ((mesh as unknown as THREE.BatchedMesh).isBatchedMesh) (mesh as unknown as THREE.BatchedMesh).dispose();
    else mesh.geometry?.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!m) continue;
      for (const k in m) {
        const v = (m as unknown as Record<string, unknown>)[k] as { isTexture?: boolean; dispose?: () => void } | null;
        if (v?.isTexture) v.dispose?.();
      }
      m.dispose();
    }
  });
}

// Where the building actually is: 5th–95th percentile of mesh centres (ignores stray site objects
// hundreds of metres out) plus a margin, full height. One shadow map stretched over a 319m site
// gave ~15cm shadow texels; fitted to the building it is several times sharper at no cost.
function coreBounds(root: THREE.Object3D, full: THREE.Box3): THREE.Box3 {
  const xs: number[] = [];
  const zs: number[] = [];
  const box = new THREE.Box3();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    box.setFromObject(mesh);
    xs.push((box.min.x + box.max.x) / 2);
    zs.push((box.min.z + box.max.z) / 2);
  });
  if (xs.length < 20) return full.clone(); // small models: the whole thing is the core
  const q = (a: number[], f: number) => a.sort((m, n) => m - n)[Math.floor((a.length - 1) * f)];
  const core = new THREE.Box3(
    new THREE.Vector3(q(xs, 0.05), full.min.y, q(zs, 0.05)),
    new THREE.Vector3(q(xs, 0.95), full.max.y, q(zs, 0.95))
  );
  const pad = core.getSize(new THREE.Vector3()).multiplyScalar(0.1);
  pad.y = 0;
  return core.expandByVector(pad).intersect(full);
}

// Textures viewed at grazing angles (floors, long walls) blur without anisotropic filtering.
function sharpenTextures(root: THREE.Object3D, anisotropy: number) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const k in m) {
        const v = (m as unknown as Record<string, unknown>)[k] as THREE.Texture | null;
        if (v?.isTexture && v.anisotropy !== anisotropy) {
          v.anisotropy = anisotropy;
          v.needsUpdate = true;
        }
      }
    }
  });
}
