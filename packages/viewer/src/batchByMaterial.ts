import * as THREE from "three";

// Replace plain meshes with one BatchedMesh per (material, attribute layout).
// Each batch renders in a single multi-draw call, stores each shared geometry once, and keeps
// per-object frustum culling — unlike merging, which made the whole model all-or-nothing.
// Revit/IFC exports are thousands of meshes over a few dozen materials, so this cuts draw calls
// from ~meshes to ~materials.
export function batchByMaterial(root: THREE.Object3D, scene: THREE.Object3D) {
  root.updateMatrixWorld(true);

  const groups = new Map<string, THREE.Mesh[]>();
  let meshesBefore = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    meshesBefore++;
    const geo = mesh.geometry;
    if (Array.isArray(mesh.material) || Object.keys(geo.morphAttributes).length) return; // unsupported by BatchedMesh
    const layout = Object.keys(geo.attributes).sort().map((name) => {
      const a = geo.getAttribute(name) as THREE.BufferAttribute;
      return `${name}:${a.itemSize}:${a.normalized}:${a.array.constructor.name}`;
    }).join(",");
    const key = `${mesh.material.uuid}|${layout}|${geo.index ? "idx" : "noidx"}`;
    const list = groups.get(key);
    if (list) list.push(mesh);
    else groups.set(key, [mesh]);
  });

  const created: THREE.BatchedMesh[] = [];
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue; // nothing to gain from batching a single mesh

    const unique = [...new Set(meshes.map((m) => m.geometry))];
    let vertexCount = 0;
    let indexCount = 0;
    for (const g of unique) {
      vertexCount += g.getAttribute("position").count;
      indexCount += g.index ? g.index.count : 0;
    }

    const batch = new THREE.BatchedMesh(meshes.length, vertexCount, indexCount, meshes[0].material as THREE.Material);
    batch.castShadow = true;
    batch.receiveShadow = true;
    // per-frame depth sort is only needed for correct blending; opaque sorting just burns CPU
    batch.sortObjects = (meshes[0].material as THREE.Material).transparent;

    const ids = new Map<THREE.BufferGeometry, number>();
    for (const g of unique) ids.set(g, batch.addGeometry(g));
    for (const m of meshes) {
      const instance = batch.addInstance(ids.get(m.geometry)!);
      batch.setMatrixAt(instance, m.matrixWorld);
      m.removeFromParent();
    }

    scene.add(batch); // matrices above are world-space, so the batch must sit at the scene root
    created.push(batch);
  }

  return { meshesBefore, batches: created };
}
