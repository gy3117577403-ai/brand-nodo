import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { advance, closed, goalPose, samePose, type Pose } from "./lock-motion";
import { inspect, type Part, type Surface } from "./sales-inspection";
import type { SalesModel } from "./sales-scene";

export type Direction = "home" | "front" | "side" | "top";
export type Options = {
  open: boolean; spread: number; clear: boolean; direction: Direction; frame: number;
  names: boolean; guides: boolean; spin: boolean; scrub: boolean;
};
export const initialView: Options = {
  open: false, spread: 0, clear: false, direction: "home", frame: 0,
  names: false, guides: false, spin: false, scrub: false,
};
const axis = {
  home: new T.Vector3(.64, -1.34, .42).normalize(),
  front: new T.Vector3(0, -1, 0),
  side: new T.Vector3(1, 0, 0),
  top: new T.Vector3(0, -.0001, 1).normalize(),
};
const tween = (a: number, b: number, speed: number) => Math.abs(a - b) <= speed ? b : a + Math.sign(b - a) * speed;

// One scene and one set of controls for inline, comparison and full-screen views.
export function createStage(canvas: HTMLCanvasElement, svg: SVGSVGElement, model: SalesModel, initial: Options,
  surface: Surface, onOrbit: () => void, onFocus: (name: string) => void) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 80000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = .4;
  controls.maxZoom = 12;
  controls.screenSpacePanning = true;
  controls.rotateSpeed = .73;
  controls.zoomSpeed = .85;
  const { base, bounds, spec } = model;
  // A pooled model can have been put away with its doors open. Restore the installed
  // coordinates before recording the reference points for the assembly guides.
  model.apply(closed, 0);
  const parts = inspect(model, svg);
  let finish = surface;
  parts.finish(surface);
  const center = bounds.getCenter(new T.Vector3());
  const radius = bounds.getSize(new T.Vector3()).length();
  const room = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  const studio = pmrem.fromScene(room, .055, .1, 100, { size: 64 });
  room.dispose();
  pmrem.dispose();
  scene.environment = studio.texture;
  scene.environmentRotation.x = Math.PI / 2;
  scene.environmentIntensity = .66;
  const light = new T.DirectionalLight(0xfffbf2, 1.73);
  const rim = new T.DirectionalLight(0xd5e9ff, .95);
  const fill = new T.HemisphereLight(0xf8fcff, 0xc4d3da, 1.14);
  rim.position.copy(center).add(new T.Vector3(1.3, .8, .95).multiplyScalar(radius));
  rim.target.position.copy(center);
  const floor = new T.Mesh(new T.PlaneGeometry(radius * 10, radius * 10),
    new T.ShadowMaterial({ color: 0x30495c, opacity: .105, depthWrite: false }));
  floor.receiveShadow = true;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = T.PCFShadowMap;
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.normalBias = .7;
  light.shadow.bias = -.00027;
  light.shadow.radius = 4;
  base.traverse(child => { if (child instanceof T.Mesh) child.castShadow = true; });
  scene.add(base, light, light.target, rim, rim.target, fill, floor);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0, previous = 0, disposed = false, width = 0, height = 0, active = true;
  let state = initial, pose: Pose = closed, spread = initial.spread, see = Number(initial.clear);
  let goal = goalPose(spec, initial.open, false);
  let spreadRate = 1 / 1000;
  let focus: Part | undefined, hover: Part | undefined;
  let flight: { time: number; from: T.Vector3; to: T.Vector3; target: T.Vector3; half: number; duration: number } | undefined;
  let manual = false, dirty = true, dragging = false;
  const direction = axis[initial.direction].clone(), up = new T.Vector3(0,0,1);
  const target = center.clone();
  const right = new T.Vector3(), vertical = new T.Vector3(), midpoint = new T.Vector3(), span = new T.Vector3();
  const projected = new T.Box3(), local = new T.Box3();
  const basis = new T.Matrix4();
  const sun = new T.Vector3(-.43,-.58,2.9);
  function measure() {
    const box = parts.measure();
    const size = box.getSize(span).length() * .65;
    box.getCenter(light.target.position);
    light.position.copy(light.target.position).addScaledVector(sun,size);
    Object.assign(light.shadow.camera, {left:-size, right:size, bottom:-size, top:size, far:size*6});
    light.shadow.camera.updateProjectionMatrix();
    floor.position.copy(light.target.position);
    floor.position.z = box.min.z - 2;
    renderer.shadowMap.needsUpdate = true;
  }
  function position(step: number) {
    if (manual && !flight && !state.spin) return;
    let mix = 1;
    if (flight) {
      flight.time += step;
      mix = T.MathUtils.smoothstep(flight.time, 0, flight.duration);
      // The current orbit may be the exact opposite of a requested preset.
      const from = flight.from, to = flight.to;
      const angle = Math.atan2(from.y, from.x);
      const turn = Math.atan2(to.y,to.x) - angle;
      const yaw = angle + Math.atan2(Math.sin(turn), Math.cos(turn)) * mix;
      const pitch = T.MathUtils.lerp(Math.asin(from.z), Math.asin(to.z), mix);
      direction.set(Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch));
    } else if (state.spin) direction.applyAxisAngle(up, Math.min(step,50) * .00021);
    const aspect = width / height;
    right.crossVectors(up,direction).normalize();
    vertical.crossVectors(direction,right).normalize();
    basis.makeBasis(right,vertical,direction).transpose();
    // Fit the actual visible layers individually. A world-space box around a diagonal
    // fan would include large empty corners, wasting the room needed for small details.
    projected.makeEmpty();
    for (const part of parts.list) {
      if (part.box.isEmpty() || (focus && focus !== part)) continue;
      projected.union(local.copy(part.box).applyMatrix4(basis));
    }
    projected.getCenter(midpoint);
    target.copy(right).multiplyScalar(midpoint.x).addScaledVector(vertical,midpoint.y).addScaledVector(direction,midpoint.z);
    projected.getSize(span);
    let half = (focus ? .68 : .553) * Math.max(span.x / aspect, span.y, 10);
    if (state.spin) {
      const box = focus?.box ?? parts.box;
      box.getCenter(target);
      box.getSize(span);
      const across = Math.hypot(span.x,span.y);
      half = .555 * Math.max(across / aspect, Math.abs(direction.z) * across + Math.hypot(direction.x,direction.y) * span.z);
    }
    if (flight) {
      target.lerp(flight.target, 1-mix);
      half = T.MathUtils.lerp(flight.half,half,mix);
      if (mix === 1) flight = undefined;
    }
    controls.target.copy(target);
    camera.zoom = 1;
    camera.position.copy(target).addScaledVector(direction,radius * 5);
    camera.lookAt(target);
    controls.update();
    Object.assign(camera,{left:-half*aspect, right:half*aspect, top:half, bottom:-half});
    camera.updateProjectionMatrix();
  }
  function draw() {
    if (!disposed && active && !frame && width && height) frame = requestAnimationFrame(paint);
  }
  let pointer: { x:number; y:number } | undefined, message = false, delay = 0;
  function highlight(next?: Part) {
    if (hover === next) return;
    hover = next;
    message = false;
    clearTimeout(delay);
    if (next) delay = window.setTimeout(() => { message = true; draw(); }, 215);
    draw();
  }
  function pick(e: PointerEvent | MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    if (!width || !height || !rect.width || !rect.height) return;
    const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
    pointer = {x:x*width,y:y*height};
    return parts.pick(x*2-1,1-2*y,camera,state.clear,focus);
  }
  let queued: PointerEvent | undefined;
  function move(e: PointerEvent) {
    if (dragging || e.buttons || e.pointerType === "touch" || state.spin) return;
    queued = e;
    draw();
  }
  function leave() { queued = undefined; highlight(); }
  function orient(to?: T.Vector3, duration = 400) {
    manual = false;
    const from = camera.position.clone().sub(controls.target).normalize();
    if (from.lengthSq() < .1) from.copy(direction);
    flight = {time:0,from,to:to ?? from,target:controls.target.clone(),half:camera.top/camera.zoom,duration};
    leave();
    draw();
  }
  function isolate(next?: Part) {
    focus = next;
    onFocus(next?.name ?? "");
    orient(undefined,450);
  }
  function select(e: MouseEvent) {
    const part = pick(e);
    isolate(part === focus ? undefined : part);
  }
  function userMove() {
    dragging = true;
    manual = true;
    flight = undefined;
    leave();
    onOrbit();
  }
  function userEnd() {
    dragging = false;
    direction.copy(camera.position).sub(controls.target).normalize();
  }
  function paint(now: number) {
    frame = 0;
    if (disposed || !active || !width || !height) return;
    const ms = previous ? Math.min(50, now - previous) : 16;
    const step = reduced.matches ? Infinity : ms;
    previous = now;
    // Preserve the real latch sequence. A closing door must be seated before an
    // explosion starts, and no door may swing around a displaced hinge.
    const next = state.scrub && !state.open ? closed :
      spread && state.open ? pose : advance(pose, goal, step).at(-1) ?? pose;
    const requested = samePose(next, closed) ? state.spread : 0;
    const level = state.scrub || reduced.matches ? requested : tween(spread,requested,step * spreadRate);
    const clear = tween(see, Number(state.clear), step / 300);
    const moving = dirty || !samePose(next,pose) || level !== spread;
    if (moving) {
      spread = level;
      pose = next;
      model.apply(pose,spread);
      measure();
      dirty = false;
    }
    see = clear;
    position(step);
    if (queued && !moving && !flight) highlight(pick(queued));
    queued = undefined;
    const changing = parts.style(step,see,hover,focus);
    floor.material.opacity = .105 * (1 - see * .64) * (1 - spread * .5) * (focus ? .2 : 1);
    renderer.render(scene,camera);
    parts.overlay(camera,width,height,state.names,state.guides && spread > .015,focus,
      hover && message && pointer ? {part:hover,...pointer} : undefined);
    if (changing || state.spin || !samePose(pose, goal) || spread !== state.spread || see !== Number(state.clear) || flight) draw();
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (width === w && height === h) return;
    width = w; height = h;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    if (manual) {
      camera.right = camera.top * width / height;
      camera.left = -camera.right;
      camera.updateProjectionMatrix();
    }
    draw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  controls.addEventListener("start",userMove);
  controls.addEventListener("end",userEnd);
  controls.addEventListener("change",draw);
  canvas.addEventListener("pointermove",move);
  canvas.addEventListener("pointerleave",leave);
  canvas.addEventListener("dblclick",select);
  resize();
  return {
    change(next: Options, look: Surface, visible: boolean) {
      active = visible;
      if (!active) leave();
      if (finish !== look) { finish = look; parts.finish(look); }
      const transform = next.open !== state.open || next.spread !== state.spread;
      if (next.spread !== state.spread || next.open !== state.open) {
        const distance = Math.abs(next.spread - spread);
        // Full strokes take about a second. A reversed stroke only needs to cover the remaining gap.
        spreadRate = Math.max(.75, distance) / (next.spread > spread ? 990 : 790);
      }
      const turn = next.frame !== state.frame;
      if (focus && (turn || transform)) { focus = undefined; onFocus(""); orient(); }
      if (turn) orient(axis[next.direction]);
      else if (next.spin !== state.spin && !dragging && (!manual || next.spin)) {
        orient(next.spin && Math.abs(direction.z) > .98 ? axis.home : undefined);
      } else if (transform && manual) orient(undefined,300);
      if (turn || transform || next.clear !== state.clear || next.spin) leave();
      goal = goalPose(spec, next.open, false);
      state = next;
      draw();
    },
    unfocus() { isolate(); },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      clearTimeout(delay);
      observer.disconnect();
      canvas.removeEventListener("pointermove",move);
      canvas.removeEventListener("pointerleave",leave);
      canvas.removeEventListener("dblclick",select);
      controls.removeEventListener("start",userMove);
      controls.removeEventListener("end",userEnd);
      controls.removeEventListener("change",draw);
      controls.dispose();
      parts.dispose();
      scene.remove(base);
      floor.geometry.dispose();
      floor.material.dispose();
      light.shadow.dispose();
      studio.dispose();
      renderer.dispose();
    },
  };
}
