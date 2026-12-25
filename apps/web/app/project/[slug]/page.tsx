import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Viewer } from "@rais/viewer";
import { Nav } from "@/components/Nav";
import { withBase } from "@/lib/base-path";
import { loadProjects } from "@/lib/content";
import { RENDER_BY_SLUG } from "@/lib/renderMap";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false; // static export: only the projects in content/ exist

export function generateStaticParams() {
  return loadProjects().map((p) => ({ slug: p.slug }));
}

const find = async ({ params }: Props) => {
  const { slug } = await params;
  return loadProjects().find((p) => p.slug === slug) ?? notFound();
};

export async function generateMetadata(props: Props): Promise<Metadata> {
  const p = await find(props);
  return { title: `${p.title} — Rais Design Studio`, description: p.description };
}

export default async function ProjectPage(props: Props) {
  const p = await find(props);

  return (
    <>
      <Nav current="works" />

      {/* One screen, no scroll. Landscape: image | text. Portrait: stacked and centred,
          image never taller than 16:9 so it shrinks first on short phones. */}
      <article className="min-h-[100dvh] pt-24 pb-6 md:pb-12 px-6 md:px-12 max-w-[1680px] mx-auto flex flex-col portrait:justify-center landscape:grid landscape:grid-cols-[1.6fr_1fr] landscape:content-center landscape:items-end gap-6 landscape:gap-12">
        <div className="min-h-[120px] landscape:aspect-[16/9] portrait:flex-1 portrait:max-h-[calc((100vw-3rem)*0.5625)] md:portrait:max-h-[calc((100vw-6rem)*0.5625)] bg-[#1f1812] overflow-hidden relative" style={{ viewTransitionName: `p-${p.slug}` }}>
          {p.modelUrl ? (
            // The image is the resting state; hovering plays the tour in place; a click walks in.
            <Viewer
              src={withBase(p.modelUrl)}
              poster={p.cover && withBase(p.cover)}
              spawn={p.spawn}
              tours={p.tours}
              hoverPreview={!p.slug.startsWith("local-")}
              debug={p.slug.startsWith("local-")} // local-only projects (never committed) run the renderer regression suite: no hover tour under it
              height="100%"
              style={{ position: "absolute", inset: 0, borderRadius: 0 }}
            />
          ) : (
            <div className="absolute inset-0 [&_svg]:w-full [&_svg]:h-full">
              {p.cover ? <img src={withBase(p.cover)} alt="" className="w-full h-full object-cover" /> : RENDER_BY_SLUG[p.slug]}
            </div>
          )}
        </div>

        <div className="max-w-xl">
          <h1 className="font-display font-medium text-[clamp(2rem,3.5vw,3.5rem)] leading-[1.05] tracking-tight m-0">
            {p.title}
          </h1>
          <p className="font-body text-base md:text-lg leading-[1.6] text-ink-70 m-0 mt-6">{p.description}</p>
          {p.credit && (
            <p className="font-body text-sm text-muted m-0 mt-6">
              {p.credit.url ? <a href={p.credit.url} className="underline underline-offset-4 hover:text-ink">{p.credit.text}</a> : p.credit.text}
            </p>
          )}
        </div>
      </article>
    </>
  );
}
