"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { formatDay, formatHour, STATS, type ViewerSettings } from "./settings";
import { moonPhaseOn, SITE } from "./site";
import { theme } from "./Hints";

type Props = {
  prefs: ViewerSettings;
  onChange: (patch: Partial<ViewerSettings>) => void;
  onReset: () => void;
  onReloadScene: () => void;
  onClose: () => void;
  pendingRerender: boolean; // a deferred setting (gloss, smooth edges) changed and isn't applied yet
  onRerender: () => void;
  debug: boolean; // stats and heatmap are developer readouts
};

// Editorial, like the site: paper background, hairline rules, one label per control, text choices.
export const sheet: CSSProperties = {
  background: "rgba(247,245,240,0.94)",
  backdropFilter: "blur(10px)",
  WebkitBackdropFilter: "blur(10px)",
  border: `1px solid ${theme.rule}`,
  borderRadius: 6,
  color: theme.ink,
  fontSize: 12
};

export function SettingsPanel({ prefs, onChange, onReset, onReloadScene, onClose, pendingRerender, onRerender, debug }: Props) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  return (
    <div role="dialog" aria-label="Viewer settings" style={{
      ...sheet, position: "absolute", top: 12, right: 12, width: 232, zIndex: 2,
      // vertical scroll only: a set overflowY silently makes overflowX auto too
      maxHeight: "calc(100% - 24px)", overflowY: "auto", overflowX: "hidden", padding: "10px 12px"
    }}>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="button" aria-label="Close settings" onClick={onClose} style={iconButton}>✕</button>
      </div>

      <Group>
        <SettingRow label="Speed">
          <Slider label="Speed" value={prefs.walkSpeed} display={`${prefs.walkSpeed}×`}
            min={0.25} max={3} step={0.25} onChange={(v) => onChange({ walkSpeed: v })} />
        </SettingRow>
        <SettingRow label="Look">
          <Slider label="Look" value={prefs.lookSensitivity} display={prefs.lookSensitivity.toFixed(1)}
            min={0.2} max={3} step={0.1} onChange={(v) => onChange({ lookSensitivity: v })} />
        </SettingRow>
      </Group>

      <Group>
        <SettingRow label="View">
          <Slider label="View" value={prefs.fov} display={`${prefs.fov}°`}
            min={50} max={100} step={1} onChange={(v) => onChange({ fov: v })} />
        </SettingRow>
        <SettingRow label="Quality">
          <Choice label="Quality" value={prefs.maxResolution} onChange={(v) => onChange({ maxResolution: v })}
            options={[[1280, "720"], [1920, "1080"], [2560, "1440"], [3840, "4K"]]} />
        </SettingRow>
        <SettingRow label="Lighting">
          <Choice label="Lighting" value={prefs.lighting} onChange={(v) => onChange({ lighting: v })}
            options={[["exact", "Exact"], ["realistic", "Realistic"]]} />
        </SettingRow>
        {/* exact has no sun, so there is nothing to cast shadows */}
        {prefs.lighting === "realistic" && (
          <SettingRow label="Shadows">
            <Choice label="Shadows" value={prefs.shadows} onChange={(v) => onChange({ shadows: v })}
              options={[["off", "Off"], ["low", "Low"], ["high", "High"]]} />
          </SettingRow>
        )}
        {prefs.lighting === "realistic" && (
          <SettingRow label="Time">
            <Slider label="Time" value={prefs.timeOfDay} display={formatHour(prefs.timeOfDay)}
              min={0} max={24} step={0.25} onChange={(v) => onChange({ timeOfDay: v % 24 })} />
          </SettingRow>
        )}
        {prefs.lighting === "realistic" && (
          <>
            <SettingRow label="Date">
              <DateButton day={prefs.dayOfYear} open={calendarOpen} onToggle={() => setCalendarOpen((v) => !v)} />
            </SettingRow>
            {calendarOpen && <Calendar day={prefs.dayOfYear} onPick={(d) => onChange({ dayOfYear: d })} />}
          </>
        )}
        {prefs.lighting === "realistic" && (
          <SettingRow label="Flow">
            <Slider label="Flow" value={prefs.timeSpeed} display={prefs.timeSpeed ? `${prefs.timeSpeed}×` : "Off"}
              min={0} max={100} step={1} onChange={(v) => onChange({ timeSpeed: v })} />
          </SettingRow>
        )}
        {prefs.lighting === "realistic" && (
          <SettingRow label="Seasons">
            <Switch label="Seasons" on={prefs.seasons} onChange={(v) => onChange({ seasons: v })} />
          </SettingRow>
        )}
        {prefs.lighting === "realistic" && (
          <SettingRow label="Gloss">
            <Slider label="Gloss" value={prefs.gloss} display={`${Math.round(prefs.gloss * 100)}%`}
              min={0} max={1} step={0.05} onChange={(v) => onChange({ gloss: v })} />
          </SettingRow>
        )}
        <SettingRow label="Smooth edges">
          <Switch label="Smooth edges" on={prefs.antialias} onChange={(v) => onChange({ antialias: v })} />
        </SettingRow>
        {/* greyed until a deferred setting changes; lights up in the accent colour when there's work to apply */}
        <button type="button" onClick={onRerender} disabled={!pendingRerender} style={{
          font: "inherit", fontSize: 12, padding: "5px 0", borderRadius: 4, marginTop: 2,
          cursor: pendingRerender ? "pointer" : "default", transition: "background 120ms, color 120ms",
          border: `1px solid ${pendingRerender ? theme.accent : theme.rule}`,
          background: pendingRerender ? theme.accent : "transparent",
          color: pendingRerender ? "#fff" : theme.muted, opacity: pendingRerender ? 1 : 0.6
        }}>
          Re-render
        </button>
      </Group>

      {debug && (
        <Group>
          {/* "all": on whenever any stat is on; flipping it turns every stat on or off */}
          <SettingRow label="Stats">
            <Switch label="Show stats" on={prefs.stats.length > 0}
              onChange={(v) => onChange({ stats: v ? STATS.map((x) => x.key) : [] })} />
          </SettingRow>
          {STATS.map(({ key, label }) => (
            <SettingRow key={key} label={label}>
              <Switch label={label} on={prefs.stats.includes(key)}
                onChange={(v) => onChange({ stats: v ? [...prefs.stats, key] : prefs.stats.filter((k) => k !== key) })} />
            </SettingRow>
          ))}
          <SettingRow label="Heatmap">
            <Switch label="Heatmap" on={prefs.heatmap} onChange={(v) => onChange({ heatmap: v })} />
          </SettingRow>
        </Group>
      )}

      <div style={{ borderTop: `1px solid ${theme.rule}`, marginTop: 10, paddingTop: 8, display: "flex", justifyContent: "space-between" }}>
        <button type="button" onClick={onReloadScene} style={{ ...footerButton, color: theme.ink }}>Reload scene</button>
        <button type="button" onClick={onReset} style={footerButton}>Reset settings</button>
      </div>
    </div>
  );
}

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const footerButton: CSSProperties = {
  font: "inherit", fontSize: 11, background: "transparent", border: 0, padding: "2px 0", cursor: "pointer",
  color: theme.muted, textDecoration: "underline", textUnderlineOffset: 3, textDecorationColor: theme.rule
};

const iconButton: CSSProperties = {
  font: "inherit", fontSize: 13, background: "transparent", border: 0, color: theme.muted, cursor: "pointer", padding: "0 3px"
};

const textChoice = (on: boolean): CSSProperties => ({
  font: "inherit", background: "transparent", border: 0, padding: "1px 0", cursor: "pointer",
  color: on ? theme.accent : theme.muted, fontWeight: on ? 600 : 400,
  textDecoration: on ? "underline" : "none", textUnderlineOffset: 3
});

// groups are told apart by a hairline rule and spacing, not by headings
function Group({ children }: { children: ReactNode }) {
  return <div style={{ borderTop: `1px solid ${theme.rule}`, marginTop: 10, paddingTop: 8, display: "grid", gap: 7 }}>{children}</div>;
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} style={{
      width: 28, height: 16, padding: 2, border: 0, borderRadius: 999, cursor: "pointer", flexShrink: 0,
      background: on ? theme.accent : theme.rule, transition: "background 120ms"
    }}>
      <span style={{
        display: "block", width: 12, height: 12, borderRadius: "50%", background: "#fff",
        boxShadow: "0 1px 2px rgba(0,0,0,0.2)", transform: on ? "translateX(12px)" : "none", transition: "transform 120ms"
      }} />
    </button>
  );
}

// One settings line: its one label on the left, its control on the right.
function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", alignItems: "center", gap: 6, minHeight: 16 }}>
      <span style={{ whiteSpace: "nowrap" }}>{label}</span>
      {/* explicit 0-min track: an auto track grew to the slider's natural ~129px and pushed values off the edge */}
      <span style={{ display: "flex", justifyContent: "flex-end", minWidth: 0 }}>{children}</span>
    </div>
  );
}

function Slider(p: { label: string; value: number; display: string; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
      <input type="range" aria-label={p.label} min={p.min} max={p.max} step={p.step} value={p.value}
        onChange={(e) => p.onChange(Number(e.target.value))}
        style={{ flex: 1, minWidth: 0, accentColor: theme.accent, margin: 0, height: 14 }} />
      <span style={{ fontVariantNumeric: "tabular-nums", color: theme.muted, minWidth: 30, textAlign: "right" }}>{p.display}</span>
    </span>
  );
}

export function Choice<T extends string | number>(p: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={p.label} style={{ display: "flex", gap: 8, justifyContent: "flex-end", width: "100%", minWidth: 0, flexWrap: "wrap" }}>
        {p.options.map(([v, text]) => (
          <button key={String(v)} type="button" role="radio" aria-checked={v === p.value}
            onClick={() => p.onChange(v)} style={textChoice(v === p.value)}>
            {text}
          </button>
        ))}
    </div>
  );
}

// ---- Date: a button that opens/closes a month calendar; every day shows its moon phase

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dayOf = (month: number, date: number) => Math.round((Date.UTC(2026, month, date) - Date.UTC(2026, 0, 1)) / 864e5) + 1;
const monthOf = (day: number) => new Date(Date.UTC(2026, 0, day)).getUTCMonth();
const PHASE_NAMES = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
const phaseName = (phase: number) => PHASE_NAMES[Math.round(phase * 8) % 8];

// The moon as seen from the site: in the southern hemisphere a waxing moon is lit on the left.
function MoonIcon({ phase, size = 12 }: { phase: number; size?: number }) {
  const c = size / 2, r = c - 0.5;
  const litRight = phase < 0.5 !== SITE.lat < 0;
  const gibbous = phase > 0.25 && phase < 0.75;
  const lit = "#efe6c8", dark = "#3a3f4b";
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden style={{ flex: "none", display: "block", transform: litRight ? undefined : "scaleX(-1)" }}>
      <circle cx={c} cy={c} r={r} fill={dark} />
      <path d={`M${c} ${c - r}A${r} ${r} 0 0 1 ${c} ${c + r}Z`} fill={lit} />
      {/* terminator: an ellipse that darkens a crescent or lights a gibbous */}
      <ellipse cx={c} cy={c} rx={r * Math.abs(Math.cos(2 * Math.PI * phase))} ry={r} fill={gibbous ? lit : dark} />
    </svg>
  );
}

// Changing the date plays the moon through the phases in between (shortest way round).
function usePhaseTween(target: number, ms = 600) {
  const [phase, setPhase] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    if (reducedMotion()) { current.current = target; setPhase(target); return; }
    const from = current.current, delta = ((target - from + 1.5) % 1) - 0.5, start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms), eased = 1 - (1 - k) ** 3;
      current.current = (from + delta * eased + 1) % 1;
      setPhase(current.current);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return phase;
}

function DateButton({ day, open, onToggle }: { day: number; open: boolean; onToggle: () => void }) {
  const phase = usePhaseTween(moonPhaseOn(day));
  return (
    <button type="button" aria-label="Date" aria-expanded={open} onClick={onToggle}
      style={{ ...iconButton, display: "flex", alignItems: "center", gap: 5, height: 16, padding: "0 2px",
        color: open ? theme.accent : theme.ink, fontVariantNumeric: "tabular-nums", fontSize: 12 }}>
      <MoonIcon phase={phase} />
      {formatDay(day)}
      <span aria-hidden style={{ fontSize: 8, color: theme.muted, transform: open ? "rotate(180deg)" : "none", transition: "transform 120ms" }}>▼</span>
    </button>
  );
}

function Calendar({ day, onPick }: { day: number; onPick: (day: number) => void }) {
  const [month, setMonth] = useState(() => monthOf(day));
  const first = new Date(Date.UTC(2026, month, 1));
  const lead = (first.getUTCDay() + 6) % 7; // weeks start on Monday
  const days = new Date(Date.UTC(2026, month + 1, 0)).getUTCDate();
  const nav: CSSProperties = { ...iconButton, padding: "0 6px", fontSize: 13 };
  return (
    <div role="group" aria-label="Calendar" style={{ margin: "4px 0 6px", padding: "6px 0", borderTop: `1px solid ${theme.rule}`, borderBottom: `1px solid ${theme.rule}` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
        <button type="button" aria-label="Previous month" disabled={month === 0} onClick={() => setMonth(month - 1)} style={{ ...nav, opacity: month === 0 ? 0.3 : 1 }}>‹</button>
        <span style={{ fontWeight: 600 }}>{MONTH_NAMES[month]} 2026</span>
        <button type="button" aria-label="Next month" disabled={month === 11} onClick={() => setMonth(month + 1)} style={{ ...nav, opacity: month === 11 ? 0.3 : 1 }}>›</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", rowGap: 2, textAlign: "center" }}>
        {["M", "T", "W", "T", "F", "S", "S"].map((w, i) => <span key={i} style={{ fontSize: 10, color: theme.muted }}>{w}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`lead${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const d = dayOf(month, i + 1), p = moonPhaseOn(d), selected = d === day;
          return (
            <button key={d} type="button" aria-label={`${MONTH_NAMES[month]} ${i + 1}, ${phaseName(p)}`} aria-pressed={selected} onClick={() => onPick(d)}
              style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1, padding: "2px 0", minWidth: 0, cursor: "pointer",
                font: "inherit", fontSize: 10, fontVariantNumeric: "tabular-nums", color: selected ? theme.accent : theme.ink,
                background: "transparent", border: `1px solid ${selected ? theme.accent : "transparent"}`, borderRadius: 4 }}>
              {i + 1}
              <MoonIcon phase={p} size={9} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
