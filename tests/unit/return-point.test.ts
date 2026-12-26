import { describe, expect, it } from "vitest";
import { onItemPage, readPoint, restoreReturn, savePoint, topAfterReturn, valid } from "../../apps/web/lib/return-point";

const pt = (o: Record<string, unknown> = {}) => ({ list: "works", id: "a", path: "/", scrollY: 1800, top: 140, ...o });
const mem = () => { const m = new Map<string, string>(); return { m, setItem: (k: string, v: string) => void m.set(k, v), getItem: (k: string) => m.get(k) ?? null }; };

describe("return point storage", () => {
  it("round-trips", () => {
    const s = mem(); savePoint(pt(), s);
    expect(readPoint("works", s)).toEqual(pt());
    expect(readPoint("other", s)).toBeNull();
  });
  it.each([["not json", "{"], ["wrong shape", '{"list":"works"}'], ["NaN scroll", JSON.stringify(pt({ scrollY: "x" }))], ["negative scroll", JSON.stringify(pt({ scrollY: -1 }))], ["off-site path", JSON.stringify(pt({ path: "https://evil" }))], ["another list's data", JSON.stringify(pt({ list: "x" }))]])("rejects %s", (_n, raw) => {
    expect(readPoint("works", { getItem: () => raw })).toBeNull();
  });
  it("survives storage that throws", () => {
    const boom = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(() => savePoint(pt(), boom)).not.toThrow();
    expect(readPoint("works", boom)).toBeNull();
  });
  it("validates pendingAt", () => { expect(valid(pt({ pendingAt: "x" }))).toBe(false); expect(valid(pt({ pendingAt: 5 }))).toBe(true); });
});

// a window just big enough for the inline restore script
const fakeWindow = (o: { type?: string; stored?: unknown; path?: string; hash?: string; itemTop?: number }) => {
  const calls: any[] = [];
  const store: Record<string, string> = o.stored ? { "return:works": JSON.stringify(o.stored) } : {};
  const w: any = {
    performance: { getEntriesByType: () => [{ type: o.type ?? "navigate" }] },
    sessionStorage: { get length() { return Object.keys(store).length; }, key: (i: number) => Object.keys(store)[i], getItem: (k: string) => store[k], setItem: (k: string, v: string) => void (store[k] = v) },
    location: { pathname: o.path ?? "/", search: "", hash: o.hash ?? "" },
    document: { readyState: "interactive", addEventListener() {}, createElement: () => ({ setAttribute() {} }), head: { appendChild() {} }, querySelectorAll: () => [{ getAttribute: () => "works:a", getBoundingClientRect: () => ({ top: o.itemTop ?? 140 }) }] },
    scrollTo: (a: any) => calls.push(["to", a.top, a.behavior]), scrollBy: (a: any) => calls.push(["by", a.top, a.behavior]),
    addEventListener: (_: string, f: () => void) => f(),
  };
  return { w, calls, store };
};

describe("restoreReturn", () => {
  const go = (o: Parameters<typeof fakeWindow>[0]) => { const f = fakeWindow(o); restoreReturn(valid, f.w); return f; };
  it("restores an asked-for fresh visit, instantly, then corrects by the item's position, once", () => {
    const { calls, store } = go({ stored: pt({ pendingAt: Date.now() }), itemTop: 150 });
    expect(calls).toEqual([["to", 1800, "instant"], ["by", 10, "instant"]]);
    expect(JSON.parse(store["return:works"]).pendingAt).toBeUndefined();
  });
  it.each([
    ["not asked for", { stored: pt() }], ["back/forward", { type: "back_forward", stored: pt({ pendingAt: Date.now() }) }],
    ["a stale request", { stored: pt({ pendingAt: Date.now() - 60000 }) }], ["another page", { path: "/x", stored: pt({ pendingAt: Date.now() }) }],
    ["an anchor link", { hash: "#top", stored: pt({ pendingAt: Date.now() }) }], ["corrupt data", { stored: pt({ scrollY: "x", pendingAt: Date.now() }) }],
  ])("does nothing: %s", (_n, o) => { expect(go(o as any).calls).toEqual([]); });
});

describe("onItemPage", () => {
  it("is true only on the item's own page, trailing slash aside", () => {
    expect(onItemPage(pt({ to: "/project/a/" }) as any, "/project/a")).toBe(true);
    expect(onItemPage(pt({ to: "/project/a/" }) as any, "/about/")).toBe(false);
    expect(onItemPage(pt() as any, "/project/a/")).toBe(false);
  });
  it("validates topAt and to", () => {
    expect(valid(pt({ topAt: "x" }))).toBe(false); expect(valid(pt({ to: 3 }))).toBe(false);
    expect(valid(pt({ topAt: 5, to: "/p/" }))).toBe(true);
  });
});

describe("topAfterReturn", () => {
  const run = (o: { stored?: unknown; path?: string; hash?: string; ev?: any }) => {
    const store: Record<string, string> = o.stored ? { "return:works": JSON.stringify(o.stored) } : {};
    const calls: any[] = []; const on: Record<string, any> = {};
    const w: any = {
      sessionStorage: { get length() { return Object.keys(store).length; }, key: (i: number) => Object.keys(store)[i], getItem: (k: string) => store[k], removeItem: (k: string) => void delete store[k] },
      document: { readyState: "complete" }, location: { pathname: o.path ?? "/", search: "", hash: o.hash ?? "" }, scrollY: 900,
      addEventListener: (n: string, f: any) => void (on[n] = f), removeEventListener() {}, setTimeout() {},
      requestAnimationFrame: (f: () => void) => f(), scrollTo: (a: any) => calls.push([a.top, a.behavior]),
    };
    topAfterReturn(valid, w);
    on.pagereveal({ type: "pagereveal", ...o.ev });
    return { calls, store, on };
  };
  it("scrolls up once the transition has finished, and spends the point", async () => {
    let end!: () => void;
    const { calls, store } = run({ stored: pt({ topAt: Date.now() }), ev: { viewTransition: { finished: new Promise<void>((r) => (end = r)) } } });
    expect(calls).toEqual([]);
    end(); await Promise.resolve(); await Promise.resolve();
    expect(calls).toEqual([[0, "auto"]]);
    expect(store["return:works"]).toBeUndefined();
  });
  it("without a view transition it starts after two frames", () => {
    expect(run({ stored: pt({ topAt: Date.now() }) }).calls).toEqual([[0, "auto"]]);
  });
  it("acts on a page back from the bfcache, not on an ordinary pageshow", () => {
    const r = run({ stored: pt({ topAt: Date.now() }), ev: { viewTransition: { finished: new Promise(() => {}) } } });
    expect(r.store["return:works"]).toBeUndefined(); // consumed by pagereveal; pageshow then finds nothing
    const f = run({ stored: pt({ topAt: Date.now() }) }); f.calls.length = 0;
    f.on.pageshow({ type: "pageshow", persisted: false }); expect(f.calls).toEqual([]);
  });
  it.each([["not asked for", { stored: pt() }], ["stale", { stored: pt({ topAt: Date.now() - 60000 }) }], ["another page", { path: "/x", stored: pt({ topAt: Date.now() }) }], ["an anchor", { hash: "#top", stored: pt({ topAt: Date.now() }) }], ["corrupt", { stored: pt({ scrollY: "x", topAt: Date.now() }) }]])("does nothing: %s", (_n, o) => {
    const r = run(o as any); expect(r.calls).toEqual([]);
  });
});
