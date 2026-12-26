import type { ReactNode } from "react";
import { withBase } from "@/lib/base-path";
import type { Project as P } from "@/lib/project";
import { RENDER_BY_SLUG } from "@/lib/renderMap";
import { LeaveLink } from "./ReturnPoint";

// One project, whole: image box, title, facts, credit, and (on the list) the link that records where to return to.
// variant "home": a row of the works list. "page": the project page, where `children` (the Viewer) replaces the drawing.
// The Viewer is passed in, so the home page never loads three.js.
type Variant = "home" | "page";

// the image, name and facts carry the same transition names on both pages: the browser glides each from one to the other
function Image({ p, variant, children }: { p: P; variant: Variant; children?: ReactNode }) {
  const home = variant === "home";
  const drawing = p.cover ? <img src={withBase(p.cover)} alt="" className="w-full h-full object-cover" /> : RENDER_BY_SLUG[p.slug];
  return home ? (
    <div className="relative w-full aspect-[16/9] bg-[#1f1812] overflow-hidden" style={{ viewTransitionName: `p-${p.slug}` }}>
      <div className="absolute inset-0 transition-transform duration-[900ms] ease-out group-hover:scale-[1.03] [&_svg]:w-full [&_svg]:h-full">{drawing}</div>
    </div>
  ) : (
    // above the header (z-60): the transition name makes this box a stacking context, and the Preview dialog lives inside it
    <div className="min-h-[120px] landscape:aspect-[16/9] portrait:flex-1 portrait:max-h-[calc((100vw-3rem)*0.5625)] md:portrait:max-h-[calc((100vw-6rem)*0.5625)] bg-[#1f1812] overflow-hidden relative z-[61]" style={{ viewTransitionName: `p-${p.slug}` }}>
      {children ?? <div className="absolute inset-0 [&_svg]:w-full [&_svg]:h-full">{drawing}</div>}
    </div>
  );
}

function Title({ p, variant }: { p: P; variant: Variant }) {
  return variant === "home" ? (
    <h2 className="w-fit md:ml-auto font-display font-medium text-2xl md:text-3xl leading-tight tracking-tight m-0 transition-colors group-hover:text-accent" style={{ viewTransitionName: `t-${p.slug}` }}>{p.title}</h2>
  ) : (
    <h1 className="w-fit mx-auto font-display font-medium text-[clamp(2rem,3.5vw,3.5rem)] leading-[1.05] tracking-tight m-0" style={{ viewTransitionName: `t-${p.slug}` }}>{p.title}</h1>
  );
}

function Facts({ p, variant }: { p: P; variant: Variant }) {
  const cls = variant === "home" ? "w-fit md:ml-auto list-none p-0 m-0 mt-3 font-body text-base leading-[1.6] text-ink-70" : "w-fit mx-auto list-none p-0 m-0 mt-6 font-body text-base md:text-lg leading-[1.6] text-ink-70";
  return <ul data-facts className={cls} style={{ viewTransitionName: `f-${p.slug}` }}>{[p.year, p.location, p.type].filter(Boolean).map((f) => <li key={f}>{f}</li>)}</ul>;
}

function Credit({ p }: { p: P }) {
  if (!p.credit) return null;
  return (
    <p className="font-body text-sm text-muted m-0 mt-6">
      {p.credit.url ? <a href={p.credit.url} className="underline underline-offset-4 hover:text-ink">{p.credit.text}</a> : p.credit.text}
    </p>
  );
}

export function Project({ p, variant, children }: { p: P; variant: Variant; children?: ReactNode }) {
  if (variant === "home") {
    return (
      // a full page load: the project page starts its viewer in a fresh context
      <LeaveLink list="works" id={p.slug} href={withBase(`/project/${p.slug}/`)} className="group grid grid-cols-1 md:grid-cols-[1.6fr_1fr] gap-5 md:gap-12 items-center">
        <Image p={p} variant={variant} />
        {/* flush with the page's right edge, like the sections in the header */}
        <div className="md:text-right"><Title p={p} variant={variant} /><Facts p={p} variant={variant} /></div>
      </LeaveLink>
    );
  }
  return (
    <>
      <Image p={p} variant={variant}>{children}</Image>
      {/* Only the facts: what it is called, when, where, what kind of building. Centred in the space beside the image.
          TODO (with Farhan): real year, place and type for each project. */}
      <div className="text-center landscape:justify-self-center"><Title p={p} variant={variant} /><Facts p={p} variant={variant} /><Credit p={p} /></div>
    </>
  );
}
