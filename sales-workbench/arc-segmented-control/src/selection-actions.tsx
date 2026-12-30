import { useEffect, useRef, useState } from "react";
import { Check, Copy, FileSearch, Undo2 } from "lucide-react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import type { SelectionLine, Specs } from "./selection-api";
import type { Book, Profile } from "./series-data";
import { proposedAssembly } from "./quote-assembly-cache";
import { isSalesAE } from "./selection-mount-material";
import { axes, measured, validSize } from "./selection-size-order";
import { resolved, validGauge } from "./selection-panels";
import { modelKinds } from "./price-library-api";

type Entry=NonNullable<Specs["drawingCheck"]>;
type Option={value:string;label:string};
type InputProps={f:Specs;book?:Book;profile?:Profile;line?:SelectionLine;previous?:Specs;quote?:string;
  doors:Option[];locked:boolean;change:(v:Specs)=>void;door:(v:string)=>Partial<Specs>};

export function DoorTiles({value,items,disabled,select,invalid}:{
  value:string;items:Option[];disabled:boolean;select:(value:string)=>void;invalid:boolean
}){
  return <div className="tune-doors" role="group" aria-label="门型" aria-invalid={invalid}>
    {items.map(({value:id,label})=>{
      const right=id==="RIGHT_SINGLE",double=id==="DOUBLE";
      return <button key={id} type="button" aria-pressed={value===id} disabled={disabled}
        title={double?"双开门 · 两侧铰链":right?"正视柜体，铰链在右":"正视柜体，铰链在左"} onClick={()=>select(id)}>
        <svg className="tune-door-shape" viewBox="0 0 40 30" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.35">
          <rect x="7" y="2" width="26" height="26" rx="2" fill="currentColor" fillOpacity=".035"/>
          <g transform={right?"translate(40 0) scale(-1 1)":undefined}>
            <path d="M7 7v4m0 8v4" strokeWidth="2.8"/>
            {double&&<path d="M33 7v4m0 8v4" strokeWidth="2.8"/>}
            <g className="tune-leaf"><path d={double?"M7 3H20V27H7":"M7 3H32V27H7"}/><path d={double?"M17 13v4":"M28 13v4"} strokeWidth="2"/></g>
            {double&&<g className="tune-leaf right"><path d="M33 3H20V27H33"/><path d="M23 13v4" strokeWidth="2"/></g>}
          </g>
        </svg><span>{label}</span>
        <Check className="tune-door-check" size={12} strokeWidth={3} aria-hidden/>
      </button>;
    })}
  </div>;
}

function DrawingValues({f,line,book,doors,change}:{f:Specs;line:SelectionLine;book?:Book;doors:Option[];change:(v:Specs)=>void}){
  const original=f.drawingCheck;
  const attached=original&&line.files.some(file=>file.id===original.file)?original:undefined;
  const [draft,edit]=useState<Entry>();
  if(!line.files.length)return null;
  const keys=["width","height","depth","thickness",...(isSalesAE(f)?["door","mount"] as const:[])] as const;
  const labels={width:"宽",height:"高",depth:"深",thickness:"箱体料厚",door:"门板料厚",mount:"安装板料厚"};
  const diff=keys.flatMap(k=>{
    const board=book?.panelCatalog?.boards.find(b=>b.key===k);
    const current=k==="door"||k==="mount"?board&&resolved(f,board).thickness:f[k];
    return attached?.[k]&&current&&+current!==Number(attached[k])?[labels[k]+" "+attached[k]+" → "+current]:[];
  });
  if(attached?.frontDoor&&f.frontDoor&&attached.frontDoor!==f.frontDoor)
    diff.push("原图"+(doors.find(d=>d.value===attached.frontDoor)?.label??"门型不同"));
  const close=()=>edit(undefined);
  return <>
    <button type="button" aria-label="图纸核对" title="图纸核对 · 记录原图要求并比对" onClick={()=>edit(attached||{file:line.files[0].id})}><FileSearch size={15}/></button>
    {!!diff.length&&<button className="tune-warn" type="button" onClick={()=>edit(attached)}>与图纸不同　{diff.join(" · ")}</button>}
    {draft&&<Dialog open onOpenChange={v=>{if(!v)close();}}>
      <DialogContent title="图纸核对" aria-describedby={undefined} className="arc-workbench-theme sc-dialog tune-dialog tune-compact"
        closeLabel="关闭" onKeyDown={e=>{if(e.key!=="Tab")e.stopPropagation();}}>
        <div className="tune-content">
          <Select label="原图" value={draft.file} options={line.files.map(r=>({value:r.id,label:r.name}))}
            onValueChange={file=>edit(file===attached?.file?attached:{file})}/>
          <p>只填写原图明确要求的数值，单位 mm。差异仅作提醒。</p>
          <div className="tune-compare">{keys.map(k=><Input key={k} label={labels[k]} inputMode="decimal"
            value={draft[k]??""} onChange={e=>edit({...draft,[k]:e.currentTarget.value.normalize("NFKC").trim()})}/>)}</div>
          {!!doors.length&&<Select label="图纸门型" value={draft.frontDoor||"unset"} options={[{label:"未指定",value:"unset"},...doors]}
            onValueChange={v=>edit({...draft,frontDoor:v==="unset"?undefined:v})}/>}
        </div>
        <div className="tune-actions">
          <Button variant="secondary" type="button" onClick={close}>取消</Button>
          <Button type="button" disabled={keys.some(k=>draft[k]&&(!/^\d{1,8}(?:\.\d{1,8})?$/.test(draft[k]!)||!Number(draft[k])))}
            onClick={()=>{
              const values=Object.fromEntries(Object.entries(draft).filter(([,v])=>v)) as Entry;
              change({...f,drawingCheck:Object.keys(values).length>1?values:undefined});close();
            }}>应用核对</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </>;
}

export function useSpecActions({f,book,profile,line,previous,quote,doors,locked,change,door}:InputProps){
  const [undo,record]=useState<{before:Specs;after:string;time:number;key:string}>();
  const [copy,pick]=useState<string[]>();
  const [warning,ask]=useState<{value:Specs;notes:string[];snapshot:string}>();
  const [loading,wait]=useState(false);
  const [error,report]=useState("");
  const revision=useRef(0);
  const signature=JSON.stringify(f);
  const latest=useRef(signature);
  latest.current=signature;
  useEffect(()=>()=>{revision.current++;},[]);
  const revert=undo&&signature===undo.after?undo:undefined;
  function apply(value:Specs){
    revision.current++;
    report("");wait(false);ask(undefined);
    const key=[...axes,"thickness" as const].find(k=>f[k]!==value[k])||"";
    const now=Date.now();
    const before=key&&revert?.key===key&&now-revert.time<950?revert.before:f;
    if(value.series===f.series&&value.quantity===f.quantity)
      record({before,after:JSON.stringify({...value,bomPlan:undefined,bomEnabled:false}),time:now,key});
    else record(undefined);
    change(value);
  }
  async function reconcile(patch:Partial<Specs>){
    const token=++revision.current;
    const next={...f,...patch};
    const notes:string[]=[];
    report("");ask(undefined);
    if(!isSalesAE(next)||!line||!quote)return apply(next);
    if(next.frontDoor!==f.frontDoor){
      const dual=next.frontDoor==="DOUBLE";
      if(dual&&next.innerEquipment){delete next.innerEquipment;notes.push("双门不适用单门内门配件，将移除对应联动配置。");}
      if((dual&&next.doorLock==="MS813")||(!dual&&next.doorLock==="MS813-pair")){
        next.doorLock="stock";notes.push("当前门锁不适用，将恢复该门型标配。");
      }
    }
    const selected=modelKinds.flatMap(k=>next.catalogParts?.[k]??[]);
    const current=()=>revision.current===token&&latest.current===signature;
    if(selected.length){
      if(!validSize(next)||!next.model||!next.material||!validGauge(next.thickness)){
        report("请先补全尺寸、材质和料厚，再核对已选附件。");return;
      }
      wait(true);
      try{
        const data=await proposedAssembly(quote,line.key,line.revision,next);
        if(!current())return;
        if(!data.ready)throw new Error(data.message||"暂时无法核对附件");
        if(data.invalid.length){
          const removed=new Set(data.invalid.map(v=>v.id));
          const parents={...f.salesAssembly?.optionParents,...data.optionParents};
          for(const row of data.options)if(row.parentItemId)parents[row.id]=row.parentItemId;
          for(let i=0;i<selected.length;i++)for(const part of selected)
            if(removed.has(parents[part.id]))removed.add(part.id);
          const drop=selected.filter(row=>removed.has(row.id));
          if(!drop.length)throw new Error(data.invalid[0].reason);
          notes.push(...drop.map(row=>row.name+" · "+(data.invalid.find(v=>v.id===row.id)?.reason||"跟随上级移除")));
          next.catalogParts={...next.catalogParts};
          for(const k of modelKinds)if(next.catalogParts[k])next.catalogParts[k]=next.catalogParts[k]!.filter(row=>!removed.has(row.id));
          if(f.salesAssembly?.innerEquipment&&removed.has(f.salesAssembly.innerEquipment.parentItemId))delete next.innerEquipment;
          const clean=await proposedAssembly(quote,line.key,line.revision,next);
          if(!current())return;
          if(!clean.ready||clean.invalid.length)throw new Error(clean.invalid[0]?.reason||clean.message);
        }
      }catch(e){if(current())report(e instanceof Error?e.message:"附件匹配失败，请稍后重试。");return;}
      finally{if(token===revision.current)wait(false);}
    }
    if(notes.length)ask({value:next,notes,snapshot:signature});
    else apply(next);
  }
  const same=previous&&previous.kind==="cabinet"&&previous.series===f.series;
  const candidates=previous?[
    {key:"size",label:"尺寸",info:measured(previous),ok:validSize(previous)},
    {key:"material",label:"柜体材质",info:previous.material,ok:!locked&&same&&!!previous.material&&
      !!book?.foundations?.material.some(m=>m.code===previous.material&&m.active&&m.available)&&
      (!profile?.materials.length||profile.materials.includes(previous.material))&&
      (!isSalesAE(f)||!!previous.cabinetMaterial)},
    {key:"gauge",label:"箱体料厚",info:previous.thickness+" mm",ok:!locked&&same&&validGauge(previous.thickness)},
    {key:"door",label:"门型",info:doors.find(d=>d.value===previous.frontDoor)?.label,ok:same&&doors.some(d=>d.value===previous.frontDoor)},
  ].filter(c=>c.ok):[];
  function reuse(){
    if(!copy||!previous)return;
    const next:Partial<Specs>={evidence:{...f.evidence}};
    if(copy.includes("size"))for(const k of axes){next[k]=previous[k];delete next.evidence![k];}
    if(copy.includes("door"))Object.assign(next,door(previous.frontDoor));
    if(copy.includes("gauge"))next.thickness=previous.thickness;
    if(copy.includes("material")){
      next.material=previous.material;
      if(isSalesAE(f)){
        next.cabinetMaterial=previous.cabinetMaterial;
        next.cabinetGrade=previous.cabinetGrade||(["SUS304","SUS316"].includes(previous.material)?previous.material as Specs["cabinetGrade"]:undefined);
      }
      const finish=book?.foundations?.finish.find(v=>v.code===f.finish);
      if(f.finish&&finish?.allow?.length&&!finish.allow.includes(previous.material)){
        report("当前表面处理不适用于上一项材质，请先调整表面处理。");pick(undefined);return;
      }
    }
    pick(undefined);void reconcile(next);
  }
  const tools=<div className="tune-tools">
    {candidates.length>0&&<button type="button" disabled={loading} aria-label="沿用上项" title="沿用上项 · 选择要带入的配置" onClick={()=>pick([candidates[0].key])}><Copy size={15}/></button>}
    {line&&<DrawingValues {...{f,line,book,doors}} change={apply}/>}
    {revert&&<button type="button" aria-label="撤销上一次调整" title="撤销上一次调整" onClick={()=>{change(revert.before);record(undefined);ask(undefined);}}><Undo2 size={15}/></button>}
    {loading&&<small role="status">正在核对配件…</small>}
    {error&&<small role="alert" className="tune-warn">{error}</small>}
    {copy&&<Dialog open onOpenChange={v=>{if(!v)pick(undefined);}}>
      <DialogContent title="沿用上一项" className="arc-workbench-theme sc-dialog tune-dialog tune-compact"
        closeLabel="关闭" aria-describedby={undefined} onKeyDown={e=>{if(e.key!=="Tab")e.stopPropagation();}}>
        <div className="tune-content">
          <div className="tune-lead">只带入勾选的基础参数<button type="button" onClick={()=>pick(candidates.map(c=>c.key))}>全选</button></div>
          {candidates.map(c=><label className="tune-reuse" key={c.key}><input type="checkbox" checked={copy.includes(c.key)}
            onChange={e=>pick(e.target.checked?[...copy,c.key]:copy.filter(k=>k!==c.key))}/>{c.label}<span>{c.info}</span></label>)}
        </div>
        <div className="tune-actions"><Button type="button" variant="secondary" onClick={()=>pick(undefined)}>取消</Button>
          <Button type="button" disabled={!copy.length} onClick={reuse}>应用选项</Button></div>
      </DialogContent>
    </Dialog>}
    {warning&&warning.snapshot===signature&&<Dialog open onOpenChange={v=>{if(!v)ask(undefined);}}>
      <DialogContent title="核对联动变化" className="arc-workbench-theme sc-dialog tune-dialog tune-compact"
        closeLabel="取消" aria-describedby={undefined} onKeyDown={e=>{if(e.key!=="Tab")e.stopPropagation();}}>
        <div className="tune-content">{warning.notes.map((v,i)=><p key={i}>{v}</p>)}</div>
        <div className="tune-actions"><Button variant="secondary" type="button" onClick={()=>ask(undefined)}>保留原配置</Button>
          <Button type="button" onClick={()=>apply(warning.value)}>确认调整</Button></div>
      </DialogContent>
    </Dialog>}
  </div>;
  return {tools,apply,reconcile,loading};
}
