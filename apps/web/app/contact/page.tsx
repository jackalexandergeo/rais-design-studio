import { Nav } from "@/components/Nav";

export default function ContactPage() {
  return (
    <>
      <Nav current="contact" />

      <section className="px-6 md:px-12 pt-40 md:pt-52 pb-12 md:pb-20">
        <div className="max-w-[1480px] mx-auto">
          <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-muted m-0">
            Contact
          </p>
        </div>
      </section>

      <section className="px-6 md:px-12 pb-24 md:pb-40">
        <div className="max-w-[1480px] mx-auto grid grid-cols-1 md:grid-cols-[1fr_1.4fr] gap-12 md:gap-20 items-start">
          {/* Left column — short invitation */}
          <div className="max-w-md">
            <h1 className="font-display font-medium text-[clamp(2rem,3.5vw,3rem)] leading-[1.1] tracking-tight m-0 mb-6">
              Get in touch.
            </h1>
            <p className="font-display text-base md:text-lg leading-[1.7] text-ink-70 m-0">
              For commissions, visits, or quiet conversations about buildings yet to be made.
            </p>
          </div>

          {/* Right column — contact lines */}
          <dl className="grid grid-cols-[auto_1fr] gap-x-10 gap-y-8 items-baseline m-0 max-w-2xl">
            <dt className="font-mono text-[11px] uppercase tracking-[0.25em] text-muted m-0">
              Email
            </dt>
            <dd className="font-display text-xl md:text-2xl text-ink m-0">
              <a href="mailto:hello@raisdesignstudio.com" className="hover:text-accent transition-colors">
                hello@raisdesignstudio.com
              </a>
            </dd>

            <dt className="font-mono text-[11px] uppercase tracking-[0.25em] text-muted m-0">
              Instagram
            </dt>
            <dd className="font-display text-xl md:text-2xl text-ink m-0">
              <a
                href="https://instagram.com/rais.designstudio"
                target="_blank"
                rel="noreferrer"
                className="hover:text-accent transition-colors"
              >
                @rais.designstudio
              </a>
            </dd>

            <dt className="font-mono text-[11px] uppercase tracking-[0.25em] text-muted m-0">
              Studio
            </dt>
            <dd className="font-display text-xl md:text-2xl text-ink m-0">
              [city, country]
            </dd>
          </dl>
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
