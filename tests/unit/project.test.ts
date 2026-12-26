import { describe, expect, it } from "vitest";
import { validateProject } from "../../apps/web/lib/project";
import seed from "../../apps/web/content/projects/sample-house.json";

const stop = { pos: [0, 1.7, 0], yaw: 0, pitch: 0, holdMs: 1000, travelMs: 1000 };
const tour = (id: string) => ({ version: 1, id, title: "T", stops: [stop] });
const ok = () => ({ slug: "a-house", title: "A house", description: "", modelUrl: "/models/a.glb", tours: [] as unknown[] });
const bad = (patch: Record<string, unknown>) => () => validateProject({ ...ok(), ...patch });

describe("validateProject", () => {
  it("accepts the seed project and a minimal one", () => {
    expect(validateProject(structuredClone(seed)).slug).toBe("sample-house");
    expect(validateProject(ok()).tours).toEqual([]);
    const { modelUrl: _, ...drawn } = ok(); // a project can exist before it has a model
    expect(validateProject({ ...drawn, location: "Jaén, ES" }).modelUrl).toBeUndefined();
  });
  it("accepts optional fields", () => {
    const p = validateProject({ ...ok(), year: 2026, cover: "/models/a.jpg", spawn: [1, 2, 3], credit: { text: "c", url: "https://example.com" }, tours: [tour("one")] });
    expect(p.tours[0].id).toBe("one");
  });
  it.each([
    ["non-object", () => validateProject([1, 2, 3])],
    ["null", () => validateProject(null)],
    ["bad slug", bad({ slug: "../x" })],
    ["uppercase slug", bad({ slug: "House" })],
    ["empty title", bad({ title: "  " })],
    ["description not text", bad({ description: 1 })],
    ["year not whole", bad({ year: 2026.5 })],
    ["location not text", bad({ location: 3 })],
    ["type not text", bad({ type: 3 })],
    ["modelUrl javascript:", bad({ modelUrl: "javascript:alert(1)" })],
    ["modelUrl absolute", bad({ modelUrl: "https://evil.example/m.glb" })],
    ["modelUrl protocol-relative", bad({ modelUrl: "//evil.example/m.glb" })],
    ["modelUrl backslash host", bad({ modelUrl: "/\\evil.example/m.glb" })],
    ["cover off-site", bad({ cover: "//evil.example/c.jpg" })],
    ["spawn too short", bad({ spawn: [1, 2] })],
    ["spawn NaN", bad({ spawn: [1, NaN, 3] })],
    ["replaces not a slug", bad({ replaces: "../x" })],
    ["credit javascript: url", bad({ credit: { text: "c", url: "javascript:alert(1)" } })],
    ["credit http url", bad({ credit: { text: "c", url: "http://example.com" } })],
    ["credit without text", bad({ credit: { url: "https://example.com" } })],
    ["tours not a list", bad({ tours: {} })],
    ["invalid tour", bad({ tours: [{ version: 1, id: "x", title: "T", stops: [] }] })],
    ["duplicate tour ids", bad({ tours: [tour("same"), tour("same")] })]
  ])("rejects %s", (_name, run) => {
    expect(run).toThrow(/^project: /);
  });
});
