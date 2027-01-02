import { materialRequest } from "./price-library-api";

export type Quantity = { type: "fixed" | "door" | "follow" | "length" | "model"; value: number };
export type Condition = { field: string; op: string; value: string | number };
export type ConfigRule = { groups: Condition[][]; itemId: string; qty: Quantity };
export type ConfigNode = {
  id: string; parent: string; name: string;
  mode: "group" | "standard" | "optional" | "conditional" | "linked";
  enabled: boolean; replaceable: boolean; itemId: string; qty: Quantity; rules: ConfigRule[];
};
export type ConfigItem = {
  section?:string; sectionGroup?:string; sectionRank?:number;
  id: string; name: string; code: string; unit: string; specification: string;
  kind: string; priced: boolean; measure: string;
  parts?: {id: string; name: string; code: string}[];
};
export type ConfigSpec = {
  width: number; height: number; depth: number; thickness: number;
  doorHeight: number; doorWidth: number; doors: number;
  material: string; door: string; hinge: string; selected: string[]; measurements: Record<string, number>;
};
export type StockRef = {
  id:string;group:string;kind:string;targets:string[];priceReady:boolean;bound:boolean;fixed:boolean;
  image?:string;model:string;version:number;plate:boolean;present:boolean;issue:string;
  scopes:Record<string,{kind:string;label:string;why:string;technical:boolean;nameIssue:boolean;
    configured:boolean;sales:boolean;usage:string;guard?:string}>;
};
export type RateState={key:"foam"|"stud"|"earth";name:string;specification:string;unit:string;ready:boolean;issue:string};
export type ConfigBook = {
  canSetRate?:boolean; rates?:RateState[];
  structure?:ConfigItem[];references?:Record<string,StockRef>; branches?:Record<string,Record<string,number[]>>;
  targets: { code: string; name: string; parent: string; displayCode?: string; selectionPaused?: boolean }[];
  target: string; items: ConfigItem[]; editable: boolean; nodes: ConfigNode[];
  revision: number; published: number; sample: boolean;
  source?: string; live?: number; liveNodes: ConfigNode[]; inherited: string[]; review: boolean; previewModels: boolean;
  history: { revision: number; actor: string; created: string; published: boolean }[];
};
export type ConfigResult = {
  errors: string[]; warnings: string[];
  rows: { id: string; itemId: string; name: string; quantity: number | null;
    unit: string; reason: string; costStatus?:string; ruleIndex?: number }[];
};

export function loadBook(target?: string, signal?: AbortSignal, revision?: number) {
  const query = new URLSearchParams();
  if (target) query.set("target", target);
  if (revision) query.set("revision", String(revision));
  return materialRequest<ConfigBook>("configuration?" + query, undefined, signal);
}

export function previewBook(target: string, nodes: ConfigNode[], spec: ConfigSpec, signal?: AbortSignal) {
  return materialRequest<ConfigResult>("configuration-preview", { target, nodes, spec }, signal);
}

export function saveBook(target: string, revision: number, nodes: ConfigNode[], spec: ConfigSpec, publish: boolean) {
  return materialRequest<ConfigBook>("configuration", { target, revision, nodes, spec, publish });
}
