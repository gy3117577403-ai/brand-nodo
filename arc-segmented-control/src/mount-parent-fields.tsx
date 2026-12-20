import {useState} from "react";
import {Box,Check,Crosshair,FlipVertical2,Pencil} from "lucide-react";
import Button from "./arc/button/button";
import {SearchField} from "./arc/search-field/search-field";
import {Select} from "./arc/select/select";
import {assetUrl} from "./price-library-api";
import {hardware} from "./assembly-layout";
import {partTitle} from "./part-review-data";
import type {Data,Subject} from "./mount-review";
import type {Located} from "./mount-rule-layout";
import {mm} from "./mount-rule-layout";
import type {PlacementEditor} from "./mount-placement";
import {modes,type HostOffer,type ParentChoice,type ParentSample,type FaceChoice} from "./mount-parents";

export type Context={data:Data;s:Subject;sampleParent?:ParentSample;setParent:(sample?:ParentSample)=>void;ready:boolean};

function ancestor(data:Data,scope:string,id:string){
  const p=data.index[id]?.[scope]?.active?.placement;
  return p?.kind==="panel"?p.host:undefined;
}
function aliases(data:Data,scope:string,source:HostOffer){
  const names=new Map<string,string>();
  for(const item of data.items){
    const target=ancestor(data,scope,item.id);
    if(target?.id===source.id&&target.digest===source.digest&&target.version===source.version)
      names.set(target.face,target.label);
  }
  return names;
}
export function chooseHost(p:Located,source:HostOffer,data:Data,scope:string,face?:FaceChoice):Located{
  const {id,version,digest,name,count}=source;
  const prior=p.host?.id===id&&p.host.digest===digest&&p.host.version===version?p.host:undefined;
  const names=aliases(data,scope,source);
  const selected=face??source.faces.find(f=>f.id===prior?.face)??source.faces.find(f=>names.has(f.id))??source.faces[0];
  if(prior?.face===selected.id)return {...p,host:{...prior,name,count,mode:count===1?"single":prior.mode,index:Math.min(count-1,prior.index)}};
  const host:ParentChoice={id,version,digest,name,count,face:selected.id,label:names.get(selected.id)??selected.name,
    mode:prior?.mode??"single",index:Math.min(count-1,prior?.index??0),reverse:false};
  return {...p,host,x:0,y:0,layout:{...p.layout,across:"center",vertical:"center"}};
}

export function ParentList({editor:e,close}:{editor:Pick<PlacementEditor,"context"|"trial"|"parent"|"startHost">;close:()=>void}){
  const [query,search]=useState("");
  const {s,data}=e.context,scope=s.scope;
  const present=new Set(e.trial?.plan.mounts.map(m=>m.material.id));
  const list=data.items.filter(item=>{
    if(!item.meshUrl||!item.version||item.measure!=="piece"||item.selectable===false||!data.index[item.id]?.[scope])return false;
    const seen=new Set([s.item.id]);
    let current:string|undefined=item.id;
    while(current){
      if(seen.has(current))return false;
      seen.add(current);
      current=ancestor(data,scope,current)?.id;
    }
    const active=data.index[item.id][scope].active,def=active?.baseRule??item.fitting;
    const rule=def?.rules[scope]??def?.rules[scope.split(":")[0]];
    return (["weld","base","interior"].includes(hardware(item)??"")||
      !!rule?.enabled&&!def?.placeholder&&(def?.template==="box"||def?.datum?.mode==="fixed"))&&
      [item.name,item.code,item.specification].join(" ").toLowerCase().includes(query.trim().toLowerCase());
  }).sort((a,b)=>Number(present.has(b.id))-Number(present.has(a.id)));
  return <>
    <div className="md-search"><SearchField label="搜索父部件" placeholder="搜索部件、编码" value={query}
      onValueChange={search} clearLabel="清空部件搜索"/></div>
    <div className="mh-list" role="group" aria-label="可选父部件">
      {list.map(item=>{
        const selected=item.id===e.parent?.id;
        return <button type="button" key={item.id} aria-current={selected||undefined}
          onClick={()=>{close();e.startHost({id:item.id,count:selected?e.parent!.count:data.index[item.id]?.[scope]?.active?.count??1});}}>
          {item.imageUrl?<img alt="" loading="lazy" src={assetUrl(item.imageUrl)}/>:<Box size={19}/>}
          <span><b>{partTitle(item)}</b><small>{item.code}{present.has(item.id)?" · 当前试装":""}</small></span>
          {selected&&<Check size={16}/>}
        </button>;
      })}
      {!list.length&&<div className="mg-empty">无匹配部件</div>}
    </div>
  </>;
}

export function ParentFields({editor:e,p,host:h,source}:{editor:PlacementEditor;p:Located;host:ParentChoice;source:HostOffer}){
  const [naming,name]=useState(false);
  const {data,s}=e.context;
  const names=aliases(data,s.scope,source);
  const edit=(patch:Partial<ParentChoice>)=>e.set({...p,host:{...h,...patch}});
  const singleCanopy=e.offer?.kind==="panel"&&!!(e.offer.canopy||e.offer.surface);
  const faces=source.faces.filter((f,i)=>i<24||f.id===h.face||names.has(f.id));
  const parent=e.trial?.plan.mounts.find(m=>m.material.id===h.id);
  const repeated=h.count>1||source.kind==="rail"||source.kind==="mesh"&&(!!parent?.material.fitting?.datum?.pitch||
    s.scope==="AE-202"&&(!parent?.pose||parent.pose.surface==="door"));
  return <>
    <div className="mh-face">
      {naming?<input aria-label="安装面名称" autoFocus maxLength={40} defaultValue={h.label}
        onFocus={ev=>ev.target.select()} onBlur={ev=>{const label=ev.target.value.trim();if(label)edit({label});name(false);}}
        onKeyDown={ev=>{if(ev.key==="Escape"){ev.preventDefault();ev.stopPropagation();name(false);}
          if(ev.key==="Enter"){ev.preventDefault();ev.currentTarget.blur();}}}/>:
      <Select label="部件安装面" hideLabel value={h.face} options={faces.map(f=>({value:f.id,
        label:(f.id===h.face?h.label:names.get(f.id)??f.name)+(f.width&&f.height?" · "+mm(f.width)+" × "+mm(f.height):"")}))}
        onValueChange={value=>e.facePick?.pick(value)}/>}
      <Button size="sm" variant="ghost" aria-label="命名安装面" title="命名安装面" onClick={()=>name(!naming)}><Pencil/></Button>
      <Button size="sm" variant="ghost" aria-label="反转安装方向" title="反转安装方向" aria-pressed={h.reverse}
        onClick={()=>edit({reverse:!h.reverse})}><FlipVertical2/></Button>
    </div>
    <div className="mh-tools">
      <Button size="sm" variant="secondary" aria-pressed={!!e.facePick?.point}
        onClick={()=>e.markPoint(!e.facePick?.point)}><Crosshair/>{e.facePick?.point?"请点选原点":"点选原点"}</Button>
      {h.point&&<Button size="sm" variant="ghost" onClick={()=>edit({point:undefined})}>回到面中心</Button>}
      {repeated&&<Select label="试装父件数" hideLabel value={String(h.count)}
        options={Array.from({length:source.kind==="mesh"&&!parent?.material.fitting?.datum?.pitch?2:12},(_,i)=>({value:String(i+1),label:"试装 "+(i+1)+" 件"}))}
        onValueChange={v=>e.startHost({id:h.id,count:Number(v)})}/>}
    </div>
    {h.count>1&&<div className="mh-mode">
      <Select label="实例规则" hideLabel value={h.mode} options={Object.entries(modes).filter(([v])=>!singleCanopy||v!=="each").map(([value,label])=>({value,label}))}
        onValueChange={mode=>edit({mode:mode as ParentChoice["mode"]})}/>
      {h.mode==="single"?<Select label="父部件实例" hideLabel value={String(h.index)}
        options={Array.from({length:h.count},(_,i)=>({value:String(i),label:"第 "+(i+1)+" 件"}))}
        onValueChange={v=>edit({index:Number(v)})}/>:<span>{h.mode==="each"?"需 "+h.count+" 件":"需 1 件"}</span>}
    </div>}
  </>;
}
