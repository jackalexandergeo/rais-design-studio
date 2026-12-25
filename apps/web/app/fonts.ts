import { Inter, JetBrains_Mono } from "next/font/google";

// THE site font. To change it, swap `Inter` for any next/font/google font (e.g. `Manrope`,
// `DM_Sans`, `IBM_Plex_Sans`). Everything (headings, body, logo) reads var(--font-text).
export const text = Inter({
  subsets: ["latin"],
  variable: "--font-text",
  display: "swap",
});

// Small UI labels only (nav, metadata, folio).
export const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});
