import {useEffect,useRef,useState} from "react";
import {ChevronDown,ChevronUp,LocateFixed,Search,X} from "lucide-react";
import {Button} from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import {useWork} from "./ae-workflow";
import {actions,ignored,type Destination,type Problem} from "./ae-issues";
import {measure,type HoleReview} from "./hole-policy";
import type {CabinetHole} from "./engineering-api";
import type {Adjustment} from "./hole-adjustment";
import "./hole-tools.css";

export function HolePreferences(){
  const work=useWork();
  if(!work)return null;
  const {policy,all,mode,canEdit,paused,layer,setLayer}=work.flow;
  const count=all.length-paused.size;
  return <div className="hr-prefs">
    {canEdit&&<SegmentedControl fullWidth label="孔位检查模式" value={policy.mode} onValueChange={v=>mode(v as HoleReview["mode"])}
      options={[{value:"free",label:"自由设计"},{value:"smart",label:"智能检查"},{value:"release",label:"加工复核"}]}/>}
    <div className="hr-stats">
      <button type="button" onClick={work.show} title="查看问题与忽略记录" data-over={count>300||undefined}>
        加工 {count} 孔{paused.size>0&&" · 停用 "+paused.size}
      </button>
      <label>标记<select aria-label="问题标记" value={layer} onChange={e=>setLayer(e.target.value)}>
        <option value="pending">待处理</option><option value="all">全部</option><option value="off">隐藏</option>
      </select></label>
    </div>
    {policy.mode!=="smart"&&<small>{policy.mode==="free"?"编辑不中断，生成时核对风险":"加工前逐项核对风险和建议"}</small>}
  </div>;
}

export function FindHole(){
  const work=useWork();
  const input=useRef<HTMLInputElement>(null);
  const [value,set]=useState(""),[bad,warn]=useState(false);
  useEffect(()=>{
    function find(e:KeyboardEvent){
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="f"&&!document.querySelector("[role=dialog],[role=alertdialog]")){
        e.preventDefault();input.current?.focus();input.current?.select();
      }
    }
    window.addEventListener("keydown",find);
    return ()=>window.removeEventListener("keydown",find);
  },[]);
  function locate(){
    if(!value.trim()||!work)return;
    const ok=work.flow.search(value);
    warn(!ok);
    if(ok)input.current?.blur();
  }
  return <div className="hr-search">
    <Search size={14}/><input ref={input} type="search" aria-label="查找孔号" placeholder="孔号 · Ctrl F" value={value}
      onChange={e=>{set(e.target.value);warn(false);}} onKeyDown={e=>{
        if(e.key==="Enter"){e.preventDefault();locate();}
        if(e.key==="Escape"){set("");warn(false);e.currentTarget.blur();e.stopPropagation();}
      }}/>
    {value&&<button type="button" aria-label="定位孔号" onClick={locate}><LocateFixed size={15}/></button>}
    {bad&&<span role="status">本柜未找到该孔</span>}
  </div>;
}

export function HoleQueue(){
  const work=useWork(),q=work?.fixing;
  if(!work||!q||q.go!=="board"||work.flow.moving)return null;
  const {shown,index,step,message,busy,exit}=work.flow;
  return <div className="hr-queue" aria-label="连续处理问题孔">
    <button type="button" disabled={busy||!shown.length} title="上一个 ↑" aria-label="上一个问题孔" onClick={()=>step(-1)}><ChevronUp size={16}/></button>
    <strong aria-live="polite">{busy?"复查中":message||((index>=0?(index+1)+" / "+shown.length:"待处理 "+shown.length)+" · "+(q.point??"本板"))}</strong>
    <button type="button" disabled={busy||!shown.length} title="下一个 ↓" aria-label="下一个问题孔" onClick={()=>step(1)}><ChevronDown size={16}/></button>
    <button type="button" onClick={work.show}>清单</button>
    <button type="button" onClick={exit} title="退出连续处理 Esc" aria-label="退出连续处理"><X size={14}/></button>
  </div>;
}
function Risk({row:q}:{row:Problem}){
  const flow=useWork()!.flow;
  const f=q.finding,other=f?.other;
  const showOther=other&&flow.all.some(h=>h.id===other);
  const related:Destination=f?.target&&["core","points","entry","controls","panels"].includes(f.target)?f.target as Destination:"assembly";
  return <div className="hr-risk" data-ignored={ignored(q)||undefined}>
    <strong>{ignored(q)?"已忽略 · ":""}{q.title}</strong>
    {f&&measure(f)&&<span>{measure(f)}</span>}
    <div>{showOther&&<button type="button" onClick={()=>flow.search(other)}>查看 {other}</button>}
      {f?.target&&<button type="button" onClick={()=>flow.visit({...q,go:related})}>{actions[related]}</button>}
      {f&&flow.canEdit&&<button type="button" disabled={flow.busy} onClick={()=>flow.accept([q],!ignored(q))}>
        {ignored(q)?"恢复检查":"忽略此问题"}</button>}
    </div>
  </div>;
}

export function HoleEditor({item:h,adjust:a,editable}:{item:CabinetHole;adjust:Adjustment;editable:boolean}){
  const work=useWork();
  if(!work)return null;
  const {flow}=work;
  const paused=flow.paused.has(h.id);
  const rows=work.issues.filter(q=>q.point===h.id&&q.go==="board");
  const related=work.issues.filter(q=>q.finding?.other===h.id);
  const multi=a.relatives.length>1;
  const suggest=flow.draft&&a.row?.finding&&(a.row.finding.code!=="contact"||a.row.finding.other);
  if(a.open&&a.raw)return <div className="hr-adjust">
    <div className="hr-coords">{(["x","y"] as const).map(k=><label key={k}>
      {k==="x"?"U":"V"}<input type="number" step="0.1" aria-label={k==="x"?"目标 U":"目标 V"} value={a.raw![k]} onChange={e=>{
        a.stop();a.set({...a.raw!,[k]:e.target.value});
      }}/></label>)}</div>
    <div className="hr-delta">ΔU {a.x}　ΔV {a.y} mm</div>
    {multi&&<SegmentedControl fullWidth label="调位范围" value={a.group?"group":"one"} onValueChange={v=>{a.stop();a.together(v==="group");}}
      options={[{value:"group",label:"整组 "+a.relatives.length+" 孔"},{value:"one",label:"只动此孔"}]}/>}
    <small role="status">{a.outside?a.outside.id+" 已完全离开板面":a.checking?"正在寻找附近空位…":a.note||"拖动孔心或方向键微调 · Shift 10 mm"}</small>
    <div className="hr-ops">
      {suggest&&<Button size="sm" variant="ghost" disabled={a.checking} onClick={a.suggest}>智能避让</Button>}
      <Button size="sm" variant="secondary" onClick={a.cancel}>取消</Button>
      <Button size="sm" variant="primary" disabled={!a.canApply} onClick={a.apply}>应用位置</Button>
    </div>
  </div>;
  return <>
    {rows.map((q,i)=><Risk key={q.finding?.key??i} row={q}/>)}
    {related.map(q=><button key={q.finding!.key} type="button" className="hr-related" onClick={()=>flow.visit(q)}>关联 {q.point} · {measure(q.finding!)}</button>)}
    {paused&&<p className="hr-paused">已停用 · 不参与本次加工</p>}
    {editable&&<div className="hr-ops">
      <Button size="sm" variant="secondary" onClick={()=>a.start(h)}>调整位置</Button>
      {!!suggest&&!paused&&<Button size="sm" variant="secondary" disabled={flow.busy} onClick={a.suggest}>智能避让</Button>}
      <Button size="sm" variant="ghost" onClick={()=>flow.pause([h.id],!paused)}>{paused?"恢复此孔":"停用此孔"}</Button>
    </div>}
  </>;
}
