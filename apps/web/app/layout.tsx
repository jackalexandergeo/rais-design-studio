import type { Metadata } from "next";
import { text, mono } from "./fonts";
import "./globals.css";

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
    <html lang="en" className={`${text.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
