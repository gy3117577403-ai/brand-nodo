import {doorId,wrapId,braceId,structureSlot,cadTarget,fixingId} from "./assembly-structure";
import {cutBody} from "./body-cuts";
import {adjustPose,reviewBase} from "./review-pose";
import {covers,floorSkin} from "./entry-geometry";
import {innerHardware} from "./inner-hardware";
import {innerMesh,placeInner} from "./inner-door-geometry";
import {sheetMetal,sheetBend} from "./sheet-finish";
import {positionInside} from "./interior-geometry";
import * as T from "three";
import {seatCrossbar} from "./crossbar-geometry";
import {memberPositions,seatMatrix,roleOf} from "./surface-sites";
import {outfitMesh,positionOutfit} from "./outfit-geometry";
import type { CabinetHole } from "./engineering-api";
import {braces,doorStrips,frame,hardware,wrapPanel} from "./panel-geometry";
import type {Face} from "./panel-layout";
import { piercedPanel } from "./fitting-panel";
import { prepareDrive, pinGuide } from "./lock-rig";
import { rodSeat, tongueDepth } from "./lock-motion";
import { kindOf, lockPattern } from "./lock-pattern";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { splitReturns } from "./hinge-geometry";
import { axisOf, frontOf } from "./hinge-layout";
import {mounting,posts,socket} from "./structure-geometry";
import {headerSection,headerTangent} from "./header-section";
import { axialPosition, foamPath, walkFoam, lapEnd, lapInset, rodGuide, type LinkSettings } from "./ae-linkage";
import { panelSize, sideReturn, type Hand, type MeshData, type Mount, type Size, type Spec } from "./fitting-layout";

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
import {coordinate,featureOverlay} from "./profile-geometry";

function geometry(part: MeshData["parts"][number], rod?:Mount) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(part.vertices!.flat(), 3));
  if(rod?.pose?.profile){
    const pos=g.getAttribute("position");
    for(const s of rod.pose.profile.stretch){
      for(let i=0;i<pos.count;i++)pos.setComponent(i,s.axis,coordinate(pos.getComponent(i,s.axis),s));
    }
  }
  if (rod?.rod||rod?.siteRod) {
    const pos=g.getAttribute("position");
    for (let i=0;i<pos.count;i++) pos.setX(i,axialPosition(pos.getX(i),rod.material.code,rod.siteRod??rod.h));
  }
  g.setIndex(part.triangles!.flat());
  g.computeVertexNormals();
  return g;
}

const shell = "#d9e1e9", cover = "#eef2f5", fold = "#c9d4df", dark = "#596b7b", rail = "#aab9c7";

// Keep the full formed section, including the mitres at the two side returns.
function singleHeader(width:number,height:number,wrap:number,t:number){
  const points:number[]=[],indices:number[]=[];
  const quad=(a:number,b:number,c:number,d:number)=>indices.push(a,c,b,a,d,c);
  for(const {cut,outer,inner} of headerSection(t)){
    const i=points.length/3,left=cut+wrap-1.5;
    for(const x of [left,width-left])for(const [y,down] of [outer,inner])
      points.push(x,y,height-down);
    if(i){
      quad(i-4,i-2,i+2,i);
      quad(i-3,i+1,i+3,i-1);
      quad(i-4,i,i+1,i-3);
      quad(i-2,i-1,i+3,i+2);
    }
  }
  const j=points.length/3-4;
  quad(0,1,3,2);quad(j,j+2,j+3,j+1);
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute(points,3));
  g.setIndex(indices);g.computeVertexNormals();
  return g;
}

// Lightweight folded profiles for interactive dimensions when there is no matching archived CAD mesh.
function previewBody(root: T.Group, spec: Spec, linked=false) {
  const { width: w, height: h, depth: d } = spec;
  const t=spec.structure?.wrap??spec.frameGauge??2, dual=spec.model==="AE-202"&&spec.structure;
  const vent=spec.structure?.panels?.config.vents.length;
  const sideCuts=vent||spec.bodyCuts?.some(h=>h.face==="left"||h.face==="right");
  if(vent||spec.bodyCuts?.some(h=>h.face==="back"))wrapPanel(root,spec,"back",t,shell);
  else sheetMetal(plate(root, [w/2,d-t/2,h/2], [w,t,h], shell),"y").userData.surface="back";
  for (const s of [0,1]) {
    const singleCap=spec.model==="AE-101";
    const gauge=spec.frameGauge??1.5,cap=spec.structure?.panel[s?"top":"bottom"]??(singleCap?gauge:2);
    const x = s ? w-t/2 : t/2, z = s ? h-cap/2 : cap/2;
    if(sideCuts)wrapPanel(root,spec,s?"right":"left",t,shell);
    else sheetMetal(plate(root, [x, d/2+10, h/2], [t,d-20,h], shell),s?"x":"-x").userData.surface=s?"right":"left";
    const face=s?"top":"bottom";
    const cuts=[...spec.bodyCuts??[],...spec.structure?.entry?.holes??[]].filter(q=>q.face===face);
    if(!s&&spec.structure?.entry?.standard)floorSkin(root,spec,spec.structure.entry);
    else if(cuts.length||singleCap&&(s||!spec.structure?.entry)){
      const shape=piercedPanel(w-2*t,d-t-.1-headerTangent,cap,spec.model==="AE-101"&&spec.hinge==="right",cuts);
      shape.rotateX(Math.PI/2);
      const mesh=sheetMetal(body(root,shape,cover,.24),s?"z":"-z");
      mesh.position.set(t,d-t-.1,s?h-cap:0);
      mesh.userData.surface=face;
    }else if(!s&&spec.structure?.entry)floorSkin(root,spec,spec.structure.entry);
    else sheetMetal(plate(root, [w/2,d/2+10,z],[w-2*t,d-20,cap], cover),s?"z":"-z").userData.surface=s?"top":"bottom";
    const edgeStart=root.children.length;
    if(!linked)plate(root, [s ? w-11 : 11,20+gauge/2,h/2],[22,gauge,h-4], fold);
    const capStart=root.children.length;
    // The lower AE-101 return mirrors the formed upper profile. Leave
    // bottom cut-outs on the independent floor skin in cabinet coordinates.
    if(singleCap)body(root,singleHeader(w,s?h:0,t,cap),fold,.34).scale.z=s?1:-1;
    else if(dual)socket(root,spec,dual,!!s);
    else plate(root, [w/2,21,s ? h-12 : 12],[w-44,2,24], fold);
    for(const f of sideReturn(w,gauge,!!s)){
      plate(root,[f.x,f.y,h/2],[f.w,f.d,h-(f.angle?43:39)],f.angle?shell:cover).rotation.z=f.angle;
    }
    if(!dual&&!singleCap){
      plate(root, [w/2,16,s ? h-22 : 22],[w-42,11,2], cover);
      plate(root, [w/2,11,s ? h-26 : 26],[w-42,2,9], shell);
    }
    for(let i=edgeStart;i<root.children.length;i++){
      const obj=root.children[i];
      if(obj instanceof T.Mesh)sheetBend(obj);
      const horizontal=i>=capStart&&Math.abs(obj.position.z-h/2)>1;
      obj.userData.frame="frame/"+(horizontal?(s?"上框":"下框"):(s?"右框":"左框"));
    }
  }
  if(spec.structure){
    mounting(root,spec,spec.structure);posts(root,spec,spec.structure);
    let stud=0,earth=0;
    for(const part of root.children){
      const {surface,frame}=part.userData;
      if(surface==="stud")part.userData.assembly=structureSlot("structure/stud",stud++);
      else if(surface==="earth")part.userData.assembly=structureSlot("structure/earth",earth++);
      else if(["top","bottom","mount"].includes(surface))part.userData.assembly="structure/"+surface;
      else if(["left","right","back"].includes(surface))part.userData.assembly=wrapId;
      else if(frame)part.userData.assembly=frame==="frame/上框"?"structure/top":frame==="frame/下框"?"structure/bottom":wrapId;
    }
  }else{
    sheetMetal(plate(root, [w/2,d-26.25,h/2],[w-55,2.5,h-35], "#b8c7d5", .38),"-y").userData.surface="mount";
    for (const x of [47, w-47]) for (const z of [45, h-45]) {
      pin(root, x,d-26,z,9,3,dark);
      pin(root, x,d-30,z,6,6,cover);
      pin(root, x,d-33,z,3.5,4,rail);
    }
  }
}
function previewDoor(group: T.Group, spec: Spec, hand: Hand, automatic: boolean, customSeal:boolean) {
  const { width: w, height: h } = panelSize(spec);
  const t = spec.gauge ?? 2;
  group.userData.sheet=sheetMetal(plate(group, [w/2,t/2,h/2], [w,t,h], cover, .38),"-y");
  if (spec.model==="AE-202" && hand==="left" && h>53) {
    sheetBend(plate(group,[w+7.5,19.5+t/2,h/2],[15,t,h-52.55],fold)).userData.feature="lip";
    sheetBend(plate(group,[w-t/2,17,h/2],[t,5,h-52.55],fold));
  }
  for (const s of [0,1]) {
    const x = s ? w-1 : 1, z = s ? h-1 : 1;
    sheetBend(plate(group, [x,8,h/2], [2,14,h-2], shell));
    sheetBend(plate(group, [w/2,8,z], [w,14,2], shell));
    if (!customSeal) {
      plate(group, [s ? w-17 : 17, t+3, h/2], [8,6,h-28], dark, .14);
      plate(group, [w/2, t+3, s ? h-17 : 17], [w-32,6,8], dark, .14);
    }
    if(spec.structure?.panels||spec.previewRails?.disabled)continue;
    const rails=spec.previewRails;
    const inset=Boolean(s)===(hand==="left") ? rails?.seam??(spec.model==="AE-202"?66:31) : rails?.inset??31;
    const rx = s ? w-inset : inset;
    const length=h+6-2*(rails?.end??30);
    plate(group, [rx,t+7.5,h/2],[12,15,length],fold);
    plate(group, [rx,t+15.5,h/2],[8,.9,length],rail,.12);
    for (let y=44; y<=h-35; y+=25) pin(group,rx,t+16,y,2.3,1,dark);
  }
  const rightLeaf=spec.model==="AE-202"&&hand==="right";
  for(const part of group.children)part.userData.assembly=structureSlot(doorId,rightLeaf?1:0);
  // In assembly mode the purchased hinges belong to the frame, not the moving leaf.
  if (!automatic) for (const y of [44, h-44]) {
    const x = hand === "left" ? 6.6 : w-6.6;
    plate(group, [x,11,y], [12,6,50], rail);
    pin(group,x,8.5,y,4.8,39,dark,true);
    for (const dz of [-20,20]) pin(group,x,8.5,y+dz,5,4,rail,true);
  }
}
export type Doors = Partial<Record<Hand, T.Group>>;
export function matchesCabinet(spec: Spec, source?: MeshData): source is MeshData {
  return !!source?.dimensions && (["width","depth","height"] as const).every(k => spec[k] === source.dimensions![k])
    && (spec.model === "AE-202" ? source.parts.some(p => p.id === "door_right") :
      !source.parts.some(p => p.id === "door_right") && source.doorHinge === spec.hinge);
}

export function enclosure(spec: Spec, source?: MeshData, automatic = false, customSeal=false, linked=false, editHinges=false) {
  const base = new T.Group();
  const doors: Doors = {};
  const {width: w} = panelSize(spec);
  const useCad = matchesCabinet(spec,source);
  const panels=spec.structure?.panels,archived=useCad?source.parameters?.structureMachining?.brace:undefined;
  const fixed=panels?.config.braceVariant;
  const previewBraces=panels&&(!useCad||!!(fixed||archived?.variant)&&
    (fixed!==archived?.variant||panels.brace.inset!==archived?.inset||
      panels.brace.seam!==archived?.seam||panels.brace.end!==archived?.end));
  const hinge = linked ? [axisOf(spec),frontOf(spec)] : useCad && source.hinge ? source.hinge : [9.1,8.5];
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
    // Keep a matching archived solid. A draft may switch profiles or move
    // the hole line while the archived door is still the background.
    if(previewBraces){
      const rightLeaf=spec.model==="AE-202"&&hand==="right";
      const layer=frame(spec,rightLeaf?"door_right":"door");
      braces(layer,spec,{...panels.config,brace:panels.brace});
      for(const part of layer.children){
        const index=part.userData.pick==="b0"?0:1;
        part.userData.assembly=structureSlot(braceId,rightLeaf?3-index:index);
      }
      door.add(layer);
    }
  }
  if (!useCad) previewBody(base, spec, linked);
  else for (const part of source.parts) {
    if(linked && part.id?.startsWith("hinge_"))continue;
    // A saved cabinet can be the background of a changed draft. Render the
    // current plan once on its door pivot, never both it and the archived strip.
    if(spec.structure?.panels&&part.id?.startsWith("strip_"))continue;
    if((panels?.config.braceDisabled||previewBraces)&&part.id?.startsWith("brace_"))continue;
    if (!part.vertices || !part.triangles || part.accessoryId || part.trialFit) continue;
    const hand = part.group === "door_right" ? "right" : part.group === "door" ? (spec.model === "AE-101" ? spec.hinge : "left") : undefined;
    const door = hand && doors[hand];
    const panel = part.id === "door" || part.id === "door_right";
    const updated=linked&&editHinges&&part.id==="wrap"?splitReturns(part,spec):undefined;
    if(updated)base.userData.returnProfile=updated.profile;
    const model=updated?.wrap??part;
    const object = body(door || base, geometry(linked&&editHinges?cutBody(model,spec,source.parameters):model), panel ? cover : part.id === "mount" ? rail : hand ? fold : shell, .32);
    if(panel)sheetMetal(object,"-y",spec.gauge??2);
    else if(part.id==="wrap")sheetMetal(object,"wrap",spec.structure?.wrap??spec.frameGauge??1.5);
    else if(part.id==="top"||part.id==="bottom")sheetMetal(object,part.id==="top"?"z":"-z",spec.structure?.panel[part.id]??spec.frameGauge??1.5);
    else if(part.id==="mount")sheetMetal(object,"-y",spec.structure?.gauge.mount??2.5);
    if(part.id)object.userData.assembly=cadTarget(part.id,spec.model==="AE-202",spec.hinge==="right");
    if(!door)object.userData.surface=part.id==="wrap"?"back":part.id;
    if (door) {
      object.position.sub(door.position).sub(door.parent!.position);
      if(panel) {door.userData.sheet=object; door.userData.archived=true;}
    }
  }
  if(spec.structure?.entry)covers(base,spec,spec.structure.entry);
  const cfg=spec.structure?.panels?.config;
  if(cfg)for(const f of ["door","door_right","left","right","back"] as Face[]){
    if(spec.model==="AE-101"&&f==="door_right")continue;
    const target=f==="door"?doors[spec.model==="AE-202"?"left":spec.hinge]:f==="door_right"?doors.right:base;
    const layer=frame(spec,f);
    hardware(layer,spec,cfg,f);
    if(f==="door"||f==="door_right")doorStrips(layer,spec,f);
    if(layer.children.length)target?.add(layer);
  }
  return { base, doors };
}
/** Rebuild just the affected door skin. Keep both pivots, camera, hardware and the archived mesh intact. */
export function lockDoors(base:T.Group, doors:Doors, spec:Spec, mounts:Mount[], manual:CabinetHole[]|undefined,
                          bare?:Hand) {
  const {width,height}=panelSize(spec);
  const pivots=Object.values(doors).map(d=>d.parent);
  for(const obj of base.children) obj.visible=!bare||pivots.includes(obj);
  for (const door of Object.values(doors)) {
    const {hand,sheet,archived}=door.userData;
    if (!sheet) continue;
    const face=spec.model==="AE-202"&&hand==="right"?"door_right":"door";
    const cuts=mounts.filter(m=>kindOf(m)&&m.hand===hand).flatMap(m=>lockPattern(m,spec));
    const holes=[...(manual??[]).filter(h=>h.face===face),...cuts,...(spec.structure?.fastening?.holes??[]).filter(h=>h.face===face),...(spec.structure?.panels?.holes??[]).filter(h=>h.face===face)];
    const dynamic=archived ? manual!==undefined : !!holes.length;
    const key=dynamic?JSON.stringify(holes):"";
    if (door.userData.sketchKey!==key) {
      if (door.userData.sketch) disposeTree(door.userData.sketch);
      door.userData.sketch=dynamic ? sheetMetal(body(door,piercedPanel(width,height,spec.gauge??2,hand==="right",holes),cover,.5),"-y") : undefined;
      if(door.userData.sketch)door.userData.sketch.userData.assembly=sheet.userData.assembly;
      door.userData.sketchKey=key;
    }
    const current=door.userData.sketch??sheet;
    for(const obj of door.children) obj.visible=bare ? hand===bare && obj===current : obj!==sheet || obj===current;
  }
}
// A half-round, flat-backed section swept around a closed, rounded door path.
export function foamGeometry(width:number,height:number,gauge:number,c:LinkSettings,seamSide?:"left"|"right") {
  const vertices:number[]=[], triangles:number[]=[];
  const slices=12,stride=slices+1,rule=c.foamRule;
  const radius=rule?.radius??c.radius;
  function section(x:number,z:number,nx:number,nz:number){
    for(let k=0;k<=slices;k++){
      const a=k*Math.PI/slices,d=radius*Math.cos(a);
      vertices.push(x+d*nx,gauge+radius*Math.sin(a),z+d*nz);
    }
  }
  const open=walkFoam(width,height,c,seamSide,section);
  const points=vertices.length/3,last=points-stride;
  for(let i=0;i<(open?last:points);i++) {
    const next=i%stride===slices ? i-slices : i+1;
    const a=(i+stride)%points,b=(next+stride)%points;
    triangles.push(i,next,a,next,b,a);
  }
  // Cap the two R6 sections separately. A wraparound would recreate the missing leg.
  if(open)for(let j=1;j<stride-1;j++){
    triangles.push(0,j+1,j,last,last+j,last+j+1);
  }
  const shape=new T.BufferGeometry();
  shape.setAttribute("position",new T.Float32BufferAttribute(vertices,3));
  shape.userData.foamSection=stride;
  shape.setIndex(triangles);
  shape.computeVertexNormals();
  return shape;
}

// The R6 flat face sits on the passive leaf's return. The rounded face points out.
export function lapGeometry(radius:number,length:number){
  const points:number[]=[],faces:number[]=[],n=13;
  for(const z of [0,length])for(let i=0;i<n;i++){
    const angle=Math.PI*i/(n-1);
    points.push(radius*Math.cos(angle),-radius*Math.sin(angle),z);
  }
  for(let i=0;i<n;i++){
    const j=(i+1)%n;
    faces.push(i,n+i,j,j,n+i,n+j);
    if(i>0&&i<n-1)faces.push(0,i,i+1,n,n+i+1,n+i);
  }
  const shape=new T.BufferGeometry();
  shape.setAttribute("position",new T.Float32BufferAttribute(points,3));
  shape.setIndex(faces);
  shape.computeVertexNormals();
  return shape;
}

export function sealPaths(spec:Spec,doors:Doors,config:LinkSettings,highlight:boolean) {
  const {width,height}=panelSize(spec);
  const path=foamPath(width,height,config,spec.model==="AE-202"),meeting=config.foamRule?.meeting;
  if (!config.foam || path.issue) return [];
  const objects=Object.values(doors).map(door=>{
    const seam=spec.model==="AE-202"?(door.userData.hand==="right"?"left":"right"):undefined;
    const shape=foamGeometry(width,height,spec.gauge??2,config,seam);
    const object=body(door,shape,highlight?"#108486":"#425366");
    object.name="foam";
    object.userData.foamKey=door.userData.hand;
    return object;
  });
  if(path.pair&&meeting&&doors.left){
    const strip=body(doors.left,lapGeometry(meeting.radius,path.pair.strip),highlight?"#108486":"#425366");
    strip.position.set(width+lapInset(meeting),meeting.seat,lapEnd(meeting));
    strip.name="foam";
    strip.userData.foamKey="lap";
    objects.push(strip);
  }
  return objects;
}

export function sizeOf(mesh: MeshData): Size {
  const bounds = new T.Box3();
  for (const p of mesh.parts) for (const [x,y,z] of p.vertices ?? []) bounds.expandByPoint(new T.Vector3(x,y,z));
  return bounds.getSize(new T.Vector3()).toArray();
}
// FJ.SGDXK (drawing FJ.DXK). The web lies on the leaf. The return lips face the cabinet.
function fixedGuide(root:T.Group,guide:NonNullable<Mount["guide"]>){
  const {width,length,depth:d,lip,thickness:t,pitch,bore}=guide.rule;
  const half=width/2,u=half-t,h=length/2,group=new T.Group();
  group.userData.guide=true;
  group.userData.item=guide.id;
  group.name=guide.rule.code;
  root.add(group);
  const solid=(shape:T.Shape,depth:number)=>{
    const g=new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:16});
    const item=body(group,g,"#879eac",.32);
    item.userData.assembly=guide.id;
    item.name=guide.rule.code;
    return item;
  };
  const web=new T.Shape();
  web.moveTo(-u,-h);web.lineTo(u,-h);web.lineTo(u,h);web.lineTo(-u,h);web.closePath();
  for(const z of [-pitch/2,pitch/2]){
    const hole=new T.Path();
    hole.absarc(0,z,bore/2,0,Math.PI*2,true);
    web.holes.push(hole);
  }
  const back=solid(web,t);
  back.rotation.x=Math.PI/2;
  back.position.y=t;
  const wall=new T.Shape();
  wall.moveTo(u,0);wall.absarc(u,t,t,-Math.PI/2,0,false);
  wall.lineTo(half,d-t);wall.absarc(u,d-t,t,0,Math.PI/2,false);
  wall.lineTo(half-lip,d);wall.lineTo(half-lip,d-t);wall.lineTo(u,d-t);wall.closePath();
  for(const side of [-1,1]){
    const flange=solid(wall,length);
    flange.rotation.y=side===1?0:Math.PI;
    flange.position.z=-side*h;
  }
}

export function accessory(mesh: MeshData, m: Mount, spec?:Spec,assets:Record<string,MeshData>={}):T.Group {
  if(m.siteInner){
    const root=innerMesh(mesh,m.siteInner,m.id),[local,marks]=root.children;
    local.rotation.set(0,0,0);
    local.position.fromArray(m.material.fitting!.datum!.pin).negate();
    marks.visible=false;
    return root;
  }
  if(m.inner){
    const root=innerMesh(mesh,m.inner,m.id);
    if(spec&&m.inner.equipment?.length)innerHardware(root,m,m.inner,spec,assets);
    return root;
  }
  if(m.outfit&&spec){
    const group=outfitMesh(m,spec);
    if(m.site?.role&&!m.site.role.startsWith("window/"))for(const node of group.children)node.visible=roleOf(node)===m.site.role;
    return group;
  }
  const cover=m.material.fitting?.canopy;
  if(cover&&spec&&m.pose){
    // The original generator draws from the cabinet corner. Build it in the
    // part frame so the common seat solver can rotate and translate it once.
    const body=new T.Group();
    const shape=outfitMesh({...m,outfit:{...cover,left:0,front:0}},{...spec,height:0});
    shape.position.fromArray(m.material.fitting!.datum!.pin).negate();
    body.add(shape);body.userData.item=m.id;
    return body;
  }
  const root = new T.Group(), local = new T.Group();
  root.add(local);
  const bounds = new T.Box3();
  if (m.hardware==="seal") {
    // The catalog cylinder is a material sample. Use a separate schematic pad on the cabinet.
    const [w,h,d]=m.size;
    const pad=body(local,new RoundedBoxGeometry(w,d,h,3,Math.min(3,h/3,d/3,w/3)),"#334453",.2);
    pad.userData.color="#334453";
    if(m.site)local.position.fromArray(m.material.fitting!.datum!.pin).negate();
    root.userData.item=m.id;
    return root;
  }
  const lock = m.profile === "lock";
  const trialLock = lock && m.material.fitting?.trialLock;
  let faceStart=0;
  for (const part of mesh.parts) {
    if (!part.vertices || !part.triangles) continue;
    const big=kindOf(m)==="MS821", small=kindOf(m)==="MS813";
    // The stainless version has fewer caps. Match named features, never array positions.
    const name=part.name??"";
    const core=name.includes("锁芯_工具孔"), tongue=small && name.startsWith("R_锁舌");
    const color=trialLock && part.color?.length===3 ? "#"+new T.Color().fromArray(part.color).getHexString() :
      lock ? (core?"#172933":tongue?"#be8842":/^R_(锁面壳|面板)/.test(name)?"#556d7c":"#adbbc5") : "#849aaa";
    const object = body(local, geometry(part,m), color, m.direction ? 0 : lock ? .24 : .45);
    if(m.hardware==="hinge"&&part.id==="hinge-3")object.userData.hingeBack=true;
    // Only the formed sheets. Purchased assemblies also contain nuts, pins,
    // rollers and rubber cushions, which retain their catalogue finish.
    if(m.hardware==="plate"||name==="双排孔轨面")sheetMetal(object,"z");
    else if(m.profile==="box"&&name==="前挡板")sheetMetal(object,"-z");
    else if(m.hardware==="wall"&&/挂耳$/.test(name))sheetMetal(object,"z");
    else if(/^(中间桥板|侧边补板|导轨翻边|斜接片|夹片竖边|夹脚|压紧折边|[左右]侧壁|[左右]安装耳|折底|后挡边)$/.test(name))sheetBend(object);
    // Only the roller/slider assembly protrudes beyond the shank. Turn about its bore,
    // leaving the two drive tabs and the handed bend at the lock untouched.
    if(m.guide&&part.vertices.some(v=>v[2]<-rodGuide.strapWidth)){
      object.rotation.x=Math.PI;
      object.position.y=-2*rodGuide.bend;
    }
    object.userData.catalogPart=part.id;
    object.userData.faceStart=faceStart;faceStart+=part.triangles.length;
    object.name=name;
    if (lock) {
      // Front face Z=0 seats on the outer surface. Move only the schematic
      // rear plate / fastener stack. Never flip the escutcheon or scale a purchased mesh.
      const gauge=spec?.gauge??2;
      if (big && /^H_后(安装|部传动)/.test(name)) object.position.z=-gauge;
      if (small && name.startsWith("H_安装压板")) object.position.z=2-gauge;
      if (small && /^(H_连接轴|[HR]_锁舌)/.test(name)) {
        object.position.z=21-(spec?tongueDepth(spec,m):22);
      }
      object.userData.detail=!!trialLock||core||tongue||name.includes("锁芯环");
    }
    object.userData.color = m.hardware==="plate"?"#c2904c":m.fix?"#607b92":color;
    if(m.direction) {
      object.userData.detail=true;
      object.userData.color=m.direction===1?"#b48442":"#5c83a3";
    }
    bounds.expandByObject(object);
  }
  const center = bounds.getCenter(new T.Vector3());
  if (lock && m.material.modelCode?.startsWith("JN-MS821-")) local.position.y = -center.y;
  if (lock) prepareDrive(root,local,m,spec);
  if (m.pose) {
    featureOverlay(root,m.pose);
    local.position.fromArray(m.material.fitting!.datum!.pin).negate();
    root.userData.item=m.id;
    return root;
  }
  if (!lock) local.position.set(-center.x,-center.y,-bounds.min.z);
  if(m.fastening&&m.fastening.mode!=="locate"&&!m.issue){
    const {mode,bore,count,dx,dy}=m.fastening;
    const weld=mode==="weld",radius=weld?3:bore/2-.35,gauge=spec?.gauge??2;
    // Door-local X reverses on the inside. These remain children of the same
    // mount so alternate hands, turns and animated openings use one transform.
    let pos=0;
    for(const x of [-dx/2,dx/2])for(const y of count===2?[dy/2]:[dy/2,-dy/2]){
      const target=structureSlot(fixingId(m),pos++);
      const pin=(r:number,length:number,z:number,color:string,n=20)=>{
        const obj=body(root,new T.CylinderGeometry(r,r,length,n),color,.35);
        obj.userData.assembly=target;
        obj.rotation.x=Math.PI/2;obj.position.set(x,y,z);
      };
      pin(radius,16,weld?8:8-gauge,weld?"#b77833":"#607b93");
      if(!weld)pin(radius+2.5,3.5,-gauge-1.75,"#54798c",6);
      pin(radius+3,1,2,"#c8b69b");
      pin(radius+2.5,4,4.5,weld?"#dbad65":"#54798c",6);
    }
  }
  if (m.profile === "box" && m.material.modelCode === "FJ.A4") {
    local.rotation.y = Math.PI;
    local.position.set(center.x,-center.y,bounds.max.z);
  }
  if (m.hardware === "hinge") {
    // Pivot at the paired knuckle bores, independent of the fastener head envelopes.
    // V1's flat rear datum is 35.60 from the bore. The tessellated knuckle tip
    // is slightly short of the theoretical circular extreme.
    const z=spec?.hingeAxis && Math.abs(bounds.max.z-bounds.min.z-40.125)<.01
      ? bounds.min.z+35.6 : bounds.max.z-4.525;
    local.position.set(4.55-bounds.max.x,-center.y,-z);
  } else if (m.hardware==="tube") {
    local.position.set(0,0,12.5);
  } else if (m.hardware==="wall") {
    const origin=m.fix?.wallSeat?.origin;
    // Archived revisions without a registered seat retain their saved convention.
    if(origin)local.position.set(-origin[0],-origin[1],-origin[2]);
    else local.position.set(-27,m.material.code.endsWith(".40")?-47:-10,0);
  } else if (m.hardware==="plate") {
    local.position.set(0,0,0);
  } else if (m.hardware === "ring") {
    local.position.set(-center.x,-center.y,-31); // underside of washer
  } else if (m.direction) {
    // Catalog Y = -10.5 is the common axis of the straight rod and guide.
    local.position.set(-center.x,rodGuide.bend,0);
    if(m.guide)fixedGuide(root,m.guide);
  }
  root.userData.item = m.id;
  return root;
}
export function locate(object: T.Group, m: Mount, spec: Spec, selected: boolean) {
  if(object.userData.editionApplied){
    object.quaternion.identity();
    object.position.set(0,0,0);
    delete object.userData.editionApplied;
  }
  const inside = !kindOf(m) && m.rule.side === "inside";
  if(m.carrier||m.site&&m.outfit){
    seatMatrix(m.carrier??m).decompose(object.position,object.quaternion,object.scale);
  }else if(m.pose) {
    object.position.fromArray(m.pose.at);
    object.quaternion.fromArray(m.pose.rotation);
  }
  else if(m.crossbar)seatCrossbar(object,m.crossbar.code,m.crossbar.centre,m.crossbar);
  else if(m.inner)placeInner(object,m.inner);
  else if(m.interior)positionInside(object,m.interior);
  else if(m.outfit)positionOutfit(object,m,false);
  else if (m.hardware==="seal") {
    object.position.set(m.x,m.sealDepth!,m.y);
  } else if (m.hardware==="wall" && m.fix) {
    const {x,y,z,turn,index}=m.fix;
    const outward=[2,-1,0,1];
    const side=turn%2 ? index%2?3:1 : index<2?0:2;
    const quarter=outward[side]+(turn>=2?2:0)+(m.material.code.endsWith(".40")?2:0);
    object.position.set(x,y,z);
    if(m.fix.wallSeat){
      // An in-place direction change can use the other bore on the same cached mesh.
      object.children[0].position.fromArray(m.fix.wallSeat.origin).negate();
      object.rotation.set(Math.PI/2,0,m.fix.wallSeat.quarter*Math.PI/2);
    }
    else object.rotation.set(-Math.PI/2,0,quarter*Math.PI/2);
  } else if(m.hardware==="plate" && m.fix){
    object.position.set(m.x,m.fix.y,m.y-(m.topGauge??1.5)-2);
  } else if (m.hardware === "ring") {
    object.position.set(m.x,m.fix?.y??(spec.depth+20)/2,m.y);
    object.rotation.set(Math.PI,0,(m.fix?.turn??0)*Math.PI/2);
  } else if (m.hardware === "hinge") {
    object.position.set(m.x,frontOf(spec),m.y);
    object.rotation.set(Math.PI/2,0,m.hand === "left" ? Math.PI : 0);
  } else if(m.hardware==="tube") {
    object.position.set(m.x,frontOf(spec),m.y);
    object.rotation.set(0,0,m.hand==="left"?Math.PI:0);
  } else if (m.direction) {
    object.position.set(m.x,rodSeat(spec,m),m.y);
    // Catalog X -> ±door Z, Y -> ±door X, Z -> door Y.
    object.rotation.set(-Math.PI/2,0,-m.direction*Math.PI/2);
  } else {
    object.position.set(m.x, inside ? (spec.gauge ?? 2) : 0, m.y);
    // STEP X/Y form the mounting plane. Reverse X when viewing the inside of the door.
    object.rotation.set(Math.PI/2, inside ? Math.PI : 0, 0);
    object.rotateOnWorldAxis(new T.Vector3(0,1,0), -m.rotation * Math.PI / 2);
  }
  memberPositions(object,m,spec);
  if(m.editionPose&&!m.outfit){
    reviewBase(object,m);
    adjustPose(object,m.editionPose);
    object.userData.editionApplied=true;
  }
  pinGuide(object,m,spec);
  object.traverse(o => {
    if (o instanceof T.Mesh && o.userData.color) {
      const warning=m.issue||m.collision||m.outfit?.warning&&m.outfit.face==="top";
      const tint = warning ? "#d46049" : m.rod?.overLimit ? "#d7903a" : m.profile === "lock" ? "#208d8f" : "#429b9b";
      o.material.color.set(o.userData.color);
      if (warning || m.rod?.overLimit || selected&&!o.userData.detail) o.material.color.lerp(new T.Color(tint), warning ? .86 : .83);
    }
  });
}
export function disposeTree(root: T.Object3D) {
  root.traverse(o => {
    if (o instanceof T.Mesh || o instanceof T.Points || o instanceof T.Line) {
      o.geometry.dispose();
      o.material.dispose();
    }
  });
  root.removeFromParent();
}
