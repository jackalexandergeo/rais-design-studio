import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

const DRACO_PATH = "https://www.gstatic.com/draco/versioned/decoders/1.5.6/";

export async function loadModel(
  url: string,
  onProgress?: (progress: number) => void
): Promise<THREE.Group> {
  const loader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath(DRACO_PATH);
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);

  const gltf = await loader.loadAsync(url, (e) => {
    if (onProgress && e.lengthComputable) onProgress(e.loaded / e.total);
  });

  const model = gltf.scene;
  // IfcConvert copies IFC colours (sRGB, e.g. Revit RGB 78,100,75 → 0.306,0.392,0.294) straight into
  // glTF's baseColorFactor, which glTF defines as linear — shown as-is they come out ~2× too light
  // (Revit sample: avg error 74/441, worst channel 28.7%). Reinterpret them as the sRGB they are.
  // Only IfcConvert files: other exporters follow the glTF spec.
  const fromIfcConvert = /IfcOpenShell|IfcConvert/i.test(String(gltf.asset?.generator ?? ""));
  const fixed = new Set<THREE.Material>();
  model.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (!fromIfcConvert) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const c = (m as THREE.MeshStandardMaterial).color;
      if (c && !fixed.has(m)) {
        c.convertSRGBToLinear();
        // IfcSite without a style gets IfcConvert's own default colour, a pale green (191,204,166) that
        // painted the whole building footprint green. Not from Revit: use Revit's no-material grey.
        if (m.name === "IfcSite") c.setRGB(127 / 255, 127 / 255, 127 / 255, THREE.SRGBColorSpace);
        // IFC glass is a closed thin solid: double-sided, a sight line crosses front + back face and
        // tints twice (10% glass → 19%, measured). Front faces only = one tint per pane.
        if (m.transparent) m.side = THREE.FrontSide;
        fixed.add(m);
      }
    }
  });
  model.userData.ifcColourFix = fromIfcConvert;
  return model;
}
