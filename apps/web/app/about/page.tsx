import { Nav } from "@/components/Nav";

export default function AboutPage() {
  return (
    <>
      <Nav current="about" />

      <section className="px-6 md:px-12 pt-40 md:pt-52 pb-12 md:pb-20">
        <div className="max-w-[1480px] mx-auto">
          <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-muted m-0">
            About
          </p>
        </div>
      </section>

      <section className="px-6 md:px-12 pb-24 md:pb-40">
        <div className="max-w-[1480px] mx-auto grid grid-cols-1 md:grid-cols-[1fr_1.4fr] gap-12 md:gap-20 items-start">
          {/* Photo placeholder — Farhan */}
          <figure className="m-0">
            <div
              className="relative w-full aspect-[4/5] bg-paper-deep overflow-hidden"
              aria-label="Portrait of Farhan Ali Barmare — placeholder"
            >
              <div className="absolute inset-0 flex items-end p-4">
                <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted">
                  [ Portrait ]
                </span>
              </div>
            </div>
            <figcaption className="mt-3 font-mono text-[11px] uppercase tracking-[0.25em] text-muted">
              Farhan Ali Barmare — Founder
            </figcaption>
          </figure>

          {/* Bio */}
          <div className="max-w-2xl">
            <h1 className="font-display font-medium text-[clamp(2rem,3.5vw,3rem)] leading-[1.1] tracking-tight m-0 mb-8">
              Farhan Ali Barmare
            </h1>
            <p className="font-display text-lg md:text-xl leading-[1.6] text-ink m-0 mb-6">
              Farhan studied architecture at the University of Miami… <span className="text-muted">[description]</span>
            </p>
            <p className="font-display text-base md:text-lg leading-[1.7] text-ink-70 m-0">
              [more background about the studio, the practice, and the work]
            </p>
          </div>
        </div>
      </section>

      <footer className="px-6 md:px-12 py-14 mt-16 border-t border-ink-20">
        <div className="max-w-[1480px] mx-auto flex justify-between font-mono text-[11px] uppercase tracking-[0.25em] text-muted">
          <span>Rais Design Studio · MMXXVI</span>
          <span>@rais.designstudio</span>
        </div>
      </footer>
    </>
  );
}
