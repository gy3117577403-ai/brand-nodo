import {useState,type ReactNode} from "react";
import {Plus,Trash2,Search} from "lucide-react";
import Button from "./arc/button/button";
import {NumberField} from "./arc/number-field/number-field";
import {Select} from "./arc/select/select";
import {sources,modes,type Adapt,type Pairing,type Aperture,type Profile} from "./profile-geometry";
import type {Dims,Subject,Data} from "./mount-review";

export function NumberBox({title,value,set,min=0,max=10000,integer=false}:{title:string;value:number;set:(n:number)=>void;min?:number;max?:number;integer?:boolean}){
  return <NumberField label={title} value={value} min={min} max={max} size="sm" step={integer?1:.001}
    largeStep={integer?5:1} formatOptions={{minimumFractionDigits:0,maximumFractionDigits:integer?0:3,useGrouping:false}}
    onValueChange={n=>set(integer?Math.round(n):n)}/>;
}
function Choice<K extends string>({label,value,choices,update}:{label:string;value:K;choices:Record<K,string>;update:(n:K)=>void}){
  return <Select label={label} value={value} onValueChange={v=>update(v as K)} className="pr-select"
    popupClassName="arc-workbench-theme pr-options" options={Object.keys(choices).map(k=>({label:choices[k as K],value:k}))}/>;
}
function FieldGroup({title,remove,children}:{title:string;remove:()=>void;children:ReactNode}){
  return <section className="pr-card"><header><strong>{title}</strong>
    <Button aria-label={"移除"+title} variant="ghost" size="sm" onClick={remove}><Trash2/></Button></header>{children}</section>;
}
const axes=["X","Y","Z"],by={width:"柜宽",height:"柜高",depth:"柜深"};
const mm=(n:number)=>Number(n.toFixed(3));
export const measure=(d:Dims)=>[d.width,d.height,d.depth].join(" × ");
export function Samples({ds,update}:{ds:Dims[];update:(v:Dims[])=>void}){
  return <div className="pr-samples">{ds.map((d,i)=><div className="pr-sample" key={i}>
    {Object.entries(by).map(([name,label])=><NumberBox key={name} title={label} value={d[name as keyof Dims]} min={50} max={5000}
      set={n=>update(ds.map((current,k)=>i===k?{...current,[name]:n}:current))}/>)}
    <Button size="sm" variant="ghost" aria-label={"移除规格 "+(i+2)} disabled={ds.length<2}
      onClick={()=>update(ds.filter((_,k)=>k!==i))}><Trash2/></Button></div>)}</div>;
}
export function SizeFields({rules,spans,set}:{rules:Adapt[];spans:number[];set:(next:Adapt[])=>void}){
  const open=axes.map((a,i)=>[a,i] as const).filter(([,i])=>!rules.some(r=>r.axis===i));
  return <><div className="pr-hint">模型原尺寸　{spans.map(mm).join(" × ")} mm</div>
    {rules.map((r,i)=>{
      const patch=(delta:Partial<Adapt>)=>set(rules.map((it,k)=>i===k?{...it,...delta}:it));
      const fixed=r.source==="fixed",step=r.step;
      return <FieldGroup key={r.axis} title={axes[r.axis]+" 轴 · 原长 "+mm(spans[r.axis])} remove={()=>set(rules.filter(v=>v!==r))}>
        <div className="pr-grid">
          <Choice label="尺寸跟随" choices={sources} value={r.source} update={source=>patch({source,value:source==="fixed"?mm(spans[r.axis]):0,step:null})}/>
          <NumberBox title={fixed?"长度":"增减量"} value={r.value} min={fixed ? .001 : -5000} set={value=>patch({value})}/>
          <NumberBox title="每端保留" value={r.ends} set={ends=>patch({ends})}/>
          <Choice label="分段" choices={{no:"不分段",yes:"设分界值"}} value={step?"yes":"no"} update={v=>patch({step:v==="yes"?{by:"width",cut:600,value:r.value}:null})}/>
        </div>
        {step&&<div className="pr-grid"><Choice label="分段依据" choices={by} value={step.by} update={by=>patch({step:{...step,by}})}/>
          <NumberBox title="达到或超过" value={step.cut} min={51} max={5000} set={cut=>patch({step:{...step,cut}})}/>
          <NumberBox title={fixed?"改用长度":"改用增减量"} min={fixed ? .001 : -5000} value={step.value} set={value=>patch({step:{...step,value}})}/></div>}
      </FieldGroup>;
    })}
    {open.length>0&&<div className="pr-add">{open.map(([a,i])=><Button key={a} variant="secondary" size="sm"
      onClick={()=>set([...rules,{axis:i,source:"fixed",value:mm(spans[i]),ends:0,step:null}])}><Plus/>{a} 轴</Button>)}</div>}</>;
}
const shape={circle:"圆孔",rect:"矩形孔",polygon:"异形孔"};
export function HoleFields({holes,set}:{holes:Aperture[];set:(v:Aperture[])=>void}){
  return <><div className="pr-hint"><i/> 拟装轮廓 · 从配件投影定位</div>{holes.map((r,i)=>{
    const patch=(delta:Partial<Aperture>)=>set(holes.map((it,k)=>i===k?{...it,...delta}:it));
    const num=(key:"width"|"height"|"x"|"y"|"nx"|"ny"|"dx"|"dy",title:string,min=0,integer=false)=>
      <NumberBox title={title} min={min} max={integer?64:5000} integer={integer} value={r[key]} set={n=>patch({[key]:n})}/>;
    return <FieldGroup title={"孔组 "+(i+1)+" · "+r.nx*r.ny+" 孔"} key={i} remove={()=>set(holes.filter(v=>v!==r))}>
      <div className="pr-grid">
        <Choice label="孔型" value={r.type} choices={shape} update={type=>patch({type,points:type==="polygon"?[[-5,-5],[5,-5],[5,5],[-5,5]]:[]})}/>
        {r.type!=="polygon"&&num("width",r.type==="circle"?"直径":"孔宽",.01)}
        {r.type==="rect"&&num("height","孔高",.01)}
      </div>
      {r.type==="polygon"&&<div className="pr-points">{r.points.map((pt,j)=><div key={j} className="pr-point">
        {pt.map((v,k)=><NumberBox title={j+1+" · "+axes[k]} key={k} min={-5000} value={v} set={n=>{
          const points=r.points.slice();points[j]=k?[pt[0],n]:[n,pt[1]];patch({points});
        }}/>)}
        <Button aria-label={"移除点 "+(j+1)} variant="ghost" size="sm" disabled={r.points.length<=3} onClick={()=>patch({points:r.points.filter(p=>p!==pt)})}><Trash2/></Button></div>)}
        <Button variant="ghost" size="sm" disabled={r.points.length>=32} onClick={()=>{
          const a=r.points[0],b=r.points.at(-1)!;patch({points:[...r.points,[(a[0]+b[0])/2,(a[1]+b[1])/2]]});
        }}><Plus/>轮廓点</Button></div>}
      <div className="pr-grid">
        <Choice label="横向基准" choices={{left:"左边",center:"中心",right:"右边"}} value={r.across} update={across=>patch({across})}/>
        <Choice label="纵向基准" choices={{bottom:"底边",center:"中心",top:"顶边"}} value={r.vertical} update={vertical=>patch({vertical})}/>
        {num("x",r.across==="center"?"水平偏移":"距边",-5000)}{num("y",r.vertical==="center"?"竖直偏移":"距边",-5000)}
        {num("nx","列数",1,true)}{num("ny","行数",1,true)}
        {r.nx>1&&num("dx","列间距",.01)}{r.ny>1&&num("dy","行间距",.01)}
      </div></FieldGroup>;
  })}
  <Button size="sm" variant="secondary" disabled={holes.length>=12}
    onClick={()=>set([...holes,{type:"circle",x:0,y:0,width:6,height:6,across:"center",vertical:"center",nx:1,ny:1,dx:0,dy:0,points:[]}])}><Plus/>添加孔组</Button></>;
}
export function Links({s,data,profile,set}:{s:Subject;data:Data;profile:Profile;set:(links:Pairing[])=>void}){
  const [search,query]=useState("");
  const model=s.scope.split(":")[0],parent=data.info.cabinetIndex[model]?.parent;
  const options=data.items.filter(p=>p.id!==s.item.id&&p.selectable!==false&&!profile.links.some(x=>x.id===p.id)&&
    !!data.index[p.id]?.[s.scope]&&p.targets?.some(v=>v===model||v===parent||v==="*")&&
    [p.name,p.code,p.specification].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return <>{profile.links.map((r,i)=>{
    const part=data.items.find(a=>a.id===r.id);
    const patch=(delta:Partial<Pairing>)=>set(profile.links.map((it,k)=>i===k?{...it,...delta}:it));
    return <FieldGroup title={part?.name??r.id} key={r.id} remove={()=>set(profile.links.filter(v=>v!==r))}>
      <small>{part?.code}　{part?.specification}</small>
      <div className="pr-grid"><Choice label="配套关系" choices={modes} value={r.mode} update={mode=>patch({mode})}/>
        {r.mode!=="exclude"&&r.mode!=="optional"&&<NumberBox title={r.mode==="fastener"?"每孔用量":r.mode==="follow"?"每件用量":"每柜用量"} min={1} max={1000} integer value={r.qty} set={qty=>patch({qty})}/>}</div>
      {part&&part.version!==r.version&&<Button variant="secondary" size="sm" onClick={()=>patch({version:part.version})}>改用当前模型</Button>}</FieldGroup>;
  })}
  {profile.links.length<24&&<div className="pr-catalog"><label className="pr-search"><Search size={15}/><input type="search" placeholder="物料名称、编码或规格" aria-label="搜索配套件" value={search} onChange={e=>query(e.target.value)}/></label>
    <div className="pr-options-list">{options.map(p=><button key={p.id} type="button" onClick={()=>{query("");set([...profile.links,{id:p.id,mode:"optional",qty:1,version:p.version}]);}}>
      <span>{p.name}<small>{p.code}　{p.specification}</small></span><Plus size={15}/></button>)}
    {!options.length&&<small>未找到适用的配套件</small>}</div></div>}</>;
}
