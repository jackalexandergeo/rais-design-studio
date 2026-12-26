import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Viewer } from "@rais/viewer";
import { Nav } from "@/components/Nav";
import { Project } from "@/components/Project";
import { withBase } from "@/lib/base-path";
import { loadProjects } from "@/lib/content";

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
      <article className="min-h-[100dvh] pt-24 pb-6 md:pb-12 px-6 md:px-12 max-w-[1680px] mx-auto flex flex-col portrait:justify-center landscape:grid landscape:grid-cols-[1.6fr_1fr] landscape:content-center landscape:items-center gap-6 landscape:gap-12">
        <Project p={p} variant="page">
          {p.modelUrl && (
            // The image is the resting state; hovering plays the tour in place; a click walks in.
            <Viewer
              src={withBase(p.modelUrl)}
              poster={p.cover && withBase(p.cover)}
              spawn={p.spawn}
              tours={p.tours}
              hoverPreview={p.slug !== "local-revit-sample"}
              debug={p.slug === "local-revit-sample"} // only the private regression fixture (never committed) gets the debug overlay: no hover tour under it
              height="100%"
              style={{ position: "absolute", inset: 0, borderRadius: 0 }}
            />
          )}
        </Project>
      </article>
    </>
  );
}
