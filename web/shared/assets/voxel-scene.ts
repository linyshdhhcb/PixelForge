import {
  AmbientLight, Box3, DirectionalLight, LoadingManager, Mesh, OrthographicCamera,
  Scene, Vector3, WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

// Accept only the single-buffer static profile produced by the voxel engine.
// Check before parseAsync so even embedded image and extension handlers cannot run.
export function assertStaticGlb(data: ArrayBuffer) {
  const header = new DataView(data);
  if (data.byteLength < 32 || header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
      header.getUint32(8, true) !== data.byteLength || header.getUint32(16, true) !== 0x4e4f534a)
    throw new Error("GLB header");
  const length = header.getUint32(12, true), bin = 20 + length;
  if (length > 65536 || length % 4 || bin + 8 >= data.byteLength || header.getUint32(bin + 4, true) !== 0x004e4942 ||
      header.getUint32(bin, true) !== data.byteLength - bin - 8) throw new Error("GLB chunks");
  const json = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(data, 20, length));
  const manifest = JSON.parse(json, (key, value) => {
    if (["uri", "images", "textures", "extensions", "extensionsUsed", "extensionsRequired", "animations", "skins", "sparse"].includes(key))
      throw new Error("GLB resource");
    return value;
  });
  if (manifest.asset?.version !== "2.0" || manifest.buffers?.length !== 1 ||
      manifest.buffers[0].byteLength !== header.getUint32(bin, true) || manifest.nodes?.length !== 1 ||
      manifest.meshes?.length !== 1 || manifest.meshes[0].primitives?.length !== 1 ||
      manifest.accessors?.length !== 4 || !manifest.accessors.every((a: { count: number }) =>
        Number.isInteger(a.count) && a.count > 0 && a.count <= 90_000)) throw new Error("GLB profile");
}

export async function openScene(canvas: HTMLCanvasElement, context: WebGL2RenderingContext, data: ArrayBuffer,
  signal: AbortSignal) {
  signal.throwIfAborted();
  assertStaticGlb(data);
  const manager = new LoadingManager();
  manager.setURLModifier(() => { throw new Error("No external model resources"); });
  const model = await new GLTFLoader(manager).parseAsync(data, "");
  let renderer: WebGLRenderer | undefined, controls: OrbitControls | undefined;
  function dispose() {
    controls?.dispose();
    model.scene.traverse(object => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      for (const material of [object.material].flat()) material.dispose();
    });
    renderer?.dispose();
  }
  try {
    signal.throwIfAborted();
    const box = new Box3().setFromObject(model.scene);
    const center = box.getCenter(new Vector3()), extent = box.getSize(new Vector3());
    // Cover the entire turn at a locked elevation, including the diagonal views.
    const pitch = Math.atan(0.5), width = Math.hypot(extent.x, extent.z);
    const half = Math.max(width, extent.y * Math.cos(pitch) + width * Math.sin(pitch)) * 0.55;
    if (!Number.isFinite(half) || half <= 0 || half > 4) throw new Error("GLB bounds");
    const camera = new OrthographicCamera(-half, half, half, -half, 0.01, 32);
    camera.position.set(1, Math.SQRT1_2, 1).normalize().multiplyScalar(10).add(center);
    camera.lookAt(center);
    const scene = new Scene();
    const key = new DirectionalLight(0xffffff, 1.65);
    key.position.set(-3, 5, 4);
    scene.add(model.scene, new AmbientLight(0xffffff, 1.65), key);
    renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: false });
    renderer.setSize(256, 256, false);
    const orbit = controls = new OrbitControls(camera, canvas);
    orbit.enablePan = false;
    orbit.minZoom = 0.65;
    orbit.maxZoom = 3;
    orbit.minPolarAngle = orbit.maxPolarAngle = Math.PI / 2 - pitch;
    orbit.target.copy(center);
    orbit.update();
    orbit.saveState();
    // Nothing changes between gestures. Avoid a continuous animation loop.
    const draw = () => renderer!.render(scene, camera);
    orbit.addEventListener("change", draw);
    draw();
    return {
      orientation() { return (8+Math.round(orbit.getAzimuthalAngle()*4/Math.PI))%8; },
      step(direction: number) { orbit.rotateLeft(-direction * Math.PI / 4); },
      zoom(factor: number) {
        camera.zoom = Math.max(orbit.minZoom, Math.min(orbit.maxZoom, camera.zoom * factor));
        camera.updateProjectionMatrix();
        draw();
      },
      reset() { orbit.reset(); },
      dispose() {
        orbit.removeEventListener("change", draw);
        dispose();
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
