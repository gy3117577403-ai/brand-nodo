import { useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Ruler, Star } from "lucide-react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import type { SpecKey, Specs } from "./selection-api";
import type { Size } from "./selection-dimension-crop";
import type { Profile } from "./series-data";
import { axes, axisNames, measured, parseSize, SizeOrder, validSize } from "./selection-size-order";
import { useSizing } from "./sales-preview";
import { isSalesAE } from "./selection-mount-material";

type RecordSize=Size&{count:number};
type Local={recent:RecordSize[];stars:Size[]};
const take=({width,height,depth}:Size)=>({width,height,depth});
function load(key:string):Local {
  try{
    const val=key&&JSON.parse(localStorage.getItem(key)||"null");
    if(Array.isArray(val?.recent)&&Array.isArray(val?.stars))
      return {recent:val.recent.filter(validSize),stars:val.stars.filter(validSize)};
  }catch{/* Private browsing may deny storage. */}
  return {recent:[],stars:[]};
}
const tabs=["本单","最近","常用","收藏"] as const;
export function DimensionsInput({fields:f,onChange,readOnly,problem,issueMessage,tools,actions,profile,owner,others,saved,capturing}:{
  fields:Specs;onChange:(f:Specs)=>void;readOnly:boolean;problem:SpecKey|null;issueMessage?:string;
  tools:ReactNode;actions?:ReactNode;profile?:Profile;owner?:string;others:Specs[];saved:Specs;capturing?:boolean
}){
  const [paste,setPaste]=useState<{raw:Size;result:Size}>();
  const [tab,setTab]=useState<typeof tabs[number]>();
  const group=useRef<HTMLDivElement>(null);
  const scene=useSizing();
  const scope=owner&&f.series?"nodo.sales.sizes.1."+owner+"."+f.series:"";
  const [local,save]=useState(()=>load(scope));
  const signature=measured(f);
  const changed=useRef("");
  const last=useRef(measured(saved));
  function remember(next:Local){
    save(next);
    if(scope)try{localStorage.setItem(scope,JSON.stringify(next));}catch{/* Session only. */}
  }
  function manual(patch:Partial<Size>){
    const evidence={...f.evidence};
    for(const k of axes)if(patch[k]!==undefined&&patch[k]!==f[k])delete evidence[k];
    const next={...f,...patch,evidence};
    changed.current=measured(next);
    onChange(next);
  }
  const warnings=axes.flatMap((k,i)=>{
    const [min,max]=profile?.bounds[k]??[];
    const v=Number(f[k]);
    return v>0&&((min&&v<+min)||(max&&v>+max))?[axisNames[i]+"范围 "+(min||"—")+"–"+(max||"不限")+" mm"]:[];
  });
  useEffect(()=>{
    if(readOnly||warnings.length||!validSize(f)||last.current===signature||
      (signature!==changed.current&&!f.evidence.width))return;
    const id=window.setTimeout(()=>{
      last.current=signature;
      const current=local.recent.find(r=>measured(r)===signature);
      remember({...local,recent:[{...take(f),count:(current?.count||0)+1},...local.recent.filter(v=>v!==current)].slice(0,24)});
    },750);
    return ()=>window.clearTimeout(id);
  },[signature,scope,local,readOnly,warnings.length]);
  useEffect(()=>{if(capturing)scene?.close();},[capturing]);
  function step(i:number,d:number){
    const k=axes[i];
    const value=Number(f[k]);
    if(Number.isFinite(value)&&value+d>0&&value+d<1e8)manual({[k]:String(Number((value+d).toFixed(8)))});
  }
  useEffect(()=>{
    const node=group.current;
    if(!node||readOnly)return;
    const wheel=(e:WheelEvent)=>{
      if(e.ctrlKey||e.metaKey||!e.deltaY||!(e.target instanceof HTMLInputElement)||e.target!==document.activeElement)return;
      const i=axes.findIndex(k=>e.target instanceof Element&&e.target.closest('[data-spec="'+k+'"]'));
      if(i>=0){e.preventDefault();step(i,e.deltaY<0?1:-1);}
    };
    node.addEventListener("wheel",wheel,{passive:false});
    return ()=>node.removeEventListener("wheel",wheel);
  },[f,readOnly,onChange]);
  const marked=(v:Size)=>local.stars.some(row=>measured(row)===measured(v));
  function star(v:Size){
    remember({...local,stars:marked(v)?local.stars.filter(r=>measured(r)!==measured(v)):[take(v),...local.stars]});
  }
  const order=Array.from(new Map(others.filter(r=>r.kind==="cabinet"&&validSize(r)).map(r=>[measured(r),r])).values());
  const rows=tab==="本单"?order:tab==="最近"?local.recent:tab==="常用"?[...local.recent].sort((a,b)=>b.count-a.count).slice(0,8):local.stars;
  const valid=validSize(f);
  const base=Number(f.baseHeight);
  return <div className="sel-field sel-dimensions tune-dims" role="group" aria-label="尺寸（mm）" ref={group}>
    <div className="dimension-heading"><strong>尺寸 <small>mm</small></strong>
      {actions}
      {tools}
      <button type="button" title="常用尺寸、本单及收藏" aria-label="常用尺寸" disabled={readOnly}
        onClick={()=>setTab(order.length?"本单":local.stars.length?"收藏":"最近")}><Ruler size={15}/></button>
      {scene&&isSalesAE(f)&&<button type="button" disabled={capturing||!!scene.reason}
        title={scene.reason||"在三维模型上核对尺寸"} aria-label="三维尺寸对照" aria-pressed={scene.measuring}
        onClick={scene.toggle}><Box size={15}/></button>}
    </div>
    <div className="sel-dimensions-row">
      {axes.map((k,i)=>{
        const highlight=()=>scene?.measuring&&scene.highlight([0,2,1][i]);
        const old=saved[k]&&f[k]!==saved[k]?saved[k]:"";
        return <div data-spec={k} key={k} title={old?"原值 "+old+" mm":"聚焦后滚轮或 ↑ ↓ 微调，Shift + ↑ ↓ 调整 10 mm"}
          data-edited={!!old} onMouseEnter={highlight} onMouseLeave={()=>{if(!group.current?.contains(document.activeElement))scene?.highlight(undefined);}}
          onFocus={highlight} onBlur={()=>scene?.highlight(undefined)}>
          <Input label={axisNames[i]} value={f[k]} inputMode="decimal" enterKeyHint="next" required
            disabled={readOnly} autoComplete="off" aria-invalid={problem===k}
            onChange={e=>manual({[k]:e.currentTarget.value.normalize("NFKC").trim()})}
            onPaste={e=>{
              const item=parseSize(e.clipboardData.getData("text"));
              if(!item)return;
              e.preventDefault();
              if(item.explicit&&!axes.some(key=>f[key]))manual(item.result);
              else setPaste({raw:item.result,result:item.result});
            }}
            onKeyDown={e=>{
              if(e.nativeEvent.isComposing||e.keyCode===229)return;
              if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();step(i,(e.key==="ArrowUp"?1:-1)*(e.shiftKey?10:1));}
              if(e.key!=="Enter")return;
              e.preventDefault();
              if(e.repeat)return;
              const next=e.shiftKey?axes[i-1]??"quantity":axes[i+1]??"thickness";
              const input=group.current?.closest(".sel-specs")?.querySelector<HTMLInputElement>('[data-spec="'+next+'"] input:not(:disabled)');
              input?.focus();input?.select();
            }}/>
        </div>;
      })}
    </div>
    {axes.some(k=>problem===k)&&issueMessage&&<small role="alert" className="sel-field-problem">{issueMessage}</small>}
    {warnings.length>0&&<small className="tune-warn">{warnings.join(" · ")}</small>}
    {valid&&base>0&&<small>含底座高 {Number((+f.height+base).toFixed(4))} mm</small>}
    {scene?.measuring&&<small aria-live="polite">{scene.ready?"合门外廓约 "+scene.outline+" mm":scene.reason||"正在同步模型…"}</small>}
    {(paste||tab)&&<Dialog open onOpenChange={open=>{if(!open){setPaste(undefined);setTab(undefined);}}}>
      <DialogContent title={paste?"核对宽、高、深":"常用尺寸"} className="arc-workbench-theme sc-dialog tune-dialog tune-compact"
        aria-describedby={undefined} closeLabel="关闭" onKeyDown={e=>{if(e.key!=="Tab")e.stopPropagation();}}>
        {paste?<><div className="tune-content">
          <p>粘贴值　{measured(paste.raw)} mm</p>
          <SizeOrder size={paste.raw} update={result=>setPaste({...paste,result})}/>
          {valid&&<small>原尺寸　{signature} mm</small>}
        </div><div className="tune-actions">
          <Button variant="secondary" type="button" onClick={()=>setPaste(undefined)}>取消</Button>
          <Button type="button" onClick={()=>{manual(paste.result);setPaste(undefined);}}>确认填入</Button></div></>:
        <div className="tune-content">
          <div className="tune-tabs">{tabs.map(t=><button type="button" key={t} onClick={()=>setTab(t)} aria-pressed={t===tab}>{t}</button>)}</div>
          <div className="tune-lead">宽 × 高 × 深　mm<button type="button" disabled={!valid} onClick={()=>star(f)}>{marked(f)?"取消收藏":"收藏当前尺寸"}</button></div>
          {!rows.length&&<p>暂无{tab}尺寸</p>}
          {rows.map(v=><div className="tune-size-line" key={measured(v)}>
            <button type="button" aria-pressed={signature===measured(v)} onClick={()=>{manual(take(v));setTab(undefined);}}>{measured(v)}</button>
            <button type="button" aria-label={"收藏 "+measured(v)} aria-pressed={marked(v)} onClick={()=>star(v)}><Star size={15} fill={marked(v)?"currentColor":"none"}/></button>
          </div>)}
        </div>}
      </DialogContent>
    </Dialog>}
  </div>;
}