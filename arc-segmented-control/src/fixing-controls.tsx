import {Check, CircleAlert, Link2, RotateCw, Unlink2} from "lucide-react";
import {Value} from "./fitting-controls";
import type {Mount,Spec} from "./fitting-layout";
import {adjustPoint,cornerNames,defaultFixing,dragFixing,type Fixing,wallCodes} from "./fixing-layout";
import "./fixing.css";

export function dragMount(spec:Spec,f:Fixing,edit:(v:Fixing)=>void) {
  return (m:Mount,x:number,y:number,snap:boolean)=>{if(m.fix)edit(dragFixing(f,spec,m.fix,x,y,snap));};
}

export function FixControls({selected,mounts,settings,edit,pick,problem,trial}:{
  trial?:boolean;
  selected:Mount; mounts:Mount[]; settings:Fixing; edit?:(next:Fixing)=>void; pick:(id:string)=>void;problem?:string;
}) {
  const at=selected.fix!, {kind,index:i}=at;
  const wall=kind==="wall",group=settings[kind],p=group.points[i];
  const parts=mounts.filter(m=>m.fix?.kind===kind&&m.hardware!=="plate");
  const centered=!wall&&parts.length===1&&group.sync;
  const reinforced=mounts.some(m=>m.hardware==="plate"&&m.index===i);
  const shift=(patch:Partial<typeof p>)=>edit?.(adjustPoint(settings,kind,i,patch));
  const set=(patch:Partial<typeof group>)=>edit?.({...settings,[kind]:{...group,...patch}});
  const status=at.source==="manual"?"沿用手动孔 "+at.holeId:at.source==="native"?"沿用背板原孔":
    at.source==="new"?(wall?"背板开孔":trial?"顶板拟孔":"顶板开孔"):"不开新孔";
  const warning=selected.issue||problem;
  return <div className="fix-panel">
    <div className="fix-row"><strong>{wall?"背面安装点":reinforced?"吊环与加强板":"吊环安装点"}</strong>
      {edit&&<button type="button" className="fix-sync" aria-pressed={group.sync} title={group.sync?"关闭后可单独调整":"按当前安装点同步"}
        onClick={()=>edit(adjustPoint(settings,kind,i,{},!group.sync))}>
        {group.sync?<Link2/>:<Unlink2/>}{group.sync?"同步调整":"单独调整"}</button>}
    </div>
    <div className="fix-points" role="group" aria-label="选择安装点">
      {parts.map(m=><button key={m.id} type="button" aria-pressed={m.index===i}
        onClick={()=>pick(m.id)}>{wall?cornerNames[m.index]:m.fix?.corner??(centered?"居中":m.index?"右侧":"左侧")}</button>)}
    </div>
    {trial?<div className="fix-row">距侧边 {p.a} mm · {at.wallSeat?"离墙 "+at.wallSeat.gap:"距柜前 "+at.y} mm</div>:<fieldset disabled={!edit}>
      <div className="fix-fields">
        <label>{centered?"水平居中":"距侧边"}<span>{centered?"自动":<><Value label="距侧边" min={0} value={p.a} change={a=>shift({a})}/>mm</>}</span></label>
        <label>{wall?(i<2?"距上边":"距下边"):"前后偏移"}<span><Value label={wall?"距上下边":"前后偏移"}
          min={wall?0:-5000} max={wall?10000:5000} value={p.b} change={b=>shift({b})}/>mm</span></label>
      </div>
      <div className="fix-row"><button type="button" onClick={()=>shift({turn:(p.turn+1)%4})}>
        <RotateCw/>{wall?"转动挂耳":"转动吊环"} · {p.turn*90}°</button>
        {edit&&<button type="button" onClick={()=>set({...defaultFixing[kind],drill:group.drill})}>恢复示例</button>}</div>
      <details>
        <summary>开孔设置</summary>
        <label className="fix-row"><span>移动时自动开孔</span>
          <input type="checkbox" checked={group.drill} onChange={e=>set({drill:e.target.checked})}/></label>
        {group.drill&&<label className="fix-row">新孔直径
          <span className="fix-diameter">Ø<Value label="新孔直径" value={group.diameter}
            min={wall?8:12} max={wall?selected.material.code===wallCodes[1]?10.2:9:13.5} change={diameter=>set({diameter})}/>mm</span>
        </label>}
      </details>
    </fieldset>}
    <div className="fix-result" data-warning={!!warning||undefined} role="status">
      {warning?<><CircleAlert/>{warning}</>:<><Check/>{status}{at.source!=="off"?" · Ø"+at.diameter+" mm":""}</>}
    </div>
  </div>;
}
