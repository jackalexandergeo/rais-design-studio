"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createLogger } from "./log";
import { HOLD_MS, TRAVEL_MS, tourDurationMs, validateTour, type Tour, type TourStop } from "./tour";
import type { Walkthrough } from "./Walkthrough"; // type-only: three.js stays in the lazy chunk
import { clearSettings, loadSettings, sanitize, saveSettings, STATS, type ViewerSettings } from "./settings";
import { Choice, reducedMotion, SettingsPanel, sheet } from "./SettingsPanel";
import { ControlsLegend, EscHint, MenuHintButton, theme } from "./Hints";
import { TourEditor } from "./TourEditor";

// Nuclear-option GPU cleanup: WebGL contexts and shadow maps accumulate across SPA re-mounts
// faster than dispose() can release them. On the 2nd+ component mount in the same browser session,
// force a full page reload. User lands back on the same URL with a clean context. Fixes cumulative lag.
// A new src or a rebuild in the same instance disposes its old engine instead (no reload).
let mountCountInSession = 0;
const INTENT_KEY = "rais-viewer:intent"; // the click (load or Preview, for which src) that such a reload interrupted

export interface ViewerProps {
  src: string;
  poster?: string;
  spawn?: [number, number, number];
  height?: number | string;
  className?: string;
  style?: CSSProperties;
  debug?: boolean;
  logEndpoint?: string | null; // only used with debug; a static site has no log endpoint
  settings?: Partial<ViewerSettings>; // site defaults per project; each visitor's changes override them
  tours?: Tour[]; // configured tours; none → the component decides (autoTour)
  editable?: boolean; // show the tour editor
  onToursChange?: (tours: Tour[]) => void;
  hoverPreview?: boolean; // the poster rests; a pointer resting on the viewer plays the tour in place (spec §4a)
}

type Status = "idle" | "loading" | "ready" | "error" | "unsupported";
type Engine = Walkthrough;
type Stats = ReturnType<Walkthrough["getStats"]>;

export function Viewer({
  src,
  poster,
  spawn,
  height = 480,
  className,
  style,
  debug = false,
  logEndpoint = null,
  settings,
  tours,
  editable = false,
  onToursChange,
  hoverPreview = false
}: ViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const spawnRef = useRef(spawn);
  spawnRef.current = spawn;

  const [shouldLoad, setShouldLoad] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [isLocked, setIsLocked] = useState(false);
  const [progress, setProgress] = useState(0);
  const [accent, setAccent] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [fidelity, setFidelity] = useState<ReturnType<Engine["analyseFidelity"]> | null>(null);
  const [isFidelityStale, setIsFidelityStale] = useState(false);
  const [look, setLook] = useState<ReturnType<Engine["inspect"]> | null>(null);
  const [showRgb, setShowRgb] = useState(false); // click the stats panel to show RGB numbers

  const siteDefaults = () => sanitize(settings ?? {});
  const [prefs, setPrefs] = useState<ViewerSettings>(siteDefaults);
  const [showSettings, setShowSettings] = useState(false);
  const showSettingsRef = useRef(showSettings); // read by the middle-click listener without re-binding it
  showSettingsRef.current = showSettings;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // localStorage only exists client-side; reading it during render would break SSR hydration
  useEffect(() => setPrefs(loadSettings(siteDefaults())), []); // eslint-disable-line react-hooks/exhaustive-deps
  // Gloss and anti-aliasing are deferred: they wait for the Re-render button (anti-aliasing needs a new
  // WebGL context). `applied` is what the engine is actually using for those two.
  const [applied, setApplied] = useState<Pick<ViewerSettings, "gloss" | "antialias"> | null>(null);
  const appliedRef = useRef(applied);
  appliedRef.current = applied;
  const [rebuildCount, setRebuildCount] = useState(0);
  const resumePose = useRef<ReturnType<Engine["getPose"]> | null>(null);
  const withApplied = (p: ViewerSettings) => (appliedRef.current ? { ...p, ...appliedRef.current } : p);

  useEffect(() => engineRef.current?.applySettings(withApplied(prefs)), [prefs, applied]); // eslint-disable-line react-hooks/exhaustive-deps

  const pendingRerender = !!applied && (prefs.gloss !== applied.gloss || prefs.antialias !== applied.antialias);
  const rerender = () => {
    const engine = engineRef.current;
    if (!engine || !applied) return;
    if (prefs.antialias !== applied.antialias) {
      // new WebGL context: rebuild the view in place and put the visitor back where they were
      resumePose.current = engine.getPose();
      setShowSettings(false);
      setRebuildCount((n) => n + 1);
    } else {
      setApplied({ gloss: prefs.gloss, antialias: prefs.antialias });
    }
  };

  const updatePrefs = (patch: Partial<ViewerSettings>) =>
    setPrefs((p) => {
      const next = sanitize({ ...p, ...patch });
      saveSettings(next);
      return next;
    });
  // re-download the model and respawn inside the same 3D view (no page reload); spinner while it loads
  const reloadScene = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setShowSettings(false);
    setStatus("loading");
    setProgress(0);
    try {
      await engine.reload((p) => setProgress(p));
      setAccent(engine.accent);
      setStatus("ready");
    } catch (err) {
      console.error("[rais/viewer] reload failed", err);
      setStatus("error");
    }
  };

  const resetPrefs = () => {
    clearSettings();
    setPrefs(siteDefaults());
  };

  const hasStarted = useRef(false); // this instance already ran an engine
  useEffect(() => {
    if (!shouldLoad || !canvasRef.current) return;
    if (!hasStarted.current) {
      hasStarted.current = true;
      mountCountInSession++;
      // a blob: URL (a local file in the studio) would not survive the reload
      if (mountCountInSession > 1 && !src.startsWith("blob:")) {
        try {
          sessionStorage.setItem(INTENT_KEY, JSON.stringify({ src, preview: isModal })); // replayed after the reload
        } catch {}
        window.location.reload();
        return;
      }
    }
    let isCancelled = false;
    setStatus("loading");
    setProgress(0);

    const logger = createLogger(debug ? logEndpoint : null);

    (async () => {
      try {
        const { Walkthrough } = await import("./Walkthrough");
        if (isCancelled) return;
        const nowApplied = { gloss: prefsRef.current.gloss, antialias: prefsRef.current.antialias };
        const engine = new Walkthrough(canvasRef.current!, logger, { antialias: nowApplied.antialias });
        engineRef.current = engine;
        appliedRef.current = nowApplied;
        setApplied(nowApplied);
        engine.applySettings(prefsRef.current);
        hook().__viewer = engine; // test hooks (spec §4) and the studio's "Set spawn"
        engine.onLockChange = (locked) => { setIsLocked(locked); if (locked) setClickedIn(true); };
        await engine.load(src, spawnRef.current, (p) => setProgress(p));
        if (isCancelled) {
          engine.dispose();
          return;
        }
        if (resumePose.current) {
          engine.setPose(resumePose.current);
          resumePose.current = null;
        }
        engine.start();
        setAccent(engine.accent);
        setStatus("ready");
      } catch (err) {
        console.error("[rais/viewer] load failed", err);
        logger({ kind: "load-error", error: String(err) });
        if (!isCancelled) setStatus("error");
      }
    })();

    return () => {
      isCancelled = true;
      if (hook().__viewer === engineRef.current) delete hook().__viewer;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [shouldLoad, src, debug, logEndpoint, rebuildCount]);

  useEffect(() => {
    if (!debug || !prefs.stats.length || status !== "ready") return;
    const id = window.setInterval(() => {
      if (engineRef.current) setStats(engineRef.current.getStats());
    }, 250);
    return () => window.clearInterval(id);
  }, [debug, prefs.stats.length, status]);

  // time flowing in the engine → reflect it in the slider and saved settings (twice a second)
  useEffect(() => {
    const engine = engineRef.current;
    if (status !== "ready" || !engine) return;
    engine.onTimeChange = (hour, day) => updatePrefs({ timeOfDay: Math.round(hour * 100) / 100, dayOfYear: day }); // saved: a reload resumes here
    return () => { engine.onTimeChange = null; };
  }, [status]);

  useEffect(() => {
    if (status === "ready") engineRef.current?.setHeatmap(debug && prefs.heatmap); // a saved heatmap stays off without debug
  }, [debug, prefs.heatmap, status]);

  // look ray: 4×/s while the stat is on (raycast against the batched model)
  const isInspecting = debug && prefs.stats.includes("look");
  useEffect(() => {
    if (!isInspecting || status !== "ready") return;
    const id = window.setInterval(() => { const e = engineRef.current; if (e) setLook(e.inspect()); }, 250);
    return () => window.clearInterval(id);
  }, [isInspecting, status]);

  const analysing = debug && prefs.stats.includes("fidelity");
  useEffect(() => {
    if (!analysing || status !== "ready") return;
    // Measure only once the view has settled: analysing mid-walk costs frames (hiccups).
    let last = "";
    let stillSince = performance.now();
    let isDone = false;
    const check = () => {
      const engine = engineRef.current;
      if (!engine) return;
      const pose = engine.camera.matrixWorld.elements.map((v) => v.toFixed(3)).join();
      const now = performance.now();
      if (pose !== last) {
        last = pose;
        stillSince = now;
        if (isDone) setIsFidelityStale(true); // moving: dim the last number (swapping text flickered)
        isDone = false;
      } else if (!isDone && now - stillSince > 300) {
        run(engine);
        isDone = true;
      }
    };
    const run = (engine: Engine) => {
      const r = engine.analyseFidelity();
      setFidelity(r);
      setIsFidelityStale(false);
    };
    const id = window.setInterval(check, 100);
    return () => window.clearInterval(id);
  }, [analysing, status, prefs, applied]);

  useEffect(() => {
    if (status !== "ready") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyF" || isTyping(e.target)) return;
      const el = containerRef.current;
      if (!el) return;
      if (document.fullscreenElement) document.exitFullscreen();
      else el.requestFullscreen().catch(() => {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [status]);

  // Middle-click toggles settings. While walking it releases the mouse but stays fullscreen —
  // in fullscreen, Esc would exit fullscreen too, so this is the only way to reach the menu there.
  // With the menu open, middle-click closes it and goes straight back to walking (the click is a
  // user gesture, so pointer lock is allowed).
  useEffect(() => {
    const el = containerRef.current;
    if (status !== "ready" || !el) return;
    const onDown = (e: MouseEvent) => {
      if (e.button !== 1) return;
      e.preventDefault(); // suppress Windows middle-click autoscroll
      if (document.pointerLockElement) {
        engineRef.current?.unlock();
        setShowSettings(true);
      } else if (showSettingsRef.current) {
        setShowSettings(false);
        engineRef.current?.lock();
      } else if (["idle", "user"].includes(engineRef.current?.tour.state ?? "idle")) setShowSettings(true); // never over a preview
    };
    el.addEventListener("mousedown", onDown);
    return () => el.removeEventListener("mousedown", onDown);
  }, [status]);

  // ---- Tours: Preview turns this same viewer (same WebGL context, same model) into a modal and plays.
  const [draft, setDraft] = useState<Tour[]>(tours ?? []);
  // the host may echo edits back or load other tours (import): follow it whenever the content differs
  useEffect(() => setDraft((d) => (JSON.stringify(d) === JSON.stringify(tours ?? []) ? d : tours ?? [])), [tours]);
  const editTours = (next: Tour[]) => {
    setDraft(next);
    onToursChange?.(next);
  };
  const source = editable ? draft : tours;
  // tours come from project files: a broken one is skipped, not played
  const playable = useMemo(() => (source ?? []).flatMap((t) => {
    try { return [validateTour(t)]; } catch (err) { console.warn("[rais/viewer] tour skipped", err); return []; }
  }), [source]);
  const [tourId, setTourId] = useState<string | null>(null);
  const [isModal, setIsModal] = useState(false);
  const [playing, setPlaying] = useState<Tour | null>(null);
  const [tourView, setTourView] = useState<Engine["tour"] | null>(null);
  const previewRef = useRef<HTMLButtonElement>(null);
  const [hovered, setHovered] = useState(false); // hover preview: the pointer has rested on the viewer for 150 ms
  const [hoverTour, setHoverTour] = useState(false); // a tour started by hover is running in place
  const hoverTimer = useRef(0);
  const [clickedIn, setClickedIn] = useState(false); // the visitor has clicked in to load or walk: only then is there a Settings button
  const scrubWasPlaying = useRef(false);
  const keepTour = useRef(false); // the pop-up was left by a click outside: its tour plays on in place until the pointer has come and gone
  const wantsWalk = useRef(false); // a click on the viewer: no hover tour until the pointer has really left
  // A phone/tablet (primary input is a finger): the viewer is a still poster, it never loads the model (phones run out
  // of memory on it). The server-side HTML has the buttons, so the same query hides them in CSS until this state follows.
  const [touchOnly, setTouchOnly] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(TOUCH_ONLY);
    const sync = () => setTouchOnly(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const requestLoad = () => {
    if (status !== "idle" || isTouchOnly()) return; // the one gate: every load path (click, hover, replay, editor) ends here
    // block before downloading anything: CPU-emulated WebGL runs at ~5–20 fps no matter what we do
    const bypass = new URLSearchParams(window.location.search).has("allowSoftwareGpu"); // e2e only
    if (!bypass && isSoftwareRendered()) setStatus("unsupported");
    else setShouldLoad(true);
  };
  const play = (tour: Tour, keys = true) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.startTour(tour, reducedMotion(), keys);
    setPlaying(tour);
    setTourView(engine.tour);
  };
  const act = (fn: (engine: Engine) => void) => {
    const engine = engineRef.current;
    if (!engine) return;
    fn(engine);
    setTourView(engine.tour); // the controls follow at once, not at the next poll
  };
  const endHoverTour = () => {
    engineRef.current?.stopTour();
    setHoverTour(false);
    setPlaying(null);
    setTourView(null);
  };
  const openPreview = () => {
    window.clearTimeout(hoverTimer.current);
    setHovered(false);
    if (hoverTour) { // a tour already running in place carries on in the pop-up: same engine, position and state
      engineRef.current?.setTourKeys(true);
      keepTour.current = false;
      setHoverTour(false);
    }
    requestLoad(); // explicit click-to-load trigger
    setShowSettings(false);
    setIsModal(true);
  };
  const closePreview = () => {
    engineRef.current?.stopTour();
    engineRef.current?.unlock();
    setShowSettings(false); // a middle-click while walking in the pop-up must not leave the menu open behind it
    setIsModal(false);
    setPlaying(null);
    setTourView(null);
  };
  // a click outside the pop-up leaves it; the tour goes on in place from where it was (spec §4a)
  const leavePreview = () => {
    const engine = engineRef.current;
    if (!engine || engine.tour.state === "idle") return closePreview(); // nothing plays yet (still loading)
    engine.playTour();
    keepTour.current = true;
    setShowSettings(false);
    setHoverTour(true);
    setIsModal(false);
  };

  // the visitor's click that the clean-context reload interrupted is carried out now, once
  useEffect(() => {
    let intent: { src?: unknown; preview?: unknown } | null = null;
    try {
      intent = JSON.parse(sessionStorage.getItem(INTENT_KEY) ?? "null");
      sessionStorage.removeItem(INTENT_KEY);
    } catch {}
    if (intent?.src !== src || isTouchOnly()) return; // no pop-up either: it would open on nothing
    if (intent.preview) openPreview();
    else { setClickedIn(true); requestLoad(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // plays as soon as the model is there (straight away, or once a Preview-triggered load finishes)
  useEffect(() => {
    const engine = engineRef.current;
    if (!isModal || status !== "ready" || !engine || engine.tour.state !== "idle") return;
    play(playable.find((t) => t.id === tourId) ?? playable[0] ?? engine.autoTour());
  }, [isModal, status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!(isModal || hoverTour) || status !== "ready") return;
    const id = window.setInterval(() => { const e = engineRef.current; if (e) setTourView(e.tour); }, 100);
    return () => window.clearInterval(id);
  }, [isModal, hoverTour, status]);

  // Hover preview (spec §4a): the pointer resting on the viewer is the load trigger, then the tour plays in place.
  // Only for a real hovering pointer; never in the editor or while the pop-up is open.
  const onPointerEnter = (e: { pointerType: string }) => {
    keepTour.current = false;
    // React re-fires "enter" when the element under a resting pointer is replaced, so a click must outlast it
    if (wantsWalk.current || !hoverPreview || editable || isModal || e.pointerType === "touch" || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setHovered(true), 150);
  };
  const onPointerLeave = () => {
    window.clearTimeout(hoverTimer.current);
    if (isModal || document.pointerLockElement) return; // walking under pointer lock: the pointer has not left
    wantsWalk.current = false;
    setHovered(false);
    if (hoverTour && !keepTour.current) endHoverTour();
  };
  // The browser sends no "leave" when the element the pointer was over has been replaced meanwhile (overlay →
  // spinner → canvas), so the first pointer move outside the viewer counts as leaving too.
  const leaveRef = useRef(onPointerLeave);
  leaveRef.current = onPointerLeave;
  useEffect(() => {
    if (!hoverPreview) return;
    const onMove = (e: PointerEvent) => { if (!containerRef.current?.contains(e.target as Node)) leaveRef.current(); };
    document.addEventListener("pointermove", onMove);
    return () => document.removeEventListener("pointermove", onMove);
  }, [hoverPreview]);
  useEffect(() => {
    const engine = engineRef.current;
    if (!hovered) return;
    if (status === "idle") requestLoad();
    // left while loading: hovered is false by now and nothing plays
    // not under the open settings menu: no preview ever shows settings
    if (status !== "ready" || !engine || isModal || showSettings || engine.tour.state !== "idle") return;
    play(playable[0] ?? engine.autoTour(), false);
    setHoverTour(true);
  }, [hovered, status]); // eslint-disable-line react-hooks/exhaustive-deps

  // dialog: focus moves in and stays in, the page behind is inert, Esc closes, focus returns to Preview
  useEffect(() => {
    const el = containerRef.current;
    if (!isModal || !el) return;
    const madeInert: Element[] = [];
    for (let n: HTMLElement = el; n.parentElement && n !== document.body; n = n.parentElement) {
      for (const sib of Array.from(n.parentElement.children)) {
        if (sib !== n && !sib.hasAttribute("inert") && !sib.hasAttribute("data-rais-backdrop")) { sib.setAttribute("inert", ""); madeInert.push(sib); }
      }
    }
    el.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.pointerLockElement) closePreview(); // with the mouse captured, Esc only frees it
      if (e.key !== "Tab") return;
      const items = [...el.querySelectorAll<HTMLElement>("button:not(:disabled), input, select, [tabindex='0']")];
      const first = items[0], last = items[items.length - 1], at = document.activeElement;
      if (!first) return;
      if (!el.contains(at) || (e.shiftKey ? at === first || at === el : at === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      for (const x of madeInert) x.removeAttribute("inert");
      previewRef.current?.focus();
    };
  }, [isModal]); // eslint-disable-line react-hooks/exhaustive-deps

  const editing = draft.find((t) => t.id === tourId) ?? draft[0];
  const recordStop = (): TourStop => {
    const p = engineRef.current!.getPose();
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    return {
      pos: [r3(p.pos[0]), r3(p.pos[1]), r3(p.pos[2])], yaw: r3(p.yaw), pitch: r3(p.pitch),
      // the sky only means something in Realistic lighting; a stop added in Exact keeps the visitor's lighting
      ...(prefs.lighting === "realistic" ? { timeOfDay: prefs.timeOfDay, dayOfYear: prefs.dayOfYear } : {}),
      holdMs: HOLD_MS, travelMs: TRAVEL_MS
    };
  };
  const goToStop = (s: TourStop) => {
    engineRef.current?.setPose(s);
    if (s.timeOfDay !== undefined) updatePrefs({ lighting: "realistic", timeOfDay: s.timeOfDay, ...(s.dayOfYear !== undefined ? { dayOfYear: s.dayOfYear } : {}) });
  };

  const isTouring = (isModal || hoverTour) && status === "ready";
  // hover preview: the poster is the resting state, before and after loading, whenever no tour runs and nobody walks
  const resting = hoverPreview && !editable && (status === "idle" || (status === "ready" && !hoverTour && !isModal && !isLocked && !showSettings));
  const showOverlay = (status !== "ready" || !isLocked) && !isTouring && !touchOnly;
  const onOverlayClick = () => {
    // a click means the visitor wants to walk: no hover tour until the pointer leaves and comes back
    window.clearTimeout(hoverTimer.current);
    wantsWalk.current = true;
    setClickedIn(true);
    setHovered(false);
    if (status === "idle") requestLoad();
    else if (status === "ready") engineRef.current?.lock();
  };

  const canClick = status === "idle" || status === "ready";
  const stop = playing && tourView ? playing.stops[tourView.stopIndex] : undefined;
  const caption = tourView?.state !== "user" ? stop?.caption : undefined;

  return (
    <>
    <style>{VIEWER_CSS}</style>
    {isModal && <div aria-hidden data-rais-backdrop="" onClick={leavePreview} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(26,26,26,0.72)" }} />}
    <div
      ref={containerRef}
      data-rais-viewer=""
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className={[className, isModal && "rais-modal"].filter(Boolean).join(" ") || undefined}
      {...(isModal ? { role: "dialog", "aria-modal": true, "aria-label": "Tour preview", tabIndex: -1 } : {})}
      style={{
        position: "relative",
        width: "100%",
        height,
        background: "#1b1b1b",
        borderRadius: 6,
        overflow: "hidden",
        // model-derived accent, scoped to the viewer so the rest of the site keeps its own
        ...(accent ? { "--accent": accent } : {}),
        ...style,
        ...(isModal ? modalBox : {})
      } as CSSProperties}
    >
      <div ref={canvasRef} style={{ position: "absolute", inset: 0 }} />
      {isInspecting && status === "ready" && (
        // aim point of the "Looking at" ray
        <span aria-hidden style={{ position: "absolute", left: "50%", top: "50%", width: 6, height: 6, marginLeft: -3, marginTop: -3,
          borderRadius: "50%", background: "var(--accent, #e76125)", boxShadow: "0 0 0 1.5px rgba(255,255,255,0.9)", pointerEvents: "none", zIndex: 1 }} />
      )}

      {poster && (resting || status !== "ready") && (
        <img
          src={poster}
          alt=""
          className="rais-poster"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            // resting: the picture itself, over the load/walk overlay (clicks pass through to it); else dimmed under the spinner
            ...(resting ? { zIndex: 1, pointerEvents: "none" } : touchOnly ? {} : { opacity: 0.55 })
          }}
        />
      )}

      {showOverlay && (
        <button
          type="button"
          className="rais-load"
          onClick={onOverlayClick}
          disabled={!canClick}
          aria-label={OVERLAY_NAMES[status]}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "column",
            gap: 6,
            // clear while adjusting settings so changes (sun, gloss, lighting) are seen at full brightness
            background: status !== "ready" ? "rgba(0,0,0,0.55)" : showSettings ? "rgba(0,0,0,0)" : "rgba(0,0,0,0.25)",
            color: "#fff",
            border: 0,
            cursor: canClick ? "pointer" : "default",
            font: "inherit"
          }}
        >
          {status === "idle" && (
            <svg width="44" height="44" viewBox="0 0 16 16" aria-hidden><path d={GLYPHS.play} fill="currentColor" /></svg>
          )}
          {status === "unsupported" && (
            <span role="alert" style={{ maxWidth: 420, textAlign: "center", fontSize: 14, lineHeight: 1.5 }}>
              This walkthrough needs hardware acceleration. Turn on “Use graphics acceleration
              when available” in your browser settings, then relaunch the browser.
            </span>
          )}
          {status === "loading" && (
            <>
              <Spinner />
              <span style={{ fontSize: 12, marginTop: 10, opacity: 0.75, fontVariantNumeric: "tabular-nums" }}>
                {Math.round(progress * 100)}%
              </span>
            </>
          )}
          {status === "error" && <span>Could not load model.</span>}
          {status === "ready" && !showSettings && <ControlsLegend />}
        </button>
      )}

      {status === "ready" && isLocked && <EscHint />}
      {/* never over a preview (playing, paused, ended) nor on its poster before the visitor has clicked in; a take-over is state "user" */}
      {status === "ready" && !isLocked && !showSettings && !isModal && !(hoverTour && tourView?.state !== "user") && (clickedIn || !hoverPreview || editable) && (
        <MenuHintButton open={showSettings} onClick={() => setShowSettings((v) => !v)} />
      )}

      {status === "ready" && !isLocked && showSettings && !isModal && (
        <SettingsPanel prefs={prefs} onChange={updatePrefs} onReset={resetPrefs} onReloadScene={reloadScene} onClose={() => setShowSettings(false)}
          pendingRerender={pendingRerender} onRerender={rerender} debug={debug} />
      )}

      {/* visible to everyone, before and after loading; hidden while walking (the mouse is captured then) */}
      {!isModal && !isLocked && !touchOnly && (
        <button ref={previewRef} type="button" className="rais-hit rais-preview" onClick={openPreview} style={previewButton}>Preview</button>
      )}

      {isModal && (
        <button type="button" className="rais-hit" aria-label="Close preview" onClick={closePreview}
          style={{ ...chip, position: "absolute", top: 12, right: 12, zIndex: 3, width: 30, height: 30, fontSize: 14 }}>✕</button>
      )}
      {isTouring && isModal && playable.length > 1 && playing && !isLocked && (
        <div style={{ ...sheet, position: "absolute", top: 12, left: 12, zIndex: 2, padding: "5px 10px", maxWidth: "calc(100% - 80px)" }}>
          <Choice label="Tour" value={playing.id} options={playable.map((t) => [t.id, t.title || t.id])}
            onChange={(id) => { setTourId(id); play(playable.find((t) => t.id === id)!); }} />
        </div>
      )}
      {isTouring && (
        // studio-written content, rendered as plain text
        <p aria-live="polite" style={{ ...sheet, position: "absolute", left: "50%", bottom: 62, transform: "translateX(-50%)", zIndex: 2,
          margin: 0, padding: "8px 14px", width: "max-content", maxWidth: "min(60ch, calc(100% - 24px))", fontSize: 15, lineHeight: 1.5,
          textAlign: "center", visibility: caption ? "visible" : "hidden" }}>
          {caption}
        </p>
      )}
      {isTouring && isModal && tourView && playing && (
        <div style={{ ...sheet, position: "absolute", left: 12, right: 12, bottom: 12, zIndex: 2, display: "flex", alignItems: "center",
          gap: 6, padding: "4px 10px" }}>
          {tourView.state === "user" ? (
            <button type="button" className="rais-hit" onClick={() => act((e) => e.playTour())} style={{ ...glyphButton(false), lineHeight: "inherit", fontWeight: 600, color: theme.accent }}>
              Resume tour
            </button>
          ) : (
            <>
              <GlyphButton label="Previous stop" glyph={GLYPHS.previous} disabled={tourView.stopIndex === 0}
                onClick={() => act((e) => e.goToTourStop(tourView.stopIndex - 1))} />
              {tourView.state === "playing"
                ? <GlyphButton label="Pause tour" glyph={GLYPHS.pause} onClick={() => act((e) => e.pauseTour())} />
                : <GlyphButton label="Play tour" glyph={GLYPHS.play} onClick={() => act((e) => e.playTour())} />}
              <GlyphButton label="Next stop" glyph={GLYPHS.next} disabled={tourView.stopIndex >= playing.stops.length - 1}
                onClick={() => act((e) => e.goToTourStop(tourView.stopIndex + 1))} />
            </>
          )}
          <input type="range" className="rais-scrub" aria-label="Tour progress" min={0} max={Math.max(1, tourDurationMs(playing))} step={1}
            value={tourView.tMs} aria-valuetext={`${Math.round(tourView.tMs / 1000)} of ${Math.round(tourDurationMs(playing) / 1000)} seconds`}
            style={{ "--p": `${(100 * tourView.tMs) / Math.max(1, tourDurationMs(playing))}%` } as CSSProperties}
            onChange={(e) => act((x) => x.seekTour(e.currentTarget.valueAsNumber))}
            onKeyDown={(e) => {
              const d = { ArrowRight: 5000, ArrowUp: 5000, ArrowLeft: -5000, ArrowDown: -5000 }[e.key];
              if (d) { e.preventDefault(); act((x) => x.seekTour(x.tour.tMs + d)); }
            }}
            // time stands still under the thumb while it is held, then plays on
            onPointerDown={() => { scrubWasPlaying.current = tourView.state === "playing"; act((x) => x.pauseTour()); }}
            onPointerUp={() => { if (scrubWasPlaying.current) act((x) => x.playTour()); scrubWasPlaying.current = false; }}
            onPointerCancel={() => { if (scrubWasPlaying.current) act((x) => x.playTour()); scrubWasPlaying.current = false; }} />
        </div>
      )}

      {debug && prefs.stats.length > 0 && stats && (
        <dl role="button" tabIndex={0} aria-pressed={showRgb}
          onClick={() => setShowRgb((v) => !v)}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShowRgb((v) => !v); } }}
          style={{
          ...sheet, position: "absolute", left: 12, bottom: 12, zIndex: 2, margin: 0, padding: "6px 8px",
          display: "grid", gridTemplateColumns: "auto auto", columnGap: 12, rowGap: 1, cursor: "pointer",
          font: "10px/1.5 ui-monospace, Menlo, monospace", opacity: 0.85
        }}>
          {STATS.filter((x) => prefs.stats.includes(x.key)).map(({ key, label }) =>
            key === "look" ? (
              // view ray: direction, what it hits, and any surface within 5 mm (= z-fighting pair)
              <Fragment key={key}>
                <dt style={{ color: theme.muted, gridColumn: "1 / -1" }}>{label}</dt>
                {lookRows(look, showRgb).map(([name, value]) => (
                  <Fragment key={name}>
                    <dt style={{ color: theme.muted, paddingLeft: 10 }}>{name}</dt>
                    <dd style={valueCell}>{value}</dd>
                  </Fragment>
                ))}
              </Fragment>
            ) : key === "pos" ? (
              // one row per axis, indented under the label, so the numbers line up in the value column
              <Fragment key={key}>
                <dt style={{ color: theme.muted, gridColumn: "1 / -1" }}>{label}</dt>
                {(["x", "y", "z"] as const).map((axis, i) => (
                  <Fragment key={axis}>
                    <dt style={{ color: theme.muted, paddingLeft: 10 }}>{axis}</dt>
                    <dd style={valueCell}>{stats.pos[i].toFixed(1)}</dd>
                  </Fragment>
                ))}
              </Fragment>
            ) : (
              <Fragment key={key}>
                <dt style={{ color: theme.muted }}>{label}</dt>
                <dd style={valueCell}>
                  {key === "fps" && stats.fps}
                  {key === "calls" && stats.drawCalls}
                  {key === "tris" && `${Math.round(stats.triangles / 1000)}k`}
                  {key === "ground" && (stats.isOnFloor ? "floor" : "air")}
                  {key === "fidelity" && (
                    <span style={{ opacity: isFidelityStale ? 0.45 : 1, transition: "opacity 150ms" }}>
                      {fidelity ? `${fidelity.pctWithin}%` : "…"}
                    </span>
                  )}
                </dd>
              </Fragment>
            )
          )}
        </dl>
      )}
    </div>
    {isModal && <div aria-hidden style={{ height }} /> /* keeps the page from jumping while the viewer is lifted out */}
    {editable && !isModal && (
      <TourEditor tours={draft} selected={editing} onSelect={setTourId} onChange={editTours}
        canRecord={status === "ready"} record={recordStop} onGoTo={goToStop} />
    )}
    </>
  );
}

const TOUCH_ONLY = "(hover: none) and (pointer: coarse)"; // the primary input is a finger, whatever the width
const isTouchOnly = () => window.matchMedia(TOUCH_ONLY).matches;
const hook = () => window as unknown as { __viewer?: Engine };
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

// The viewer brings its own CSS: it must not depend on the host site's stylesheet.
// Touch: every control gets a 44 px hit box (the glyph keeps its size). Under 600 px the pop-up fills the screen.
// Tour editor: header and rows share one grid (subgrid), so the column labels sit over their fields.
const VIEWER_CSS = `
@keyframes rais-spin { to { transform: rotate(360deg) } }
@media ${TOUCH_ONLY} { .rais-preview, .rais-load { display: none !important } .rais-poster { opacity: 1 !important } }
.rais-scrub { flex: 1; min-width: 0; height: 24px; margin: 0 0 0 6px; padding: 0; background: transparent; appearance: none; -webkit-appearance: none; cursor: pointer }
.rais-scrub::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--accent, #c25a2a) var(--p), rgba(128,128,128,0.35) var(--p)) }
.rais-scrub::-moz-range-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--accent, #c25a2a) var(--p), rgba(128,128,128,0.35) var(--p)) }
.rais-scrub::-webkit-slider-thumb { -webkit-appearance: none; width: 2px; height: 4px; background: transparent; border: 0 }
.rais-scrub::-moz-range-thumb { width: 2px; height: 4px; background: transparent; border: 0 }
@media (pointer: coarse) { .rais-hit { min-width: 44px; min-height: 44px } }
@media (max-width: 599.98px) { .rais-modal { width: 100% !important; height: 100% !important; border-radius: 0 !important } }
.rais-stops { display: grid; grid-template-columns: 20px minmax(0, 1fr) 72px 72px auto; column-gap: 10px; row-gap: 4px; align-items: center }
.rais-stops-row { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; row-gap: 4px; align-items: center }
@media (max-width: 599.98px) {
  .rais-stops { grid-template-columns: 20px minmax(0, 1fr) 64px 64px }
  .rais-stop-actions { grid-column: 2 / -1; justify-self: end }
}`;

// names stay for screen readers and tests; the overlay itself shows only a glyph, spinner or keycaps
const OVERLAY_NAMES: Partial<Record<Status, string>> = { idle: "Click to load walkthrough", loading: "Loading model", ready: "Click to walk" };

// fixed and centred over a backdrop: the same element (and WebGL context) as inline, just lifted out
const modalBox: CSSProperties = {
  position: "fixed", inset: 0, margin: "auto", width: "min(1200px, 94vw)", height: "min(760px, 88vh)",
  zIndex: 1001, outline: "none", boxShadow: "0 24px 80px rgba(0,0,0,0.45)"
};

const chip: CSSProperties = {
  ...sheet, display: "grid", placeItems: "center", padding: 0, borderRadius: 999, cursor: "pointer", font: "inherit", color: theme.ink
};

const previewButton: CSSProperties = {
  position: "absolute", right: 12, bottom: 12, zIndex: 2, font: "inherit", fontSize: 13, fontWeight: 600,
  padding: "7px 16px", borderRadius: 999, border: 0, background: theme.accent, color: "#fff", cursor: "pointer"
};

const GLYPHS = {
  play: "M4.5 2.5v11l9-5.5z",
  pause: "M4 2.5h3v11H4zM9 2.5h3v11H9z",
  previous: "M3 2.5h2v11H3zM14 2.5v11L6 8z",
  next: "M11 2.5h2v11h-2zM2 2.5v11L10 8z"
};

const glyphButton = (off: boolean): CSSProperties => ({
  font: "inherit", background: "transparent", border: 0, padding: 5, lineHeight: 0, color: theme.ink,
  cursor: off ? "default" : "pointer", opacity: off ? 0.3 : 1
});

function GlyphButton({ label, glyph, disabled = false, onClick }: { label: string; glyph: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="rais-hit" aria-label={label} disabled={disabled} onClick={onClick} style={glyphButton(disabled)}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d={glyph} fill="currentColor" /></svg>
    </button>
  );
}


function isSoftwareRendered(): boolean {
  const canvas = document.createElement("canvas");
  // failIfMajorPerformanceCaveat: browser returns null instead of a CPU-emulated context
  const gl = canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true }) as WebGL2RenderingContext | null;
  if (!gl) return true;
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const name = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "";
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return /basic render|swiftshader|llvmpipe|software/i.test(name);
}

const valueCell: CSSProperties = { margin: 0, textAlign: "right", fontVariantNumeric: "tabular-nums" };

function Spinner() {
  return (
    <span
      aria-hidden
      style={{
        display: "inline-block",
        width: 28,
        height: 28,
        border: "3px solid rgba(255,255,255,0.25)",
        borderTopColor: "#fff",
        borderRadius: "50%",
        animation: "rais-spin 0.8s linear infinite"
      }}
    />
  );
}

const swatch = (rgb: number[], title: string) => (
  <span title={title} style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, verticalAlign: "-1px",
    background: `rgb(${rgb.join(",")})`, border: "1px solid rgba(0,0,0,0.25)" }} />
);

// surface: file colour | on-screen colour; with showRgb (click the stats) the numbers too
function lookRows(look: ReturnType<Engine["inspect"]> | null, showRgb: boolean): [string, ReactNode][] {
  if (!look) return [["dir", "…"]];
  const rows: [string, ReactNode][] = [["dir", look.dir.map((v) => v.toFixed(2)).join(" ")]];
  if (!look.hit) return [...rows, ["hit", "sky"]];
  const { fileRgb, screenRgb, material } = look.hit;
  rows.push(["hit", look.hit.point.map((v) => v.toFixed(1)).join(" ")], ["dist", `${look.hit.distance} m`],
    ["surface", <span key="s" title={material} style={{ display: "inline-flex", gap: 3 }}>{swatch(fileRgb, `file ${fileRgb.join(" ")}`)}{swatch(screenRgb, `screen ${screenRgb.join(" ")}`)}</span>]);
  if (showRgb) rows.push(["file", fileRgb.join(" ")], ["screen", screenRgb.join(" ")]);
  if (!look.near?.length) rows.push(["behind", "none ≤5mm"]);
  else for (const n of look.near.slice(0, 2)) rows.push([`+${n.gapMm}mm`, <span key={n.material + n.gapMm} title={n.material}>{swatch(n.fileRgb, n.material)}</span>]);
  return rows;
}
