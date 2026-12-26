// A "return point": where a visitor stood in a list when they opened one of its items, kept per tab.
export type ReturnPoint = {
  list: string; id: string; // which list, which item
  path: string; // the page the list is on (pathname + search, base path included)
  scrollY: number; top: number; // the view, and the item's on-screen top as a cross-check
  pendingAt?: number; // set by a return link that navigates afresh: the next load of `path` restores the view
  to?: string; // the item's own page: only there does a "home" link mean "back to the spot, then up"
  topAt?: number; // set with it: once the return has landed, the arriving page scrolls up to the top
};

const PREFIX = "return:";
export const PENDING_MS = 5000;

export const valid = (p: any): p is ReturnPoint =>
  !!p && typeof p.list === "string" && typeof p.id === "string" && typeof p.path === "string" && p.path[0] === "/" &&
  Number.isFinite(p.scrollY) && p.scrollY >= 0 && Number.isFinite(p.top) && (p.pendingAt === undefined || Number.isFinite(p.pendingAt)) &&
  (p.topAt === undefined || Number.isFinite(p.topAt)) && (p.to === undefined || typeof p.to === "string");

// Is the visitor on the page the point's item lives on? (trailing slashes ignored)
export const onItemPage = (p: ReturnPoint, pathname: string) => !!p.to && p.to.replace(/\/+$/, "") === pathname.replace(/\/+$/, "");

export function savePoint(p: ReturnPoint, store?: Pick<Storage, "setItem">) {
  try { (store ?? sessionStorage).setItem(PREFIX + p.list, JSON.stringify(p)); } catch { /* storage unavailable: no return point, plain links */ }
}

export function readPoint(list: string, store?: Pick<Storage, "getItem">): ReturnPoint | null {
  try {
    const p = JSON.parse((store ?? sessionStorage).getItem(PREFIX + list) ?? "null");
    return valid(p) && p.list === list ? p : null;
  } catch { return null; }
}

// Runs as an inline script (it is stringified: keep it self-contained, `valid` and the window come in as arguments).
// A fresh load of the list's page, asked for by a return link, puts the view back before the first frame, so the
// view transition snapshots the right positions. Back/forward/reload are the browser's own scroll restoration: untouched.
export function restoreReturn(isValid: (p: any) => boolean, w: any) {
  let done = false;
  const pending = () => {
    const nav = w.performance.getEntriesByType("navigation")[0];
    if (nav && nav.type !== "navigate") return null;
    const s = w.sessionStorage;
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (!k || k.indexOf("return:") !== 0) continue;
      const p = JSON.parse(s.getItem(k));
      if (isValid(p) && p.pendingAt && Date.now() - p.pendingAt <= 5000 && p.path === w.location.pathname + w.location.search && !w.location.hash) return { k, p };
    }
    return null;
  };
  const go = () => {
    if (done) return;
    try {
      const found = pending();
      if (!found) { done = true; return; }
      const { k, p } = found;
      const el = Array.prototype.find.call(w.document.querySelectorAll("[data-return]"), (e: any) => e.getAttribute("data-return") === p.list + ":" + p.id);
      if (!el && w.document.readyState === "loading") return; // the list is not parsed yet: try again at DOMContentLoaded
      done = true;
      delete p.pendingAt;
      w.sessionStorage.setItem(k, JSON.stringify(p));
      w.scrollTo({ top: p.scrollY, behavior: "instant" }); // instant: the page's CSS says smooth
      if (el) w.scrollBy({ top: el.getBoundingClientRect().top - p.top, behavior: "instant" });
    } catch { done = true; }
  };
  try {
    const found = pending();
    if (found) { // no first frame until the list (the element with the list's name as id) is parsed, or the scroll has nothing to land on
      const l = w.document.createElement("link");
      l.rel = "expect"; l.href = "#" + found.p.list; l.setAttribute("blocking", "render");
      w.document.head.appendChild(l);
    }
  } catch { /* a browser without it: the restore waits for DOMContentLoaded instead */ }
  w.addEventListener("pagereveal", go);
  w.document.addEventListener("DOMContentLoaded", go);
}

// Inline script too (self-contained). After a return that asked for it (`topAt`), once the page has landed
// (the view transition finished, or two frames when there is none) it scrolls up to the top, as an animation.
export function topAfterReturn(isValid: (p: any) => boolean, w: any) {
  const take = () => {
    const s = w.sessionStorage;
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (!k || k.indexOf("return:") !== 0) continue;
      const p = JSON.parse(s.getItem(k));
      if (!isValid(p) || !p.topAt) continue;
      if (Date.now() - p.topAt > 5000 || p.path !== w.location.pathname + w.location.search || w.location.hash) continue;
      s.removeItem(k); // consumed: the point and the intent are both spent, so a later Works click is a plain one
      return true;
    }
    return false;
  };
  const up = () => {
    const stop = () => { off(); w.scrollTo({ top: w.scrollY, behavior: "instant" }); }; // never fight the visitor
    const ev = ["wheel", "touchstart", "keydown", "pointerdown"];
    const off = () => { ev.forEach((e) => w.removeEventListener(e, stop)); w.removeEventListener("scrollend", off); };
    ev.forEach((e) => w.addEventListener(e, stop, { passive: true }));
    w.addEventListener("scrollend", off);
    w.setTimeout(off, 4000);
    // the page's CSS makes this smooth, or instant under reduced motion
    w.scrollTo({ top: 0, behavior: "auto" });
  };
  const reveal = (e: any) => {
    if (e.type === "pageshow" && !e.persisted) return; // pageshow only matters for a page back from the bfcache
    try { if (!take()) return; } catch { return; }
    const vt = e.viewTransition;
    const settle = () => { // the browser's own scroll restoration can still run until load: going up earlier would be undone
      const go = () => w.requestAnimationFrame(() => w.requestAnimationFrame(up));
      if (w.document.readyState === "complete") go(); else w.addEventListener("load", go, { once: true });
    };
    if (vt) vt.finished.then(settle, settle); else settle();
  };
  w.addEventListener("pagereveal", reveal);
  w.addEventListener("pageshow", reveal); // the point is consumed once, so pagereveal and pageshow cannot both act
}
