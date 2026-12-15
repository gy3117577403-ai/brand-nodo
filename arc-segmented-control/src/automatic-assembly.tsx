import { useEffect, useState } from "react";
import { AlertCircle, ArrowDownUp, Box, Check, ChevronDown, ChevronUp, Move, Plus, RotateCcw, Trash2 } from "lucide-react";
import { assemblySide, planAssembly } from "./assembly-layout";
import { useAssemblyMeshes, useFittingData } from "./fitting-data";
import { FittingStage } from "./fitting-stage";
import type { ModelContext, PriceRecord } from "./price-library-api";
import type { Panel, Sheet } from "./bom-data";
import type { MeshData, Mount, TrialItem } from "./fitting-layout";
import "./fitting-studio.css";
import "./automatic-assembly.css";

type Props = {
  sheet:Sheet; refreshing?:boolean; items?:TrialItem[]; cabinet?:MeshData; gauge?:number; change?:(panel:Panel)=>void;
  selectedId?:string; onPick?:(id:string)=>void; onAdjust?:(id:string)=>void;
};

export function AutomaticAssembly({context,...props}:Props & {context?:ModelContext}) {
  const {records,status}=useFittingData({...context,model:props.sheet.spec.model});
  return <AssemblyScene {...props} records={records} status={status}/>;
}

export function AssemblyScene({sheet,refreshing,records,status,items,cabinet,gauge,change,selectedId,onPick,onAdjust}:
  Props & {records:PriceRecord[];status?:string}) {
  const [id,choose]=useState("");
  const [reverse,swap]=useState(false);
  const [door,setDoor]=useState<boolean>();
  const [collapsed,collapse]=useState(false);
  const {spec,mounts,checks,hasRods}=planAssembly(sheet,records,items,reverse,gauge);
  const {assets,errors,reload}=useAssemblyMeshes(mounts);
  const selected=mounts.find(m=>m.id===(selectedId||id)) ??
    mounts.find(m=>m.profile==="box" && !m.issue) ?? mounts.find(m=>m.profile==="lock") ?? mounts[0];
  useEffect(()=>setDoor(undefined),[selected?.id,selected?.rule.side,spec.model]);
  const inside=selected?.rule.side==="inside" && selected.hardware!=="ring";
  const pick=(key:string)=>{
    choose(key); onPick?.(key);
    if(key===selected?.id) setDoor(undefined);
  };
  const roots=sheet.rows.filter(r=>!r.depth);
  const trouble=(m:Mount)=>errors[m.material.id]||m.issue;
  const placed=mounts.filter(m=>!trouble(m)&&assets[m.material.id]).length;
  const review=mounts.filter(trouble).length+checks.length;
  const loading=mounts.some(m=>!errors[m.material.id]&&!assets[m.material.id]);
  const canMove=selected && !selected.hardware && items?.some(p=>p.id===selected.material.id) && onAdjust;
  if ([spec.width,spec.height,spec.depth].some(v=>!Number.isFinite(v)||v<1||v>10000)) {
    return <p role="status">三维试装支持 1–10000 mm 范围内的柜体尺寸。</p>;
  }
  return <section className="auto-shell" aria-label="整柜自动装配" aria-busy={!!refreshing}>
    <div className="auto-split" inert={!!refreshing} data-folded={collapsed||undefined}>
      <div className="fit-live auto-canvas">
        <FittingStage spec={spec} cabinet={cabinet} assets={assets} mounts={mounts} selected={selected}
          select={pick} open={door??inside} setOpen={setDoor} compact automatic/>
        <div className="auto-meta">{spec.model} · {refreshing?"正在更新…":cabinet?"CAD 试装":"单台试装"}</div>
        {selected&&<div className="auto-caption">
          <span>{selected.material.name}{selected.direction ? (selected.direction===1?" · 上杆":" · 下杆") : ""}</span>
          {canMove&&<button type="button" onClick={()=>onAdjust(selected.id)}><Move/>调整位置</button>}
        </div>}
        <button type="button" className="auto-fold" aria-label={collapsed?"展开装配清单":"收起装配清单"}
          onClick={()=>collapse(!collapsed)}>{collapsed?<ChevronUp/>:<ChevronDown/>}{collapsed?"清单":""}</button>
      </div>
      {!collapsed&&<div className="auto-list">
        <div className="auto-total" role="status">
          <strong>{status?"装配清单":loading?"装配中…":"已装配 "+placed+" 件"}</strong>
          {!status&&!!review&&<span>待核对 {review} 项</span>}
          {change&&<button type="button" onClick={()=>change({type:"add"})}><Plus/>加件</button>}
        </div>
        {status?<p role="status">{status}</p>:<div className="auto-lines">
          {roots.map(row=>{
            const parts=mounts.filter(m=>m.material.id===row.id);
            const active=parts.find(p=>p.id===selected?.id);
            const issue=checks.find(c=>c.row===row)?.reason || parts.map(trouble).find(Boolean);
            const next=parts[active?(active.index+1)%parts.length:0];
            const hint=active||parts[0];
            const text=issue || (hint?.direction ? (hint.direction===1?"上杆":"下杆") :
              row.perUnit>1 ? (active?assemblySide(active)+" · "+(active.index+1)+"/"+parts.length:"点击逐件查看") :
              hint ? assemblySide(hint) : "待核对");
            return <div className="auto-row" data-active={!!active||undefined} data-issue={!!issue||undefined} key={row.id}>
              <button type="button" aria-pressed={!!active} disabled={!next} title={row.name+" · "+row.specification}
                onClick={()=>next&&pick(next.id)}>
                {issue?<AlertCircle/>:assets[row.id]?<Check/>:<Box/>}
                <span><b>{row.name}</b><small>{text}</small></span>
                <em>×{row.perUnit}</em>
              </button>
              {change&&<button type="button" className="auto-remove" title="从清单移除" aria-label={"移除 "+row.name}
                onClick={()=>change({type:"remove",row})}><Trash2/></button>}
            </div>;
          })}
          {!roots.length&&<p>当前柜体没有装配件</p>}
          {!!Object.keys(errors).length&&<button type="button" className="auto-swap" onClick={reload}><RotateCcw/>重新加载模型</button>}
        </div>}
        {hasRods&&<button type="button" className="auto-swap" title="仅切换本次试装方向" onClick={()=>{
          swap(!reverse); const rod=mounts.find(m=>m.direction); if (rod)pick(rod.id);
        }}><ArrowDownUp/>{reverse?"上长下短":"上短下长"} · 互换</button>}
        <small className="auto-info">{roots.some(r=>r.modelVersion && !r.fitting)?"旧版按现行规则试装":"含示例定位 · 不生成孔位"}</small>
      </div>}
    </div>
  </section>;
}
