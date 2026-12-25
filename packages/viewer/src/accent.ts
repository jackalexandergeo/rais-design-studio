import * as THREE from "three";

// Settings sheet background (rgba(247,245,240,0.94) over the scene ≈ this)
export const SHEET_BG = "#f7f5f0";
// WCAG AA for small text — the accent colours selected-option text and the info explanations
export const MIN_CONTRAST = 4.5;

// Most common colourful material colour in the model, weighted by triangle count.
// Near-greys/whites are skipped: in architecture they dominate (walls, concrete) but make a
// highlight that doesn't read as "selected". Textured materials are skipped (colour is just a tint).
export function dominantColor(root: THREE.Object3D): string | null {
  const weight = new Map<string, number>();
  const hsl = { h: 0, s: 0, l: 0 };
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat.color || mat.map) return;
    mat.color.getHSL(hsl);
    if (hsl.s < 0.2 || hsl.l < 0.08 || hsl.l > 0.92) return;
    const g = mesh.geometry;
    const tris = (g.index ? g.index.count : g.getAttribute("position").count) / 3;
    const hex = `#${mat.color.getHexString()}`; // sRGB
    weight.set(hex, (weight.get(hex) ?? 0) + tris);
  });
  let best: string | null = null;
  let bestWeight = 0;
  for (const [hex, w] of weight) if (w > bestWeight) [best, bestWeight] = [hex, w];
  return best;
}

function luminance(hex: string) {
  const c = new THREE.Color(hex); // three converts the sRGB hex to linear
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Darken (keep hue/saturation) until it is readable on the settings sheet.
export function readableOn(hex: string, bg = SHEET_BG, min = MIN_CONTRAST): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  while (contrast(`#${c.getHexString()}`, bg) < min && hsl.l > 0) {
    hsl.l = Math.max(0, hsl.l - 0.02);
    c.setHSL(hsl.h, hsl.s, hsl.l);
  }
  return `#${c.getHexString()}`;
}
