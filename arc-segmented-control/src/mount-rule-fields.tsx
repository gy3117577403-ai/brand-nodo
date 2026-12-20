import type {RuleSection} from "./rule-workspace";
import {Select} from "./arc/select/select";
import Segments from "./arc/segmented-control/segmented-control";
import {NumberField} from "./arc/number-field/number-field";
import type {Datum} from "./datum-layout";
import type {Mount} from "./fitting-layout";
import {isFace,seatName} from "./window-attachment";
import {sides,type OutfitPart} from "./outfit-layout";
import {axisNames,margins,mm,rebase,seats,type Layout,type Located} from "./mount-rule-layout";
import type {WindowSeat} from "./mount-placement";

const options=(labels:Record<string,string>)=>Object.entries(labels).map(([value,label])=>({value,label}));
const turns=[0,1,2,3].map(i=>({value:String(i),label:i*90+"°"}));
const fitModes=options({strict:"越界停止",contain:"自动内移"});
const references=options({edge:"配件外缘",pin:"基准点"});

function Amount({label,n,change,min=0,ratio=false}:{
  label:string;n:number;change:(v:number)=>void;min?:number;ratio?:boolean;
}){
  return <div className="mp-amount">
    <NumberField label={label} size="sm" value={n} min={min} max={ratio?100:5000}
      step={.001} largeStep={1} limitHint={false} suffix={ratio?" %":" mm"}
      formatOptions={{minimumFractionDigits:0,maximumFractionDigits:3,useGrouping:false}}
      onValueChange={v=>change(mm(v))}/>
  </div>;
}

function Clearances({edges,values,size,adjusted,extend}:{
  edges:string[];values:number[];size:string;adjusted?:boolean;extend?:boolean;
}){
  return <div className="mp-readout">
    <div className="mp-line"><strong>{extend?"留边与外伸":adjusted?"已内移 · 实际留边":"实际留边"}</strong><span>{size} mm</span></div>
    <dl>{edges.map((name,i)=><div key={name} data-out={!extend&&values[i]<0||undefined}>
      <dt>{name}</dt><dd>{extend&&values[i]<0?"伸 "+mm(-values[i]):mm(values[i])}</dd>
    </div>)}</dl>
  </div>;
}

export function PanelFields({p,m,datum,set,section,envelope}:{section?:RuleSection;envelope?:boolean;p:Located;m:Mount;datum:Datum;set:(next:Located)=>void}){
  const {layout:l}=p,names=axisNames(p.host?"mount":p.board),pose=m.pose!;
  const edit=(diff:Partial<Layout>)=>set({...p,layout:{...l,...diff}});
  const change=(diff:Partial<Layout>)=>set(rebase(p,m,diff));
  return <>
    {(!section||section==="place")&&<>
    <div className="mp-row"><span>配件基准</span>
      <Select label="配件基准" hideLabel options={options(envelope?{...seats,model:"外形底面中心 −Z"}:seats).filter(o=>!m.site||o.value!=="model")} value={l.seat}
        onValueChange={seat=>edit({seat:seat as Layout["seat"],gap:seat==="model"?datum.offset:Math.max(0,l.gap)})}/>
    </div>
    <div className="mp-row"><span>法向偏移</span>
      <Amount label="法向偏移" n={l.gap} min={l.seat==="model"?-5000:0} change={gap=>edit({gap})}/>
    </div>
    <div className="mp-row"><span>旋转方向</span>
      <Segments label="旋转方向" fullWidth value={String(p.turn)} options={turns} onValueChange={v=>set({...p,turn:Number(v)})}/>
    </div>
    </>}
    {section!=="check"&&<>
    <div className="mp-row mp-divider"><strong>定位基准</strong>
      <Segments label="定位基准" fullWidth value={l.measure} options={references}
        onValueChange={measure=>change({measure:measure as Layout["measure"]})}/>
    </div>
    {(["x","y"] as const).map(k=>{
      const axis=k==="x"?"across":"vertical",mode=l[axis],ratio=mode==="ratio";
      const origin=names.edges[k==="x"?0:2];
      return <div key={k} className="mp-axis">
        <span>{names[k]}</span>
        <Select label={names[k]+"定位"} hideLabel
          options={options({...names[axis],center:p.host?.point?"原点偏移":"居中偏移",ratio:origin+"起比例"})} value={mode}
          onValueChange={v=>change({[axis]:v})}/>
        <Amount label={names[k]+(ratio?"比例":mode==="center"?"偏移":"边距")} min={mode==="center"?-5000:0}
          n={p[k]} ratio={ratio} change={n=>set({...p,[k]:n})}/>
      </div>;
    })}
    </>}
    {(!section||section==="size")&&<>
    <div className="mp-row mp-divider"><strong>尺寸适配</strong>
      <Segments label="尺寸适配" fullWidth options={m.site||m.material.fitting?.canopy?
        [{value:"extend",label:"允许外伸"},...fitModes]:fitModes} value={l.fit}
        onValueChange={fit=>edit({fit:fit as Layout["fit"],clearance:fit==="extend"?0:l.clearance})}/>
    </div>
    {l.fit!=="extend"&&<div className="mp-row"><span>最小留边</span>
      <Amount label="最小留边" n={l.clearance} change={clearance=>edit({clearance})}/>
    </div>}
    </>}
    {section!=="place"&&<Clearances extend={l.fit==="extend"} edges={names.edges} values={margins(m)} size={mm(pose.width)+" × "+mm(pose.height)} adjusted={pose.adjusted}/> }
  </>;
}

const hostSpan=(p:WindowSeat,host:OutfitPart)=>["front","back"].includes(p.side)?host.width:host.depth;
export function windowSpace(p:WindowSeat,host:OutfitPart,part:OutfitPart){
  const x=(hostSpan(p,host)-part.width)/2,y=(host.height-part.height)/2;
  return [x,x,y,y];
}
export function WindowFields({p,host,part,turn,windows,set,section}:{section?:RuleSection;turn?:number;
  p:WindowSeat;host:OutfitPart;part:OutfitPart;windows:string[];set:(next:WindowSeat)=>void;
}){
  return <>
    {(!section||section==="place")&&<>
    <Segments fullWidth label="底座安装窗口" value={p.side} onValueChange={side=>set({...p,side})}
      options={windows.map(value=>({value,label:isFace(value)?seatName(value,turn):sides[value]+"窗"}))}/>
    {part.seat&&<div className="mp-line"><span>底座焊件 {part.seat.member==="one"?1:2}</span>
      <strong>{[part.width,part.height,part.depth].join(" × ")} mm</strong></div>}
    <div className="mp-line mp-divider"><strong>安装基准</strong><span>窗口中心</span></div>
    <div className="mp-line"><span>安装方向</span><span>随底座朝外</span></div>
    </>}
    {(!section||section==="size")&&<div className="mp-row"><span>最小留边</span>
      <Amount label="最小留边" n={p.clearance??0} change={clearance=>set({...p,clearance})}/>
    </div>}
    {section!=="place"&&<Clearances edges={["左","右","下","上"]} values={windowSpace(p,host,part)} size={hostSpan(p,host)+" × "+host.height}/> }
  </>;
}
