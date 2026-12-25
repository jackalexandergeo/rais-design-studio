"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Emblem } from "./Emblem";

// Plain text links in the header, every screen size: no overlay, no hamburger.
// Works → the project rows on the home page, which already show each image.
const LINKS = [
  { href: "/#works", label: "Works", key: "works" },
  { href: "/#contact", label: "Contact", key: "contact" },
  { href: "/#about", label: "About", key: "about" },
] as const;

type Key = (typeof LINKS)[number]["key"];

export function Nav({ current }: { current?: Key }) {
  // Once scrolled, the links disappear (logo stays); hovering the bar or tabbing in brings them back.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // the links and the studio's name leave together once the page scrolls; the mark alone stays
  const fade = `transition-opacity duration-500 ${scrolled ? "opacity-0 pointer-events-none [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-hover:pointer-events-auto focus-within:opacity-100" : ""}`;

  return (
    <header className="group fixed top-0 left-0 right-0 z-[60] bg-paper px-6 md:px-12" data-scrolled={scrolled || undefined}>
      <div className="max-w-[1680px] mx-auto pt-5 pb-4 flex items-center justify-between">
        <Link href="/#top" className="flex items-center text-ink shrink-0" aria-label="Rais Design Studio — top">
          {/* placeholder mark until the real SVG arrives (swap in components/Emblem.tsx) */}
          <Emblem size={56} variant="mark" />
          {/* TODO (with Farhan): "Rais Design Studio" or the shorter "Rais Design"; the real logo SVG. */}
          {/* shortcut: no room beside the links on phones, so the name shows from 640px up */}
          <span data-studio-name className={`hidden sm:inline ml-3 font-display font-medium text-[15px] md:text-base ${fade}`}>
            Rais Design Studio
          </span>
        </Link>
        <nav
          aria-label="Site"
          className={fade}
        >
          <ul className="flex gap-5 md:gap-8 list-none m-0 p-0 font-display text-[15px] md:text-base">
            {LINKS.map((l) => (
              <li key={l.key}>
                <Link
                  href={l.href}
                  aria-current={current === l.key ? "page" : undefined}
                  className={`transition-colors hover:text-ink ${current === l.key ? "text-ink" : "text-muted"}`}
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
