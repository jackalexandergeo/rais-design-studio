import type { Metadata } from "next";
import { text, mono } from "./fonts";
import "./globals.css";
import { ReturnRestore } from "@/components/ReturnRestore";

// TODO (with Farhan): final tab title wording and separator, and the search-engine description below
// (it still reads as "a journal of buildings"; the tab now says "The leader in design").
export const metadata: Metadata = {
  title: "Rais Design Studio — The leader in design",
  description:
    "A journal of buildings you can walk through before they are built. Rais Design Studio.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${text.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <ReturnRestore />
        {/* The page is server-rendered at the top; when the browser restores a scroll position, mark it before first paint (see globals.css). */}
        <script dangerouslySetInnerHTML={{ __html: `(function(){function f(){if(scrollY>40)document.documentElement.dataset.scrolled=""}f();addEventListener("pagereveal",f,{once:true})})()` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
