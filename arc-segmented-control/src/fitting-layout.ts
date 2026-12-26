import linkage from "./ae-linkage.json" with {type:"json"};
import type { PriceRecord } from "./price-library-api";

export type Hand = "left" | "right";
export type Model = "AE-101" | "AE-202";
export type Dim = "width" | "height" | "depth";
export type Spec = Record<Dim, number> & { previewRails?:{disabled?:boolean;inset:number;seam?:number;end:number}; hingeAxis?:import("./hinge-layout").HingeAxis; hingeSides?:import("./hinge-layout").HoleSide; bodyCuts?:import("./engineering-api").CabinetHole[]; model: Model; hinge: Hand; gauge?: number; frameGauge?:number; braceGauge?:number; structure?:import("./structure-layout").Structure };

// AE side return in the cabinet XY section. The 45° leg folds back towards
// the side wall. Its outer tangent is y = x - 10.5, terminating at x = 22.
export function sideReturn(width:number,gauge:number,right:boolean){
  const x=22-gauge/2, y=11.5+gauge*(Math.SQRT2-1)/2;
  const tip=15.636-gauge*Math.SQRT1_2/2, run=x-tip;
  const mirror=(u:number)=>right?width-u:u;
  return [
    {x:mirror(x),y:(y+20)/2,w:gauge,d:20-y,angle:0},
    {x:mirror(x-run/2),y:y-run/2,w:run*Math.SQRT2,d:gauge,angle:(right?-1:1)*Math.PI/4},
  ];
}
export type Source = { structure?:Spec["structure"]; holes?:import("./engineering-api").CabinetHole[]; model?: string; doorHinge?: string; dimensions?: Partial<Record<Dim, string | number>>; gauge?: number };
export type Profile = "box" | "lock" | "panel";
export type Rules = Partial<Record<string, Rule>>;
export type Size = [number, number, number];
export type Rule = {
  frame?:import("./mount-parents").Frame;
  enabled: boolean; face: Hand; side: "inside" | "outside";
  across: Hand | "hinge" | "latch" | "center" | "ratio"; vertical: "bottom" | "top" | "center" | "ratio";
  x: number; y: number; turn: number; cut?: boolean; allowance?: number;
  minWidth?: number; maxWidth?: number; minHeight?: number; maxHeight?: number; minDepth?: number; maxDepth?: number;
};
export type Definition = {
  trialLock?: "MS705-1" | "MS713-3A" | "MS830";
  canopy?:import("./outfit-layout").OutfitPart; datum?:import("./datum-layout").Datum; placeholder?:boolean;
  bounds?:[Size,Size]; digest?: string; revision: number; template: Profile; size: Size | null; rules: Rules;
};
export type Adjustments = Partial<Record<string, (Rule | null)[]>>;
export type TrialItem = { frozenFitting?:Definition; id: string; version: number | null; name: string; perUnit: number; fitOverrides?: Adjustments; placement?: { u: number; v: number } };
export type Mount = {
  lockFrame?:"top"|"bottom";
  siteInner?:import("./inner-door-layout").InnerPart;siteRod?:number;
  site?:import("./surface-sites").Seat; memberSites?:Record<string,Mount>; carrier?:Mount;
  editionPose?:import("./review-pose").Correction;
  editionNumber?:number;
  pose?: import("./datum-layout").MountPose;
  end?:import("./hinge-layout").HingeEnd; rank?:number; tubeLength?:number; joint?:import("./hinge-layout").HingeJoint;
  crossbar?:import("./crossbar-layout").CrossPart;
  innerAssets?:PriceRecord[];
  innerTongueDepth?:number;
  inner?:import("./inner-door-layout").InnerPart;
  fastening?:import("./fastening-layout").Option;
  interior?:import("./interior-layout").InsidePart;
  outfit?:import("./outfit-layout").OutfitPart; baseHeight?:number; wrap?:number;
  fix?:import("./fixing-layout").Station; topGauge?:number;
  hardware?: "crossbar" | "innerDoor" | "interior" | import("./outfit-layout").OutfitKind | "wall" | "plate" | "hinge" | "tube" | "ring" | "long" | "short" | "seal"; direction?: 1 | -1;
  guide?:{id:string;owner:string;x:number;y:number;axis:number;rule:import("./door-brace").LockBraceRule["guide"]};
  rod?:import("./ae-linkage").RodResult; sealDepth?:number; lift?:number;
  id: string; material: PriceRecord; index: number; rule: Rule; profile: Profile; size: Size;
  hand: Hand; x: number; y: number; w: number; h: number; rotation: number; issue: string; collision?:boolean;
};
export type MeshData = {
  dimensions?: Record<Dim, number>; hinge?: number[]; doorHinge?: string;
  parameters?: import("./engineering-board-geometry").CabinetMesh["parameters"];
  parts: {id?: string; name?: string; thickness?:number; vertices?: number[][]; triangles?: number[][]; group?: string; accessoryId?: string; trialFit?: boolean; color?: number[]}[];
};
export const presets: Record<Model, Spec> = {
  "AE-101": { model: "AE-101", width: 600, height: 800, depth: 250, hinge: "right" },
  "AE-202": { model: "AE-202", width: 1000, height: 800, depth: 300, hinge: "right" },
};
export const dimLabels = { width: "宽", height: "高", depth: "深" };
export const dimensions = Object.keys(dimLabels) as Dim[];
export const round = (n: number) => Math.round(n * 10) / 10;
export const isAE = (v?: string): v is Model => v === "AE-101" || v === "AE-202";
export const flip = (side: Hand): Hand => side === "left" ? "right" : "left";
export const trialId = (id: string, index: number) => id + "/" + index;
export const leftRight = (side: Hand) => side === "left" ? "左" : "右";

// A catalogue model can acquire an archive even when its original URL had no version query.
export function archivedModel(item:PriceRecord, version:number|null|undefined, frozen?:Definition) {
  const previous=item.modelHistory?.find(m=>m.version===version);
  const fitting=frozen??previous?.fitting;
  if(!previous||!item.meshUrl||!fitting)return;
  const url=item.meshUrl;
  const meshUrl=/[?&]version=\d+/.test(url)
    ?url.replace(/([?&]version=)\d+/,(_,key)=>key+previous.version)
    :url+(url.includes("?")?"&":"?")+"version="+previous.version;
  return {...item,version:previous.version,fitting,meshUrl};
}

export function getSpec(source?: Source): Spec {
  const spec = { ...presets[isAE(source?.model) ? source.model : "AE-101"] };
  for (const d of dimensions) {
    const value = Number(source?.dimensions?.[d]);
    if (value > 0 && value <= 10000) spec[d] = value;
  }
  if (source?.doorHinge === "left") spec.hinge = "left";
  if (source?.structure) spec.structure=source.structure;
  if (source?.gauge) spec.gauge = source.gauge;
  return spec;
}
export const lockEdge = (model:Model, modelCode?:string) =>
  linkage.lockEdges[modelCode?.startsWith("JN-MS821-")?"MS821":"MS813"][model];

export function initialRule(profile: Profile, model:Model="AE-101", modelCode?:string): Rule {
  const lock = profile === "lock";
  return { enabled: true, face: "right", side: lock ? "outside" : "inside", across: lock ? "latch" : "center",
    vertical: lock ? "center" : "bottom", x: lock ? lockEdge(model,modelCode) : 0, y: lock ? 0 : 60, turn: 0 };
}
export const panelSize = (spec: Spec) => ({
  width: spec.width/(spec.model === "AE-202" ? 2 : 1) - linkage.sizing.leafTrim, height: spec.height - linkage.sizing.heightTrim,
});
export function ruleKey(spec: Spec, map?: Rules | Adjustments) {
  const single = spec.model + ":" + spec.hinge;
  return spec.model === "AE-101" && map?.[single] ? single : spec.model;
}
export const eligible = (rule: Rule, spec: Spec) => !!rule.enabled &&
  spec.width >= (rule.minWidth ?? 0) && spec.width <= (rule.maxWidth ?? 10000) &&
  spec.height >= (rule.minHeight ?? 0) && spec.height <= (rule.maxHeight ?? 10000) &&
  spec.depth >= (rule.minDepth ?? 0) && spec.depth <= (rule.maxDepth ?? 10000);

export function baseRule(spec: Spec, rules: Rules, i: number) {
  const rule = rules[ruleKey(spec, rules)];
  return rule && i % 2 && spec.model === "AE-202" ? { ...rule, face: flip(rule.face) } : rule;
}

function anchor(mode: string, hand: Hand) {
  if (mode === "hinge") return hand;
  return mode === "latch" ? flip(hand) : mode;
}
function axis(mode: string, offset: number, span: number, inset: number) {
  if (mode === "ratio") return span * offset / 100;
  if (mode === "center") return span / 2 + offset;
  return mode === "left" || mode === "bottom" ? inset + offset : span - inset - offset;
}
function offset(mode: string, center: number, span: number, inset: number) {
  // Preserve three decimals in the percentage, matching the saved rule.
  if (mode === "ratio") return Math.min(100, Math.max(0, Math.round(100000 * center / span) / 1000));
  if (mode === "center") return round(center - span/2);
  return round((mode === "left" || mode === "bottom" ? center : span - center) - inset);
}

export function positionRule(spec: Spec, m: Mount, x: number, y: number, rule = m.rule): Rule {
  const { width, height } = m.pose??panelSize(spec);
  if(m.pose){
    x-=m.index*(m.material.fitting?.datum?.pitch??0)+(m.pose.anchorShift?.[0]??0);
    y-=m.pose.anchorShift?.[1]??0;
    if(rule.frame?.point){
      if(rule.across==="center")x-=(rule.frame.point[0]-.5)*width;
      if(rule.vertical==="center")y-=(rule.frame.point[1]-.5)*height;
    }
  }
  const lock = !!m.pose || m.profile === "lock";
  return { ...rule, x: offset(anchor(rule.across, m.hand), x, width, lock ? 0 : m.w/2),
    y: offset(rule.vertical, y-(m.lift??0), height, lock ? 0 : m.h/2) };
}

import {solveMount} from "./datum-layout";

export function pose(spec: Spec, material: PriceRecord, size: Size, rule: Rule, index: number): Mount {
  const profile = material.fitting!.template;
  const hand = spec.model === "AE-101" ? spec.hinge : rule.face;
  const {datum,bounds}=material.fitting!;
  if(datum&&bounds){
    const pose=solveMount(spec,datum,rule,bounds,index);
    const [l,b,r,t]=pose.rect;
    return {id:trialId(material.id,index),material,index,rule,profile,size,hand,x:pose.x,y:pose.y,
      w:r-l,h:t-b,rotation:rule.turn,issue:pose.issue,pose};
  }
  const lock = profile === "lock";
  const trial = material.fitting!.trialLock;
  const upright = material.modelCode?.startsWith("JN-MS821-") || trial === "MS713-3A" || trial === "MS830";
  const flipLock = lock && hand === "left" && !upright;
  const rotation = (rule.turn + (flipLock ? 2 : 0)) % 4;
  const [w, h] = rotation % 2 ? [size[1], size[0]] : size;
  const { width, height } = panelSize(spec);
  const x = axis(anchor(rule.across, hand), rule.x, width, lock ? 0 : w / 2);
  const y = axis(rule.vertical, rule.y, height, lock ? 0 : h / 2);
  const issue = width < w || height < h || (rule.side === "inside" && size[2] > spec.depth) ? "柜体空间不足"
    : x < w/2 - .001 || x > width - w/2 + .001 || y < h/2 - .001 || y > height - h/2 + .001 ? "超出门板边界" : "";
  return { id: trialId(material.id, index), material, index, rule, profile, size, hand, w, h, x, y, rotation, issue };
}

export function overlaps(a: Mount, b: Mount) {
  if(a.rule.frame||b.rule.frame){
    // Only compare 2D footprints on the very same support face.
    if(!a.rule.frame||!b.rule.frame||a.rule.frame.parent!==b.rule.frame.parent||
      a.material.fitting?.datum?.host?.face!==b.material.fitting?.datum?.host?.face)return false;
  }
  if(a.pose||b.pose){
    const surface=a.pose?.surface??"door";
    if(a===b||surface!==(b.pose?.surface??"door")||!a.rule.frame&&a.rule.side!==b.rule.side||surface==="door"&&a.hand!==b.hand)return false;
    const box=(m:Mount)=>m.pose?.rect??[m.x-m.w/2,m.y-m.h/2,m.x+m.w/2,m.y+m.h/2];
    const A=box(a),B=box(b);
    return Math.min(A[2],B[2])-Math.max(A[0],B[0])>.001&&Math.min(A[3],B[3])-Math.max(A[1],B[1])>.001;
  }
  return a !== b && a.hand === b.hand && a.rule.side === b.rule.side &&
    Math.abs(a.x - b.x) < (a.w + b.w) / 2 - .001 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - .001;
}
export function guide(m: Mount, spec: Spec, horizontal: boolean) {
  const { width, height } = panelSize(spec);
  const mode = horizontal ? anchor(m.rule.across, m.hand) : m.rule.vertical;
  const span = horizontal ? width : height;
  const coord = horizontal ? m.x : m.y;
  const inset = m.profile === "lock" ? 0 : (horizontal ? m.w : m.h)/2;
  const start = mode === "left" || mode === "bottom";
  const center = mode === "center" || mode === "ratio";
  const origin = mode === "center" ? span/2 : start || mode === "ratio" ? 0 : span;
  const end = coord + (center ? 0 : start ? -inset : inset);
  return { origin, end, mode, label: mode === "center" && Math.abs(end - origin) < .05 ? "居中" :
    round(horizontal ? m.rule.x : m.lift && mode==="center" ? end-origin : m.rule.y) + (mode === "ratio" ? "%" : " mm") };
}
