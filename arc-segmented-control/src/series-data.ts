import { useEffect, useState } from "react";
import { workspaceApiOrigin, type CatalogProduct } from "./selection-api";
import { materialsChanged, notifyMaterialsChanged } from "./material-events";
import { clearWorkspaceSnapshots } from "./workspace-snapshot";

export type Profile = {
  enabled: boolean; doors: string[]; materials: string[]; thickness: string;
  bounds: Record<"width" | "height" | "depth", [string, string]>; picture: string;
};
export type Child = { key: string; name: string; code: string; active: boolean };
export type Family = {
  value: string; label: string; code: string; revision: number; products: CatalogProduct[];
  variant: string; technical: string[]; available: string[]; children: Child[];
  configs: { code: string; source: string; draft: boolean }[]; issues: string[];
  active: boolean; usable: boolean; pinned: boolean; profile: Profile; faces: number;
};
export type Change = { key: string; name: string; code: string; children: Child[]; profile: Profile };
export type Background = {
  parts: number; used: boolean;
  history: { actor: string; stamp: string; action: string; version: number; name: string; code: string; profile?: Profile }[];
};
type Preference = { favorites: string[]; recent: string[] };
export const foundationNames={material:"柜体材质",finish:"表面处理",color:"色号"} as const;
export type Foundation=keyof typeof foundationNames;
export type RecordOption={
  value:string; code:string; label:string; active:boolean; revision:number; link:string; issue:string;
  available?:boolean; gauges?:string[]; allow?:string[]; swatch?:string; rate?:string; surcharge?:boolean;
};
export type BoardKey="wrap"|"top"|"bottom"|"door"|"mount"|"brace";
export type PanelCatalog={
  boards:{key:BoardKey;label:string;group:"body"|"door"|"mount";gauge:number;min:number;max:number}[];
  metals:Record<string,{category:string;label:string;issue:string;unitPrice?:number;source?:string}>;
};
export type Book = Preference & { panelCatalog?:PanelCatalog; foundations?: Record<Foundation,RecordOption[]>; revision: string; rows: Family[]; editable: boolean; preferenceKey?: string };
export const doorNames: Record<string,string> = { LEFT_SINGLE: "左单门", RIGHT_SINGLE: "右单门", DOUBLE: "双开门", SINGLE: "单门" };
export const axes = ["width", "height", "depth"] as const;
export const axisNames = {width:"宽", height:"高", depth:"深"};
export const materials = ["冷轧板", "SUS304", "SUS316"];
const url = workspaceApiOrigin + "/api/price-library/materials/series";
export const pictureUrl = (digest: string) => digest.startsWith("data:image/jpeg;base64,") ? digest :
  url + "?picture=" + encodeURIComponent(digest);

async function call<T>(body?:object, query="", signal?:AbortSignal):Promise<T> {
  const res = await fetch(url + query, { cache:"no-store", signal, ...(body ? { method:"POST",
    headers:{"Content-Type":"application/json","X-NODO-Request":"prices"}, body:JSON.stringify(body) } : {}) });
  const data = await res.json().catch(()=>null);
  if (!res.ok || !data) throw Error(data?.error || "暂时无法读取产品系列库，请重试。");
  return data;
}
export const loadDetail = (key:string, signal:AbortSignal) => call<Background>(undefined, "?detail="+encodeURIComponent(key), signal);
// Management responses contain prices. Never publish them to selection pickers.
export async function hubRequest<T>(body:{task:string;[key:string]:unknown},signal?:AbortSignal) {
  const session=identity;
  const result=await call<T>({...body,action:"hub"},"",signal);
  if(session!==identity)throw Error("账号已切换，请刷新。");
  if(!["read","details"].includes(body.task)){
    invalidate();
    clearWorkspaceSnapshots();
    channel?.postMessage("foundation");
    notifyMaterialsChanged();
    refresh();
  }
  return result;
}
const observers = new Set<(book?:Book, error?:string)=>void>();
let reading:Promise<Book>|undefined;
let generation = 0;
let latest:Book|undefined;
let channel:BroadcastChannel|undefined;
let actions:Promise<unknown> = Promise.resolve();
let identity = 0;
function receive(book:Book) {
  latest = book;
  observers.forEach(cb=>cb(book));
}
function invalidate() {
  ++generation;
  reading = undefined;
  latest = undefined;
}
function refresh() {
  if (observers.size) void readSeries().catch(()=>{});
}
if (typeof window !== "undefined") {
  window.addEventListener("nodo-session-expired",()=>{identity++;invalidate();observers.forEach(cb=>cb(undefined,"请重新登录。"));});
  window.addEventListener("pagehide",invalidate);
  window.addEventListener("pageshow",e=>{if (e.persisted) refresh();});
  window.addEventListener("focus",refresh);
  window.addEventListener(materialsChanged,refresh);
  try {
    channel = new BroadcastChannel("nodo.series.changed");
    channel.onmessage = () => { invalidate(); refresh(); };
  } catch { /* A focused window always re-reads the current user's selection list. */ }
}
export function readSeries() {
  if (reading) return reading;
  const id = generation;
  const request = call<Book>().then(book=>{
    if (id === generation) receive(book);
    return book;
  }).catch(e=>{
    if (id === generation) observers.forEach(cb=>cb(latest, e.message || "系列库读取失败。"));
    throw e;
  }).finally(()=>{if (request===reading) reading=undefined;});
  reading = request;
  return request;
}
export function useSeriesBook() {
  const [state,set] = useState<{book?:Book; error?:string}>({});
  useEffect(()=>{
    const update=(book?:Book,error?:string)=>set({book,error});
    observers.add(update);
    refresh();
    return ()=>{observers.delete(update);if (!observers.size) invalidate();};
  },[]);
  return {...state, refresh};
}
// Serialize the user's preference writes without touching price or assembly caches.
export function preference(action:"recent"|"favorite",key:string,on?:boolean) {
  const session=identity;
  const send=async()=>{
    if(session!==identity)return;
    const changes=await call<Preference>({action,key,on});
    if(session!==identity)return;
    if (latest) {
      const next={...latest,...changes};
      invalidate();
      receive(next);
    } else refresh();
    channel?.postMessage("preferences");
  };
  actions=actions.then(send,send);
  return actions;
}
export async function maintain(book:Book, input:Change|{key:string;anchor:string;after:boolean}) {
  const result=await call<Book>({...input,action:"anchor" in input?"order":"save",revision:book.revision});
  invalidate();
  receive(result);
  clearWorkspaceSnapshots();
  notifyMaterialsChanged();
  return result;
}
export async function saveFoundation(kind:Foundation,entry:RecordOption) {
  const session=identity;
  const result=await call<Book>({action:"foundation",kind,entry});
  if(session!==identity)throw Error("登录状态已变化，请刷新。");
  invalidate();
  receive(result);
  clearWorkspaceSnapshots();
  channel?.postMessage("foundation");
  notifyMaterialsChanged();
  return result;
}
export async function prepareCover(file:File) {
  if (file.size>8*1024*1024 || !["image/jpeg","image/png","image/webp"].includes(file.type))
    throw Error("请选择 8 MB 以内的 JPG、PNG 或 WebP 图片。");
  const bitmap=await createImageBitmap(file);
  try {
    const canvas=document.createElement("canvas");
    const ctx=canvas.getContext("2d");
    if (!ctx) throw Error("当前设备无法处理图片。");
    canvas.width=520; canvas.height=288;
    const k=Math.min(canvas.width/bitmap.width,canvas.height/bitmap.height);
    ctx.fillStyle="#f7fbfc";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,(canvas.width-bitmap.width*k)/2,(canvas.height-bitmap.height*k)/2,bitmap.width*k,bitmap.height*k);
    for (const q of [.91,.78,.6]) {
      const url=canvas.toDataURL("image/jpeg",q);
      if (url.length<113000) return url;
    }
    throw Error("图片细节过多，请换一张更小的图片。");
  } finally { bitmap.close(); }
}
