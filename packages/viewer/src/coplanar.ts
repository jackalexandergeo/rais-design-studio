import * as THREE from "three";

// Revit/IFC puts different materials exactly in one plane (stair riser plates on the tread ends, cushions
// on chair frames, handles on doors). The GPU then picks a random winner per pixel per frame: flicker.
// Fix in the data, once at load: group triangles by the world plane they lie in; where a plane holds
// more than one material, move each smaller material off it by 1 mm (2 mm for the next …) along the
// plane normal. Invisible at mm scale, but an unambiguous winner from every angle — no runtime cost.
// The site pad (IfcSite) always stays at the bottom: the building's floor must win over the ground.
const STEP = 0.002; // metres per rank: 2 mm still resolves ~50 m away (24-bit depth, near 0.1)
const NORMAL_BINS = 500; // ≈0.1° normal tolerance
const DISTANCE_BINS = 1000; // 1 mm plane-offset tolerance
// shortcut: triangles within tolerance but on opposite sides of a bin edge aren't matched; also probe
// neighbouring bins if audits show leftovers.

type Entry = { area: number; tris: number[] }; // tris: pairs of (mesh index, triangle index)

export function separateCoplanar(root: THREE.Object3D) {
  const t0 = performance.now();
  const meshes: THREE.Mesh[] = [];
  const geometryUsers = new Map<THREE.BufferGeometry, number>();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    // multi-material meshes (doors: panel + frame + hardware) are included per triangle below
    if (!Array.isArray(m.material) && m.material.transparent) return;
    meshes.push(m);
    geometryUsers.set(m.geometry, (geometryUsers.get(m.geometry) ?? 0) + 1);
  });

  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  const corner = (mesh: THREE.Mesh, tri: number, k: number, out: THREE.Vector3) => {
    const index = mesh.geometry.index;
    const v = index ? index.getX(tri * 3 + k) : tri * 3 + k;
    return out.fromBufferAttribute(mesh.geometry.getAttribute("position") as THREE.BufferAttribute, v).applyMatrix4(mesh.matrixWorld);
  };
  // world plane of a triangle → key (normal sign made canonical so back-to-back faces match too)
  const planeOf = (mesh: THREE.Mesh, tri: number) => {
    corner(mesh, tri, 0, a); corner(mesh, tri, 1, b); corner(mesh, tri, 2, c);
    n.subVectors(b, a).cross(c.sub(a));
    const area2 = n.length();
    if (area2 < 1e-10) return null;
    n.divideScalar(area2);
    if (n.x < -1e-6 || (Math.abs(n.x) <= 1e-6 && (n.y < -1e-6 || (Math.abs(n.y) <= 1e-6 && n.z < 0)))) n.negate();
    const d = n.dot(a);
    return {
      key: `${Math.round(n.x * NORMAL_BINS)},${Math.round(n.y * NORMAL_BINS)},${Math.round(n.z * NORMAL_BINS)},${Math.round(d * DISTANCE_BINS)}`,
      area: area2 / 2
    };
  };
  const triCount = (m: THREE.Mesh) => (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute("position").count) / 3;
  // material of triangle t: the mesh's own, or (multi-material) the one its geometry group points to
  const materialOf = (m: THREE.Mesh, t: number): THREE.Material | null => {
    if (!Array.isArray(m.material)) return m.material;
    const g = m.geometry.groups.find((x) => t * 3 >= x.start && t * 3 < x.start + x.count);
    const mat = g ? m.material[g.materialIndex ?? 0] : null;
    return mat && !mat.transparent ? mat : null;
  };

  // pass 1: which planes hold more than one material?
  const materialsPerPlane = new Map<string, Map<THREE.Material, number>>();
  meshes.forEach((mesh) => {
    for (let t = 0; t < triCount(mesh); t++) {
      const mat = materialOf(mesh, t);
      if (!mat) continue;
      const p = planeOf(mesh, t);
      if (!p) continue;
      let byMat = materialsPerPlane.get(p.key);
      if (!byMat) materialsPerPlane.set(p.key, (byMat = new Map()));
      byMat.set(mat, (byMat.get(mat) ?? 0) + p.area);
    }
  });
  const shared = new Map<string, THREE.Material[]>(); // plane → materials, largest area first
  for (const [key, byMat] of materialsPerPlane) {
    if (byMat.size > 1) {
      const isGround = (m: THREE.Material) => (m.name === "IfcSite" ? 1 : 0);
      shared.set(key, [...byMat.entries()].sort((x, y) => isGround(y[0]) - isGround(x[0]) || y[1] - x[1]).map(([m]) => m));
    }
  }
  if (!shared.size) return { planes: 0, trianglesMoved: 0, ms: Math.round(performance.now() - t0) };

  // pass 2: move each non-largest material's triangles off the shared plane
  let trianglesMoved = 0;
  const inverse = new THREE.Matrix4();
  meshes.forEach((mesh) => {
    const moves = new Map<number, THREE.Vector3>(); // vertex index → local offset
    for (let t = 0; t < triCount(mesh); t++) {
      const mat = materialOf(mesh, t);
      if (!mat) continue;
      const p = planeOf(mesh, t);
      if (!p) continue;
      const rank = shared.get(p.key)?.indexOf(mat) ?? 0;
      if (rank <= 0) continue;
      const worldOffset = n.clone().multiplyScalar(rank * STEP);
      for (let k = 0; k < 3; k++) {
        const index = mesh.geometry.index;
        const v = index ? index.getX(t * 3 + k) : t * 3 + k;
        if (!moves.has(v)) moves.set(v, worldOffset);
      }
      trianglesMoved++;
    }
    if (!moves.size) return;
    // geometry shared with other meshes (same Revit family placed elsewhere) → give this one its own copy
    if ((geometryUsers.get(mesh.geometry) ?? 1) > 1) {
      geometryUsers.set(mesh.geometry, geometryUsers.get(mesh.geometry)! - 1);
      mesh.geometry = mesh.geometry.clone();
    }
    inverse.copy(mesh.matrixWorld).invert();
    const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const local = new THREE.Vector3(), worldPoint = new THREE.Vector3();
    for (const [v, offset] of moves) {
      worldPoint.fromBufferAttribute(pos, v).applyMatrix4(mesh.matrixWorld).add(offset);
      local.copy(worldPoint).applyMatrix4(inverse);
      pos.setXYZ(v, local.x, local.y, local.z);
    }
    pos.needsUpdate = true;
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
  });
  return { planes: shared.size, trianglesMoved, ms: Math.round(performance.now() - t0) };
}
