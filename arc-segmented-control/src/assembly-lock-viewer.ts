import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { disposeTree } from "./fitting-geometry";
import { doorLayer, type lockAssembly } from "./assembly-lock-model";

export type LockView = "outside" | "inside" | "part";
type Assembly = ReturnType<typeof lockAssembly>;

function viewport(host: HTMLElement, change: () => void) {
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, 60000);
  camera.up.set(0, 0, 1);
  // Markers must sit outside the orbit pointer-capture target.
  const controls = new OrbitControls(camera, host.querySelector<HTMLElement>(".asm-lock-orbit") ?? host);
  controls.zoomToCursor = true;
  controls.minZoom = .6;
  controls.maxZoom = 5;
  controls.addEventListener("change", change);
  let width = 1, height = 1;
  return {
    camera,
    set(layer:number, target:T.Vector3, direction:T.Vector3, w:number, h:number, free = false) {
      width = w;
      height = h;
      camera.layers.set(layer);
      camera.zoom = 1;
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(direction.normalize(), 25000);
      // Keep both installed views on the selected side of the sheet.
      const rear = direction.y > 0;
      controls.minAzimuthAngle = free ? -Infinity : rear ? Math.PI - 1.3 : -1.3;
      controls.maxAzimuthAngle = -controls.minAzimuthAngle;
      controls.minPolarAngle = free ? 0 : .45;
      controls.maxPolarAngle = Math.PI - controls.minPolarAngle;
      controls.update();
    },
    zoom(factor: number) {
      camera.zoom = T.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom);
      change();
    },
    draw(renderer:T.WebGLRenderer, scene:T.Scene) {
      const w = host.clientWidth, h = host.clientHeight, x = host.offsetLeft;
      if (!w || !h) return;
      const scale = Math.max(width / w, height / h) / 2;
      camera.left = -w * scale;
      camera.right = w * scale;
      camera.top = h * scale;
      camera.bottom = -h * scale;
      camera.updateProjectionMatrix();
      renderer.setViewport(x, 0, w, h);
      renderer.setScissor(x, 0, w, h);
      renderer.render(scene, camera);
    },
    dispose() {
      controls.removeEventListener("change", change);
      controls.dispose();
    }
  };
}

// One WebGL context and one set of geometry. The two cameras are independently
// controlled, so inspecting a detail never loses the installation reference.
export function lockViewer(canvas:HTMLCanvasElement, overview:HTMLElement, closeup:HTMLElement) {
  const renderer = new T.WebGLRenderer({canvas, alpha:true, antialias:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.autoClear = false;
  const scene = new T.Scene();
  const key = new T.DirectionalLight(0xfff9ef, 1.8);
  const rim = new T.DirectionalLight(0xe0efff, 1.65);
  key.position.set(-4, -6, 8);
  rim.position.set(5, 4, 2);
  for (const light of [key, rim, new T.HemisphereLight(0xffffff, 0xdce5f3, 1.55)]) {
    light.layers.enableAll();
    scene.add(light);
  }
  let active: Assembly | undefined;
  let view: LockView = "outside", index = 0;
  let pending = 0;
  function invalidate() {
    if (!pending) pending = requestAnimationFrame(draw);
  }
  const whole = viewport(overview, invalidate), detail = viewport(closeup, invalidate);
  function draw() {
    pending = 0;
    renderer.setScissorTest(false);
    renderer.clear();
    if (!active) return;
    renderer.setScissorTest(true);
    whole.draw(renderer, scene);
    overview.querySelectorAll<HTMLElement>("[data-lock-pin]").forEach((pin, i) => {
      const p = active!.sites[i]?.point.clone().project(whole.camera);
      pin.hidden = !p || Math.abs(p.x) > 1 || Math.abs(p.y) > 1;
      if (p) {
        pin.style.left = (1 + p.x) * 50 + "%";
        pin.style.top = (1 - p.y) * 50 + "%";
      }
    });
    if (active.sites[index]) detail.draw(renderer, scene);
  }
  function select(next:LockView, at:number, reset = false) {
    if (!active) return;
    const {sites, spec:{width:w, height:h, depth:d}} = active;
    const site = sites[at];
    const inside = next === "inside";
    const part = next === "part";
    const side = (site?.hand ?? active.spec.hinge) === "right" ? -1 : 1;
    if (reset || inside !== (view === "inside")) {
      const target = new T.Vector3(w / 2, inside ? 0 : d / 2, h / 2);
      whole.set(inside ? doorLayer : 0, target, new T.Vector3(side * (inside ? .11 : .38), inside ? 1 : -1, inside ? .06 : .22),
        (w + (inside ? 0 : d * .38)) * 1.13, (h + (inside ? 0 : d * .22 + w * .08)) * 1.11);
    }
    view = next;
    index = at;
    if (site) {
      const center = site.bounds.getCenter(new T.Vector3());
      const size = site.bounds.getSize(new T.Vector3());
      // A projecting tongue can shift the bounds far away from the keyway.
      // Aim the exterior at the spindle, leaving the door edge in frame at 1x.
      if (!part && !inside) {
        center.x = site.point.x;
        center.y = (site.point.y + site.bounds.min.y) / 2;
      }
      const direction = new T.Vector3(side * (part ? .72 : .38), inside ? 1 : -1, part ? .4 : .15);
      const span = Math.max(size.x, size.y, size.z);
      detail.set(part ? site.layer : doorLayer, center, direction,
        part ? span * 1.34 : Math.max(size.x * 2.1, size.y * 1.5, Math.min(site.edge * 2.2, size.x * 3.6)),
        part ? span * 1.34 : size.z * 1.46, part);
    }
    invalidate();
  }
  function show(model?:Assembly) {
    if (active) disposeTree(active.base);
    active = model;
    if (!model) { invalidate(); return; }
    scene.add(model.base);
    select(view, 0, true);
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    invalidate();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  observer.observe(overview);
  return {show, select, zoom:(factor:number) => (active?.sites.length ? detail : whole).zoom(factor),
    dispose() {
      cancelAnimationFrame(pending);
      observer.disconnect();
      whole.dispose();
      detail.dispose();
      if (active) disposeTree(active.base);
      renderer.dispose();
    }
  };
}
