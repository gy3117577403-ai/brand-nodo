import {useState} from "react";
import {LocateFixed,RotateCcw,Plus,Trash2} from "lucide-react";
import {Value,Switch} from "./fitting-controls";
import type {Spec} from "./fitting-layout";
import type {Core,Structure} from "./structure-layout";
import type {CabinetHole} from "./engineering-api";
import {anchorNames,boardRect,growPlate,locate,margins,standard,standardWelds,stations,studStandard,type Mounting,type Station} from "./mount-layout";

type Props={spec:Spec;plan:Structure;edit:(c:Core)=>void};
export function MountControls({spec:s,plan,edit,holes}:{holes:CabinetHole[]}&Props){
  const c=plan.config,m=c.mounting??standard,b=boardRect(s,m),gap=margins(s,b);
  const set=(next:Partial<Mounting>)=>edit({...c,mounting:{...m,...next}});
  const left=m.anchor%3,row=Math.floor(m.anchor/3);
  const offset=(axis:"dx"|"dz",side:number,label:string)=><label>{label}
    <Value label={label} value={m[axis]} min={side===1?-10000:0} change={n=>set({[axis]:n})}/>mm</label>;
  const size=(key:"width"|"height",label:string)=><label>{label}
    <Value label={"安装板"+label} value={b[key]} min={40} change={n=>set({[key]:n})}/>
    <button type="button" className="mp-lock" aria-label={label+(m[key]?"恢复随柜":"固定尺寸")}
      aria-pressed={!!m[key]} onClick={()=>set({[key]:m[key]?0:b[key]})}>{m[key]?"固定":"随柜"}</button>
  </label>;
  const list=holes.filter(h=>h.face==="mount");
  function fit(){
    set(growPlate(s,m,list,s.model==="AE-101"&&s.hinge==="right",c.end));
  }
  return <div className="mp-controls">
    <div className="mp-title"><b>尺寸与位置</b>
      <button type="button" className="core-auto" title="恢复自动板宽、板高和居中定位，保留螺柱设置"
        onClick={()=>edit({...c,mounting:m.count||m.stations||m.weld||m.fixed||m.edition?{...standard,count:m.count,stations:m.stations,weld:m.weld,fixed:m.fixed,edition:m.edition}:undefined})}><RotateCcw/>恢复随柜</button>
    </div>
    <Switch label="板面定位" active={m.margins?"gap":"size"} items={[["size","尺寸与基点"],["gap","四边留量"]]}
      pick={v=>{if(v==="gap")set({margins:gap});else if(m.margins)set(locate(s,{...m,margins:undefined,width:b.width,height:b.height},b));}}/>
    {m.margins?<div>{["左","下","右","上"].map((t,i)=><label key={t}>距柜{t}
      <Value label={"距柜"+t} value={gap[i]} min={2} change={v=>{const next=margins(s,b);next[i]=v;set({margins:next});}}/>mm</label>)}</div>:<>
      {size("width","宽")}{size("height","高")}
      <div className="mp-frame">
        <div className="mp-anchors" role="group" aria-label="安装板九宫格基点">
          {anchorNames.map((label,i)=><button type="button" key={label} title={"以"+label+"为基点"} aria-label={label+"基点"}
            aria-pressed={m.anchor===i} onClick={()=>set(locate(s,{...m,anchor:i},b))}><i/></button>)}
        </div>
        <div><b>{anchorNames[m.anchor]}基点</b>
          <button type="button" className="core-auto" onClick={()=>set({anchor:4,dx:0,dz:0})}><LocateFixed/>一键居中</button>
        </div>
      </div>
      {offset("dx",left,["距柜左","水平偏移","距柜右"][left])}
      {offset("dz",row,["距柜顶","垂直偏移","距柜底"][row])}
      {(left===1||row===1)&&<small>{[left===1?"向右为正":"",row===1?"向上为正":""].filter(Boolean).join(" · ")}</small>}
    </>}
    {list.length>0&&<>
      <div className="mp-title"><b>本板 {list.length} 孔</b>
        <button type="button" className="core-auto" onClick={fit}>按孔位扩板</button></div>
      <Switch label="安装板孔位" active={m.fixed?"fixed":"move"} items={[["move","随板移动"],["fixed","相对柜体固定"]]}
        pick={v=>set({fixed:v==="fixed"})}/>
    </>}
  </div>;
}

export function StudControls({spec:s,plan,edit}:Props){
  const c=plan.config,m=c.mounting??standard,b=boardRect(s,m),rule=plan.studRule??studStandard,rows=stations(s,b,c,rule);
  const [selected,select]=useState(0);
  const i=Math.min(selected,rows.length-1),[u,d,top]=rows[i];
  const set=(next:Partial<Mounting>)=>edit({...c,mounting:{...m,...next}});
  function update(row:Station){set({stations:rows.map((v,k)=>k===i?row:v)});}
  const add=()=>{
    const upper=rows.filter(r=>r[2]).length<rows.length/2?1:0;
    const ordered=[0,...rows.filter(r=>r[2]===upper).map(r=>r[0]).sort((a,b)=>a-b),b.width];
    const pos=ordered.slice(1).map((x,i)=>[x-ordered[i],(x+ordered[i])/2]).sort((a,b)=>b[0]-a[0])[0][1];
    set({stations:[...rows,[pos,c.end-17.5,upper]]});select(rows.length);
  };
  return <div className="mp-controls">
    <Switch label="M8 固定方式" active={m.stations?"points":standardWelds(c,rule)?"cabinet":"plate"}
      items={[["plate","随板联动"],["cabinet","固定柜体"],["points","逐点调整"]]}
      pick={weld=>{
        select(0);
        if(weld==="points")set({weld,stations:rows.map(([u,d,k])=>[
          Math.max(18,Math.min(b.width-18,u)),Math.max(7.5,Math.min(b.height/2-8,d)),k])});
        else if(weld==="cabinet")edit({...c,edge:rule.edge,end:rule.end,mounting:{...m,weld,stations:undefined}});
        else set({weld:"plate",stations:undefined});
      }}/>
    {!m.stations&&<Switch label="安装板螺柱数量" active={String(m.count)}
      items={[["0","自动"],["4","4 根"],["6","6 根"]]}
      pick={v=>set({count:Number(v) as Mounting["count"],
        weld:m.weld??(standardWelds(c,rule)?"cabinet":"plate")})}/>}
    {m.stations?<><div className="mp-stations">{rows.map((r,k)=><button type="button" key={k} aria-pressed={i===k}
      onClick={()=>select(k)}>{r[2]?"上":"下"} {k+1}</button>)}</div>
      <Switch label="缺口方向" items={[["0","下沿"],["1","上沿"]]} active={String(top)} pick={v=>update([u,d,+v as 0|1])}/>
      <label>距板左<Value value={u} min={18} label="距板左" change={v=>update([v,d,top])}/>mm</label>
      <label>距板{top?"顶":"底"}<Value value={d} min={7.5} label="缺口距板边" change={v=>update([u,v,top])}/>mm</label>
      <div className="mp-title">
        <button type="button" disabled={rows.length>=12} onClick={add}><Plus/>新增焊点</button>
        <button type="button" disabled={rows.length<=1} onClick={()=>set({stations:rows.filter((_,k)=>k!==i)})}><Trash2/>移除本点</button>
      </div>
    </>:standardWelds(c,rule)?<>
      <label>距柜左右<b>{rule.edge}</b>mm</label>
      <label>距柜上下<b>{rule.end}</b>mm</label>
    </>:<>
      <label>距板左右<Value label="距板左右" min={18.5} max={4972.5} value={c.edge-27.5} change={v=>edit({...c,edge:v+27.5})}/>mm</label>
      <label>距板上下<Value label="距板上下" min={7.5} max={482.5} value={c.end-17.5} change={v=>edit({...c,end:v+17.5})}/>mm</label>
    </>}
  </div>;
}
