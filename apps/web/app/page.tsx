import Link from "next/link";
import { Nav } from "@/components/Nav";
import { withBase } from "@/lib/base-path";
import { loadProjects } from "@/lib/content";
import { RENDER_BY_SLUG } from "@/lib/renderMap";

export default function Home() {
  const PROJECTS = loadProjects().filter((p) => !p.slug.startsWith("local-")); // local test fixtures open by direct link only
  return (
    <>
      <Nav current="works" />

      {/* Opening statement — fills the first viewport, nothing else */}
      {/* TODO (owner, 2026-12-25): put a full-screen backdrop behind this statement that previews the work:
          project images covering the whole screen, or a real-life video of a walkthrough. Needs real
          photos/footage from the studio first; keep the statement readable on top. */}
      <section id="top" className="px-6 md:px-12 min-h-[100dvh] flex items-center">
        <div className="max-w-[1680px] w-full mx-auto">
          <h1 className="font-display font-medium text-[clamp(2.5rem,6vw,6rem)] leading-[1.03] tracking-tight text-ink m-0 max-w-5xl">
            The leader in design
          </h1>
        </div>
      </section>

      {/* Works — one row per project (name beside the drawing), stacked on phones */}
      <section id="works" className="px-6 md:px-12 py-24 md:py-32">
        <div className="max-w-[1680px] mx-auto flex flex-col gap-20 md:gap-32">
          {PROJECTS.map((p) => (
            // a full page load: the project page starts its viewer in a fresh context
            <a
              key={p.slug}
              href={withBase(`/project/${p.slug}/`)}
              className="group grid grid-cols-1 md:grid-cols-[1fr_1.6fr] gap-5 md:gap-12 items-start"
            >
              <div className="order-2 md:order-1">
                <h2 className="font-display font-medium text-2xl md:text-3xl leading-tight tracking-tight m-0 transition-colors group-hover:text-accent">
                  {p.title}
                </h2>
              </div>
              {/* the same name as the project page's image: the browser morphs one into the other */}
              <div className="order-1 md:order-2 relative w-full aspect-[16/9] bg-[#1f1812] overflow-hidden" style={{ viewTransitionName: `p-${p.slug}` }}>
                <div className="absolute inset-0 transition-transform duration-[900ms] ease-out group-hover:scale-[1.03] [&_svg]:w-full [&_svg]:h-full">
                  {p.cover ? <img src={withBase(p.cover)} alt="" className="w-full h-full object-cover" /> : RENDER_BY_SLUG[p.slug]}
                </div>
              </div>
            </a>
          ))}
        </div>
      </section>

      {/* Contact — comes after the projects */}
      {/* TODO (with Farhan): real email and Instagram; whether the studio's city belongs here. */}
      <section id="contact" className="px-6 md:px-12 min-h-[100dvh] flex items-center py-16">
        <div className="max-w-[1480px] w-full mx-auto grid grid-cols-1 md:grid-cols-[1fr_1.4fr] gap-12 md:gap-20 items-start">
          <div className="max-w-md">
            <h2 className="font-display font-medium text-[clamp(2rem,3.5vw,3rem)] leading-[1.1] tracking-tight m-0">
              Contact
            </h2>
          </div>
          {/* no captions: an address and a handle say what they are */}
          <div className="flex flex-col gap-8 font-display text-xl md:text-2xl text-ink max-w-2xl">
            <a href="mailto:hello@raisdesignstudio.com" className="hover:text-accent transition-colors">
              hello@raisdesignstudio.com
            </a>
            <a
              href="https://instagram.com/rais.designstudio"
              target="_blank"
              rel="noreferrer"
              className="hover:text-accent transition-colors"
            >
              @rais.designstudio
            </a>
          </div>
        </div>
      </section>

      {/* About — after Contact */}
      {/* TODO (with Farhan): portrait photo, the two bracketed paragraphs, and whether "Founder" should appear. */}
      <section id="about" className="px-6 md:px-12 min-h-[100dvh] flex items-center py-16 border-t border-ink-20">
        <div className="max-w-[1480px] w-full mx-auto grid grid-cols-1 md:grid-cols-[1fr_1.4fr] gap-12 md:gap-20 items-start">
          <figure className="m-0">
            <div
              className="relative w-full aspect-[4/5] bg-paper-deep overflow-hidden"
              aria-label="Portrait of Farhan Ali Barmare — placeholder"
            >
            </div>
          </figure>
          <div className="max-w-2xl">
            <h2 className="font-display font-medium text-[clamp(2rem,3.5vw,3rem)] leading-[1.1] tracking-tight m-0 mb-8">
              Farhan Ali Barmare
            </h2>
            <p className="font-display text-lg md:text-xl leading-[1.6] text-ink m-0 mb-6">
              Farhan studied architecture at the University of Miami… <span className="text-muted">[description]</span>
            </p>
            <p className="font-display text-base md:text-lg leading-[1.7] text-ink-70 m-0">
              [more background about the studio, the practice, and the work]
            </p>
          </div>
        </div>
      </section>

      {/* Footer — the essentials only (cf. John Pawson: © + Privacy) */}
      <footer className="px-6 md:px-12 py-10">
        <div className="max-w-[1680px] mx-auto flex items-center justify-between gap-6 font-mono text-[11px] uppercase tracking-[0.15em] md:tracking-[0.25em] text-muted">
          <span>© 2026 Rais Design Studio</span>
          <div className="flex items-center gap-6">
            <a
              href="https://instagram.com/rais.designstudio"
              target="_blank"
              rel="noreferrer"
              aria-label="Instagram"
              className="hover:text-ink transition-colors"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.5" cy="6.5" r="0.8" fill="currentColor" stroke="none" />
              </svg>
            </a>
            <Link href="/privacy" className="hover:text-ink transition-colors">Privacy</Link>
          </div>
        </div>
      </footer>
    </>
  );
}
