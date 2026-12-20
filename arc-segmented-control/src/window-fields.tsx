import {Check,ChevronRight,Layers2,Plus,RectangleHorizontal,X} from "lucide-react";
import Segments from "./arc/segmented-control/segmented-control";
import {Input} from "./arc/input/input";
import {Line,Value} from "./base-rule-fields";
import {mm,type BaseCheck,type Mode} from "./base-rule-data";
import type {OutfitPart} from "./outfit-layout";
import {memberNames,type Member} from "./welded-assemblies";
import {faces,seatName,memberAt,facing,faceNames,type Face,type CoverRule} from "./window-attachment";
import type {Readings} from "./window-stage";
import "./window-attachment.css";

export type Form=Extract<CoverRule,{mode:"fixed"}>|{mode:"window";x:string;y:string;thickness:number};
export function toForm(r:CoverRule):Form{
  return r.mode==="fixed"?r:{...r,x:String(r.x),y:String(r.y)};
}
export function resolveForm(f:Form):CoverRule|undefined{
  if(f.mode==="fixed")return f;
  const x=Number(f.x),y=Number(f.y);
  if([f.x,f.y].some(v=>!/^\d*\.?\d+$/.test(v)||Number(v)<=0||Number(v)>5000))return;
  return {...f,x,y};
}
const pair=(...dims:number[])=>dims.map(n=>+n.toFixed(3)).join(" × ")+" mm";
const ordered=(turn:number)=>faces.map(k=>facing(k,-turn));
type Selector={turn:number;seats:Face[];choose:(k:Face)=>void;active?:Face;remove:(k:Face)=>void};
export function WindowSelector({turn,seats,choose,active,remove}:Selector){
  return <div className="wc-faces" aria-label="盖板试装位置" role="group">
    {ordered(turn).map(k=>{
      const on=seats.includes(k),name=seatName(k,turn);
      return <button type="button" key={k} aria-label={(on?"查看":"安装")+name+"盖板"} aria-pressed={on}
        aria-current={active===k||undefined} onClick={()=>choose(k)}>
        {on?<Check size={14}/>:<Plus size={14}/>}{faceNames[facing(k,turn)]}窗
      </button>;
    })}
    {active?<button type="button" className="wc-del" aria-label={"移除"+seatName(active,turn)+"盖板"}
      title={"移除"+seatName(active,turn)+"盖板"} onClick={()=>remove(active)}><X size={15}/></button>:<span className="wc-del" aria-hidden="true"/>}
  </div>;
}

type Props=Selector&{tab:Mode;base?:OutfitPart;panels:OutfitPart[];rule:Form;update:(v:Form)=>void;
  saved:CoverRule;check?:BaseCheck;read:Readings;open:(k:Member)=>void;locate:()=>void};
export function WindowFields({tab,base,panels,rule,active,turn,update,saved,check,read,open,choose,seats,locate}:Props){
  const panel=panels.find(p=>p.side===active),s=panel?.seat,fit=active&&read[active];
  const source=!!(s&&check?.memberSources[s.member]&&check.covers?.source&&check.original);
  const size=panel?pair(panel.width,panel.height,panel.depth):"—";
  if(tab==="place")return <>
    <section className="br-section wc-tree">
      <h4>底座总成 <span>{seats.length?"盖板 × "+seats.length:null}</span></h4>
      {base&&(["one","two"] as const).map(k=><div className="wc-branch" key={k}>
        <button type="button" className="wc-parent" onClick={()=>open(k)} title="编辑焊件尺寸">
          <Layers2 size={15}/><strong>{memberNames[k]}</strong><ChevronRight size={14}/></button>
        {ordered(turn).filter(side=>seats.includes(side)&&memberAt(base,side)===k).map(side=>{
          const p=panels.find(o=>o.side===side);
          return <button type="button" className="wc-child" aria-current={active===side} key={side}
            onClick={()=>choose(side)} data-bad={!!p?.issue||undefined}>
            <RectangleHorizontal size={16}/><strong>盖板 · {seatName(side,turn)}</strong>
            <span>{p?pair(p.width,p.height):"…"}</span>
          </button>;
        })}
      </div>)}
    </section>
    {s&&<section className="br-section">
      <h4>安装基准 <button className="br-link" onClick={locate}>底座定位<ChevronRight/></button></h4>
      <Line name="定位方式"><strong>窗口居中 · 外侧贴合</strong></Line>
      <Line name="距侧边 / 底边"><strong>{pair(...s.centre)}</strong></Line>
      <Line name="窗口尺寸"><button className="br-link" onClick={()=>open(s.member)}>{pair(...s.window)}<ChevronRight/></button></Line>
    </section>}
  </>;
  if(tab==="size")return <>
    <section className="br-section">
      <h4>盖板尺寸 <span>同型号共用</span></h4>
      <Segments label="盖板尺寸适配" fullWidth value={rule.mode} options={[{value:"fixed",label:"固定尺寸"},{value:"window",label:"随窗口变化"}]}
        onValueChange={mode=>{
          if(mode!==rule.mode)update(mode===saved.mode?toForm(saved):mode==="fixed"?
            {mode:"fixed",width:180,height:80,thickness:rule.thickness}:{mode:"window",x:"",y:"",thickness:rule.thickness});
        }}/>
      {rule.mode==="fixed"?<>
        <Line name="盖板宽度"><Value label="盖板宽度" min={.1} n={rule.width} set={width=>update({...rule,width})}/></Line>
        <Line name="盖板高度"><Value label="盖板高度" min={.1} n={rule.height} set={height=>update({...rule,height})}/></Line>
      </>:<div className="wc-margins">{(["x","y"] as const).map(k=>
        <Input key={k} label={k==="x"?"左右搭边 (mm)":"上下搭边 (mm)"} inputMode="decimal" autoComplete="off"
          placeholder="输入尺寸" value={rule[k]} onChange={e=>update({...rule,[k]:e.target.value})}/>)}</div>}
      <Line name="盖板厚度"><Value label="盖板厚度" n={rule.thickness} min={.1} set={thickness=>update({...rule,thickness})}/></Line>
      <Line name="固定孔距"><strong>160 × 60 mm</strong></Line>
    </section>
    {s&&<section className="br-section">
      <h4>{seatName(s.side,turn)}试装</h4>
      <Line name="窗口尺寸"><button className="br-link" onClick={()=>open(s.member)}>{pair(...s.window)}<ChevronRight/></button></Line>
      <Line name="盖板外形"><strong>{resolveForm(rule)?size:"—"}</strong></Line>
      <Line name="左右 / 上下搭边"><strong>{resolveForm(rule)?pair(...s.margins):"—"}</strong></Line>
    </section>}
  </>;
  if(!s||!panel||!active)return <section className="br-section"><h4>选择窗口试装</h4></section>;
  return <>
    <section className="br-section">
      <h4>{memberNames[s.member]} · {seatName(s.side,turn)} <span data-warn={!!panel.issue||undefined}>
        {panel.issue?"配合异常":!source||!fit?"待确认":fit.ok?"规则一致":"位置偏差"}</span></h4>
      <Line name="盖板外形"><strong>{size}</strong></Line>
      <Line name="窗口尺寸"><strong>{pair(...s.window)}</strong></Line>
      <Line name="左右 / 上下搭边"><strong>{pair(...s.margins)}</strong></Line>
      <Line name="左右 / 上下余量"><strong>{pair(...s.edges)}</strong></Line>
    </section>
    <section className="br-section">
      <h4>四孔对照 <span>试装模型</span></h4>
      <Line name="盖板 / 焊件孔径"><strong>Ø6 / Ø4.2 mm</strong></Line>
      <Line name="横向 / 纵向孔距"><strong>{pair(...s.pitch)}</strong></Line>
      <Line name="最大孔心偏差"><strong>{fit?mm(fit.max):"—"}</strong></Line>
      <Line name="原件资料"><strong>{!check?"—":source?"版本匹配":"待确认"}</strong></Line>
    </section>
  </>;
}
