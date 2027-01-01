import type { ModelKind, MaterialCatalog, PriceRecord } from "./price-library-api";
import type { Linkage, LinkSettings, RodResult } from "./ae-linkage";
import type { StandardRule } from "./standard-config";

export type Cabinet = {
  model: string; material: string; door: string; hinge: string;
  width: number; height: number; depth: number; thickness: number; baseHeight: number;
};
export type Price = string | null;
export type BomRow = {
  assemblyRole?:string; assemblyKit?:string; assemblyCount?:number;
  coverFaces?:string[];
  coverSizes?:{specification:string;sides:string[];perUnit:number;quantity:number}[];
  modelAsset?:string;
  mountLink?:import("./mount-parents").LinkResult;
  companions?:{id:string;count:number}[];
  mountEdition?:{profile?:import("./profile-geometry").Profile;sites?:import("./surface-sites").Sites;inTransit?:boolean;placement?:import("./mount-placement").Placement;number:number;revision:number;count:number;native?:boolean;local?:boolean;version?:number;moves:import("./review-pose").Changes};
  id: string; kind: ModelKind; path: string; depth: number; name: string; code: string;
  measure: string; unit: string; perUnit: number; quantity: number; factor: number;
  specification: string; modelCode: string; modelVersion?: number; modelStatus: string; drawing: string; material: string;
  source: string; group: string; exclusive: boolean; ruleVersion: number; rule: StandardRule | null;
  priceVersion?: number; price?: Price; basis?: string; standard: boolean; charged: boolean;
  mode: "self" | "children" | "leaf"; unitCost?: Price; subtotal?: Price; total?: Price;
  fitting?: PriceRecord["fitting"];
  rod?: RodResult; seal?:{size:[number,number,number];issue:string};
  dependencies?: Pick<PriceRecord, "id" | "name">[];
  innerFollower?:boolean; lockFollower: boolean; edit?: string; fee?: string;
};
export type Mode = "self" | "children";
export type Component = { id: string; qty: number };
export const actions = { add:"添加物料", replace:"更换物料", quantity:"修改用量", remove:"移除物料",
  group:"取消整组", assembly:"总成组成", linkage:"联动尺寸", restore:"恢复此项", reset:"恢复标配" };
export type Action = keyof typeof actions;
export type Step = {type: Action; id: string; spec?: Cabinet; performed?: string; units?: number; target?: string; qty?: number; reason?: string;
  panelLock?:boolean; parts?: Component[]; fee?: string; mode?: Mode; settings?: LinkSettings};
export type Edit = Step & { label: string; group?: string; targetName?: string };
export type Template = {document:string;revision:number};
export type Plan = {steps:Step[]; template?:Template; check?:string};
export type Draft = { template?:Template; document: string; revision: number; title: string; spec: Cabinet; units: number; steps: Step[] };
export type LineChange = { path: string; name: string; unit: string; specification: string; code: string;
  before: number; after: number; oldCount: number; newCount: number; oldCost?: Price; newCost?: Price };
export type Audit = {type: Action; reason: string; label: string; performed?: string; actor?: string; created?: string;
  spec: Cabinet; units: number; difference?: Price; changes: LineChange[]};
export type Version = Pick<Draft, "document" | "title" | "revision"> & {actor:string;created:string};
export type MountOffer={key:string;revision:number;name:string;code:string;count:number;before:number;after:number;
  moves:import("./review-pose").Changes;previous:import("./review-pose").Changes};
export type Sheet = Omit<Draft, "steps"> & {
  configuration?:{
    target:string;revision:number;replaceable:boolean;
    options:Record<string,number>;optionIds:string[];parentItemIds:Record<string,string>;
    processes:{id:string;code?:string;parentItemId?:string;inner:boolean;perUnit:number|null;quantity:number|null;unit:string;name:string}[];
  };
  trialIssues?:string[];
  mountPolicy?:Record<string,number>;
  mountOffers?:MountOffer[];
  mountPrevious?:MountOffer[];
  fitFindings?:import("./fit-check").Gap[];
  holeFindings?:import("./hole-policy").Finding[];
  stockChoices?:Pick<BomRow,"id"|"name"|"code"|"perUnit"|"unit"|"modelVersion">[];
  assemblyChanges?:(import("./engineering-api").AssemblyAction & {slot:string;label:string})[];
  lockBraceRule?:import("./door-brace").LockBraceRule;
  structurePlan?:import("./structure-layout").Structure;
  baseWindowRule?:typeof import("./ae-linkage.json").baseWindowRule;
  liftRule?:typeof import("./ae-linkage.json").liftRule;
  stayRule?:typeof import("./ae-linkage.json").stayRule;
  railRule?:typeof import("./ae-linkage.json").railRule;
  lampStrip?:boolean;
  liftingRule?:import("./fixing-layout").LiftingRule;
  fixingPlan?:import("./fixing-layout").FixingPlan;
  hingePlan?:import("./hinge-layout").HingePlan;
  lockPlan?:import("./lock-pattern").LockPlan[];
  linkage?:Linkage; cabinet: string; actor: string; created?: string; check?: string; rows: BomRow[]; warnings: string[]; dormant: string[];
  changes: LineChange[]; comparison: LineChange[]; events: Audit[]; edits: Record<string,Edit>;
  total?: Price; known?: Price; missing?: number; standardCost?: Price; cost?: Price; difference?: Price; reference?: boolean;
};
export type Panel = {type: Action; row?: BomRow; slot?: string};
export type Page = "actual" | "assembly" | "bom" | "log";
export type PreviewStart = {model:string;material:string;door:string;hinge:string;width:string;height:string;
  depth:string;thickness:string;baseHeight:string;selected:string[]};

export function models(info: MaterialCatalog) {
  return info.families.flatMap(f=>f.models.length ? f.models : [f]);
}
export function freshDraft(info: MaterialCatalog, scope: string, initial?: PreviewStart): Draft {
  const choices=models(info);
  const choice=choices.find(v=>v.code===scope) ?? choices.find(v=>v.parent===scope)
    ?? choices.find(v=>v.code==="AE-101") ?? choices[0];
  const spec: Cabinet=initial ? { model:initial.model,material:initial.material,door:initial.door,hinge:initial.hinge,
    width:Number(initial.width),height:Number(initial.height),depth:Number(initial.depth),
    thickness:Number(initial.thickness),baseHeight:Number(initial.baseHeight) } :
    {model:choice?.code||"",material:"steel",door:"single",hinge:"left",
      width:600,height:800,depth:250,thickness:1.5,baseHeight:0};
  return {document:crypto.randomUUID(),revision:0,title:"",spec,units:1,
    steps:(initial?.selected||[]).map(id=>({type:"add",id,spec,units:1,performed:new Date().toISOString(),reason:"从标配预览带入"}))};
}
export function bucket(row: BomRow) {
  return (row.standard ? "标配" : "选配")+(row.kind==="accessory" ? "自制件" : "采购件");
}
export function sections(rows: BomRow[]) {
  const groups = new Map<string,BomRow[]>();
  let name = "";
  for (const row of rows) {
    if (!row.depth) name = bucket(row);
    if (!groups.has(name)) groups.set(name,[]);
    groups.get(name)!.push(row);
  }
  const order=["标配自制件","标配采购件","选配自制件","选配采购件"];
  return new Map([...groups].sort(([a],[b])=>order.indexOf(a)-order.indexOf(b)));
}
import {outfitKind} from "./outfit-layout";
import {permitsLockSelection} from "./door-lock-policy";
export function candidate(item: PriceRecord, spec: Cabinet, info: MaterialCatalog) {
  if((spec.model==="AE-101"||spec.model==="AE-202")&&!permitsLockSelection(item))return false;
  if(item.aePick===false)return false;
  if(item.aePick===undefined&&spec.model==="AE-202"){
    const kind=outfitKind(item.code);
    if(item.code==="30315000020"||item.code==="FJ.AE.DHJQB.50")return false;
    if(kind&&(kind!=="weld"||item.modelCode!==item.code||item.version!==1||!item.targets?.includes(spec.model)))return false;
  }
  const model=info.cabinetIndex[spec.model];
  if (!item.selectable || !model?.active || !item.targets?.some(t=>t==="*"||t===model.code||t===model.parent)) return false;
  const all=item.standard?.rules||[];
  const exact=all.filter(r=>r.target===model.code);
  const rules=exact.length?exact:all.filter(r=>r.target===model.parent);
  return !rules.length || rules.some(r=>!r.variant||r.variant===spec.material);
}
export const partText = (p: Pick<PriceRecord,"name"|"code"|"specification">) =>
  [p.name,p.specification,p.code].filter(Boolean).join(" · ");
export const dateLabel = (s: string) => new Date(s).toLocaleString("zh-CN",{hour12:false});
