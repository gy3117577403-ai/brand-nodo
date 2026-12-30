import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { advance, closed, goalPose, samePose, type Pose } from "./lock-motion";
import type { SalesModel } from "./sales-scene";

export type Direction = "home" | "front" | "side" | "top";
export type Options = { open: boolean; spread: number; clear: boolean; direction: Direction; frame: number };
export const initialView: Options = { open: false, spread: 0, clear: false, direction: "home", frame: 0 };
const axis = {
  home: new T.Vector3(.64, -1.34, .42).normalize(),
  front: new T.Vector3(0, -1, 0),
  side: new T.Vector3(1, 0, 0),
  top: new T.Vector3(0, -.0001, 1).normalize(),
};
const tween = (a: number, b: number, speed: number) => Math.abs(a - b) < speed ? b : a + Math.sign(b - a) * speed;

// Keep the same canvas, camera and assembly for all three sales layouts.
export function createStage(canvas: HTMLCanvasElement, model: SalesModel, initial: Options, onOrbit: () => void) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 80000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = .4;
  controls.maxZoom = 12;
  controls.screenSpacePanning = true;
  controls.enableDamping = false;
  controls.rotateSpeed = .73;
  controls.zoomSpeed = .85;
  const { base, bounds, spec } = model;
  const center = bounds.getCenter(new T.Vector3());
  const size = bounds.getSize(new T.Vector3());
  const radius = size.length();
  const light = new T.DirectionalLight(0xfffbf2, 2.12);
  const rim = new T.DirectionalLight(0xd2ebff, 1.18);
  const fill = new T.HemisphereLight(0xf6fbff, 0xb8cbd3, 1.76);
  light.position.copy(center).add(new T.Vector3(-1, -1.6, 2).multiplyScalar(radius));
  rim.position.copy(center).add(new T.Vector3(1.3, .8, .95).multiplyScalar(radius));
  light.target.position.copy(center);
  rim.target.position.copy(center);
  const floor = new T.Mesh(new T.PlaneGeometry(radius * 5, radius * 5),
    new T.ShadowMaterial({ color: 0x43647b, opacity: .13, depthWrite: false }));
  floor.position.set(center.x, center.y, bounds.min.z - 2);
  floor.receiveShadow = true;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = T.PCFShadowMap;
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.normalBias = .9;
  light.shadow.bias = -.0003;
  Object.assign(light.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, far: radius * 6 });
  light.shadow.camera.updateProjectionMatrix();
  base.traverse(child => { if (child instanceof T.Mesh) child.castShadow = true; });
  scene.add(base, light, light.target, rim, rim.target, fill, floor);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0, previous = 0, disposed = false, width = 0, height = 0;
  let state = initial, pose: Pose = closed, spread = initial.spread, see = Number(initial.clear);
  let goal = goalPose(spec, initial.open, false);
  let flight: { start: number; from: T.Vector3; target: T.Vector3; zoom: number } | undefined;
  let manual = false, dirty = true;
  const direction = axis[initial.direction].clone();
  const target = center.clone();
  const desired = new T.Vector3();
  function position() {
    // Fit the projected bounding box, including a leaf in motion, on both narrow and wide stages.
    const a = Math.max(pose.left, pose.right) * Math.PI / 180;
    const leaf = spec.width / (spec.model === "AE-202" ? 2 : 1);
    const reach = leaf * Math.sin(a);
    const side = leaf * Math.max(0, -Math.cos(a));
    const overhang = side * (spec.model === "AE-202" ? 2 : 1);
    const offset = Math.min(spec.width * .20, spec.height * .14, spec.depth * .38) * spread;
    const box = new T.Vector3(size.x + overhang + offset * .7,
      size.y + reach + offset * 1.2, size.z + offset * 1.2);
    if (!manual) {
      desired.copy(center);
      desired.y -= (reach + offset) * .5;
      if (spec.model === "AE-101") desired.x += (spec.hinge === "left" ? -1 : 1) * side * .5;
      if (flight) {
        const fraction = reduced.matches ? 1 : T.MathUtils.smoothstep(performance.now() - flight.start, 0, 370);
        direction.lerpVectors(flight.from, axis[state.direction], fraction).normalize();
        target.lerpVectors(flight.target, desired, fraction);
        camera.zoom = T.MathUtils.lerp(flight.zoom, 1, fraction);
        if (fraction >= 1) flight = undefined;
      } else target.copy(desired);
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(direction, radius * 3);
      camera.lookAt(target);
      controls.update();
    }
    const project = (v: T.Vector3) => {
      v.applyQuaternion(camera.quaternion);
      return Math.abs(v.x) * box.x + Math.abs(v.y) * box.y + Math.abs(v.z) * box.z;
    };
    const aspect = width / height;
    const half = .565 * Math.max(project(new T.Vector3(1, 0, 0)) / aspect, project(new T.Vector3(0, 1, 0)));
    Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
    camera.updateProjectionMatrix();
  }
  function draw() {
    if (!disposed && !frame && width && height) frame = requestAnimationFrame(paint);
  }
  function paint(now: number) {
    frame = 0;
    if (disposed || !width || !height) return;
    const step = reduced.matches ? Infinity : Math.min(50, now - previous || 16);
    previous = now;
    // The engineering motion path releases the lock before moving either leaf
    // and seats the left leaf first on a double-door cabinet.
    const stops = spread && state.open && !reduced.matches ? [] : advance(pose, goal, step);
    const next = stops.at(-1) ?? pose;
    const targetSpread = samePose(next, closed) ? state.spread : 0;
    const s = tween(spread, targetSpread, step / 600);
    const alpha = tween(see, Number(state.clear), step / 260);
    if (dirty || stops.length || s !== spread || alpha !== see) {
      spread = s; see = alpha; pose = next;
      model.apply(pose, spread, see);
      floor.position.z = bounds.min.z - 2 - spread * Math.min(spec.width, spec.height) * .12;
      floor.material.opacity = .13 * (1 - see * .66);
      renderer.shadowMap.needsUpdate = true;
      dirty = false;
    }
    position();
    renderer.render(scene, camera);
    if (!samePose(pose, goal) || spread !== state.spread || see !== Number(state.clear) || flight) draw();
  }
  function orient() {
    manual = false;
    flight = { start: performance.now(), from: camera.position.clone().sub(controls.target).normalize(),
      target: controls.target.clone(), zoom: camera.zoom };
  }
  function userMove() { manual = true; flight = undefined; onOrbit(); }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (width === w && height === h) return;
    width = w; height = h;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    draw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  controls.addEventListener("start", userMove);
  controls.addEventListener("change", draw);
  resize();
  return {
    change(next: Options) {
      if (next.frame !== state.frame) orient();
      goal = goalPose(spec, next.open, false);
      state = next;
      draw();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      scene.remove(base);
      floor.geometry.dispose();
      floor.material.dispose();
      light.shadow.dispose();
      renderer.dispose();
    },
  };
}
