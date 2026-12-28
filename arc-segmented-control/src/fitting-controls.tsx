import {surfaces} from "./datum-layout";
import { kindOf, lockFit, recommended, type LockPlan } from "./lock-pattern";
import type { LinkSettings } from "./ae-linkage";
import { useEffect, useState } from "react";
import { ArrowLeftRight, ArrowUpDown, Copy, RotateCw, ToggleLeft, ToggleRight, Trash2 } from "lucide-react";
import { materialRequest, type PriceRecord } from "./price-library-api";
import { dimensions, dimLabels, leftRight, positionRule, presets, type Mount, type Rule, type Rules, type Spec } from "./fitting-layout";

export function Value({ value, change, label, min=-10000, max=10000, optional=false, axis }: {
  value?:number; change:(num:number)=>void; label:string; min?:number; max?:number; optional?:boolean; axis?:string;
}) {
  const [raw,setRaw] = useState(String(value ?? ""));
  useEffect(() => setRaw(String(value ?? "")),[value]);
  return <input type="number" step="0.1" inputMode="decimal" data-axis={axis} aria-label={label} placeholder={optional ? "不限" : ""}
    value={raw} min={min} max={max} onFocus={e=>e.target.select()}
    onKeyDown={e => {
      if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
      if (e.key === "Escape") { e.stopPropagation(); setRaw(String(value ?? "")); }
    }}
    onChange={e => setRaw(e.target.value)}
    onBlur={() => {
      const n = raw === "" ? (optional ? 0 : value!) : Math.round(Number(raw)*100)/100;
      const next = Math.min(max,Math.max(min,n));
      setRaw(optional && !next ? "" : String(next));
      if (next !== value && (next || !optional || value)) change(next);
    }}/>;
}

export function Switch<T extends string>({ items, active, pick, label }: {
  items:[T,string][]; active:T; pick:(v:T)=>void; label:string;
}) {
  return <div className="fit-switch" role="group" aria-label={label}>
    {items.map(([key,title])=><button key={key} type="button" aria-pressed={active === key} onClick={() => pick(key)}>{title}</button>)}
  </div>;
}
export function CabinetBar({ spec, update, single }: { spec:Spec; single?:boolean; update?:(s:Spec)=>void }) {
  return <div className="fit-bar">
    {update&&!single ? <Switch items={[["AE-101","AE-101 单门"],["AE-202","AE-202 双门"]]} active={spec.model} label="试装柜型"
      pick={model => { if (model !== spec.model) update({...presets[model]}); }}/> : <strong>{spec.model}</strong>}
    <div className="fit-dims">{dimensions.map(d => <label key={d}>{dimLabels[d]}
      {update ? <Value value={spec[d]} label={"柜体"+dimLabels[d]} min={50} change={n=>update({...spec,[d]:n})}/> : <b>{spec[d]}</b>}
    </label>)}<span>mm</span></div>
    {spec.model === "AE-101" && (update ? <Switch items={[["left","左铰链"],["right","右铰链"]]}
      active={spec.hinge} label="铰链方向" pick={hinge=>update({...spec,hinge})}/> : <span>{leftRight(spec.hinge)}铰链</span>)}
  </div>;
}
const horizontal = { center:"水平居中",left:"距左边",right:"距右边",hinge:"距铰链边",latch:"距锁边",ratio:"从左占比" };
const vertical = { bottom:"距下边", center:"垂直居中",top:"距上边",ratio:"从下占比" };
export function Position({ spec, m, change }: { spec:Spec; m:Mount; change?:(r:Rule)=>void }) {
  const r = m.rule;
  const surface=m.pose?.surface??"door",label=surfaces[surface];
  const lock = m.profile === "lock", kind=kindOf(m);
  const trial = m.material.fitting?.trialLock;
  const faceCenter = kind === "MS821" || trial === "MS713-3A" || trial === "MS830";
  const options = (["x","y"] as const).map(axis => {
    const h = axis === "x", key = h ? "across" : "vertical", ratio = r[key]==="ratio";
    const title = h ? "水平" : "垂直";
    const entries = Object.entries(h ? horizontal : vertical).filter(([k])=>surface==="door"||!["latch","hinge"].includes(k))
      .map(([k,name])=>[k, h&&["left","right"].includes(surface)?k==="left"?"距前沿":k==="right"?"距后沿":name:
        !h&&["top","bottom"].includes(surface)?k==="bottom"?"距前沿":k==="top"?"距后沿":name:name]);
    return <div key={key} className="fit-axis">
      {h ? <ArrowLeftRight/> : <ArrowUpDown/>}
      {change ? <select value={r[key]} aria-label={title+"基准"} onChange={e=>{
        const next = { ...r,[key]:e.target.value };
        const projected = positionRule(spec,m,m.x,m.y,next);
        change({...r,[key]:e.target.value,[axis]:e.target.value==="center" ? 0 : projected[axis]});
      }}>{entries.map(([v,name])=><option key={v} value={v}>{name}</option>)}</select>
      : <span>{entries.find(([v])=>v===r[key])?.[1]}</span>}
      <label>{change ? <Value axis={axis} label={title+"偏移"} value={r[axis]} min={ratio ? 0 : -10000} max={ratio ? 100 : 10000}
        change={v=>change({...r,[axis]:v})}/> : <b>{r[axis]}</b>}{ratio ? "%" : "mm"}</label>
    </div>;
  });
  return <>
    {surface==="door"&&spec.model==="AE-202" && (change && !kind ? <Switch items={[["left","左门"],["right","右门"]]} label="安装门板"
      active={m.hand} pick={face=>change({...r,face})}/> : <strong>{leftRight(m.hand)}门</strong>)}
    {surface==="mount"?<strong>安装板正面</strong>:change && !lock ? <Switch items={[["inside",label+"内侧"],["outside",label+"外侧"]]} active={r.side} label="安装面"
      pick={side=>change({...r,side})}/> : <span>{label}{r.side==="inside" ? "内侧" : "外侧"}{faceCenter?" · 锁面中心":lock ? " · 锁芯中心" : ""}</span>}
    <div className="fit-line"><b>定位</b>{change && kind && <button type="button" onClick={()=>change(recommended(m,spec))}>靠锁边对齐</button>}
      {change && kind!=="MS813" && <button type="button" title={kind?"上下换向":"旋转 90°"} onClick={()=>change({...r,turn:(r.turn+(kind?2:1))%4})}>
      <RotateCw/>{r.turn*90}°</button>}</div>
    {options}
  </>;
}

function LatchSection({m,spec,edge,overlap,applied}:{m:Mount;spec:Spec;edge:number;overlap:number;applied?:boolean}) {
  const dual=spec.model==="AE-202"&&!m.lockFrame;
  const t=spec.gauge??2, frame=spec.frameGauge??1.5;
  const contact=dual?10:m.lockFrame?19:19.5, rear=dual?19.5+t:20+frame;
  const target=m.lockFrame==="top"?"上框":m.lockFrame==="bottom"?"下框":dual?"中缝":"柜框";
  const a=contact-overlap;
  return <details className="latch-detail">
    <summary>{target}搭接 {Number(overlap.toFixed(3))} mm{!applied&&" · 试装"}</summary>
    <svg viewBox="-9 -9 91 43" aria-label={"锁舌与"+target+"搭接剖面示意"} role="img">
      <g transform={m.hand==="left"?"translate(73,0) scale(-1,1)":undefined}>
        <path d={`M${edge-10.6} 0H0V15 M${edge+10.6} 0H82`} fill="none" stroke="#849cad" strokeWidth={t}/>
        {dual&&<path d="M-9 0H-5V19.5" stroke="#849cad" fill="none" strokeWidth={t}/>}
        <path d={dual?"M-5 19.5H10":m.lockFrame?"M-3 32V20H19V10":"M-2.5 32V20H19.5V10"} fill="none" stroke="#197876"
          strokeWidth={dual?t:frame} strokeLinecap="square"/>
        <rect x={edge-15.5} y="-7" width="31" height="7" rx="1" fill="#436070"/>
        <rect x={edge-10.4} y="0" width="20.8" height="17" fill="#b0c3cb"/>
        <rect x={edge-7} y="17" width="14" height={rear-16.5} fill="#617f8c"/>
        <rect x={edge-44} y={rear+.5} width="53" height="4.5" rx=".65" fill="#b9782d"/>
        <path d={`M${a} 28v4m0-2h${overlap}m0-2v4`} stroke="#197876" strokeWidth=".75"/>
      </g>
    </svg>
    <span>锁舌与{target}预留 0.5 mm · 示意</span>
  </details>;
}

export function LockSettings({m,spec,change,plan,confirm,foam,busy,inspector,applied}:{
  applied?:boolean;
  m:Mount;spec:Spec;change?:(rule:Rule)=>void;plan?:LockPlan;confirm?:(token:string)=>void;foam?:LinkSettings;busy?:boolean;inspector?:boolean;
}) {
  const kind=kindOf(m);
  if (!kind) return null;
  const {edge,overlap,issue}=lockFit(m,spec,foam), small=kind==="MS813", dual=spec.model==="AE-202";
  const reach=m.lockFrame==="top"?spec.height-6-m.y:m.lockFrame==="bottom"?m.y:edge;
  const keeper=m.lockFrame==="top"?"上框搭接":m.lockFrame==="bottom"?"下框搭接":"中缝锁扣";
  const rule=m.rule, cut=rule.cut!==false, c=rule.allowance??0;
  const fmt=(n:number)=>Number(n.toFixed(3));
  const warning=m.issue||issue||(!busy&&plan?.issue);
  const pattern=small?"方孔 "+fmt(21.2+2*c)+" × "+fmt(21.2+2*c):"双异形 "+fmt(18.5+2*c)+" × "+fmt(49+2*c)+" · Ø"+fmt(5.2+2*c);
  const allowance=change&&<label>单边余量<Value label="锁孔单边余量" value={c} min={0} max={.5}
    change={allowance=>change({...rule,allowance})}/>mm</label>;
  return <section className="lock-settings" aria-label="门锁开孔">
    <div><strong>自动开孔</strong>{change?<button type="button" role="switch" aria-label="自动开孔" aria-checked={cut}
      onClick={()=>change({...rule,cut:!cut})}>{cut?<ToggleRight/>:<ToggleLeft/>}{cut?"已开":"已关"}</button>:<b>{cut?"开启":"关闭"}</b>}</div>
    {cut&&(inspector&&change?<details className="asm-hole"><summary>{pattern} mm</summary>{allowance}</details>:
      <><span>{pattern} mm</span>{allowance}</>)}
    {warning?<span className="lock-alert">{warning}</span>:small?
      <LatchSection m={m} spec={spec} edge={reach} overlap={overlap} applied={applied}/>:
      <span>传动轴{m.rotation===2?"上":"下"}偏 15 mm</span>}
    {dual&&small&&!cut&&!warning&&<span className="lock-alert">{keeper}待核 · 仅定位</span>}
    {dual&&small&&cut&&!warning&&(confirm&&plan?.check?
      <button type="button" className="lock-verify" disabled={busy} aria-pressed={!!plan.confirmed}
        onClick={()=>confirm(plan.confirmed?"":plan.check!)}>{busy?"核对位置中…":plan.confirmed?"已确认"+keeper+" · 撤销":"已核对"+keeper+"，确认开孔"}</button>:
      <span className={plan?.confirmed?"":"lock-alert"}>{plan?.confirmed?keeper+"已确认":"工程开孔前核对"+keeper}</span>)}
  </section>;
}

type Revision = { revision:number; date:string; rules:Rules };
export function RestoreRules({ material, apply }: {material:PriceRecord; apply:(rules:Rules,msg?:string)=>void}) {
  const [values,setValues] = useState<Revision[]>();
  const [error,setError] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    materialRequest<{version:number; items:Revision[]}>("fitting?id="+encodeURIComponent(material.id),undefined,controller.signal)
      .then(res=>{
        if (res.version!==material.version || res.items[0]?.revision!==material.fitting?.revision) {
          setError("规则已更新，请重新打开");
        } else setValues(res.items);
      }).catch(e=>{ if (!controller.signal.aborted) setError(e.message); });
    return ()=>controller.abort();
  },[material.id,material.version,material.fitting?.revision]);
  return <details className="fit-more fit-history"><summary>规则版本</summary>
    {error || values?.map(v=><button type="button" key={v.revision} onClick={()=>apply(v.rules,"已载入该版本，保存后生效")}>
      {v.revision ? "V"+v.revision+" · "+v.date : "初始设置"}<span>载入</span></button>)}
  </details>;
}
export function MoreRules({ rules, spec, apply }: {rules:Rules; spec:Spec; apply:(rules:Rules,msg?:string)=>void}) {
  const hand = spec.model+":"+spec.hinge, own = !!rules[hand];
  const key = own ? hand : spec.model, other = spec.model === "AE-101" ? "AE-202" : "AE-101";
  const r = rules[key]!;
  const drop = (k:string) => { const next={...rules}; delete next[k]; apply(next); };
  return <details className="fit-more">
    <summary>更多设置</summary>
    <button type="button" aria-pressed={r.enabled} onClick={()=>apply({...rules,[key]:{...r,enabled:!r.enabled}})}>
      {r.enabled ? <ToggleRight/> : <ToggleLeft/>}{r.enabled ? "已启用" : "已停用"}</button>
    {spec.model === "AE-101" && <label><input type="checkbox" checked={own}
      onChange={()=>own ? drop(hand) : apply({...rules,[hand]:{...r}})} />单独设置{leftRight(spec.hinge)}铰链</label>}
    <div>柜体范围 · mm</div>
    {(["Width","Height","Depth"] as const).map((d,i)=><div className="fit-limit" key={d}>
      {dimLabels[dimensions[i]]}{(["min","max"] as const).map((bound,j)=>{
        const prop = (bound+d) as "minWidth"|"maxWidth"|"minHeight"|"maxHeight"|"minDepth"|"maxDepth";
        return <Value key={prop} value={r[prop]} label={(j?"最大":"最小")+dimLabels[dimensions[i]]} optional min={0}
          change={v => { const next = {...r}; if (v) next[prop]=v; else delete next[prop]; apply({...rules,[key]:next}); }}/>;
      })}</div>)}
    <button type="button" onClick={()=>apply({...rules,[other]:{...r}},"已复制到 "+other+"，保存后生效")}><Copy/>复制到 {other}</button>
    <button type="button" className="fit-danger" onClick={()=>drop(key)}><Trash2/>删除当前规则</button>
  </details>;
}
