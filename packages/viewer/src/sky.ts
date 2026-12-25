import * as THREE from "three";
import * as SunCalc from "suncalc";
import { SITE, YEAR } from "./site";

export type SkyState = {
  sunDir: THREE.Vector3; // unit vector towards the sun (three.js: y up, +x east, −z north)
  sunAlt: number; // radians above the horizon (negative = below)
  moonDir: THREE.Vector3;
  moonAlt: number;
  moonFraction: number; // 0 = new moon … 1 = full moon
  moonLight: number; // moonlight relative to a full moon (see moonBrightness)
};

// suncalc 2.x: degrees, azimuth is a compass bearing (0 = N, 90 = E). Model north is assumed to be −z (no TrueNorth yet).
function toDir(azimuthDeg: number, altitude: number, out: THREE.Vector3) {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  return out.set(Math.sin(az) * Math.cos(altitude), Math.sin(altitude), -Math.cos(az) * Math.cos(altitude));
}
const rad = THREE.MathUtils.degToRad;

// hour = local mean solar time (12:00 = sun at its highest), day = 1…365
export function skyAt(day: number, hour: number, site = SITE): SkyState {
  const utcHours = (day - 1) * 24 + hour - site.lon / 15;
  const date = new Date(Date.UTC(YEAR, 0, 1) + utcHours * 3600e3);
  const sun = SunCalc.getPosition(date, site.lat, site.lon);
  const moon = SunCalc.getMoonPosition(date, site.lat, site.lon);
  const illumination = SunCalc.getMoonIllumination(date);
  return {
    sunDir: toDir(sun.azimuth, rad(sun.altitude), new THREE.Vector3()),
    sunAlt: rad(sun.altitude),
    moonDir: toDir(moon.azimuth, rad(moon.altitude), new THREE.Vector3()),
    moonAlt: rad(moon.altitude),
    moonFraction: illumination.fraction,
    moonLight: moonBrightness(illumination.fraction)
  };
}

// Moonlight relative to a full moon. It falls much faster than the lit fraction (a half moon gives
// ~1/10 the light of a full one): Allen's phase law, magnitude vs phase angle ψ in degrees.
export function moonBrightness(fraction: number) {
  const psi = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(2 * fraction - 1, -1, 1)));
  return Math.pow(10, -0.4 * (0.026 * psi + 4e-9 * psi ** 4));
}

// Moon disc: lit by the sun's real direction, so the phase and the side that's lit come out right.
// The disc faces the camera, so a point on it is a hemisphere normal in view space.
export function createMoonMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uLight: { value: new THREE.Vector3(0, 0, 1) }, uBright: { value: new THREE.Color(1.5, 1.45, 1.35) } },
    vertexShader: `varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec2 vUv; uniform vec3 uLight; uniform vec3 uBright;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        vec3 n = vec3(p, sqrt(1.0 - r2));
        float lit = smoothstep(-0.04, 0.04, dot(n, uLight));
        gl_FragColor = vec4(mix(vec3(0.05, 0.055, 0.07), uBright, lit), 1.0); // dark side: faint earthshine
      }`,
    depthWrite: false
  });
}
