"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Viewer } from "@rais/viewer";
import { validateTour, type Tour } from "@rais/viewer/tour";
import { withBase } from "@/lib/base-path";
import { SLUG, validateProject, type Project } from "@/lib/project";

const KEY = "rais-studio:";
type Vec3 = [number, number, number];

const blank = (slug: string): Project => ({ slug, title: "", description: "", tours: [] });

const slugify = (title: string) =>
  title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");

function uniqueSlug(base: string, taken: Set<string>) {
  let s = base;
  for (let n = 2; taken.has(s); n++) s = `${base.slice(0, 59 - String(n).length)}-${n}`;
  return s;
}

// Storage can be full or switched off (private mode): a failed save must not take the editor down.
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  remove: (k: string) => { try { localStorage.removeItem(k); } catch { /* nothing to remove */ } },
  keys: () => { try { return Object.keys(localStorage); } catch { return []; } }
};

const draftSlugs = () => store.keys().filter((k) => k.startsWith(KEY)).map((k) => k.slice(KEY.length));

const text = (x: unknown) => (typeof x === "string" ? x : "");
const isVec3 = (x: unknown): x is Vec3 => Array.isArray(x) && x.length === 3 && x.every(Number.isFinite);

// Drafts may be unfinished (no title or model yet), so they are not run through validateProject. They are
// also untrusted (hand-edited, or written by an older version): keep only fields of the right type.
function readDraft(slug: string): Project | null {
  try {
    const x = JSON.parse(store.get(KEY + slug) ?? "null");
    if (!x || typeof x !== "object") return null;
    const tours: Tour[] = [];
    for (const t of Array.isArray(x.tours) ? x.tours : []) {
      try { tours.push(validateTour(t)); } catch { /* drop a tour this version cannot read */ }
    }
    return {
      slug, title: text(x.title), description: text(x.description), tours,
      ...(text(x.modelUrl) && { modelUrl: x.modelUrl }),
      ...(text(x.location) && { location: x.location }),
      ...(Number.isInteger(x.year) && { year: x.year }),
      ...(text(x.cover) && { cover: x.cover }),
      ...(isVec3(x.spawn) && { spawn: x.spawn }),
      ...(x.credit && typeof x.credit === "object" && text(x.credit.text) && { credit: { text: x.credit.text, ...(text(x.credit.url) && { url: x.credit.url }) } })
    };
  } catch {
    return null;
  }
}

// "House #2.glb" as a URL would cut off at "#": keep only characters that are safe in a path
const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, "-");

// Full page loads between studio screens: each page then gets one viewer in a fresh context
// (the viewer reloads the page when a second engine starts in the same context).
const studioUrl = (slug?: string) => withBase(`/studio/${slug === undefined ? "" : `?project=${slug}`}`);

// The exported file: a validated Project with its keys in spec order.
function toProject(d: Project): Project {
  const p = validateProject({
    slug: d.slug, title: d.title, description: d.description, year: d.year, location: d.location, modelUrl: d.modelUrl,
    cover: d.cover, spawn: d.spawn, credit: d.credit, tours: d.tours
  });
  return { ...p, tours: p.tours.map(validateTour) };
}

export function Studio({ projects }: { projects: Project[] }) {
  const slug = useSearchParams().get("project");
  return slug === null || !SLUG.test(slug) ? <List projects={projects} /> : <Editor initialSlug={slug} projects={projects} />;
}

function List({ projects }: { projects: Project[] }) {
  const [drafts, setDrafts] = useState<{ slug: string; title: string }[]>([]);
  useEffect(() => {
    const committed = new Set(projects.map((p) => p.slug));
    setDrafts(draftSlugs().filter((s) => !committed.has(s)).map((s) => ({ slug: s, title: readDraft(s)?.title || s })));
  }, [projects]);

  const newProject = () =>
    window.location.assign(studioUrl(uniqueSlug("untitled", new Set([...projects.map((p) => p.slug), ...draftSlugs()]))));

  return (
    <main className="studio">
      <h1 className="sr-only">Studio</h1>
      <ul className="index">
        {[...projects, ...drafts].map((p) => (
          <li key={p.slug}>
            <a href={studioUrl(p.slug)}>{p.title}</a>
          </li>
        ))}
      </ul>
      <button type="button" onClick={newProject}>New project</button>
    </main>
  );
}

function Editor({ initialSlug, projects }: { initialSlug: string; projects: Project[] }) {
  const [draft, setDraft] = useState<Project | null>(null);
  const [modelFile, setModelFile] = useState<string | null>(null); // object URL of a local .glb, this session only
  const [error, setError] = useState("");
  const isDirty = useRef(false); // only user edits are saved; opening or discarding writes nothing
  const savedSlug = useRef(initialSlug);
  const committed = (slug: string) => projects.find((p) => p.slug === slug);

  // localStorage is browser-only: read it after mount, not during render
  useEffect(() => setDraft(readDraft(initialSlug) ?? committed(initialSlug) ?? blank(initialSlug)), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!draft || !isDirty.current) return;
    if (savedSlug.current !== draft.slug) {
      // a new project's slug follows its title: move the draft and the URL with it
      store.remove(KEY + savedSlug.current);
      savedSlug.current = draft.slug;
      window.history.replaceState(null, "", `?project=${draft.slug}`);
    }
    if (!store.set(KEY + draft.slug, JSON.stringify(draft))) setError("Draft not saved: browser storage is full or off");
  }, [draft]);

  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: "nearest" }); }, [error]); // it sits below the viewer

  useEffect(() => () => { if (modelFile) URL.revokeObjectURL(modelFile); }, [modelFile]);

  if (!draft) return null;

  const update = (patch: Partial<Project>) => {
    isDirty.current = true;
    setDraft((d) => d && { ...d, ...patch });
  };

  const setTitle = (title: string) => {
    if (committed(draft.slug)) return update({ title }); // a published slug is its URL: never rename it
    const taken = new Set([...projects.map((p) => p.slug), ...draftSlugs()]);
    taken.delete(savedSlug.current);
    update({ title, slug: uniqueSlug(slugify(title) || "untitled", taken) });
  };

  // shortcut: a picked file only sets its future site path (/models/<name>); the file itself is
  // committed to apps/web/public/models/ by hand, next to the exported JSON.
  const chooseModel = (file?: File) => {
    if (!file) return;
    setModelFile(URL.createObjectURL(file));
    update({ modelUrl: `/models/${safeName(file.name)}` });
  };
  const chooseCover = (file?: File) => file && update({ cover: `/models/${safeName(file.name)}` });

  const setSpawn = () => {
    const engine = (window as { __viewer?: { ready: boolean; getPose(): { pos: Vec3 } } }).__viewer;
    const pose = engine?.ready ? engine.getPose() : null; // before the model is in, the camera sits at the origin
    if (pose) update({ spawn: pose.pos.map((v) => Math.round(v * 100) / 100) as Vec3 });
  };

  const exportProject = () => {
    try {
      const p = toProject(draft);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2) + "\n"], { type: "application/json" }));
      a.download = `${p.slug}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href));
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const importProject = async (file?: File) => {
    if (!file) return;
    try {
      const p = toProject(validateProject(JSON.parse(await file.text())));
      savedSlug.current = p.slug; // an import replaces this draft; it does not move the old one
      window.history.replaceState(null, "", `?project=${p.slug}`);
      isDirty.current = true;
      setModelFile(null);
      setDraft(p);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const discard = () => {
    store.remove(KEY + draft.slug);
    isDirty.current = false;
    setModelFile(null);
    setError("");
    setDraft(committed(draft.slug) ?? blank(draft.slug));
  };

  const src = modelFile ?? (draft.modelUrl && withBase(draft.modelUrl));

  return (
    <main className="studio">
      <a href={studioUrl()}>Studio</a>
      <input className="title" aria-label="Title" value={draft.title} onChange={(e) => setTitle(e.target.value)} />
      <textarea aria-label="Description" rows={3} value={draft.description} onChange={(e) => update({ description: e.target.value })} />
      {src && (
        <Viewer
          src={src}
          spawn={draft.spawn}
          editable
          tours={draft.tours}
          onToursChange={(tours) => update({ tours })}
          height="min(70vh, 720px)"
        />
      )}
      <div className="fields">
        <label className="button">
          Model
          <input type="file" accept=".glb,model/gltf-binary" className="sr-only" onChange={(e) => chooseModel(e.target.files?.[0])} />
        </label>
        <span>{draft.modelUrl}</span>
        <label className="button">
          Cover
          <input type="file" accept="image/*" className="sr-only" onChange={(e) => chooseCover(e.target.files?.[0])} />
        </label>
        <span>{draft.cover}</span>
        <button type="button" onClick={setSpawn}>Set spawn</button>
        <span>{draft.spawn?.join(", ")}</span>
      </div>
      <div className="actions">
        <button type="button" onClick={exportProject}>Export</button>
        <label className="button">
          Import
          <input
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={(e) => {
              importProject(e.target.files?.[0]);
              e.target.value = ""; // the same file can be imported again
            }}
          />
        </label>
        <button type="button" onClick={discard}>Discard draft</button>
      </div>
      {error && <p ref={errorRef} role="alert" className="error">{error}</p>}
    </main>
  );
}
