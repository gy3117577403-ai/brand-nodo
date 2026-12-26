import {parameter} from "./assembly-mass";
import { WorkbenchTable } from "./workbench-table";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, CircleAlert, Download, FileText, LocateFixed, Search, X } from "lucide-react";
import { Button } from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import type { CabinetDrawingSheet, CabinetDrawingLink } from "./engineering-api";
import {assetUrl} from "./price-library-api";
import "./engineering-delivery.css";

type Point={id:string;xyz:number[];mode:string;side:string};
type Row={key:string;no:string;kind:string;source:string;spec:string;material:string;code:string;name:string;
  points:Point[];per:number;total:number;unit:string;area:string;note:string;docs:string[];mark?:string;item?:string;charge?:boolean;depth?:number};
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
const tabs=[{value:"engineering",label:"工程"},{value:"production",label:"自制"},{value:"purchase",label:"采购"},{value:"cost",label:"核算"}];
const list=(data:Delivery,n:string)=>data.rows.find(row=>row.no===n);
function direct(row:Row,sheets:CabinetDrawingSheet[]){
  const docs=row.docs.map(k=>sheets.find(s=>s.key===k)).filter((s):s is CabinetDrawingSheet=>!!s);
  return docs.find(s=>["formed","component"].includes(s.category))??docs.find(s=>s.code!=="AZ-01")??docs[0];
}

export function MarkerLayer({page,actions,transform}:{page:Projection;actions:DeliveryActions;transform:string}){
  const {data,active,pick}=actions;
  return <svg className="ae-dwg-marks" viewBox="0 0 420 297" style={{transform}} aria-label="图纸序号">
    {page.hits.map(h=>{
      const name=list(data,h.no)?.name??"",on=active===h.no;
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
  const {data,sheets,pick,go,open}=actions;
  const [collapsed,fold]=useState(false);
  const issues=data.issues.filter(i=>i.no===row.no);
  const [index,position]=useState(0),point=row.points[index];
  const hasLink=row.item&&point&&point.id.startsWith(row.item+"/");
  return <div className="ae-part-props">
    <header><button type="button" onClick={()=>fold(!collapsed)} aria-expanded={!collapsed}>
      <ChevronDown size={15} style={{transform:collapsed?"rotate(-90deg)":""}}/> {row.no} · {row.name}</button>
      <button type="button" aria-label="关闭零件属性" onClick={()=>pick("")}><X size={15}/></button></header>
    {!collapsed&&<div>
      <p>{[row.code,parameter(row.spec),!row.spec.includes(row.material)&&parameter(row.material)].filter(Boolean).join(" · ")}</p>
      {point&&<><div className="ae-steppoints">
        {row.points.length>1?<select value={index} aria-label="安装实例" onChange={e=>position(Number(e.target.value))}>
          {row.points.map((p,i)=><option key={p.id} value={i}>{i+1} / {row.points.length}　{p.side}</option>)}</select>:<span>{point.side}</span>}
        <small>{point.mode}</small></div>
        <div className="ae-coordinates" title="以整柜左前下角为原点，单位 mm">
          {point.xyz.map((n,i)=><div key={i}><span>{["距左 X","进深 Y","距底 Z"][i]}</span><b>{n}</b></div>)}
        </div></>}
      {row.mark&&<p>加工识别码　{row.mark}</p>}
      {row.note&&<p>{row.note}</p>}
      {issues.map(i=><div key={i.text} className="ae-row-issue"><CircleAlert size={14}/>{i.text}</div>)}
      <div className="ae-docs">
        {hasLink&&<button type="button" onClick={()=>go("cabinet",point.id)}><LocateFixed size={13}/>三维定位</button>}
        {issues.some(i=>i.action==="holes")&&<button type="button" onClick={()=>go("holes",point?.id,row.area==="门板"?(data.cabinet==="AE-202"&&point?.side.startsWith("右")?"door_right":"door"):undefined)}>板面开孔<ArrowUpRight size={13}/></button>}
        {row.docs.map(k=>sheets.find(s=>s.key===k)).map(doc=>doc&&<button key={doc.key} type="button"
          onClick={()=>open(doc.key,row.no)}><FileText size={13}/>{doc.name.replace('（图纸版）','')}</button>)}
      </div>
    </div>}
  </div>;
}

export function IndexRail({actions,page}:{actions:DeliveryActions;page:Projection}){
  const {active,pick,data,open,sheets}=actions;
  const selected=list(data,active);
  const box=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=box.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if(el)el.scrollIntoView({block:"nearest",inline:"nearest"});
  },[active,page.key]);
  const rows=data.rows.filter(r=>page.nos.includes(r.no));
  return <aside className="ae-index" aria-label="装配明细">
    <header>装配明细 <small>{rows.length} 项</small></header>
    <div className="ae-index-list" ref={box}>
      {rows.map(r=><button key={r.no} type="button" aria-pressed={active===r.no}
        onClick={e=>{if(e.detail<2)pick(r.no)}} onDoubleClick={()=>{const doc=direct(r,sheets);if(doc)open(doc.key,r.no)}}>
        <span>{r.no}</span><span title={r.name}>{r.name}</span><small>×{r.per}</small>
      </button>)}
    </div>
    {selected&&<Details row={selected} actions={actions} key={selected.no}/>}
  </aside>;
}

export function MaterialTable({actions,downloads,initial}:{actions:DeliveryActions;downloads:CabinetDrawingLink[];initial:string}){
  const [tab,change]=useState(initial),[query,search]=useState(""),[edited,changes]=useState(false);
  const {data,active,pick,open,sheets}=actions;
  const visible=data.rows.filter(r=>{
    if(tab==="review"&&!data.issues.some(i=>i.no===r.no))return false;
    if(tab==="production"&&r.kind!=="自制"||tab==="purchase"&&!(r.kind==="采购"||r.kind==="配套"))return false;
    return [r.name,r.spec,r.material,r.mark,r.code,r.area,r.kind,r.source,r.no].join(" ").toLowerCase().includes(query.trim().toLowerCase());
  });
  const selected=visible.find(r=>r.no===active);
  const cost=tab==="cost",warn=tab==="review";
  const url=downloads.find(x=>x.url.endsWith("/"+tab+".xlsx"))?.url;
  const counts=data.issues.length;
  function switchTo(t:string){search("");change(t);pick("");}
  return <section className="ae-table-view" aria-label="本版物料">
    <header><div><strong>{data.cabinet}</strong><span>{data.size.join(" × ")} mm　·　{data.qty} 台　·　{data.bomRevision?'BOM V'+data.bomRevision:'随工程版'}</span></div>
      <div>{data.changes.length>0&&<button type="button" onClick={()=>changes(!edited)} aria-expanded={edited}>版本差异 {data.changes.length}<ChevronDown size={14}/></button>}
      <Button type="button" size="sm" variant="secondary" aria-pressed={warn} onClick={()=>switchTo(warn?"engineering":"review")}><CircleAlert size={14}/>待核 {counts}</Button></div>
    </header>
    {edited&&<div className="ae-rev-changes">{data.changes.map((s,i)=><span key={i}>{s}</span>)}</div>}
    <div className="ae-table-tools">
      <SegmentedControl options={tabs} value={tab} onValueChange={switchTo} label="清单分类"/>
      <label><Search size={15}/><input type="search" aria-label="搜索清单" placeholder="名称、编码或规格" value={query} onChange={e=>search(e.target.value)}/></label>
      {url&&<a download href={assetUrl(url)}><Download size={15}/>导出 Excel</a>}
    </div>
    {cost&&<p className="ae-bill-hint">仅交接本版用量。核算岗另核业务价，AE 暂不计算整柜金额。</p>}
    {warn&&data.issues.filter(i=>!i.no).map(i=><p className="ae-bill-hint" key={i.text}>{i.text}</p>)}
    <div className="ae-bill-content">
      <div className="ae-table-scroll"><WorkbenchTable><thead><tr><th>序号</th><th>名称 / 编码</th><th>规格 / 材料</th>
        <th>{cost?"核算方式":warn?"核对事项":"来源"}</th><th>单台</th><th>合计</th><th>图纸</th></tr></thead>
      <tbody>{visible.map(r=>{
        const doc=direct(r,sheets),check=data.issues.filter(i=>i.no===r.no);
        return <tr key={r.no} data-current={active===r.no} onClick={()=>pick(r.no)} onDoubleClick={()=>doc&&open(doc.key,r.no)}>
          <td>{r.no}</td><td><button type="button" aria-pressed={active===r.no}>{r.name}</button><small>{r.code||r.kind}</small></td>
          <td>{parameter(r.spec)}<small>{[!r.spec.includes(r.material)&&parameter(r.material),r.mark].filter(Boolean).join(" · ")}</small></td>
          <td>{cost?(r.charge===false?"不重复计价":r.item?"核对原单业务价":r.kind==="配套"||r.kind==="采购"?"待核价":"按工艺核对"):
            warn?check.map(i=>i.text).join(" · "):r.source}
            {!warn&&check.length>0&&<small className="ae-alert-label">待核 {check.length}</small>}</td>
          <td>{r.per}</td><td>{r.total} {r.unit}</td>
          <td>{doc?<button type="button" title={doc.name} aria-label={"查看"+r.name+"图纸"}
              onClick={e=>{e.stopPropagation();open(doc.key,r.no)}}><FileText size={16}/></button>:"—"}</td>
        </tr>})}</tbody></WorkbenchTable>
        {!visible.length&&<p className="ae-bill-hint">{query?"未找到匹配项":warn?"没有待核物料":"本版暂无此类物料"}</p>}
      </div>
      {selected&&<Details key={selected.no} actions={actions} row={selected}/>}
    </div>
  </section>;
}
