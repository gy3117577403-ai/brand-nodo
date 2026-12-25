import {AlertTriangle, Check, RotateCcw} from "lucide-react";
import {faces,facing,faceNames} from "./window-attachment";
import {mm} from "./ae-linkage";
import {Value} from "./fitting-controls";
import type {Fixing} from "./fixing-layout";
import type {Mount} from "./fitting-layout";
import {defaultOutfit,orderSides,outfitNames,type OutfitPlan,type OutfitSettings} from "./outfit-layout";
import "./outfit.css";
import {BaseDepthFields} from "./base-depth";
import {withDepth} from "./base-windows";

export function moveCover(settings:Fixing,mounts:Mount[],selected:Mount,side:string):Fixing{
  if(settings.outfit?.windows)return settings;
  const setup=settings.outfit??defaultOutfit;
  const covers=mounts.filter(m=>m.hardware==="cover"&&m.outfit?.side).sort((a,b)=>a.index-b.index);
  const actual=covers.map(m=>m.outfit!.side!);
  const order=[...actual,...setup.sides.filter(s=>!actual.includes(s))];
  const current=selected.hardware==="cover"?covers.findIndex(c=>c.id===selected.id):0;
  if(current<0||!covers.length||actual.includes(side)||!order.includes(side))return settings;
  return {...settings,outfit:{...setup,approved:undefined,windowOrder:true,sides:orderSides(order,current,side)}};
}

export function OutfitDetails({selected,settings,plan,edit,review,busy,problems,pick,mounts,studio,cabinetDepth}:{
  cabinetDepth:number;
  selected:Mount;settings:Fixing;plan:OutfitPlan;edit?:(next:Fixing)=>void;
  review?:boolean;busy?:boolean;problems:string[];pick:(id:string)=>void;mounts:Mount[];studio?:boolean;
}){
  const panel=selected.outfit!;
  const p=panel.kind==="cover"?plan.parts.find(a=>a.kind==="base"):panel;
  if(!p||p.kind==="cover")return <p className="outfit-alert">请先选择底座</p>;
  const floor=p.kind==="base",key=p.kind;
  const setup=settings.outfit??defaultOutfit as OutfitSettings;
  const field=setup[key];
  const change=(patch:Partial<OutfitSettings>)=>edit?.({...settings,outfit:{...setup,approved:undefined,...patch}});
  const update=(patch:Partial<typeof field>)=>change({[key]:{...field,...patch}});
  const covers=mounts.filter(m=>m.hardware==="cover");
  const turn=mounts.find(m=>m.hardware==="base")?.editionPose?.[5]??0;
  const issue=problems[0]||p.warning;
  const holeCount=p.points.filter(a=>a.source!=="off").length;
  const pinned=!!p.roofRevision;
  return <div className="outfit-detail" aria-busy={busy}>
    {!studio&&<div className="outfit-title">
      <strong>{outfitNames[key]}{pinned&&" · R"+p.roofRevision}</strong><span>总高 {plan.totalHeight} mm</span></div>}
    {floor?<><div className="outfit-size"><span>宽 × 高 × 深</span><b>{p.width} × {p.height} × {p.depth}</b> mm</div>
      {edit&&panel.kind==="base"&&<BaseDepthFields cabinet={cabinetDepth} custom={setup.baseDepth} change={v=>edit(withDepth(settings,v))}/>}
      <div className="outfit-size"><span>前后孔距</span><b>{p.pitchY}</b> mm</div></>:
      <div className="outfit-size"><span>宽 × 深 × 高</span><b>{p.width} × {p.depth} × {p.height}</b> mm</div>}
    {pinned&&!p.invalid&&p.roofSeat&&<>
      <div className="outfit-size"><span>固定板孔距</span><b>{p.pitchX} × {p.pitchY}</b> mm</div>
      <div className="outfit-size"><span>总成下移</span><b>{p.roofSeat.drop}</b> mm</div>
      <div className="outfit-size"><span>固定板长度</span><b>{p.supportLength}</b> mm</div>
      <small>柜顶拟开 {p.points.length} × Ø{p.points[0]?.diameter} mm · 仅定位，未下发加工</small>
    </>}
    {floor&&plan.fixedHeight&&!p.windowRevision&&<small>底座高度沿用清单规格</small>}
    {floor&&edit&&!plan.fixedHeight&&<label className="outfit-number">底座高度
      <Value value={p.height} label="底座高度" min={85} max={2000} change={height=>change({height,...(p.left!=null?{heightOverride:true}:{})})}/>mm</label>}
    {!floor&&edit&&!pinned&&<label className="outfit-number">后伸量
      <Value label="防雨顶后伸量" min={0} max={key==="weld"?20:30.1}
        value={key==="weld"?setup.weldRear:setup.slopeRear} change={v=>change(key==="weld"?{weldRear:v}:{slopeRear:v})}/>mm</label>}
    {floor&&!studio&&p.windows&&<div className="outfit-title"><strong>侧面开口</strong><span>{p.windows.length} / 4 · 板面开孔</span></div>}
    {floor&&!studio&&!!covers.length&&<div>
      <div className="outfit-title"><strong>盖板位置</strong><span>共 {covers.length} 块</span></div>
      <div className="outfit-faces" role="group" aria-label="盖板安装面">
        {faces.map(side=>{
          const title=faceNames[facing(side,turn)];
          const existing=covers.find(c=>c.outfit?.side===side);
          return <button key={side} type="button" disabled={busy||!existing&&(!edit||!!p.windows)} aria-pressed={!!existing}
            data-active={existing===selected||undefined}
            onClick={()=>{if(existing)pick(existing.id);else edit?.(moveCover(settings,mounts,selected,side));}}>
            {existing&&<Check/>}{title}</button>;
        })}
      </div>
      {panel.seat&&p.windows&&<div className="outfit-size"><span>{p.windows.find(q=>q.side===panel.side)?.automatic?"联动":"手选"} · 开口</span>
        <b>{panel.seat.window.join(" × ")}</b> mm</div>}
      {panel.seat&&p.windows&&<div className="outfit-size"><span>距左 / 距底</span><b>{panel.seat.centre.join(" / ")}</b> mm</div>}
      {panel.seat&&p.windows&&<div className="outfit-size"><span>固定孔距</span><b>{panel.seat.pitch.join(" × ")}</b> mm</div>}
      {panel.seat&&<small>焊件 {panel.seat.member==="one"?1:2} · {panel.width} × {panel.height} × {panel.depth} mm</small>}
      {edit&&!p.windows&&covers.length<4&&<small>选中盖板，点空闲面换位</small>}
    </div>}
    {issue&&<div className="outfit-alert" role="status"><AlertTriangle/>{issue}</div>}
    {!p.invalid&&!pinned&&<details className="outfit-advanced">
      <summary>安装孔设置 <span>{field.drill?holeCount+" × Ø"+field.diameter:"不开新孔"}</span></summary>
      <fieldset disabled={!edit||busy}>
        <label>新增安装孔<input type="checkbox" checked={field.drill} onChange={e=>update({drill:e.target.checked})}/></label>
        {p.structure?.schema===2?<div>固定板孔距　{p.pitchX} × {p.pitchY} mm
          {!!(field.across||field.along)&&<button type="button" onClick={()=>update({across:0,along:0})}>恢复槽心定位</button>}
        </div>:<><label className="outfit-number">横向孔距<Value label="横向孔距" min={10} max={p.width}
          value={p.pitchX} change={v=>update({across:mm(field.across+v-p.pitchX)})}/>mm</label>
        {floor&&setup.baseDepth?<small>前后孔距随底座进深联动，两端各留 35 mm</small>:
          <label className="outfit-number">前后孔距<Value label="前后孔距" min={10} max={p.depth}
          value={p.pitchY} change={v=>update({along:mm(field.along+v-p.pitchY)})}/>mm</label>}</>}
        <label className="outfit-number">柜板孔径<Value label="柜板孔径" min={floor?8:6} max={floor?12:9}
          value={field.diameter} change={diameter=>update({diameter})}/>mm</label>
        {edit&&<button type="button" onClick={()=>update(defaultOutfit[key])}><RotateCcw/>恢复图纸孔距</button>}
      </fieldset>
    </details>}
    {!pinned&&review&&edit&&(plan.pending||plan.approved)&&<button type="button" className="outfit-approve"
      disabled={!!problems.length||busy} aria-pressed={plan.approved} onClick={()=>{
        if(plan.approved){change({});return;}
        const summary=plan.parts.filter(b=>b.points.some(v=>v.source==="preview")).map(b=>
          outfitNames[b.kind]+"  "+b.pitchX+" × "+b.pitchY+" mm · Ø"+b.points[0].diameter);
        if(window.confirm("确认本版安装孔？尺寸或孔位改变后需要重新核对。\n"+summary.join("\n")))
          change({approved:plan.token});
      }}><Check/>{plan.approved?"已核孔 · 撤销确认":"核对本版安装孔"}</button>}
    {!review&&plan.pending&&<small>孔位预览 · 技术岗核对后开孔</small>}
  </div>;
}
