"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { onItemPage, readPoint, savePoint } from "@/lib/return-point";

const here = () => location.pathname + location.search;

// A link out of a list to one of its items: on a plain click it records where the visitor stood in the list.
export function LeaveLink({ list, id, href, className, children }: { list: string; id: string; href: string; className?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className={className}
      data-return={`${list}:${id}`}
      onClick={(e) => savePoint({ list, id, to: new URL(href, location.href).pathname, path: here(), scrollY: scrollY, top: e.currentTarget.getBoundingClientRect().top })}
    >
      {children}
    </a>
  );
}

// A header link; with a `list` it is the way back to that list: to the spot the visitor left, or to `href` when there is no return point (or they are on the list's page).
// With then="top" (the logo) that holds only on the item's own page, and the page then scrolls up to the top once the return has landed.
export function ReturnLink({ list, then, href, className, current, label, children }: { list?: string; then?: "top"; href: string; className?: string; current?: boolean; label?: string; children: ReactNode }) {
  const back = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const p = list ? readPoint(list) : null;
    if (!p || p.path === here() || (then && !onItemPage(p, location.pathname))) return;
    e.preventDefault();
    let from = "";
    try { const r = new URL(document.referrer); if (r.origin === location.origin) from = r.pathname + r.search; } catch {}
    // Arrived from that page: history.back() is the browser's own Back, so history stays tidy. Otherwise a fresh visit, restored before first paint.
    const up = then ? { topAt: Date.now() } : {};
    if (from === p.path) { savePoint({ ...p, ...up }); return history.back(); }
    savePoint({ ...p, ...up, pendingAt: Date.now() });
    location.assign(p.path);
  };
  return <Link href={href} className={className} aria-current={current ? "page" : undefined} aria-label={label} onClick={back}>{children}</Link>;
}
