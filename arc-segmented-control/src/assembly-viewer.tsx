import {useEffect,useMemo,useRef,useState} from "react";
import {Eye,EyeOff,Plus,RotateCcw,Undo2,X,Focus,ChevronRight} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {AssemblyStage} from "./assembly-stage";
import {detailKey,unique,type Line} from "./assembly-directory";
import type {Input} from "./assembly-readout";

type Props={rows:Line[];input:Input;active:string;focus:(id:string)=>void;change:(id?:string)=>void;
  request?:{name:string;keys:string[]};consumed:()=>void;ready:boolean;undo?:()=>void;problem:string;retry:()=>void};
const none:string[]=[];
export function AssemblyViewer({rows,input,active,focus,change,ready,undo,problem,retry,request,consumed}:Props){
  const [adding,open]=useState(!!request),[find,search]=useState("");
  const [preset,limit]=useState(request);
  useEffect(()=>{if(request)consumed();},[request]);
  const [hidden,hide]=useState<string[]>([]),[closeUp,zoom]=useState("");
  const refs=useRef(new Map<string,HTMLDivElement>());
  const installed=rows.filter(r=>r.installed);
  const current=installed.find(r=>r.id===active||detailKey(r)===active);
  const notPresent=active&&!current&&!active.startsWith("choice/")&&!active.startsWith("position/");
  const family=useMemo(()=>{
    if(!current)return none;
    const ids=new Set([...current.modelKeys,...current.parents]);
    for(const r of rows)if(r.installed&&r.parents.some(k=>current.modelKeys.includes(k)))r.modelKeys.forEach(k=>ids.add(k));
    return [...ids].filter(k=>!current.modelKeys.includes(k));
  },[rows,current]);
  const invisible=unique(installed.filter(r=>hidden.includes(r.id)).flatMap(r=>r.modelKeys.slice(0,r.id.startsWith("@inner/")?1:undefined)));
  const choices=rows.filter(r=>!r.installed&&r.temporary);
  const shown=choices.filter(r=>(!preset||preset.keys.includes(r.id))&&[r.name,r.spec,r.section,...r.parts.map(p=>p.code)].join(" ").toLowerCase().includes(find.toLowerCase().trim()));
  const select=(r:Line,close=false)=>{
    focus(r.id);zoom(close?r.id:"");
    hide(ids=>ids.filter(id=>id!==r.id));
  };
  useEffect(()=>{if(current)refs.current.get(current.id)?.scrollIntoView({block:"nearest"});},[current?.id]);
  const pick=(key:string,double:boolean)=>{
    const r=installed.find(v=>v.modelKeys[0]===key)??installed.find(v=>v.modelKeys.includes(key));
    if(r)select(r,double);
  };
  return <div className="ad-view">
    <AssemblyStage input={input} highlight={current?.modelKeys??none} related={family} hidden={invisible}
      closeUp={!!current&&closeUp===current.id} pick={pick} reset={()=>{focus("");zoom("");hide([]);}}/>
    <aside>
      <div className="std-head"><strong>已装配 · {installed.length}</strong>
        <button className="ab-action" onClick={()=>{open(true);search("");limit(undefined);}}><Plus/>试装附件</button></div>
      {notPresent&&<small className="ad-absent">当前参数未带入该部件</small>}
      <div className="ab-scroll">
        {["标配","试装"].map((name,i)=>{
          const list=installed.filter(r=>r.extra===!!i);
          return list.length?<section key={name}><h4>{name}</h4>
            {list.map(r=><div className="ad-part" key={r.id} data-selected={current===r} data-hidden={hidden.includes(r.id)}
              ref={el=>{if(el)refs.current.set(r.id,el);else refs.current.delete(r.id);}}>
              <button onClick={()=>select(r)} onDoubleClick={()=>select(r,true)} title={r.name+" · 双击聚焦"}>
                <span>{r.name}</span><b>{r.qty}</b></button>
              {r.temporary&&<button onClick={()=>change(r.temporary)} aria-label={"移除试装 "+r.name}><X/></button>}
              {r.id!=="@innerFoam"&&<button title={hidden.includes(r.id)?"显示":"隐藏"} aria-label={"切换显示 "+r.name}
                aria-pressed={hidden.includes(r.id)} onClick={()=>{
                  if(current===r){focus("");zoom("");}
                  hide(ids=>ids.includes(r.id)?ids.filter(k=>k!==r.id):[...ids,r.id]);
                }}>{hidden.includes(r.id)?<EyeOff/>:<Eye/>}</button>}
            </div>)}</section>:null;
        })}
      </div>
      <footer>
        {current&&<button onClick={()=>zoom(closeUp===current.id?"":current.id)}><Focus/>{closeUp===current.id?"返回整体":"聚焦部件"}</button>}
        {!!hidden.length&&<button onClick={()=>hide([])}><Eye/>全部显示</button>}
        {undo&&<button onClick={undo}><Undo2/>撤销试装</button>}
        {!!input.picks.length&&<button onClick={()=>change()}><RotateCcw/>清除试装</button>}
      </footer>
    </aside>
    <Dialog open={adding} onOpenChange={open}>
      <DialogContent className="arc-workbench-theme std-dialog ab-dialog" title="试装附件" closeLabel="关闭" aria-describedby={undefined}>
        {preset&&<div className="std-head"><strong>{preset.name}</strong><button className="std-icon" aria-label="清除物料限制" onClick={()=>limit(undefined)}><X size={16}/></button></div>}
        <label className="std-search"><input placeholder="查找物料或规格" aria-label="查找物料或规格" value={find} onChange={e=>search(e.target.value)}/></label>
        <div className="ad-options">
          {problem?<button onClick={retry}>{problem} · 重试</button>:!ready?<p>正在核对可装附件…</p>:!shown.length?<p>{preset?"当前参数不适用、已装配或需要先选主件。可调整预览参数或清除物料限制。":"没有符合当前条件的附件"}</p>:
            shown.map(r=><button key={r.id} onClick={()=>{open(false);change(r.temporary);}}>
              <span><b>{r.name}</b><small>{r.spec||r.parts[0]?.code}</small></span><strong>{r.qty}</strong><ChevronRight size={16}/></button>)}
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
