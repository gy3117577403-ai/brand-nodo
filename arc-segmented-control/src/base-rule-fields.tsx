import profile from "./ae-linkage.json" with {type:"json"};
import type {ReactNode} from "react";
import {ArrowLeftRight,ArrowUpDown,ChevronRight,Focus,TriangleAlert} from "lucide-react";
import Button from "./arc/button/button";
import {Select} from "./arc/select/select";
import {NumberField} from "./arc/number-field/number-field";
import Segments from "./arc/segmented-control/segmented-control";
import type {Trial} from "./mount-trial";
import type {Dims} from "./mount-review";
import {axes,directions,mm,pose,sample,type BaseInput,type BaseRule,type Measure,type Metric,type View} from "./base-rule-data";

type Props={
  input:BaseInput;edit:(n:BaseInput)=>void;trial?:Trial;dims:Dims;aim:(v:View)=>void;
  inspect:()=>void;dimensions:()=>void;pin:number;pick:(n:number)=>void;toggleSize:()=>void;
};
function Choice({name,values,value,set}:{name:string;values:Record<string,string>;value:string;set:(v:string)=>void}){
  return <Select label={name} hideLabel value={value} options={Object.entries(values).map(([value,label])=>({value,label}))}
    onValueChange={set}/>;
}
export function Value({label,n,set,min=-5000,max=5000}:{label:string;n:number;min?:number;max?:number;set:(v:number)=>void}){
  return <div className="br-value mp-amount"><NumberField label={label} size="sm" value={n} min={min} max={max}
    step={.1} largeStep={1} scrub suffix=" mm" limitHint={false} locale="zh-CN"
    formatOptions={{maximumFractionDigits:3,useGrouping:false}} onValueChange={set}/></div>;
}
export function Line({name,children}:{name:ReactNode;children:ReactNode}){
  return <div className="br-line"><span>{name}</span>{children}</div>;
}
export function PositionFields({input,edit,aim,trial}:Props){
  const {baseRule:r}=input,v=pose(input);
  const change=(axis:number,n:number)=>{
    const next:[number,number,number,number,number,number]=[...v];next[axis]=n;
    edit({...input,moves:next.some(Boolean)?{0:next}:{}});
  };
  const part=trial?.pieces[0]?.outfit;
  return <>
    <section className="br-section">
      <h4>安装基准</h4>
      <Line name="左右对齐"><Choice name="左右对齐" values={{left:"靠左",center:"居中",right:"靠右"}} value={r.x}
        set={x=>edit({...input,baseRule:{...r,x:x as BaseRule["x"]}})}/></Line>
      <Line name="前后对齐"><Choice name="前后对齐" values={{front:"前沿齐平",center:"居中",back:"后沿齐平"}} value={r.y}
        set={y=>edit({...input,baseRule:{...r,y:y as BaseRule["y"]}})}/></Line>
    </section>
    <section className="br-section">
      <h4>位置调整</h4>
      <Line name="安装方向"><Choice name="安装方向" values={Object.fromEntries(directions.map((s,i)=>[String(i),s]))}
        value={String(v[5])} set={turn=>change(5,Number(turn))}/></Line>
      {(["左右偏移","前后偏移"] as const).map((label,i)=><div key={label} className="br-axis">
        <Line name={<span>{i?<ArrowUpDown/>:<ArrowLeftRight/>}{label}</span>}>
          <div onFocusCapture={()=>aim(i?"depth":"width")} onPointerDownCapture={()=>aim(i?"depth":"width")}>
            <Value label={label} n={v[i]} set={n=>change(i,n)}/>
          </div>
        </Line><div className="br-sign"><span>{i?"− 向前":"− 向左"}</span><span>{i?"+ 向后":"+ 向右"}</span></div>
      </div>)}
    </section>
    <section className="br-section br-summary">
      <h4>底板连接</h4>
      <button className="br-link" disabled={!part} type="button" onClick={()=>aim("holes")}><Focus/>
        {part?part.points.length+" 个安装孔 · "+part.pitchX+" × "+part.pitchY+" mm":"查看安装孔"}<ChevronRight/></button>
    </section>
  </>;
}

function MetricRow({field,input,edit,trial,dims}:Props&{field:Metric}){
  const r=input.baseRule,v=r[field],name=axes[field],p=trial?.pieces[0]?.outfit;
  const hole=field==="pitchX"||field==="pitchY",lateral=field==="width"||field==="pitchX",height=field==="height";
  const cabinet=lateral?dims.width:dims.depth;
  const span=hole?(lateral?p?.width:p?.depth):cabinet;
  const value=p?.[field];
  const title=height?"沿用清单或工程":lateral?"随柜宽":"随柜深";
  const values:Record<string,string>={inherit:height?title:title+" − "+({width:1,depth:20,pitchX:profile.baseMount.pitchXDeduction,pitchY:profile.baseMount.pitchYDeduction,height:0})[field]+" mm"};
  if(!height){
    values.inset=hole?"固定孔中心边距":"两侧各减";
    values.deduct=lateral?"柜宽减去":"柜深减去";
  }
  values.fixed="固定尺寸";
  const set=(q:Measure)=>edit({...input,baseRule:{...r,[field]:q}});
  const override=r.sample&&sample(dims)&&hole;
  return <div className="br-measure" data-metric={field} tabIndex={-1}>
    <Line name={name}>{override?<strong>原规格 · 取总装图</strong>:<Choice name={name+"规则"} values={values} value={v.mode}
      set={mode=>{
        if(mode==="inherit")return set({mode});
        const n=value??0;
        set({mode:mode as "inset"|"deduct"|"fixed",value:Number((mode==="fixed"?n:Math.max(0,mode==="inset"?((span??0)-n)/2:cabinet-n)).toFixed(3))});
      }}/>}</Line>
    <Line name={<b>{value!==undefined?mm(value):"—"}</b>}>
      {override||v.mode==="inherit"?null:
        <Value label={name+(v.mode==="inset"?"单边距":v.mode==="deduct"?"扣减量":"固定值")} n={v.value}
          min={v.mode==="fixed"?.01:0} max={height?Number.MAX_SAFE_INTEGER:5000} set={value=>set({...v,value})}/>}
    </Line>
  </div>;
}

export function DimensionFields(props:Props){
  const {input,edit,trial,dims,toggleSize}=props, r=input.baseRule;
  const check=trial?.sheet.baseCheck;
  const p=trial?.pieces[0]?.outfit;
  const available=p&&p.width===499&&p.depth===230&&p.height===100;
  return <>
    <section className="br-section"><h4>底座外形</h4>
      {(["width","depth","height"] as const).map(k=><MetricRow {...props} key={k} field={k}/>)}
    </section>
    <section className="br-section"><h4>安装孔距</h4>
      {(["pitchX","pitchY"] as const).map(k=><MetricRow {...props} key={k} field={k}/>)}
      {check?.drawing&&<div className="br-sample">
        <div><b>500 × 250 原规格</b><button type="button" className="br-link" onClick={toggleSize}>
          {sample(dims)?"返回试装尺寸":"查看原规格"}<ChevronRight/></button></div>
        {sample(dims)&&available?<Segments fullWidth label="原规格孔距" value={r.sample?"print":"rule"}
          options={[{value:"rule",label:"沿用通用规则"},{value:"print",label:"总装图 378 × 160"}]}
          onValueChange={v=>edit({...input,baseRule:{...r,sample:v==="print"}})}/>:
          <span>{r.sample?"仅 499 × 230 × 100 底座采用原图孔距":"原图孔距 378 × 160 mm"}</span>}
        {sample(dims)&&r.sample&&!available&&<Button variant="secondary" size="sm" onClick={()=>edit({...input,baseRule:{...r,sample:false}})}>取消原图孔距</Button>}
      </div>}
    </section>
  </>;
}

export function CheckFields({trial,pin,pick,dims,toggleSize,dimensions}:Props){
  const p=trial?.pieces[0]?.outfit,source=trial?.sheet.baseCheck,plate=trial?.sheet.reviewPlate;
  if(!p||!source)return <div className="br-section">当前尺寸无法核对</div>;
  const sampleSize=sample(dims),diff=source.differences,changed=diff&&Object.keys(diff).length>0;
  const mmText=(n?:number)=>n==null?"—":Number(n.toFixed(3));
  return <>
    <section className="br-section">
      {changed&&<div className="br-alert br-discrepancy"><TriangleAlert/>
        <span>{(Object.keys(diff!) as Metric[]).map(k=>axes[k]+(diff![k]!>0?"大":"小")+mm(Math.abs(diff![k]!))).join(" · ")}</span>
        <button type="button" className="br-link" onClick={dimensions}>调整尺寸<ChevronRight/></button>
      </div>}
      <h4>装配关系</h4>
      <Line name="底板外侧"><b>{p.baseDrop!=null?"底座下移 "+mm(p.baseDrop)+" · 试装":"规则贴合 · 0 mm"}</b></Line>
      {p.hardware?.seatGap!=null&&<Line name="卡舌与柜底"><b>{p.hardware.seatGap===0?"贴合 · 0 mm":
        (p.hardware.seatGap<0?"重叠 ":"间隙 ")+mm(Math.abs(p.hardware.seatGap))}</b></Line>}
      <Line name="方孔 / 底板孔"><b>{source.drawing?"□ "+source.drawing.square:"—"} / Ø {p.points[0]?.diameter??"—"} mm</b></Line>
      <Line name="折边与孔位"><b>{source.issues.length?"存在冲突":plate&&p.points.length===4?"未发现冲突":"缺少依据"}</b></Line>
      {source.issues.map(msg=><div className="br-alert" key={msg}><TriangleAlert/>{msg}</div>)}
      <div className="br-grid br-points">
        <div><span>拟开孔</span><span>距柜左</span><span>距柜前</span><span>mm</span></div>
        {p.points.map((pt,i)=><button key={i} type="button" aria-pressed={pin===i}
          data-bad={plate?.conflicts.includes(i)||undefined} aria-label={"查看 "+(i+1)+" 号孔"}
          onClick={()=>pick(pin===i?-1:i)}>
          <b>{i+1} 号</b><span>{mmText(pt.x)}</span><span>{mmText(pt.y)}</span><Focus/></button>)}
      </div>
    </section>
    <section className="br-section">
      <h4>原图对照 <button type="button" className="br-link" onClick={toggleSize}>
        {sampleSize?"返回试装尺寸":"切到 500 × 250"}<ChevronRight/></button></h4>
      <div className="br-grid">
        <div><span>mm</span><span>总装图</span><span>校正模型</span><span>试装</span></div>
        {(Object.keys(axes) as Metric[]).map(k=><div key={k} data-bad={!!diff?.[k]||undefined}>
          <span>{axes[k]}</span><span>{mmText(source.drawing?.[k])}</span>
          <span>{mmText(source.original?.[k])}</span><b>{mmText(p[k])}</b></div>)}
      </div>
      {!source.drawing?<div className="br-alert">缺少匹配版本的总装图</div>:!sampleSize?
        <small>原图、校正模型为 500 × 250。当前规格仅核对规则。</small>:
        !changed&&<small>外形和孔距符合总装图标注</small>}
    </section>
    <section className="br-section br-kit">
      <h4>配套件</h4>
      {trial?.sheet.reviewView?.kits?.map(k=><Line key={k.name} name={k.name}><b>{k.perUnit} {k.unit||"套"}</b></Line>)}
    </section>
  </>;
}
