import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { accessory, disposeTree } from "./fitting-geometry";
import type { MeshData, Mount, Spec } from "./fitting-layout";
import { opening } from "./fitting-panel";
import { outlineLock, solid } from "./panel-geometry";
import { lockHoles, type drawings } from "./panel-layout";

// Reuse the installed hardware, including the door hand and the trial handle.
// Compress only the empty space between two locks, never their geometry.
export function catalogLock(mesh: MeshData, mounts: Mount[], spec: Spec) {
  const group = new T.Group();
  for (const mount of mounts) {
    const lock = accessory(mesh, mount, spec);
    lock.rotation.x = Math.PI / 2;
    lock.rotateZ(mount.rotation * Math.PI / 2);
    group.add(lock);
  }
  if (group.children.length === 2) {
    const height = new T.Box3().setFromObject(group.children[0]).getSize(new T.Vector3()).z;
    group.children[0].position.z = height * .68;
    group.children[1].position.z = -height * .68;
  }
  return group;
}

export function drawingLock(kind: keyof typeof drawings.templates) {
  const model = outlineLock(kind);
  // Only the close-up gets a rim. The original panel locator remains unchanged.
  if (kind === "MS705") solid(model, new T.CylinderGeometry(10, 11, 5, 48), "#e0b77e", 0, -9, 0);
  const core = model.children.find(o => o instanceof T.Mesh && o.geometry instanceof T.CylinderGeometry);
  if (core) {
    const ring = new T.TorusGeometry(6.7, .65, 12, 48);
    ring.rotateX(Math.PI / 2);
    solid(model, ring, "#efce98", 0, core.position.y - 3, core.position.z);
    solid(model, new T.BoxGeometry(7, .4, 1.5), "#342d26", 0, core.position.y - 3, core.position.z);
  }
  // Flat overlays on the rear show the original door cut profiles. They are
  // not mounting studs and are independent of the project's drilling switch.
  for (const hole of lockHoles(kind, "door", 0, 0, "preview")) {
    const profile = new T.Shape(opening(hole).getPoints(32));
    const shape = new T.ShapeGeometry(profile).rotateX(Math.PI / 2);
    solid(model, shape, "#364e60", 0, -.45, 0, true).name = "图纸孔型";
  }
  return model;
}

export type LockView = "front" | "back" | "iso";
export function lockViewer(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({canvas, alpha: true, antialias: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, 10000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minZoom = .45;
  controls.maxZoom = 6;
  const key = new T.DirectionalLight(0xfff9ef, 2.25);
  const rim = new T.DirectionalLight(0xe0efff, 2.05);
  key.position.set(-4, -6, 8);
  rim.position.set(5, 4, 2);
  scene.add(key, rim, new T.HemisphereLight(0xffffff, 0xdce5f3, 1.85));
  let active: T.Group | undefined;
  let span = 1;
  const draw = () => renderer.render(scene, camera);
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    const scale = span / Math.min(w, h) / 2;
    camera.left = -w * scale;
    camera.right = w * scale;
    camera.top = h * scale;
    camera.bottom = -h * scale;
    camera.updateProjectionMatrix();
    draw();
  }
  function view(direction: LockView) {
    camera.zoom = 1;
    if (direction === "iso") camera.position.set(.65, -1, .38);
    else camera.position.set(0, direction === "front" ? -1 : 1, 0);
    camera.position.normalize().multiplyScalar(span * 3);
    camera.lookAt(0, 0, 0);
    controls.update();
    resize();
  }
  function show(model?: T.Group) {
    if (active) disposeTree(active);
    active = model;
    if (!model) { draw(); return; }
    const box = new T.Box3().setFromObject(model, true);
    model.position.sub(box.getCenter(new T.Vector3()));
    const size = box.getSize(new T.Vector3());
    span = Math.max(size.x, size.y, size.z) * 1.3;
    scene.add(model);
    view("iso");
  }
  function zoom(factor: number) {
    camera.zoom = T.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom);
    camera.updateProjectionMatrix();
    draw();
  }
  controls.addEventListener("change", draw);
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  return {show, view, zoom, dispose() {
    observer.disconnect();
    controls.removeEventListener("change", draw);
    controls.dispose();
    if (active) disposeTree(active);
    renderer.dispose();
  }};
}
