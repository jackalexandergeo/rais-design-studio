"use client";

import { ReturnLink } from "./ReturnPoint";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Emblem } from "./Emblem";

// The header is the menu: on hover it inverts and shows the sections. Never an overlay.
// Works → the project rows on the home page, which already show each image.
const LINKS = [
  { href: "/#works", label: "Works", key: "works" },
  { href: "/#contact", label: "Contact", key: "contact" },
  { href: "/#about", label: "About", key: "about" },
] as const;

type Key = (typeof LINKS)[number]["key"];

// The colour switch: ink spreads out from where the pointer came in, uncovering the sections. Leaving fades it away.
function Ink({ on, origin, sheer }: { on: boolean; origin: { x: number; y: number }; sheer: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!on) return; // the last frame stays while the canvas fades out
    const c = ref.current!, g = c.getContext("2d")!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth, h = c.clientHeight;
    c.width = w * dpr; c.height = h * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = getComputedStyle(c).color;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { g.fillRect(0, 0, w, h); return; }
    const reach = Math.hypot(Math.max(origin.x, w - origin.x), h) * 1.45; // past the farthest corner, uneven edge included
    const start = performance.now();
    // Ink soaking into paper. Three things make it read as ink rather than a shape:
    // the edge is uneven at every scale (broad lobes down to hair-fine feathering along the fibres), different each time;
    // a thin grey wash of carrier runs ahead of the dense pigment, as it does in a real blot;
    // and the drop lands with a few flecks of spatter that the blot then swallows.
    const ink = g.fillStyle as string;
    const harmonics = [2, 3, 5, 9, 17, 31, 57, 97, 151, 233];
    const layer = (lead: number, alpha: number, blur: number, rough: number) => ({
      lead, alpha, blur,
      lobes: harmonics.map((n) => ({ n, amp: (rough * (0.6 + Math.random() * 0.8)) / n ** 0.75, phase: Math.random() * 7, pulse: 0.0012 + Math.random() * 0.0022 })),
    });
    const layers = [layer(1, 0.1, 18, 0.16), layer(0.985, 0.35, 10, 0.12), layer(0.97, 1, 3, 0.1)]; // wash, damp edge, pigment (lead = Rf)
    const flecks = Array.from({ length: 7 }, () => {
      const a = Math.random() * Math.PI * 2, d = 18 + Math.random() * 80;
      return { x: origin.x + d * Math.cos(a), y: origin.y + d * Math.sin(a) * 0.6, r: 1 + Math.random() * 4, at: 20 + Math.random() * 60 };
    });
    g.shadowColor = ink;
    let raf = 0;
    const draw = (now: number) => {
      const t = Math.max(0, now - start), k = Math.min(1, t / 1600); // a frame's timestamp can predate start
      // The physics the motion follows:
      //  Washburn's law: liquid wicking into paper advances as r = sqrt(D t), so it bursts out and keeps slowing.
      //  Chromatography: pigment travels a fixed fraction Rf of the way the carrier does, so the wash leads by (1 - Rf) r.
      //  Kinetic roughening: the front's unevenness grows as t^(1/3), slower than r, so the blot looks smoother as it grows.
      //  Diffusion: the edge's softness grows as sqrt(t).
      const r = reach * Math.sqrt(k);
      const rough = Math.min(2, k ** (-1 / 6)); // (t^1/3 roughness) / (t^1/2 radius)
      const soft = 0.4 + 0.6 * Math.sqrt(k);
      g.clearRect(0, 0, w, h);
      for (const L of layers) {
        const R = r * L.lead;
        g.globalAlpha = L.alpha; g.shadowBlur = L.blur * soft;
        g.beginPath();
        const steps = Math.min(1400, Math.max(160, Math.round(R * 2.4))); // under 3px apart, so the feathering stays fine
        for (let i = 0; i <= steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          let n = 0;
          // each finger swells and rests at its own pace, so the edge creeps forward unevenly
          for (const v of L.lobes) n += v.amp * (0.6 + 0.4 * Math.sin(t * v.pulse + v.phase * 3)) * Math.sin(a * v.n + v.phase);
          const rr = Math.max(0, R * (1 + n * rough));
          g.lineTo(origin.x + rr * Math.cos(a), origin.y + rr * Math.sin(a));
        }
        g.closePath(); g.fill();
      }
      g.globalAlpha = 1; g.shadowBlur = 2;
      for (const f of flecks) if (t > f.at) { g.beginPath(); g.arc(f.x, f.y, f.r * Math.min(1, (t - f.at) / 120), 0, Math.PI * 2); g.fill(); }
      if (k < 1) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the origin is read once, when the ink starts
  }, [on]);
  return <canvas ref={ref} aria-hidden data-ink className={`pointer-events-none absolute inset-0 h-full w-full text-ink transition-opacity ${on ? `${sheer ? "opacity-90" : "opacity-100"} duration-0` : "opacity-0 duration-500"}`} />;
}

export function Nav({ current }: { current?: Key }) {
  // The header is the menu. At rest it is quiet: the mark and the name. Pointing at it (or tabbing into it)
  // inverts the whole bar to ink, turns the mark and the name paper-coloured, and fades the sections in.
  // Scrolling down fades everything but the mark. Nothing ever covers the page.
  // Touch screens cannot hover: there the sections simply show in the bar, leave on scroll down and return on
  // scroll up.
  const [scrolled, setScrolled] = useState(false);
  const [goingDown, setGoingDown] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);

  // Layout effect: React takes over from the pre-paint html[data-scrolled] (see layout.tsx) in the same frame, so nothing fades.
  useLayoutEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 40);
      if (Math.abs(y - last) > 4) setGoingDown(y > last); // ignore sub-pixel jitter
      last = y;
    };
    onScroll();
    delete document.documentElement.dataset.scrolled;
    // Hydration can finish before the first frame (a return holds it back): pagereveal then sets html[data-scrolled] again, and may
    // scroll (ReturnRestore) first. Take over once more there, state committed before the attribute goes, or the pre-paint look sticks.
    const onReveal = () => { flushSync(onScroll); delete document.documentElement.dataset.scrolled; };
    window.addEventListener("pagereveal", onReveal);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("pagereveal", onReveal); };
  }, []);

  // Choosing a section must not close the bar while the pointer is still on it. A new page mounts a new header
  // and gets no "pointer entered" event for a pointer that is already there, so ask the browser directly.
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    let seen = false;
    const check = () => {
      const on = !!bar.current?.matches(":hover") && window.matchMedia("(hover: hover)").matches;
      if (on && !seen) { const r = bar.current!.getBoundingClientRect(); from(r.left + r.width / 2, r.top); } // no entry point known: from the middle
      seen ||= on;
      setHover(on);
    };
    check();
    const t = window.setTimeout(check, 300); // the browser may settle hover just after load
    return () => window.clearTimeout(t);
  }, []);

  // A thin line under the sections that glides to whichever one the pointer (or keyboard focus) is on.
  const [mark, setMark] = useState<{ x: number; w: number; on: boolean }>({ x: 0, w: 0, on: false });
  const follow = (el: HTMLElement) => setMark({ x: el.offsetLeft, w: el.offsetWidth, on: true });

  // where the ink starts from (and returns to), in the header's own coordinates
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const from = (clientX: number, clientY: number) => {
    const r = bar.current!.getBoundingClientRect();
    setOrigin({ x: clientX - r.left, y: Math.min(Math.max(clientY - r.top, 0), r.height) });
  };

  const active = hover || focus; // inverted, sections showing
  const away = scrolled && goingDown; // touch: the sections have left with the scroll
  const ease = "ease-[cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none";

  return (
    <header
      ref={bar}
      data-scrolled={scrolled || undefined}
      data-active={active || undefined}
      // a real pointer only: on touch screens a tap would stick as "hover"
      onPointerEnter={(e) => { if (e.pointerType === "mouse") { from(e.clientX, e.clientY); setHover(true); } }}
      onPointerLeave={() => setHover(false)}
      onFocus={(e) => {
        if (!e.target.matches(":focus-visible")) return; // keyboard only: a click must not pin it open
        const r = e.target.getBoundingClientRect();
        if (!active) from(r.left + r.width / 2, r.top + r.height / 2);
        setFocus(true);
      }}
      onBlur={() => setFocus(false)}
      onKeyDown={(e) => e.key === "Escape" && (document.activeElement as HTMLElement | null)?.blur()}
      // once scrolled the bar lets a little of the page through, so it sits on the work instead of cutting it off
      className={`fixed top-0 left-0 right-0 z-[60] px-6 md:px-12 transition-colors duration-500 ${scrolled ? "bg-paper/80 backdrop-blur-sm" : "bg-paper"}`}
    >
      <Ink on={active} origin={origin} sheer={scrolled} />
      <div className="relative max-w-[1680px] mx-auto pt-5 pb-4 flex items-center justify-between">
        {/* white blended by difference: dark on paper, light on ink, so the mark and name flip exactly where the front passes */}
        <ReturnLink list="works" then="top" href="/#top" className="flex items-center shrink-0 text-white mix-blend-difference" label="Rais Design Studio — top">
          {/* placeholder mark until the real SVG arrives (swap in components/Emblem.tsx); it takes the bar's text colour */}
          <Emblem size={56} variant="mark" />
          {/* TODO (with Farhan): "Rais Design Studio" or the shorter "Rais Design"; the real logo SVG. */}
          {/* shortcut: no room beside the sections on phones, so the name shows from 640px up */}
          <span data-studio-name className={`hidden sm:inline ml-3 font-display font-medium text-[15px] md:text-base transition-opacity duration-500 ${scrolled && !active ? "opacity-0" : ""}`}>
            Rais Design Studio
          </span>
        </ReturnLink>

        {/* At the top the sections show in dark type and flip where the ink passes (white blended by difference,
            like the mark). Scrolled, they fade out; pointing at the bar then brings them back in the paper's own
            colour, so the ink uncovers them. Touch screens: they return on any scroll up. */}
        <nav
          aria-label="Site"
          className={`${scrolled && active ? "text-paper" : "text-white mix-blend-difference"} transition-opacity ${active ? "duration-0" : "duration-500"} ${
            scrolled && !active ? `opacity-0 ${away ? "[@media(hover:none)]:pointer-events-none" : "[@media(hover:none)]:opacity-100"}` : ""
          }`}
        >
          <ul
            className="relative flex gap-5 md:gap-8 list-none m-0 p-0 font-display text-[15px] md:text-base"
            onPointerLeave={() => setMark((m) => ({ ...m, on: false }))}
            onBlur={() => setMark((m) => ({ ...m, on: false }))}
          >
            <span
              aria-hidden
              data-follow
              // the first appearance fades in where it is; after that it slides
              className={`pointer-events-none absolute -bottom-1.5 left-0 h-px bg-current ${ease} ${mark.on ? "opacity-100 transition-[transform,width,opacity] duration-300" : "opacity-0 transition-opacity duration-200"}`}
              style={{ width: mark.w, transform: `translateX(${mark.x}px)` }}
            />
            {LINKS.map((l) => (
              <li
                key={l.key}
                onPointerEnter={(e) => e.pointerType === "mouse" && follow(e.currentTarget)}
                onFocus={(e) => follow(e.currentTarget)}
              >
                {/* only Works returns to the spot in the list a project was opened from; the others are plain links */}
                <ReturnLink
                  list={l.key === "works" ? "works" : undefined}
                  href={l.href}
                  current={current === l.key}
                  className={`transition-opacity hover:opacity-100 focus-visible:opacity-100 ${current === l.key ? "" : "opacity-[0.55]"}`}
                >
                  {l.label}
                </ReturnLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
