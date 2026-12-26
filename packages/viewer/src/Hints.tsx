"use client";

import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

// Colours come from the host site's CSS variables so the viewer matches whatever site embeds it.
export const theme = {
  bg: "var(--bg, #f7f5f0)",
  ink: "var(--ink, #1a1a1a)",
  muted: "var(--muted, #6b6b6b)",
  rule: "var(--rule, #e5e2db)",
  accent: "var(--accent, #c25a2a)"
};

export const paper: CSSProperties = {
  background: "rgba(247,245,240,0.9)",
  backdropFilter: "blur(14px)",
  WebkitBackdropFilter: "blur(14px)",
  border: `1px solid ${theme.rule}`,
  boxShadow: "0 8px 28px rgba(0,0,0,0.18)",
  color: theme.ink
};

export function Keycap({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <span
      style={{
        display: "inline-grid",
        placeItems: "center",
        minWidth: wide ? 96 : 26,
        height: 26,
        padding: "0 7px",
        borderRadius: 6,
        background: theme.bg,
        color: theme.ink,
        border: `1px solid ${theme.rule}`,
        boxShadow: `0 2px 0 ${theme.rule}`,
        fontSize: 12,
        fontWeight: 600,
        lineHeight: 1
      }}
    >
      {children}
    </span>
  );
}

// "look" adds motion chevrons either side; "middle" lights up the wheel (= middle click)
export function MouseIcon({ variant = "plain", size = 28 }: { variant?: "plain" | "look" | "middle"; size?: number }) {
  const look = variant === "look";
  const middle = variant === "middle";
  const w = look ? 34 : 20;
  return (
    <svg width={(size * w) / 28} height={size} viewBox={`0 0 ${w} 28`} fill="none" aria-hidden>
      <g transform={`translate(${look ? 7 : 0} 0)`}>
        {middle && <circle cx="10" cy="8" r="6.5" fill={theme.accent} opacity="0.3" />}
        <rect x="1" y="1" width="18" height="26" rx="9" stroke="currentColor" strokeWidth="1.6" />
        <line x1="10" y1="1.5" x2="10" y2="12" stroke="currentColor" strokeWidth="1.6" />
        <rect x="7.6" y="4" width="4.8" height="8" rx="2.4" fill={middle ? theme.accent : "currentColor"} />
      </g>
      {look && (
        <path d="M5 10l-3.5 4 3.5 4M29 10l3.5 4-3.5 4" stroke="currentColor" strokeWidth="1.6"
          strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

// WASD and arrow keys do the same thing; alternate between them instead of listing both in text.
function MoveKeys() {
  const [arrows, setArrows] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => setArrows((a) => !a), 1600);
    return () => window.clearInterval(id);
  }, []);
  const [up, left, down, right] = arrows ? ["↑", "←", "↓", "→"] : ["W", "A", "S", "D"];
  return (
    <span aria-label="W A S D or arrow keys" style={{ display: "grid", gridTemplateColumns: "repeat(3, auto)", gap: 3, justifyItems: "center" }}>
      <span />
      <Keycap>{up}</Keycap>
      <span />
      <Keycap>{left}</Keycap>
      <Keycap>{down}</Keycap>
      <Keycap>{right}</Keycap>
    </span>
  );
}

// keycaps and the mouse say what they do; the word stays for screen readers only
function Item({ icon, label }: { icon: ReactNode; label: string }) {
  return <span role="img" aria-label={label} style={{ display: "grid", justifyItems: "center", alignContent: "end" }}>{icon}</span>;
}

// Shown in the centre while paused.
export function ControlsLegend() {
  return (
    <span style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "end", gap: 22, marginTop: 14 }}>
      <Item icon={<MoveKeys />} label="Move" />
      <Item icon={<MouseIcon variant="look" />} label="Look" />
      <Item icon={<Keycap wide>Space</Keycap>} label="Jump" />
      <Item icon={<Keycap>F</Keycap>} label="Fullscreen" />
      <Item icon={<MouseIcon variant="middle" />} label="Settings" />
    </span>
  );
}

// Always shown top-left once the model is loaded.
// Corner chips stay quiet so the model is what stands out: translucent, no border/shadow.
const quiet: CSSProperties = {
  background: "rgba(247,245,240,0.28)",
  backdropFilter: "blur(6px)",
  WebkitBackdropFilter: "blur(6px)",
  color: theme.ink,
  border: 0,
  boxShadow: "none",
  opacity: 0.7
};

// Shown top-left only while walking (mouse locked).
export function EscHint() {
  return (
    <span role="img" aria-label="Esc to exit" style={{ ...quiet, position: "absolute", top: 12, left: 12, zIndex: 2, display: "flex",
      padding: 4, borderRadius: 8, pointerEvents: "none" }}>
      <Keycap>Esc</Keycap>
    </span>
  );
}

// Shown top-right, exactly where the settings menu opens, while paused with the menu closed; never over a playing tour.
export function MenuHintButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button type="button" className="rais-hit" aria-label="Settings" aria-expanded={open} onClick={onClick}
      style={{ ...quiet, font: "inherit", fontSize: 11, position: "absolute", top: 12, right: 12, zIndex: 2,
        padding: "3px 8px", borderRadius: 8, cursor: "pointer" }}>
      Settings
    </button>
  );
}
