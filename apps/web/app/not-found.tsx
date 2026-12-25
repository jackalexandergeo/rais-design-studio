import { Nav } from "@/components/Nav";

export default function NotFound() {
  return (
    <>
      <Nav />
      <section className="px-6 md:px-12 min-h-[100dvh] flex items-center">
        <h1 className="font-display font-medium text-[clamp(2.5rem,6vw,6rem)] leading-[1.03] tracking-tight m-0">404</h1>
      </section>
    </>
  );
}
