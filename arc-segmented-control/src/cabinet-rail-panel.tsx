import {RotateCcw} from "lucide-react";
import {cabinetSpec} from "./cabinet-selection";
import {defaultPosition,faceNames,mirror,rails,railRule,side,type Face,type Offset} from "./interior-layout";
import {defaultSettings} from "./control-layout";
import {coreDefault,type Core} from "./structure-layout";
import {trialFixings,type Fixing} from "./fixing-layout";
import type {CabinetDraft} from "./engineering-api";
import type {Sheet} from "./bom-data";
import type {TestInput,CheckView} from "./cabinet-selection-check";
import "./cabinet-rail-panel.css";

export function railSettings(code:string,count:number,d:CabinetDraft,base?:Sheet,edit?:Fixing):Fixing{
  const spec=cabinetSpec(d);
  const current=edit??d.fixingSettings??base?.fixingPlan?.settings??trialFixings();
  const saved=current.interior?.[code]??base?.fixingPlan?.interior?.parts
    .filter(p=>p.code===code&&!p.linked).map(p=>p.position);
  const points=Array.from({length:count},(_,i)=>({...saved?.[i]??defaultPosition(code,i,spec),along:0}));
  for(const p of points)if(p.pair&&points.filter(q=>p.pair===q.pair).length!==2)p.pair=0;
  return {...current,interior:{...current.interior,[code]:points}};
}

export function changeRail(fix:Fixing,code:string,i:number,pos:Offset){
  const points=fix.interior![code],pair=points[i].pair;
  const next=points.map((q,j)=>{
    if(i===j)return {...pos,along:0,pair:side(pos.face)?pos.pair:0};
    if(!pair||pair!==q.pair)return q;
    return pos.pair&&side(pos.face)?{...pos,along:0,face:mirror(pos.face)}:{...q,pair:0};
  });
  return {...fix,interior:{...fix.interior,[code]:next}};
}

export function RailPanel({test,input,update,selected,pick}:{test:CheckView;input:TestInput;update:(f:Fixing,n?:number)=>void;selected:number;pick:(n:number)=>void}){
  const {entry:{p},source:{draft},baseline,postDraft:fix}=input;
  const points=fix?.interior?.[p.code]??[];
  const index=Math.min(points.length-1,selected),point=points[index];
  if(!point||!fix)return null;
  const spec=cabinetSpec(draft),length=rails[p.code];
  const {result,error}=test,rule=result?.sheet.railRule??baseline?.railRule??railRule;
  // An unedited cabinet has no explicit structure until the first trial resolves.
  const core:Core=fix.structure??baseline?.structurePlan?.config??result?.sheet.structurePlan?.config??coreDefault;
  const controls=core.controls??baseline?.structurePlan?.controls?.config??defaultSettings(spec);
  const lamp=controls.light,paired=lamp.enabled&&lamp.mount==="rail";
  const parts=result?.sheet.fixingPlan?.interior?.parts.filter(k=>k.code===p.code)??[];
  const linked=parts.filter(k=>k.linked).length;
  const problems=error?[error]:result?.problems??[];
  const vertical=side(point.face),middle=(vertical?spec.height:spec.width)/2;
  const center=(baseline?.fixingPlan?.interior?.zones[point.face]);
  const origin=center?(center.low+center.high)/2:middle;
  const change=(next:Offset)=>update(changeRail(fix,p.code,index,next));
  function pair(){
    if(!fix||!point)return;
    if(point.pair){change({...point,pair:0});return;}
    const id=Array.from({length:12},(_,i)=>i+1).find(k=>!points.some(v=>v.pair===k))!;
    const opposite=mirror(point.face);
    const other=points.findIndex(v=>v.face===opposite&&!v.pair&&v.across===point.across);
    const next=points.map((v,i)=>i===index||i===other?{...v,pair:id}:v);
    if(other===-1)next.push({...point,face:opposite,pair:id});
    update({...fix,interior:{...fix.interior,[p.code]:next}},next.length);
  }
  function light(enabled:boolean){
    if(!fix)return;
    const {approved:_,...cfg}=controls;
    update({...fix,structure:{...core,controls:{...cfg,light:{...lamp,enabled,mount:"rail"}}}});
  }
  return <div className="cpr-panel cp-rail">
    <header><div><h3>深度扩展轨 · L{length}</h3><div className="cp-code">{p.code} · R{rule.revision}</div></div>
      <span className="cp-status" data-tone={problems.length?"red":test.ready?"green":"gray"}>
        {problems.length?"需调整":test.ready?"可选配":"核对中"}</span></header>
    <section>
      <div className="cpr-heading"><h4>安装位置</h4>
        {points.length>1?<select aria-label="选择扩展轨" value={index} onChange={e=>pick(+e.target.value)}>
          {points.map((v,i)=><option key={i} value={i}>第 {i+1} 根 · {faceNames[v.face]}</option>)}</select>:
          <span>手动 {points.length} 根</span>}</div>
      <div className="cp-rail-faces" role="group" aria-label="安装面">{(Object.keys(faceNames) as Face[]).map(f=>
        <button type="button" key={f} aria-pressed={point.face===f} onClick={()=>{
          if(f!==point.face)change({...point,face:f,across:side(f)===vertical?point.across:side(f)?rule.sideOffset:
            f==="top"?(points.some(v=>v.face==="top"&&v.across<0)?1:-1)*rule.lampHalfSpan:0});
        }}>{faceNames[f]}</button>)}</div>
      <label className="cp-rail-number">{vertical?"中心距柜底":"中心距柜左"}
        <input type="number" step="0.5" aria-label={vertical?"中心距柜底":"中心距柜左"}
          key={index+"-"+point.face+"-"+point.across} defaultValue={Number((origin+point.across).toFixed(2))}
          onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}}}
          onBlur={e=>{const n=e.currentTarget.valueAsNumber;
            if(Number.isFinite(n)&&Math.abs(n-origin-point.across)>.001)change({...point,across:Number((n-origin).toFixed(2))});
            else e.currentTarget.value=String(origin+point.across);}}/>mm</label>
      <div className="cpr-heading"><button type="button" className="cpr-source" onClick={()=>change(defaultPosition(p.code,index,spec))}><RotateCcw/>恢复本根位置</button>
        {vertical&&<button type="button" role="switch" aria-label="左右对称" aria-checked={!!point.pair}
          disabled={points.length>=12&&!point.pair} onClick={pair}>{point.pair?"解除对称":"左右对称"}</button>}</div>
    </section>
    <section>
      <div className="cpr-heading"><h4>顶部照明</h4>
        <button type="button" role="switch" aria-label="扩展轨支承照明" aria-checked={paired} onClick={()=>light(!paired)}>{paired?"已联动":"配照明灯"}</button></div>
      {paired&&<dl className="cpr-facts"><div><dt>灯具</dt><dd>{lamp.original?"原长参考":lamp.length+" mm · 示意"}</dd></div>
        <div><dt>顶轨支承</dt><dd>{test.ready?"复用 "+(2-linked)+" 根 · 补齐 "+linked+" 根":"核对中"}</dd></div>
        <div><dt>本柜扩展轨</dt><dd>{parts.length} 根</dd></div></dl>}
      {paired&&!points.some(v=>v.face==="top")&&<label className="cp-rail-number">双轨左右偏移
        <input type="number" aria-label="双轨左右偏移" key={lamp.offset} defaultValue={lamp.offset}
          onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}}}
          onBlur={e=>{const n=e.currentTarget.valueAsNumber;if(Number.isFinite(n)&&n!==lamp.offset)
            update({...fix,structure:{...core,controls:{...controls,approved:undefined,light:{...lamp,offset:n}}}});
            else e.currentTarget.value=String(lamp.offset);}}/>mm</label>}
      {paired&&<div className="cp-rail-switches">{controls.leaves.map((l,i)=>
        <label key={i}><input type="checkbox" checked={l.sensor} onChange={()=>update({...fix,structure:{...core,
          controls:{...controls,approved:undefined,leaves:controls.leaves.map((v,j)=>i===j?{...v,sensor:!v.sensor}:v)}}})}/>
          {controls.leaves.length===1?"门控开关":i?"左门开关":"右门开关"}</label>)}</div>}
    </section>
    {!!problems.length&&<div role="alert" className="cp-warn">{problems.map(s=><p key={s}>{s}</p>)}</div>}
    <section><div className="cpr-heading"><h4>装配规则</h4><span>前后固定</span></div>
      <dl className="cpr-facts"><div><dt>轨长 · D − {rule.deduct}</dt><dd>{length} mm</dd></div>
        <div><dt>距柜前 / 后</dt><dd>{rule.front} / {rule.rear} mm</dd></div>
        <div><dt>夹紧螺钉中心距柜前</dt><dd>{Number((rule.front+rule.clamp).toFixed(3))} mm</dd></div>
        {rule.bend&&<div><dt>后端折弯</dt><dd>R{rule.bend.radius}</dd></div>}
      </dl><div className="cp-code">{rule.pending.join("、")}待核</div>
    </section>
  </div>;
}
