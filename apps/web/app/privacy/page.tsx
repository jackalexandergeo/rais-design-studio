import { Nav } from "@/components/Nav";

// Placeholder only: the studio must supply the real privacy notice (and Spain's "aviso legal").
export default function PrivacyPage() {
  return (
    <>
      <Nav />
      <section className="px-6 md:px-12 pt-40 md:pt-52 pb-24">
        <div className="max-w-[1680px] mx-auto">
          <div className="max-w-2xl">
          <h1 className="font-display font-medium text-[clamp(2rem,3.5vw,3rem)] leading-[1.1] tracking-tight m-0 mb-6">
            Privacy
          </h1>
          <p className="font-display text-base md:text-lg leading-[1.7] text-ink-70 m-0">
            [privacy policy and legal notice — to be written by the studio]
          </p>
          </div>
        </div>
      </section>
    </>
  );
}
