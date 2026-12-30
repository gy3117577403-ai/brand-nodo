import * as T from "three";
import type { Component, Layer, SalesModel } from "./sales-scene";
import { dimensions } from "./sales-dimensions";

export type Surface = "stainless" | "steel" | "smooth" | "texture" | "galvanized";
const finishes: Record<Surface, [number, number, number]> = {
  stainless: [0xd8dfe4, .32, .72], steel: [0xcbd5dc, .51, .32], galvanized: [0xbac5cb, .48, .44],
  smooth: [0xe1e5e7, .32, .08], texture: [0xd6dbde, .65, .06],
};
export type Part = Component & { box: T.Box3; rest: T.Vector3; glow: number; fade: number };
type Sheet = T.MeshStandardMaterial;
const accent = new T.Color(0x24979f);
const short = (name: string) => name.length <= 13 ? name : name.slice(0, 12) + "…";

// Track the visible solids of this assembly only. Meshes, profiles and machining are never cloned.
export function inspect(model: SalesModel, svg: SVGSVGElement) {
  const parts = new Map<Component, Part>();
  const solid = new Map<T.Mesh, Part>();
  const surfaces = new Map<Sheet, {part: Part; emission: T.Color; tint: T.Color; roughness: number; metalness: number}>();
  const paint = new Map<T.Material, {part: Part; alpha: number; transparent: boolean; depth: boolean; edge: boolean}>();
  const shell = (p: Part) => p.major && (p.layer === "body" || p.layer === "left" || p.layer === "right");
  function walk(node: T.Object3D, owner: Component) {
    if (!node.visible) return;
    const key = model.roots.get(node) ?? owner;
    if (node instanceof T.Mesh || node instanceof T.Line) {
      let part = parts.get(key);
      if (!part) {
        part = { ...key, box: new T.Box3(), rest: new T.Vector3(), glow: 0, fade: 0 };
        parts.set(key, part);
      }
      if (node instanceof T.Mesh) {
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        solid.set(node, part);
      }
      const materials: T.Material[] = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of materials) {
        if (paint.has(m)) continue;
        paint.set(m, {part, alpha: m.opacity, transparent: m.transparent, depth: m.depthWrite, edge: node instanceof T.Line});
        if (m instanceof T.MeshStandardMaterial)
          surfaces.set(m, {part, emission: m.emissive.clone(), tint: m.color.clone(), roughness: m.roughness, metalness: m.metalness});
      }
    }
    for (const child of node.children) walk(child, key);
  }
  walk(model.base, model.roots.get(model.base)!);
  const list = [...parts.values()];
  const targets = [...solid.keys()];
  const box = new T.Box3(), tmp = new T.Box3();
  function measure() {
    box.makeEmpty();
    model.base.updateMatrixWorld(true);
    for (const p of list) p.box.makeEmpty();
    for (const [mesh, p] of solid) {
      tmp.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
      p.box.union(tmp);
      box.union(tmp);
    }
    return box;
  }
  measure();
  const major = new Map<Layer, Part>();
  for (const p of list) {
    if (p.box.isEmpty()) continue;
    p.box.getCenter(p.rest);
    if (p.major || !major.has(p.layer)) major.set(p.layer, p);
  }
  const labels = [...major.values()];
  for (const p of list) {
    if (!p.major && !p.box.isEmpty() && /门锁|大锁|小锁|MS8\d+/i.test(p.name) && !labels.some(q => p.name === q.name))
      labels.push(p);
  }
  function finish(mode: Surface) {
    const [color, rough, metal] = finishes[mode];
    for (const [m, original] of surfaces) {
      if (!shell(original.part) || original.tint.g < .25) continue;
      m.color.copy(original.tint).lerp(new T.Color(color), .72);
      m.roughness = rough;
      m.metalness = metal;
    }
  }
  let animate = false;
  function style(ms: number, see: number, hover?: Part, focus?: Part) {
    animate = false;
    for (const p of list) {
      const glow = p === hover ? 1 : 0;
      const fade = focus && p !== focus ? .91 : shell(p) && p !== focus ? see * .84 : 0;
      p.glow += T.MathUtils.clamp(glow - p.glow, -ms / 145, ms / 145);
      p.fade += T.MathUtils.clamp(fade - p.fade, -ms / 220, ms / 220);
      if (Math.abs(glow - p.glow) < .0001) p.glow = glow;
      if (Math.abs(fade - p.fade) < .0001) p.fade = fade;
      if (p.glow !== glow || p.fade !== fade) animate = true;
    }
    for (const [m, info] of surfaces) m.emissive.copy(info.emission).lerp(accent, .49 * info.part.glow);
    for (const [m, {part, alpha, transparent, depth, edge}] of paint) {
      const blend = transparent || !!part.fade;
      if (m.transparent !== blend) { m.transparent = blend; m.needsUpdate = true; }
      m.opacity = alpha * (1 - part.fade) * (edge && part.major ? .72 : 1);
      m.depthWrite = depth && !part.fade;
    }
    return animate;
  }
  const ray = new T.Raycaster();
  function pick(x: number, y: number, camera: T.Camera, clear: boolean, focus?: Part) {
    ray.setFromCamera(new T.Vector2(x,y), camera);
    const hits = ray.intersectObjects(targets, false);
    let first: Part | undefined;
    for (const hit of hits) {
      const p = solid.get(hit.object as T.Mesh);
      if (!p) continue;
      if (!first) first = p;
      if (focus === p || (!focus && !(clear && shell(p)))) return p;
    }
    return first;
  }

  const element = <K extends keyof SVGElementTagNameMap>(kind: K, parent: SVGElement, cls: string) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", kind);
    node.setAttribute("class", cls); parent.append(node); return node;
  };
  const guideLayer = element("g",svg,"sp-lines");
  const labelLayer = element("g",svg,"sp-labels");
  const tip = element("g",svg,"sp-hover");
  function pill(node: SVGGElement, name: string) {
    const rect = element("rect",node,"sp-tag");
    const text = element("text",node,"sp-tag-text");
    text.setAttribute("x","10"); text.setAttribute("y","15.5");
    rect.setAttribute("rx","8"); rect.setAttribute("height","23");
    return (value = name) => {
      const title = short(value);
      if (text.textContent !== title) text.textContent = title;
      const width = Math.ceil(Array.from(title).reduce((n,c) => n + (c.charCodeAt(0) < 128 ? 7.6 : 12), 20));
      rect.setAttribute("width",String(width));
      return width;
    };
  }
  const tooltip = pill(tip,"");
  const tags = labels.map(part => {
    const line = element("path", guideLayer, "sp-line");
    const tag = element("g", labelLayer, "sp-callout");
    const leader = element("path", tag, "sp-leader");
    const pin = element("circle",tag,"sp-pin");
    pin.setAttribute("r","3");
    const node = element("g",tag,"sp-label");
    return {part,line,tag,leader,pin,node,width:pill(node,part.name)(),x:0,y:0};
  });
  const point = new T.Vector3();
  function overlay(camera: T.Camera, w: number, h: number, names: boolean, lines: boolean,
    focus: Part | undefined, cursor?: {part: Part; x: number; y: number}) {
    guideLayer.style.display = lines ? "" : "none";
    labelLayer.style.display = names ? "" : "none";
    tip.style.display = cursor ? "" : "none";
    if (cursor) {
      const width = tooltip(cursor.part.name);
      const x = T.MathUtils.clamp(cursor.x + 14, 4, w - width - 4);
      tip.setAttribute("transform", "translate(" + x + " " + (cursor.y < 38 ? cursor.y + 15 : cursor.y - 34) + ")");
    }
    if (!names && !lines) return;
    const columns: [typeof tags, typeof tags] = [[],[]];
    for (const t of tags) {
      const {part} = t;
      part.box.getCenter(point).project(camera);
      t.x = Math.round((point.x + 1) * w / 2);
      t.y = Math.round((1 - point.y) * h / 2);
      if (lines) {
        point.copy(part.rest).project(camera);
        const x = (point.x + 1) * w / 2, y = (1 - point.y) * h / 2;
        t.line.setAttribute("d", Math.hypot(x-t.x,y-t.y) > 10 ? "M"+x+" "+y+"L"+t.x+" "+t.y : "");
      }
      if (!names) continue;
      t.tag.style.display = "none";
      if ((focus && focus !== part) || t.x < 0 || t.x > w || t.y < 0 || t.y > h) continue;
      columns[Number(t.x >= w/2)].push(t);
    }
    if (!names) return;
    columns.forEach((items, side) => {
      items.sort((a,b) => a.y - b.y);
      const count = Math.min(Math.floor((h-12)/29), items.length);
      let bottom = 5;
      for (const [i,t] of items.slice(0,count).entries()) {
        if (t.width + 14 > w / 2) continue;
        const y = Math.round(T.MathUtils.clamp(t.y - 12, bottom, h - (count-i)*29 - 5));
        const x = side ? w - t.width - 10 : 10;
        bottom = y + 29;
        t.tag.style.display = "";
        t.node.setAttribute("transform","translate("+x+" "+y+")");
        const edge = side ? x : x+t.width;
        t.leader.setAttribute("d","M"+edge+" "+(y+12)+"h"+(side?-10:10)+"L"+t.x+" "+t.y);
        t.pin.setAttribute("cx",String(t.x)); t.pin.setAttribute("cy",String(t.y));
      }
    });
  }
  function dispose() {
    svg.replaceChildren();
    for (const [m, init] of surfaces) {
      m.color.copy(init.tint); m.emissive.copy(init.emission);
      m.roughness = init.roughness; m.metalness = init.metalness;
    }
    for (const [m, init] of paint) {
      if (m.transparent !== init.transparent) m.needsUpdate = true;
      m.transparent = init.transparent; m.opacity = init.alpha; m.depthWrite = init.depth;
    }
  }
  return { finish, pick, measure, style, overlay, dispose, list, box, dimensions: dimensions(model,list,solid) };
}
