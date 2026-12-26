import { validateTour, type Tour } from "@rais/viewer/tour"; // not the barrel: that pulls the client Viewer into every page

// docs/tours-spec.md §3
export type Project = {
  slug: string;
  title: string;
  description: string;
  year?: number; // orders the home page, newest first
  location?: string;
  type?: string; // kind of building, e.g. "Residence"
  modelUrl?: string; // site-relative .glb; withBase() at render. None yet → the page shows the image only
  cover?: string; // site-relative image; none → the drawing in lib/renderMap.ts
  spawn?: [number, number, number];
  replaces?: string; // local-only: under `next dev` this project takes that slug's place on the home page
  credit?: { text: string; url?: string }; // licence attribution, shown quietly in the project page footer
  tours: Tour[]; // tours[0] plays first; [] → the viewer's automatic tour
};

export const SLUG = /^[a-z0-9-]{1,60}$/;

function fail(message: string): never {
  throw new Error(`project: ${message}`);
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
// "/x" only: "//host" and "/\\host" both resolve to another site
const isSitePath = (x: unknown) => typeof x === "string" && /^\/(?![/\\])[^\\]*$/.test(x);

// Throws Error(message) on anything invalid, like validateTour.
export function validateProject(x: unknown): Project {
  if (!isRecord(x)) fail("not an object");
  if (typeof x.slug !== "string" || !SLUG.test(x.slug)) fail("slug must match /^[a-z0-9-]{1,60}$/");
  if (typeof x.title !== "string" || !x.title.trim()) fail("title is required");
  if (typeof x.description !== "string") fail("description must be text");
  if (x.year !== undefined && !Number.isInteger(x.year)) fail("year must be a whole number");
  if (x.location !== undefined && typeof x.location !== "string") fail("location must be text");
  if (x.type !== undefined && typeof x.type !== "string") fail("type must be text");
  if (x.modelUrl !== undefined && !isSitePath(x.modelUrl)) fail("modelUrl must be a site path starting with /");
  if (x.cover !== undefined && !isSitePath(x.cover)) fail("cover must be a site path starting with /");
  if (x.spawn !== undefined && !(Array.isArray(x.spawn) && x.spawn.length === 3 && x.spawn.every(Number.isFinite)))
    fail("spawn must be three numbers");
  if (x.replaces !== undefined && !(typeof x.replaces === "string" && SLUG.test(x.replaces))) fail("replaces must be a slug");
  if (x.credit !== undefined && !(isRecord(x.credit) && typeof x.credit.text === "string" && x.credit.text.trim() &&
      (x.credit.url === undefined || (typeof x.credit.url === "string" && /^https:\/\//.test(x.credit.url)))))
    fail("credit must be { text, url? } with an https url");
  if (!Array.isArray(x.tours)) fail("tours must be a list");
  x.tours = x.tours.map((t: unknown, i: number) => {
    try { return validateTour(t); } catch (e) { return fail(`tours[${i}]: ${(e as Error).message}`); }
  });
  const ids = (x.tours as Tour[]).map((t) => t.id);
  if (new Set(ids).size !== ids.length) fail("tour ids must be unique");
  return x as Project;
}
