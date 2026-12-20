import {useLayoutEffect,useMemo,useRef,useState} from "react";
import {Box,Check,Layers,SearchX} from "lucide-react";
import {SearchField} from "./arc/search-field/search-field";
import {ModelViewer} from "./price-model-viewer";
import {partTitle} from "./part-review-data";
import {cabinetShortName} from "./material-zone";
import {sides} from "./outfit-layout";
import {templates} from "./datum-layout";
import {inventoryKey,metadata,isLeaf,surfaceName,type ModelSource} from "./mount-registry";
import {boardEntries,modelCode,tidy,unique} from "./mount-directory-data";
import {labels,type Data,type Subject} from "./mount-review";
import type {PriceRecord} from "./price-library-api";
import "./mount-registry.css";

const groups={board:"板件模型",assembly:"总成模型",part:"其他部件"};
type Row={item:PriceRecord;source:ModelSource};
type Props={data:Data;list:Subject[]};

// Joining by actual material id AND model revision prevents a refreshed model
// from borrowing the support bindings of an older mesh with a similar name.
export function lookup(data:Data,item:PriceRecord):Row|undefined{
  const source=data.directory.registry?.models[item.id];
  if(source&&(source.version??null)===(item.version??null)&&(source.modelCode??"")===(item.modelCode??""))
    return {item,source};
}

function relation({item,source}:Row,{data,list}:Props){
  const registry=data.directory.registry!;
  const cases=list.filter(s=>s.item.id===item.id&&s.scope!=="reference");
  const names=source.cabinets.map(k=>data.info.cabinetIndex[k]).filter(Boolean).map(cabinetShortName);
  const parent=source.parent;
  const hosts=parent?source.cabinets.flatMap(k=>registry.cabinets[k]?.hosts[parent]??[]):[];
  const hostNames=unique(data.items.filter(r=>hosts.includes(r.id)).map(partTitle));
  const fields:[string,string][]=[];
  const add=(k:string,value:string)=>{if(value)fields.push([k,value]);};
  add("规格",item.specification==="标准规格"?"":item.specification);
  const positions=cases.flatMap(s=>{
    if(!s.ready||!s.place||s.place==="—"||s.place==="待定义")return [];
    if(parent&&(!hostNames.length||!s.entry.active?.placement))return [];
    const leaves=boardEntries(data.directory,s).filter(row=>isLeaf(row.id));
    const value=leaves.length===1?s.place.replace(/^门板/,leaves[0].name):s.place;
    return [{s,value}];
  });
  const perScope=positions.length>0&&(unique(positions.map(p=>p.value)).length>1||positions.length!==cases.length);
  if(!perScope||positions.length!==cases.length)add("适用柜型",unique(names).join("、")||"未绑定");
  if(parent)add("所属部件",hostNames.join("、")||"未绑定");
  if(source.host&&source.support&&names.length)
    add("安装基准",surfaceName(source.support)+(source.side==="inside"?"内侧":"外侧"));
  else if(source.host==="inner"&&names.length)add("安装面","外侧、内侧");
  else if(perScope){
    for(const code of unique(positions.map(p=>modelCode(p.s)))){
      const group=positions.filter(p=>modelCode(p.s)===code);
      const cabinet=data.info.cabinetIndex[code];
      if(group.length===cases.filter(s=>modelCode(s)===code).length&&unique(group.map(p=>p.value)).length===1)
        add(cabinet?cabinetShortName(cabinet):code,group[0].value);
      else for(const p of group)add(labels[p.s.scope]??p.s.scope,p.value);
    }
  }else if(positions.length)add("安装位置",positions[0].value);
  if(source.mesh&&source.mode){
    if(source.mode==="box")add("试装基准","模型包围盒面中心");
    else if(Object.hasOwn(templates,source.mode))add("安装方式",templates[source.mode as keyof typeof templates]);
  }
  if(source.windows&&names.length)add("安装窗口",source.windows.map(k=>sides[k]+"窗").join("、"));
  if(source.seat==="window"&&!positions.length){
    const windows=unique(hosts.flatMap(id=>registry.models[id]?.windows??[]));
    add("可选窗口",windows.map(k=>sides[k]+"窗").join("、"));
  }
  return fields;
}

export function SourceView({data,list,row}:{row:Row}&Props){
  const {item,source}=row;
  const details=relation(row,{data,list});
  return <section className="mb-source" aria-label="模型与安装基准">
    <header aria-live="polite"><strong>{partTitle(item)}</strong>
      {item.version!=null&&<span>模型 V{item.version}</span>}</header>
    <div className="mb-mesh">
      <ModelViewer key={inventoryKey(item)} item={item} poster={item.imageUrl??undefined}/>
    </div>
    <dl>
      <div><dt>物料编码</dt><dd>{item.code}</dd></div>
      {source.family&&source.family!==partTitle(item)&&<div><dt>类型</dt><dd>{source.family}</dd></div>}
      {details.map(([k,v],i)=><div key={k+i}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  </section>;
}

export function Models({data,list,related}:Props&{related?:string}){
  const [query,search]=useState(""),[key,select]=useState("");
  const scroll=useRef<HTMLDivElement>(null);
  const rows=useMemo(()=>{
    const familyMap:Record<string,string[]>=metadata.relatedFamilies;
    const id=related?.split(":")[0]??"";
    const preferred=Object.hasOwn(familyMap,id)?familyMap[id]:[];
    const rank=({source}:Row)=>related&&source.host===related?0:preferred.includes(source.family??"")?1:2;
    const entries=data.items.flatMap(item=>{
      const row=lookup(data,item);
      return row?[row]:[];
    });
    return entries.sort((a,b)=>rank(a)-rank(b)||(a.source.family??"").localeCompare(b.source.family??"","zh-CN"));
  },[data,related]);
  const groupsShown=Object.entries(groups).map(([role,name])=>({
    name,role,rows:rows.filter(({item,source})=>source.role===role&&
      tidy([item.name,item.code,item.modelCode,item.specification,source.family,name].join(" ")).includes(tidy(query)))
  })).filter(g=>g.rows.length);
  if(related)groupsShown.sort((a,b)=>Number(b.rows[0].source.host===related)-Number(a.rows[0].source.host===related));
  const active=groupsShown.flatMap(g=>g.rows).find(r=>r.item.id===key)??groupsShown[0]?.rows[0];
  useLayoutEffect(()=>{scroll.current?.scrollTo(0,0);},[query]);
  return <>
    <div className="mf-list">
      <div className="md-search"><SearchField label="搜索板型与部件" placeholder="名称、编码或规格"
        value={query} onValueChange={v=>{search(v);select("");}} clearLabel="清空模型搜索"/></div>
      <div className="mb-inventory" role="group" aria-label="板型与部件清单" ref={scroll}>
        {groupsShown.map(group=><section key={group.role}>
          <div className="mb-group">{group.role==="board"?<Layers size={14}/>:<Box size={14}/>}
            {group.name}<span>{group.rows.length}</span></div>
          {group.rows.map(({item})=>{
            const current=item===active?.item;
            return <button type="button" key={inventoryKey(item)} aria-pressed={current}
              onClick={()=>select(item.id)}>
              <span>{partTitle(item)}<small>{item.code}</small></span>
              {current&&<Check size={15}/>}
            </button>;
          })}
        </section>)}
      </div>
    </div>
    {active?<SourceView key={inventoryKey(active.item)} row={active} data={data} list={list}/>:
      <div role="status" className="mb-empty"><SearchX size={20}/>没有匹配的模型</div>}
  </>;
}
