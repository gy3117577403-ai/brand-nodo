import {KitSwitch} from "./assembly-kits";
import {childItem,childLocation,type Child} from "./welded-assemblies";
import {useEffect,useRef,useState,type CSSProperties} from "react";
import {Box,BoxSelect,ChevronRight,Info,Pencil} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import {Badge} from "./arc/badge/badge";
import Tooltip from "./arc/tooltip/tooltip";
import {ModelViewer} from "./price-model-viewer";
import {catalogCover,inspectionMesh,missingPreview} from "./catalog-preview";
import {hands,handName} from "./assembly-evidence";

import {assetUrl,type PriceRecord} from "./price-library-api";
import {readCabinetMesh} from "./engineering-cabinet-mesh";
import {onSnapshotClear} from "./workspace-snapshot";
import {partTitle} from "./part-review-data";
import {labels} from "./mount-review";
import type {Row,Entry,View,Filter} from "./mount-directory-data";
import type {OpenScope} from "./mount-scope";
import type {Subject} from "./mount-review";
import type {DataColumn} from "./arc/sortable-data-table/sortable-data-table";

export const tones:Record<string,string>={
  sky:"蓝色",violet:"紫色",orchid:"淡紫",teal:"青色",cyan:"湖蓝",green:"绿色",
  amber:"橙色",rose:"玫红",sand:"棕色",slate:"蓝灰",gray:"灰色"
};
export const tint=(color:string|undefined)=>({"--badge-tone":"var(--md-"+(color||"gray")+")"} as CSSProperties);
export function Location({entry}:{entry:Entry}){
  return <Badge pill size="sm" style={tint(entry.color)} className="md-label md-board-label">{entry.name+(entry.active?"":" · 已停用")}</Badge>;
}
export function Cabinet({code,label}:{code:string;label:string}){
  const fallback=["sky","violet","teal","amber","green","rose"][Array.from(code).reduce((n,c)=>n+c.charCodeAt(0),0)%6];
  const color=({"AE-101":"sky","AE-202":"violet",JA:"teal",JE:"amber","*":"gray",unbound:"gray"} as Record<string,string>)[code]??fallback;
  return <Badge size="sm" pill outline={code==="unbound"} className="md-label" style={tint(color)}>{label}</Badge>;
}

// Missing or broken posters only. A small static isometric projection avoids a WebGL context per row.
const cache=new Map<string,string>();
onSnapshotClear(()=>cache.clear());
export const posterKey=(p:PriceRecord)=>JSON.stringify([p.id,p.imageUrl,p.image2x,p.meshUrl,p.version,p.revision,p.fitting?.digest]);
let pending=0;
const queue=new Set<()=>void>();
function drain(){
  while(pending<3&&queue.size){
    const run=queue.values().next().value!;
    queue.delete(run);
    run();
  }
}
function readCover(blob:Blob){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result));
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function poster(item:PriceRecord,signal:AbortSignal,broken:boolean,large:boolean){
  const cover=catalogCover(item);
  if(!broken&&cover)return cover;
  const source=large&&item.image2x?item.image2x:item.imageUrl;
  if(!broken&&source){
    try{
      const response=await fetch(assetUrl(source),{signal,cache:"no-cache",priority:"low"});
      if(response.ok&&response.headers.get("content-type")?.startsWith("image/"))
        return readCover(await response.blob());
    }catch{signal.throwIfAborted();}
  }
  return item.meshUrl?project(item,signal):"";
}
async function project(p:PriceRecord,signal:AbortSignal){
  const raw=await readCabinetMesh(p.meshUrl!,signal);
  const mesh=inspectionMesh(raw,p);
  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
  const faces:{points:number[][];z:number;light:number}[]=[];
  for(const part of mesh.parts){
    if(!part.vertices||!part.triangles)continue;
    const pixels=part.vertices.map(([x,y,z])=>{
      const u=(x+y)*.707,v=(x-y)*.408-z*.816;
      x0=Math.min(u,x0);x1=Math.max(u,x1);y0=Math.min(v,y0);y1=Math.max(v,y1);
      return [u,v,(x-y+z)*.577];
    });
    for(const [i,j,k] of part.triangles){
      const a=pixels[i],b=pixels[j],c=pixels[k];
      if(!a||!b||!c)continue;
      const [x,y,z]=b.map((v,n)=>v-a[n]),[u,v,w]=c.map((v,n)=>v-a[n]);
      const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u;
      if(!nz)continue;
      const light=Math.abs((nx*.32+ny*.7-nz*.63)/Math.hypot(nx,ny,nz));
      faces.push({points:[a,b,c],z:a[2]+b[2]+c[2],light});
    }
  }
  if(!faces.length)return "";
  const canvas=document.createElement("canvas");
  canvas.width=canvas.height=368;
  const ctx=canvas.getContext("2d")!;
  const scale=330/Math.max(.01,x1-x0,y1-y0);
  ctx.translate(184,184);ctx.scale(scale,scale);ctx.translate(-(x0+x1)/2,-(y0+y1)/2);
  ctx.lineWidth=.6/scale;
  for(const {points:[a,b,c],light} of faces.sort((a,b)=>a.z-b.z)){
    ctx.fillStyle=ctx.strokeStyle="hsl(211 19% "+(34+light*49)+"%)";
    ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.lineTo(c[0],c[1]);ctx.closePath();ctx.fill();ctx.stroke();
  }
  return canvas.toDataURL();
}

function usePoster(item:PriceRecord,ref:React.RefObject<Element|null>,large=false){
  const key=posterKey(item)+(large?"@2":"");
  const [broken,fail]=useState(false);
  const [url,set]=useState(()=>cache.get(key)??"");
  useEffect(()=>{
    if(url||(!item.meshUrl&&!item.imageUrl)||!ref.current)return;
    const controller=new AbortController();
    const run=()=>{
      observer.disconnect();
      pending++;
      const {signal}=controller;
      poster(item,signal,broken,large).then(image=>{
        if(!image||signal.aborted)return;
        if(image.length<512000){
          cache.set(key,image);
          let bytes=0;
          for(const src of cache.values())bytes+=src.length;
          for(const [id,src] of cache){
            if(cache.size<=128&&bytes<=8*1024*1024)break;
            cache.delete(id);bytes-=src.length;
          }
        }
        set(image);
      }).catch(()=>{}).finally(()=>{pending--;drain();});
    };
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(e=>e.isIntersecting)){queue.delete(run);return;}
      if(cache.has(key)){set(cache.get(key)!);return;}
      queue.add(run);drain();
    },{rootMargin:"64px 0px"});
    observer.observe(ref.current);
    return ()=>{observer.disconnect();queue.delete(run);controller.abort();};
  },[item,url,broken,ref,key,large]);
  return {url,onError:()=>{cache.delete(key);set("");fail(true);}};
}
export function GridPoster({item}:{item:PriceRecord}){
  const ref=useRef<HTMLSpanElement>(null);
  const {url,onError}=usePoster(item,ref,!!item.image2x&&window.devicePixelRatio>1);
  return <span ref={ref} className="pc-grid-poster">
    {url?<img alt="" width={320} height={216} src={url} decoding="async" onError={onError}/>:<Box size={30}/>}
  </span>;
}

export function Thumbnail({item,preview}:{item:PriceRecord;preview:()=>void}){
  const ref=useRef<HTMLButtonElement>(null);
  const {url,onError}=usePoster(item,ref);
  const title=partTitle(item);
  return <Tooltip side="right" content={<div className="md-zoom">
    {url?<img src={url} alt={title}/>:<BoxSelect/>}
    <strong>{title}</strong><span>{item.meshUrl?item.code:item.modelStatus==="restricted"?"当前岗位仅查看封面":missingPreview(item)||"暂无三维模型"}</span>
  </div>}>
    <button type="button" ref={ref} className="md-thumb" aria-label={"预览 "+title}
      aria-disabled={!item.meshUrl} onClick={()=>{if(item.meshUrl)preview();}}>
      {url?<img alt="" src={url} decoding="async" onError={onError}/>:<Box/>}
    </button>
  </Tooltip>;
}

export function Preview({item,close}:{item?:PriceRecord;close:()=>void}){
  const origin=useRef<HTMLElement|null>(null);
  return <Dialog open={!!item} onOpenChange={v=>{if(!v)close();}}>
    <DialogContent className="arc-workbench-theme mr-sub md-preview" title={item?partTitle(item):"零件预览"} closeLabel="关闭零件预览"
      onOpenAutoFocus={()=>{origin.current=(document.activeElement as HTMLElement)?.closest(".md-item")?.querySelector(".md-name")??null;}}
      onCloseAutoFocus={e=>{if(origin.current?.isConnected){e.preventDefault();origin.current.focus({preventScroll:true});}}}>
      {item&&<><ModelViewer key={item.id} item={item} inspect/>
        <p>{[item.kind==="accessory"?"自制件":"采购件",item.code,item.specification].filter(Boolean).join("　·　")}</p></>}
    </DialogContent>
  </Dialog>;
}

export function columns(view:View,filters:Filter,selected:string,open:(s:Subject)=>void,preview:(item:PriceRecord)=>void,
  filter:(patch:Partial<Filter>)=>void,showScopes:(r:Row)=>void,editScope:OpenScope,
  kit:{expanded:(id:string)=>boolean;toggle:(id:string)=>void;select:(s:Subject,role:Child)=>void}):DataColumn<Row>[]{
  const label=(c:string)=>labels[c]??c;
  const toggle=(active:string[],keys:string[])=>active.length===keys.length&&keys.every(k=>active.includes(k))?[]:keys;
  // Respect the active filter and explicit queue order. A free re-open resumes the last applicable door.
  const resume=(row:Row)=>row.kit?
    row.visible.find(q=>q.key===selected&&q.ready)??row.first:row.first;
  return [
    {key:"title",label:"物料名称",width:"30%",render:(_,r)=>{
      const pair=r.displayKit;
      if(r.child&&r.kit){
        const c=r.kit.find(x=>x.role===r.child)!;
        return <div className="md-item"><button type="button" className="md-item rk-child" data-item={r.id} onClick={()=>kit.select(resume(r),c.role)}>
          <span className="rk-joint" aria-hidden="true"/>
          <span className="rk-mini" data-role={c.role} aria-hidden="true"><i/></span>
          <span className="md-name"><strong>{pair?.kit.name??c.name}</strong><small>{childItem(c,resume(r),r.kit)?.code||"缺少原件"}</small></span>
        </button>{pair&&<KitSwitch {...pair}/>}</div>;
      }
      const p=r.p;
      const spec=!r.title.includes("资料盒")&&p.specification?.includes("钢")?p.specification.replace(/配置$/,""):"";
      return <div className="md-item" data-item={p.id} data-selected={r.cases.some(c=>c.key===selected)||undefined}>
        {r.kit&&<button type="button" aria-label={(kit.expanded(r.id)?"收起":"展开")+r.title+"总成"+(spec?" · "+spec:"")} aria-expanded={kit.expanded(r.id)}
          className="rk-toggle" onClick={()=>kit.toggle(r.id)}><ChevronRight/></button>}
        <Thumbnail key={posterKey(p)} item={p} preview={()=>preview(p)}/>
        <button type="button" className="md-name" onClick={e=>r.first.scope==="reference"?
          editScope(p,e.currentTarget):open(resume(r))}
          title={[p.name,p.code,p.specification].filter(Boolean).join(" · ")}>
          <strong>{pair?.kit.name??r.title}{r.kit&&<span className="rk-tag">总成</span>}{view.roofSample?.id===p.id&&<span className="ae-pdf-label" title="结构与联动中查看 R2 试装">R2 试装</span>}</strong>
          <small>{[p.kind==="accessory"?"自制件":"采购件",spec||p.code].filter(Boolean).join(" · ")}</small>
        </button>
        {pair&&<KitSwitch {...pair}/>}
        {!!r.problems.length&&<Tooltip content={<span className="md-tip">{r.problems.join(" · ")}</span>}>
          <button type="button" className="md-alert" aria-label={r.problems.join(" · ")} onClick={e=>r.first.scope==="reference"?editScope(p,e.currentTarget):open(r.first)}><Info/></button>
        </Tooltip>}
      </div>;
    }},
    {key:"place",label:"安装位置",width:"19%",render:(_,r)=>r.child?
      <span className="rk-inherit">{childLocation(r.kit!.find(c=>c.role===r.child)!,resume(r))}</span>:<div className="md-badges md-positions">
      {r.locations.map(entry=>{
        if(entry.id==="unset")return <span className="md-unspecified" key={entry.id} aria-label={entry.name} title={entry.name}>—</span>;
        const on=filters.places.length===1&&filters.places[0]===entry.id;
        const title=(on?"取消筛选 · ":"筛选 · ")+entry.name;
        return <button key={entry.id} title={title} aria-label={title} aria-pressed={on} type="button"
          onClick={()=>filter({places:toggle(filters.places,[entry.id])})}><Location entry={entry}/></button>;
      })}
    </div>},
    ...hands.map((scope,i):DataColumn<Row>=>({key:"hand"+i,label:handName[i],width:"11%",sortable:false,render:(_,r)=>{
      const s=(r.childCases??r.cases).find(c=>c.scope===scope);
      if(!s)return <span className="ae-empty" aria-label="无独立核对记录">—</span>;
      const value=view.proofs.get(s.key)!;
      const ready=view.complete(s),label=ready?"已匹配":"未匹配";
      return <button type="button" className="md-adaptation" data-ready={ready||undefined}
        aria-label={[r.child?s.item.name:r.title,handName[i],label].join(" · ")}
        title={[handName[i],label,ready?"查看装配":r.adapter?.available?.includes(s.scope)?"预览并匹配":s.reason||value.detail].filter(Boolean).join(" · ")}
        onClick={()=>open(s)}>{label}</button>;
    }})),
    {key:"status",label:"装配详情",width:"18%",render:(_,r)=>{
      if(r.child)return <button className="md-verdict rk-link" onClick={()=>kit.select(resume(r),r.child!)} aria-label={"查看装配 · "+r.kit!.find(c=>c.role===r.child)!.name}>查看装配<ChevronRight/></button>;
      if(r.first.scope==="reference")return <div className="ae-log"><button type="button"
        onClick={e=>editScope(r.p,e.currentTarget)} title={r.first.reason}>关联柜型<Pencil size={13}/></button></div>;
      const logs=r.cases.filter(c=>c.current?.created&&view.proofs.get(c.key)?.grade==="confirmed")
        .sort((a,b)=>b.current!.created.localeCompare(a.current!.created));
      const target=resume(r);
      const extra=r.cases.filter(s=>!hands.some(h=>h===s.scope));
      const text=view.complete(target)?"查看装配":r.adapter?.available?.includes(target.scope)?"预览并匹配":"查看原因";
      return <div className="ae-log">
        <button type="button" onClick={()=>extra.length?showScopes(r):open(target)}
          title={r.cases.map(c=>[label(c.scope),view.proofs.get(c.key)?.label,view.proofs.get(c.key)?.detail,
            logs.includes(c)?[c.current!.actor,new Date(c.current!.created).toLocaleDateString("zh-CN",{timeZone:"Asia/Shanghai"})].join(" · "):""].filter(Boolean).join(" · ")).join("\n")}>{text}</button>
        <button type="button" className="md-range-edit" title="编辑适用柜型"
          aria-label={"编辑适用柜型 · "+[r.title,r.p.specification].filter(Boolean).join(" · ")}
          onClick={e=>editScope(r.p,e.currentTarget)}><Pencil/></button></div>;
    }}
  ];
}
