import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { axialPosition, foamPath, type LinkSettings } from "./ae-linkage";
import { panelSize, type Hand, type MeshData, type Mount, type Size, type Spec } from "./fitting-layout";

const metal = (color: string) => new T.MeshStandardMaterial({
  color, roughness: .68, metalness: .13, side: T.DoubleSide, flatShading: true,
});
const edges = (shape: T.BufferGeometry, opacity: number) => new T.LineSegments(
  new T.EdgesGeometry(shape, 35), new T.LineBasicMaterial({ color: 0x283d4f, opacity, transparent: true }));
function body(parent: T.Object3D, shape: T.BufferGeometry, color: string, opacity = 0) {
  const object = new T.Mesh(shape, metal(color));
  object.castShadow = object.receiveShadow = true;
  if (opacity) object.add(edges(shape, opacity));
  parent.add(object);
  return object;
}
function plate(group: T.Object3D, at: Size, size: Size, color: string, outline = .24) {
  const mesh = body(group, new T.BoxGeometry(...size.map(n => Math.max(.1, n))), color, outline);
  mesh.position.set(...at);
  return mesh;
}
function pin(group: T.Object3D, x: number, y: number, z: number, r: number, h: number, color: string, upright = false) {
  const mesh = body(group, new T.CylinderGeometry(r, r, h, 20), color, .22);
  mesh.position.set(x,y,z);
  if (upright) mesh.rotation.x = Math.PI/2;
  return mesh;
}
function geometry(part: MeshData["parts"][number], rod?:Mount) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(part.vertices!.flat(), 3));
  if (rod?.rod) {
    const pos=g.getAttribute("position");
    for (let i=0;i<pos.count;i++) pos.setX(i,axialPosition(pos.getX(i),rod.material.code,rod.h));
  }
  g.setIndex(part.triangles!.flat());
  g.computeVertexNormals();
  return g;
}

const shell = "#d9e1e9", cover = "#eef2f5", fold = "#c9d4df", dark = "#596b7b", rail = "#aab9c7";

// Lightweight folded profiles for interactive dimensions when there is no matching archived CAD mesh.
function previewBody(root: T.Group, spec: Spec) {
  const { width: w, height: h, depth: d } = spec;
  plate(root, [w/2,d-1,h/2], [w,2,h], shell);
  for (const s of [0,1]) {
    const x = s ? w-1 : 1, z = s ? h-1 : 1;
    plate(root, [x, d/2+10, h/2], [2,d-20,h], shell);
    plate(root, [w/2,d/2+10,z],[w-4,d-20,2], cover);
    plate(root, [s ? w-12 : 12,21,h/2],[24,2,h-4], fold);
    plate(root, [w/2,21,s ? h-12 : 12],[w-44,2,24], fold);
    plate(root, [s ? w-22 : 22,16,h/2],[2,11,h-39], cover);
    plate(root, [w/2,16,s ? h-22 : 22],[w-42,11,2], cover);
    plate(root, [s ? w-26 : 26,11,h/2],[9,2,h-43], shell);
    plate(root, [w/2,11,s ? h-26 : 26],[w-42,2,9], shell);
  }
  plate(root, [w/2,d-24,h/2],[w-55,2.5,h-35], "#b8c7d5", .38);
  for (const x of [47, w-47]) for (const z of [45, h-45]) {
    pin(root, x,d-26,z,9,3,dark);
    pin(root, x,d-30,z,6,6,cover);
    pin(root, x,d-33,z,3.5,4,rail);
  }
  for (const z of [56, h-56]) for (const x of [58, w-58]) {
    pin(root,x,18,z,5,15,fold);
  }
}
function previewDoor(group: T.Group, spec: Spec, hand: Hand, automatic: boolean, customSeal:boolean) {
  const { width: w, height: h } = panelSize(spec);
  const t = spec.gauge ?? 2;
  plate(group, [w/2,t/2,h/2], [w,t,h], cover, .38);
  for (const s of [0,1]) {
    const x = s ? w-1 : 1, z = s ? h-1 : 1;
    plate(group, [x,8,h/2], [2,14,h-2], shell);
    plate(group, [w/2,8,z], [w,14,2], shell);
    if (!customSeal) {
      plate(group, [s ? w-17 : 17, t+3, h/2], [8,6,h-28], dark, .14);
      plate(group, [w/2, t+3, s ? h-17 : 17], [w-32,6,8], dark, .14);
    }
    const rx = s ? w-31 : 31;
    plate(group, [rx,t+7.5,h/2],[12,15,h-54],fold);
    plate(group, [rx,t+15.5,h/2],[8,.9,h-54],rail,.12);
    for (let y=44; y<=h-35; y+=25) pin(group,rx,t+16,y,2.3,1,dark);
  }
  // In assembly mode the purchased hinges belong to the frame, not the moving leaf.
  if (!automatic) for (const y of [44, h-44]) {
    const x = hand === "left" ? 6.6 : w-6.6;
    plate(group, [x,11,y], [12,6,50], rail);
    pin(group,x,8.5,y,4.8,39,dark,true);
    for (const dz of [-20,20]) pin(group,x,8.5,y+dz,5,4,rail,true);
  }
  const stud = hand === "left" ? 53 : w-53;
  pin(group,stud,10,51,5,17,"#bda16a");
}
export type Doors = Partial<Record<Hand, T.Group>>;
export function matchesCabinet(spec: Spec, source?: MeshData): source is MeshData {
  return !!source?.dimensions && (["width","depth","height"] as const).every(k => spec[k] === source.dimensions![k])
    && (spec.model === "AE-202" ? source.parts.some(p => p.id === "door_right") :
      !source.parts.some(p => p.id === "door_right") && source.doorHinge === spec.hinge);
}

export function enclosure(spec: Spec, source?: MeshData, automatic = false, customSeal=false) {
  const base = new T.Group();
  const doors: Doors = {};
  const {width: w} = panelSize(spec);
  const useCad = matchesCabinet(spec,source);
  const hinge = useCad && source.hinge ? source.hinge : [9.1,8.5];
  const hands: Hand[] = spec.model === "AE-202" ? ["left","right"] : [spec.hinge];
  for (const hand of hands) {
    const pivot = new T.Group();
    pivot.position.set(hand === "left" ? hinge[0] : spec.width-hinge[0],hinge[1],0);
    base.add(pivot);
    const door = new T.Group();
    door.position.set((hand === "left" ? 2.5 : spec.width-2.5-w) - pivot.position.x, -pivot.position.y, 3);
    door.userData.hand = hand;
    doors[hand] = door;
    pivot.add(door);
    if (!useCad) previewDoor(door, spec, hand, automatic, customSeal);
  }
  if (!useCad) previewBody(base, spec);
  else for (const part of source.parts) {
    if (!part.vertices || !part.triangles || part.accessoryId || part.trialFit) continue;
    const hand = part.group === "door_right" ? "right" : part.group === "door" ? (spec.model === "AE-101" ? spec.hinge : "left") : undefined;
    const door = hand && doors[hand];
    const panel = part.id === "door" || part.id === "door_right";
    const object = body(door || base, geometry(part), panel ? cover : part.id === "mount" ? rail : hand ? fold : shell, .32);
    if (door) object.position.sub(door.position).sub(door.parent!.position);
  }
  return { base, doors };
}
// A half-round, flat-backed section swept around a closed, rounded door path.
export function foamGeometry(width:number,height:number,gauge:number,c:LinkSettings) {
  const vertices:number[]=[], triangles:number[]=[];
  const r=c.corner, p=c.inset+r, slices=12, stride=slices+1;
  const corners=[[width-p,height-p],[p,height-p],[p,p],[width-p,p]];
  for (let i=0;i<4;i++) {
    const [cx,cz]=corners[i];
    for (let j=0;j<=12;j++) {
      if (j===0 && ((i%2===0 && height===2*p) || (i%2===1 && width===2*p))) continue;
      const angle=(i+j/12)*Math.PI/2;
      for (let k=0;k<=slices;k++) {
        const a=k*Math.PI/slices, rad=r+c.radius*Math.cos(a);
        vertices.push(cx+rad*Math.cos(angle),gauge+c.radius*Math.sin(a),cz+rad*Math.sin(angle));
      }
    }
  }
  const points=vertices.length/3;
  for(let i=0;i<points;i++) {
    const next=i%stride===slices ? i-slices : i+1;
    const a=(i+stride)%points,b=(next+stride)%points;
    triangles.push(i,next,a,next,b,a);
  }
  const shape=new T.BufferGeometry();
  shape.setAttribute("position",new T.Float32BufferAttribute(vertices,3));
  shape.setIndex(triangles);
  shape.computeVertexNormals();
  return shape;
}

export function sealPaths(spec:Spec,doors:Doors,config:LinkSettings,highlight:boolean) {
  const {width,height}=panelSize(spec);
  if (!config.foam || foamPath(width,height,config).issue) return [];
  return Object.values(doors).map(door=>{
    const shape=foamGeometry(width,height,spec.gauge??2,config);
    const object=body(door,shape,highlight?"#108486":"#425366");
    object.name="foam";
    return object;
  });
}

export function sizeOf(mesh: MeshData): Size {
  const bounds = new T.Box3();
  for (const p of mesh.parts) for (const [x,y,z] of p.vertices ?? []) bounds.expandByPoint(new T.Vector3(x,y,z));
  return bounds.getSize(new T.Vector3()).toArray();
}
export function accessory(mesh: MeshData, m: Mount) {
  const root = new T.Group(), local = new T.Group();
  root.add(local);
  const bounds = new T.Box3();
  if (m.hardware==="seal") {
    // The catalog cylinder is a material sample. Use a separate schematic pad on the cabinet.
    const [w,h,d]=m.size;
    const pad=body(local,new RoundedBoxGeometry(w,d,h,3,Math.min(3,h/3,d/3,w/3)),"#334453",.2);
    pad.userData.color="#334453";
    root.userData.item=m.id;
    return root;
  }
  const lock = m.profile === "lock";
  for (const [i, part] of mesh.parts.entries()) {
    if (!part.vertices || !part.triangles) continue;
    const color = lock ? (i >= 5 && i < 8 ? "#334250" : i === 9 ? "#768694" : "#94a2ae") : "#849aaa";
    const object = body(local, geometry(part,m), color, m.direction ? 0 : lock ? .24 : .45);
    object.userData.color = color;
    bounds.expandByObject(object);
  }
  const center = bounds.getCenter(new T.Vector3());
  if (lock && m.material.modelCode?.startsWith("JN-MS821-")) local.position.y = -center.y;
  if (!lock) local.position.set(-center.x,-center.y,-bounds.min.z);
  if (m.profile === "box" && m.material.modelCode === "FJ.A4") {
    local.rotation.y = Math.PI;
    local.position.set(center.x,-center.y,bounds.max.z);
  }
  if (m.hardware === "hinge") {
    // The hinge bore is inset from the outside of the bracket. Keep the source mesh at 1:1.
    local.position.set(4.7-bounds.max.x,-center.y,4.5-bounds.max.z);
  } else if (m.hardware === "ring") {
    local.position.set(-center.x,-center.y,-31); // underside of washer
  } else if (m.direction) {
    local.position.set(-center.x,0,0);
  }
  root.userData.item = m.id;
  return root;
}
export function locate(object: T.Group, m: Mount, spec: Spec, selected: boolean) {
  const inside = m.rule.side === "inside";
  if (m.hardware==="seal") {
    object.position.set(m.x,m.sealDepth!,m.y);
  } else if (m.hardware === "ring") {
    object.position.set(m.x,(spec.depth+20)/2,m.y);
    object.rotation.set(Math.PI,0,0);
  } else if (m.hardware === "hinge") {
    object.position.set(m.x,8.5,m.y);
    object.rotation.set(Math.PI/2,0,m.hand === "left" ? Math.PI : 0);
  } else if (m.direction) {
    object.position.set(m.x,18,m.y);
    object.rotation.set(Math.PI,m.direction*Math.PI/2,0);
  } else {
    object.position.set(m.x, inside ? (spec.gauge ?? 2) : 0, m.y);
    // STEP X/Y form the mounting plane. Reverse X when viewing the inside of the door.
    object.rotation.set(Math.PI/2, inside ? Math.PI : 0, 0);
    object.rotateOnWorldAxis(new T.Vector3(0,1,0), -m.rotation * Math.PI / 2);
  }
  object.traverse(o => {
    if (o instanceof T.Mesh && o.userData.color) {
      const tint = m.issue ? "#d46049" : m.rod?.extension ? "#d7903a" : m.profile === "lock" ? "#208d8f" : "#429b9b";
      o.material.color.set(o.userData.color);
      if (selected || m.issue || m.rod?.extension) o.material.color.lerp(new T.Color(tint), m.issue ? .86 : .83);
    }
  });
}
export function disposeTree(root: T.Object3D) {
  root.traverse(o => {
    if (o instanceof T.Mesh || o instanceof T.LineSegments) {
      o.geometry.dispose();
      o.material.dispose();
    }
  });
  root.removeFromParent();
}
