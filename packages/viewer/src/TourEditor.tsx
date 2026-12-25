"use client";

import { useState } from "react";
import type { CSSProperties } from "react";
import type { Tour, TourStop } from "./tour";
import { Choice } from "./SettingsPanel";
import { theme } from "./Hints";

type Props = {
  tours: Tour[];
  selected: Tour | undefined;
  onSelect: (id: string) => void;
  onChange: (tours: Tour[]) => void;
  canRecord: boolean; // the model is loaded, so there is a pose to record or go to
  record: () => TourStop; // current pose + sky
  onGoTo: (stop: TourStop) => void;
};

const MAX_STOPS = 50;
const ms = (v: string) => Math.min(60000, Math.max(0, Math.round(Number(v) || 0)));

// Every edit keeps each tour valid (1–50 stops, times in range, caption ≤ 140), so onChange never emits a broken tour.
export function TourEditor({ tours, selected, onSelect, onChange, canRecord, record, onGoTo }: Props) {
  const tour = selected;
  const replace = (next: Tour) => onChange(tours.map((t) => (t === tour ? next : t)));
  const setStops = (stops: TourStop[]) => tour && replace({ ...tour, stops });
  const setStop = (i: number, patch: Partial<TourStop>) => tour && setStops(tour.stops.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, to: number) => {
    if (!tour) return;
    const stops = [...tour.stops];
    [stops[i], stops[to]] = [stops[to], stops[i]];
    setStops(stops);
  };
  const addTour = () => {
    let n = tours.length + 1;
    while (tours.some((t) => t.id === `tour-${n}`)) n++;
    const next: Tour = { version: 1, id: `tour-${n}`, title: `Tour ${n}`, stops: [record()] };
    onChange([...tours, next]);
    onSelect(next.id);
  };
  const addStop = () => (tour ? setStops([...tour.stops, record()]) : addTour());
  const deleteTour = () => {
    if (!tour) return;
    const rest = tours.filter((t) => t !== tour);
    onChange(rest);
    if (rest[0]) onSelect(rest[0].id);
  };

  return (
    <div style={{ marginTop: 16, color: theme.ink, fontSize: 13, display: "grid", gap: 10 }}>
      {tours.length > 1 && tour && (
        <Choice label="Tour" value={tour.id} options={tours.map((t) => [t.id, t.title || t.id])} onChange={onSelect} />
      )}
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        {tour && (
          <input aria-label="Tour title" value={tour.title} onChange={(e) => replace({ ...tour, title: e.target.value })}
            style={{ ...field, flex: 1, fontSize: 16, fontWeight: 600 }} />
        )}
        <button type="button" onClick={addTour} disabled={!canRecord} style={textButton(!canRecord)}>Add tour</button>
        {tour && <button type="button" onClick={deleteTour} style={textButton(false)}>Delete tour</button>}
      </div>

      {tour && (
        // header and rows on one grid (VIEWER_CSS in Viewer.tsx): the labels stay over their columns at any width
        <div className="rais-stops">
          {/* one label per column; each field also carries its own name for screen readers */}
          <div aria-hidden className="rais-stops-row" style={{ fontSize: 11 }}>
            <span />
            <span>Caption</span>
            <span>Hold</span>
            <span>Travel</span>
          </div>
          <ol className="rais-stops-row" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {tour.stops.map((s, i) => {
              const n = i + 1, last = tour.stops.length - 1;
              return (
                <li key={i} aria-label={`Stop ${n}`} className="rais-stops-row">
                  <span aria-hidden style={{ color: theme.muted, fontVariantNumeric: "tabular-nums" }}>{n}</span>
                  <input aria-label={`Caption ${n}`} value={s.caption ?? ""} maxLength={140} style={field}
                    onChange={(e) => {
                      const { caption: _old, ...rest } = s;
                      setStops(tour.stops.map((x, j) => (j === i ? (e.target.value ? { ...rest, caption: e.target.value } : rest) : x)));
                    }} />
                  <MsField label={`Hold ${n}`} value={s.holdMs} onCommit={(v) => setStop(i, { holdMs: v })} />
                  <MsField label={`Travel ${n}`} value={s.travelMs} onCommit={(v) => setStop(i, { travelMs: v })} />
                  <span className="rais-stop-actions" style={{ display: "flex", gap: 2 }}>
                    <button type="button" className="rais-hit" aria-label={`Go to stop ${n}`} disabled={!canRecord} onClick={() => onGoTo(s)} style={textButton(!canRecord)}>Go</button>
                    <button type="button" className="rais-hit" aria-label={`Move stop ${n} up`} disabled={i === 0} onClick={() => move(i, i - 1)} style={iconButton(i === 0)}>↑</button>
                    <button type="button" className="rais-hit" aria-label={`Move stop ${n} down`} disabled={i === last} onClick={() => move(i, i + 1)} style={iconButton(i === last)}>↓</button>
                    {/* a tour keeps at least one stop; Delete tour removes the whole tour */}
                    <button type="button" className="rais-hit" aria-label={`Delete stop ${n}`} disabled={last === 0} onClick={() => setStops(tour.stops.filter((_, j) => j !== i))} style={iconButton(last === 0)}>✕</button>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <div>
        <button type="button" onClick={addStop} disabled={!canRecord || (tour?.stops.length ?? 0) >= MAX_STOPS}
          style={textButton(!canRecord || (tour?.stops.length ?? 0) >= MAX_STOPS)}>Add stop</button>
      </div>
    </div>
  );
}

const field: CSSProperties = {
  font: "inherit", color: theme.ink, background: "transparent", border: 0, borderBottom: `1px solid ${theme.rule}`,
  borderRadius: 0, padding: "4px 0", minWidth: 0
};

const textButton = (off: boolean): CSSProperties => ({
  font: "inherit", background: "transparent", border: 0, padding: "2px 0", color: off ? theme.muted : theme.accent,
  cursor: off ? "default" : "pointer", opacity: off ? 0.5 : 1, textDecoration: "underline", textUnderlineOffset: 3
});

// Hold/Travel: free text while focused (clearing must not snap to 0, which made typing give "025"); a clamped
// number is committed on blur or Enter
function MsField({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null); // null: not editing, show the stop's value
  const commit = () => {
    if (text === null) return;
    const v = ms(text);
    if (v !== value) onCommit(v);
    setText(null);
  };
  return (
    <input aria-label={label} type="number" min={0} max={60000} step={100} value={text ?? value} style={field}
      onFocus={() => setText(String(value))} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
  );
}

const iconButton = (off: boolean): CSSProperties => ({
  font: "inherit", background: "transparent", border: 0, padding: "2px 5px", color: theme.ink,
  cursor: off ? "default" : "pointer", opacity: off ? 0.3 : 1
});
