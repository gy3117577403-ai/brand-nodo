import {parameter} from "./assembly-mass";
import {engineeringNote,technicalIssue} from "./engineering-bom-archive";
import { aeMountedPartName } from "./ae-kits";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, CircleAlert, FileText, LocateFixed, X } from "lucide-react";
import type { CabinetDrawingSheet } from "./engineering-api";
import "./engineering-delivery.css";

type Point={id:string;xyz:number[];mode:string;side:string};
export type DeliveryRow={key:string;no:string;kind:string;source:string;spec:string;material:string;code:string;name:string;
  points:Point[];per:number;total:number;unit:string;area:string;note:string;docs:string[];mark?:string;item?:string;charge?:boolean;depth?:number;
  part?:string; kitKey?:string; kitName?:string; kitUnit?:string; kitCount?:number; kitRole?:string};
type Row=DeliveryRow;
export function deliveryName(row:Row){
  return row.kitRole || aeMountedPartName(row);
}
type Issue={no:string;text:string;action:string};
export type Projection={key:string;nos:string[];hits:{no:string;x:number;y:number;u:number;v:number}[]};
export type Delivery={
  revision:string;bomRevision:number;cabinet:string;size:number[];qty:number;rows:Row[];issues:Issue[];
  previous?:number;changes:string[];pages:Projection[];model:{instances:number;shells:number};
};
export type DeliveryActions={
  data:Delivery;active:string;pick:(no:string)=>void;open:(key:string,no:string)=>void;
  sheets:CabinetDrawingSheet[];go:(mode:"cabinet"|"holes",id?:string,face?:string)=>void;
};
const list=(data:Delivery,n:string)=>data.rows.find(row=>row.no===n);
export function direct(row:Row,sheets:CabinetDrawingSheet[]){
  const docs=row.docs.map(k=>sheets.find(s=>s.key===k)).filter((s):s is CabinetDrawingSheet=>!!s);
  return docs.find(s=>["formed","component"].includes(s.category))??docs.find(s=>s.code!=="AZ-01")??docs[0];
}

export function MarkerLayer({page,actions,transform}:{page:Projection;actions:DeliveryActions;transform:string}){
  const {data,active,pick}=actions;
  return <svg className="ae-dwg-marks" viewBox="0 0 420 297" style={{transform}} aria-label="图纸序号">
    {page.hits.map(h=>{
      const row=list(data,h.no), name=row?deliveryName(row):"",on=active===h.no;
      return <g key={h.no}>
        {on&&<><line x1={h.x*4.2} y1={h.y*2.97} x2={h.u*4.2} y2={h.v*2.97} stroke="currentColor" strokeWidth=".7"/>
          <circle cx={h.u*4.2} cy={h.v*2.97} r="4" fill="currentColor" fillOpacity=".18" stroke="currentColor" strokeWidth=".65"/></>}
        <g role="button" aria-label={h.no+" "+name} aria-pressed={on} tabIndex={0}
          transform={`translate(${h.x*4.2} ${h.y*2.97})`}
          onPointerDown={e=>e.stopPropagation()} onClick={()=>pick(on?"":h.no)}
          onKeyDown={e=>{if(["Enter"," "].includes(e.key)){e.preventDefault();pick(on?"":h.no);}}}>
          <title>{name}</title><circle r="5.3"/><text y="1.65" textAnchor="middle">{h.no}</text>
        </g>
      </g>
    })}
  </svg>;
}

function Details({actions,row}:{actions:DeliveryActions;row:Row}){
  const {data,pick}=actions;
  const [collapsed,fold]=useState(false);
  const note=engineeringNote(row);
  const issues=data.issues.filter(i=>i.no===row.no && technicalIssue(i.text));
  return <div className="ae-part-props">
    <header><button type="button" onClick={()=>fold(!collapsed)} aria-expanded={!collapsed}>
      <ChevronDown size={15} style={{transform:collapsed?"rotate(-90deg)":""}}/> {row.no} · {deliveryName(row)}</button>
      <button type="button" aria-label="关闭零件属性" onClick={()=>pick("")}><X size={15}/></button></header>
    {!collapsed&&<div>
      <p>{[row.code,parameter(row.spec),!row.spec.includes(row.material)&&parameter(row.material)].filter(Boolean).join(" · ")}</p>
      {row.mark&&<p>加工识别码　{row.mark}</p>}
      {note&&<p>{note}</p>}
      {issues.map(i=><div key={i.text} className="ae-row-issue"><CircleAlert size={14}/>{i.text}</div>)}
      <DeliveryLinks row={row} actions={actions}/>
    </div>}
  </div>;
}

export function IndexRail({actions,page}:{actions:DeliveryActions;page:Projection}){
  const {active,pick,data,open,sheets}=actions;
  const selected=page.nos.includes(active)?list(data,active):undefined;
  const box=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=box.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if(el)el.scrollIntoView({block:"nearest",inline:"nearest"});
  },[active,page.key]);
  const rows=data.rows.filter(r=>page.nos.includes(r.no));
  return <aside className="ae-index" aria-label="装配明细">
    <header>装配明细 <small>{rows.length} 行</small></header>
    <div className="ae-index-list" ref={box}>
      {rows.map(r=><button key={r.no} type="button" aria-pressed={active===r.no}
        onClick={e=>{if(e.detail<2)pick(r.no)}} onDoubleClick={()=>{const doc=direct(r,sheets);if(doc)open(doc.key,r.no)}}>
        <span>{r.no}</span><span title={deliveryName(r)}>{deliveryName(r)}</span><small>{r.per} {r.unit}</small>
      </button>)}
    </div>
    {selected&&<Details row={selected} actions={actions} key={selected.no}/>}
  </aside>;
}

export function DeliveryLinks({row,actions,embedded,linked=true}:{row:Row;actions:DeliveryActions;embedded?:boolean;linked?:boolean}){
  const {data,sheets,open,go}=actions;
  const issues=data.issues.filter(i=>i.no===row.no);
  const [index,position]=useState(0),point=row.points[index];
  const target=point?.id.startsWith("aux/stop/") ? point.id.replace(/^aux\//,"control/")
    : row.item && point?.id.startsWith(row.item+"/") ? point.id : undefined;
  return <>
      {point&&<><div className="ae-steppoints">
        {row.points.length>1?<select value={index} aria-label="安装实例" onChange={e=>position(Number(e.target.value))}>
          {row.points.map((p,i)=><option key={p.id} value={i}>{i+1} / {row.points.length}　{p.side}</option>)}</select>:<span>{point.side}</span>}
        <small>{point.mode}</small></div>
        <div className="ae-coordinates" title="以整柜左前下角为原点，单位 mm">
          {point.xyz.map((n,i)=><div key={i}><span>{["距左 X","进深 Y","距底 Z"][i]}</span><b>{n}</b></div>)}
        </div></>}
      <div className="ae-docs">
        {!embedded&&target&&<button type="button" onClick={()=>go("cabinet",target)}><LocateFixed size={13}/>三维定位</button>}
        {linked&&issues.some(i=>i.action==="holes")&&<button type="button" onClick={()=>go("holes",point?.id,row.area==="门板"?(data.cabinet==="AE-202"&&point?.side.startsWith("右")?"door_right":"door"):undefined)}>板面开孔<ArrowUpRight size={13}/></button>}
        {row.docs.map(k=>sheets.find(s=>s.key===k)).map(doc=>doc&&<button key={doc.key} type="button"
          onClick={()=>open(doc.key,row.no)}><FileText size={13}/>{doc.name.replace('（图纸版）','')}</button>)}
      </div>
  </>;
}
