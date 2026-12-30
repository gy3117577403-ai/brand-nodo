import { useSyncExternalStore } from "react";
import { onSnapshotClear } from "./workspace-snapshot";
import { product, publicSettings, scopeOf, type Brief, type SalesSource, type Settings } from "./sales-customer";
import { loadLogo } from "./sales-images";
import { proposal } from "./sales-publication";
import { movie } from "./sales-movie";
import type { SalesModel } from "./sales-scene";

export type Format="pdf"|"video"|"both";
type Book=Awaited<ReturnType<typeof proposal>>;
type Version={signature:string; n:number; date:string};
type Asset={key:string; stamp:number; video?:Blob; pdf?:Book};
type Progress={scope:string; signature:string; key:string; state:"working"|"ready"|"error"|"cancelled"; percent:number; stage:string};
type Selection={signature:string; scope:string; brief:Brief; key:string; pdfKey:string; videoKey:string; persistent:boolean};
const pending=new Set<()=>void>();
const cache=new Map<string,Asset>();
const versions=new Map<string,Version>();
const prefs=new Map<string,Settings>();
let latest:Progress|undefined, sequence=0, job:AbortController|undefined;
const emit=()=>{sequence++;for(const listener of pending)listener();};
const subscribe=(cb:()=>void)=>{pending.add(cb);return ()=>{pending.delete(cb);};};
const state=()=>sequence;
export function useProgress(){useSyncExternalStore(subscribe,state);return latest;}
export function cancelPackage(){job?.abort();}
export const savedSettings=(scope:string)=>prefs.get(scope);
export function keepSettings(scope:string,v:Settings){
  if(prefs.size>=32 && !prefs.has(scope))prefs.delete(prefs.keys().next().value!);
  prefs.set(scope,v);
}
let generation=0;
onSnapshotClear(()=>{
  generation++;job?.abort();job=undefined;
  versions.clear();prefs.clear();cache.clear();latest=undefined;emit();
});
function today(){
  const t=new Date();
  return [t.getFullYear(),String(t.getMonth()+1).padStart(2,"0"),String(t.getDate()).padStart(2,"0")].join(".");
}
function nextVersion(scope:string,signature:string){
  const token="nodo.ae.edition.1."+scope;
  let prior=versions.get(scope);
  try {
    const disk=JSON.parse(localStorage.getItem(token)||"null");
    if(disk && Number.isSafeInteger(disk.n) && disk.n>0 && disk.n>=(prior?.n??0) &&
      /^\d{4}\.\d\d\.\d\d$/.test(disk.date)) prior=disk;
  }catch{/* Private windows retain the sequence in memory. */}
  return prior?.signature===signature ? prior : {signature,n:(prior?.n??0)+1,date:today()};
}
function rememberRevision(item:Selection){
  const version={signature:item.signature,n:Number(item.brief.version.slice(1)),date:item.brief.date};
  versions.set(item.scope,version);
  try{localStorage.setItem("nodo.ae.edition.1."+item.scope,JSON.stringify(version));}catch{/* memory only */}
}
export function selectPackage(source:SalesSource,model:SalesModel,draft:Settings):Selection{
  const item=product(source,model), options=publicSettings(item,draft),scope=scopeOf(source);
  const signature=JSON.stringify([model.signature,item]);
  const edition=nextVersion(scope,signature);
  const version="V"+String(edition.n).padStart(2,"0");
  const brief={item,options,version,date:edition.date};
  const {vertical,duration,subtitles,...common}=options;
  const id=["presentation-1",scope,signature,version,edition.date,common];
  const pdfKey=JSON.stringify([...id,"pdf"]);
  const videoKey=JSON.stringify([...id,"mp4",duration,vertical,subtitles]);
  return {signature,scope,brief,key:videoKey,pdfKey,videoKey,
    persistent:!!source.actor && !options.customer && !options.project && !options.contact};
}
export function materials(s:Selection){
  return {video:cache.get(s.videoKey)?.video,pdf:cache.get(s.pdfKey)?.pdf};
}
function keep(a:Asset){
  cache.delete(a.key);cache.set(a.key,a);
  let total=0,count=0;
  for(const entry of [...cache.values()].reverse()){
    total+=entry.video?.size??entry.pdf?.file.size??0;
    if(++count>2 && (total>112*1024*1024 || count>14))cache.delete(entry.key);
  }
}
// Only unpersonalized exports may persist between visits. The current authenticated
// quotation, product, signature and settings must all match before a blob is reused.
function disk(key:string,write?:Asset):Promise<Asset|undefined>{
  const lifetime=7*86400000;
  return new Promise<Asset|undefined>(resolve=>{
    if(!globalThis.indexedDB)return resolve(undefined);
    const req=indexedDB.open("nodo-sales-public-media",1);
    req.onerror=req.onblocked=()=>resolve(undefined);
    req.onupgradeneeded=()=>{req.result.createObjectStore("media",{keyPath:"key"}).createIndex("byTime","stamp");};
    req.onsuccess=()=>{
      const db=req.result;
      try{
        const tx=db.transaction("media","readwrite"),table=tx.objectStore("media");
        let found:Asset|undefined;
        if(write){
          table.put(write);
          let count=0;
          const cursor=table.index("byTime").openKeyCursor(null,"prev");
          cursor.onsuccess=()=>{
            const row=cursor.result;
            if(!row)return;
            if(++count>7 || Number(row.key)<Date.now()-lifetime)table.delete(row.primaryKey);
            row.continue();
          };
        }else{
          const request=table.get(key);
          request.onsuccess=()=>{
            const record:Asset|undefined=request.result;
            if(!record)return;
            if(record.stamp<Date.now()-lifetime)table.delete(key);
            else if(record.key===key && (record.video?.type==="video/mp4" || record.pdf?.file?.type==="application/pdf"))found=record;
          };
        }
        tx.oncomplete=()=>resolve(found);
        tx.onerror=tx.onabort=()=>resolve(undefined);
      }catch{resolve(undefined);}
      finally{db.close();}
    };
  }).catch(()=>undefined);
}
export async function restoreMedia(s:Selection){
  if(!s.persistent)return;
  const epoch=generation;
  await Promise.all([s.pdfKey,s.videoKey].map(async k=>{
    if(cache.has(k))return;
    const blob=await disk(k);
    if(epoch===generation && blob && !cache.has(k)){keep(blob);emit();}
  }));
}
export function readyFonts(){
  if(!document.fonts)return Promise.resolve();
  return Promise.all(["500","650"].map(weight=>
    document.fonts.load(weight+' 28px "Noto Serif SC"',"产品方案书外形尺寸装配分解").catch(()=>[])));
}
export async function makePackage(s:Selection,source:SalesSource,format:Format) {
  if(job)return;
  const controller=new AbortController(), signal=controller.signal;
  job=controller;
  let view:ReturnType<SalesSource["studio"]>|undefined;
  function publish(stage:string,percent:number,status:Progress["state"]="working"){
    if(job!==controller)return;
    latest={scope:s.scope,signature:s.signature,key:s.key,state:status,stage,percent};emit();
  }
  function save(a:Asset){
    signal.throwIfAborted();keep(a);
    if(s.persistent)void disk(a.key,a);
  }
  try{
    publish("准备画面",1);
    // Acquire the lease synchronously so a product switch cannot substitute a new model.
    view=source.studio();
    const [logo]=await Promise.all([s.brief.options.brand?loadLogo():undefined,restoreMedia(s),readyFonts()]);
    signal.throwIfAborted();
    const brief={...s.brief,logo};
    const {pdf,video}=materials(s);
    const book=format!=="video"&&!pdf,film=format!=="pdf"&&!video;
    if(!book&&!film){publish("已复用相同版本",100,"ready");return;}
    rememberRevision(s);
    if(book){
      const output=await proposal(view,brief,n=>publish("方案书 · 第 "+n+" 页",Math.round(n*(film?3:24))),signal);
      save({key:s.pdfKey,pdf:output,stamp:Date.now()});
    }
    if(film){
      const initial=book?12:2;
      publish("准备视频",initial);
      const output=await movie(view,brief,(i,total,stage)=>publish(stage,
        Math.floor(initial+(99-initial)*i/total)),signal);
      save({key:s.videoKey,video:output,stamp:Date.now()});
    }
    publish(format==="both"?"整套资料已生成":format==="pdf"?"方案书已生成":"视频已生成",100,"ready");
  }catch(e){
    const msg=e instanceof Error && /[\u4e00-\u9fff]/.test(e.message)?e.message:"生成未完成，请关闭多余的预览后重试。";
    publish(signal.aborted?"已取消，已完成的文件仍可下载。":msg,0,signal.aborted?"cancelled":"error");
  }finally{
    view?.dispose();
    if(job===controller){job=undefined;emit();}
  }
}
