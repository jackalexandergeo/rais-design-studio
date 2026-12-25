import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper:        "#F3EFE6",
        "paper-deep": "#E6E0D2",
        ink:          "#0A0A0A",
        "ink-70":     "rgba(10,10,10,0.70)",
        "ink-20":     "rgba(10,10,10,0.20)",
        muted:        "#6B6558",
        accent:       "#5A5338",
      },
      fontFamily: {
        display: ["var(--font-text)", "system-ui", "sans-serif"],
        body:    ["var(--font-text)", "system-ui", "sans-serif"],
        mono:    ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      letterSpacing: {
        folio: "0.22em",
        meta:  "0.2em",
      },
    },
  },
  plugins: [],
};
export default config;
