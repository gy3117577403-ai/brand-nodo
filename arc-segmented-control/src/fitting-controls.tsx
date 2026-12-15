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
export function CabinetBar({ spec, update }: { spec:Spec; update?:(s:Spec)=>void }) {
  return <div className="fit-bar">
    {update ? <Switch items={[["AE-101","AE-101 单门"],["AE-202","AE-202 双门"]]} active={spec.model} label="试装柜型"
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
  const lock = m.profile === "lock";
  const options = (["x","y"] as const).map(axis => {
    const h = axis === "x", key = h ? "across" : "vertical", ratio = r[key]==="ratio";
    const title = h ? "水平" : "垂直";
    const entries = Object.entries(h ? horizontal : vertical);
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
    {spec.model==="AE-202" && (change ? <Switch items={[["left","左门"],["right","右门"]]} label="安装门板"
      active={m.hand} pick={face=>change({...r,face})}/> : <strong>{leftRight(m.hand)}门</strong>)}
    {change && !lock ? <Switch items={[["inside","门板内侧"],["outside","门板外侧"]]} active={r.side} label="安装面"
      pick={side=>change({...r,side})}/> : <span>{r.side==="inside" ? "门板内侧" : "门板外侧"}{lock ? " · 锁芯中心" : ""}</span>}
    <div className="fit-line"><b>定位</b>{change && <button type="button" title="旋转 90°" onClick={()=>change({...r,turn:(r.turn+1)%4})}>
      <RotateCw/>{r.turn*90}°</button>}</div>
    {options}
  </>;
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
