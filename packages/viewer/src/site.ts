// The site and the calendar, without three.js: the settings menu needs them in the page chunk, and three.js
// must stay in the engine chunk that loads on the visitor's click.
import * as SunCalc from "suncalc";

// Where the building stands. Rais Design Studio is in Melbourne.
// shortcut: fixed site; read IfcSite RefLatitude/RefLongitude (and TrueNorth) from the model when the
// friend uploads projects elsewhere.
export const SITE = { lat: -37.81, lon: 144.96 };
export const YEAR = 2026;

// Moon phase on a day: 0 new … 0.25 first quarter … 0.5 full … 0.75 last quarter (12:00 UTC ≈ 22:00 in Melbourne)
export const moonPhaseOn = (day: number) => SunCalc.getMoonIllumination(new Date(Date.UTC(YEAR, 0, day, 12))).phase;
