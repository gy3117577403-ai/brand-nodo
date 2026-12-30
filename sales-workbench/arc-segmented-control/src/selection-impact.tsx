import { useEffect, useState } from "react";
import { Calculator, X } from "lucide-react";
import { calculateSalesQuote, previewMaterialCost, type SalesPriceLine, type SelectionLine, type Specs, type MaterialBreakdown } from "./selection-api";
import { pollCost } from "./quote-cost-reader";
import { measured } from "./selection-size-order";
import { materialsChanged } from "./material-management";

type Amount={value?:number;note?:string};
function show(value:Amount,prior?:Amount){
  if(value.value==null)return value.note||"待补价";
  const delta=prior?.value!=null?Math.round(value.value*100)-Math.round(prior.value*100):undefined;
  return "¥"+value.value.toFixed(2)+(delta===undefined?"":delta===0?" · 不变":" ("+(delta>0?"+":"−")+Math.abs(delta/100).toFixed(2)+")")+(value.note||"");
}

export function SelectionImpact({quote,line,f,scope,pending,previous,disabled}:{
  quote:string;line:SelectionLine;f:Specs;scope:SalesPriceLine[];pending:{key:string;revision:number}[];
  previous?:SalesPriceLine["fields"];disabled:string
}){
  const before=line.fields;
  const [opened,open]=useState("");
  const [report,update]=useState<{sale?:string;cost?:string}>({});
  const key=JSON.stringify([quote,line.key,line.revision,scope,pending,disabled]);
  const visible=opened===key&&!disabled;
  const changed=[measured(f)!==measured(before)&&"尺寸",f.frontDoor!==before.frontDoor&&"门型",
    f.material!==before.material&&"材质",Number(f.thickness)!==Number(before.thickness)&&"料厚",
    JSON.stringify(f.panelChoices??{})!==JSON.stringify(before.panelChoices??{})&&"板件"].filter(Boolean);
  useEffect(()=>{
    if(!visible)return;
    const control=new AbortController();
    const signal=control.signal;
    const invalidate=()=>open("");
    window.addEventListener(materialsChanged,invalidate);
    const sale=async(old:boolean):Promise<Amount>=>{
      const rows=old&&previous?scope.map(r=>r.key===line.key?{...r,fields:previous}:r):scope;
      const result=await calculateSalesQuote(quote,rows,pending.length?pending:undefined,true,signal);
      const audit=result.priceAudit?.[line.key];
      if(audit?.pending||audit?.priceDetails?.some(r=>r.source==="pending"))return {note:"含待补价"};
      return {value:result.lines.find(r=>r.id===line.key)?.unitPrice};
    };
    const cost=async(old:boolean):Promise<Amount>=>{
      const data=await pollCost<MaterialBreakdown>(quote,()=>previewMaterialCost(quote,line.key,line.revision,
        old?undefined:f,undefined,signal),signal,Date.now(),()=>{});
      if(data.plateSubtotal==null||!data.plates.length||data.plates.some(r=>r.amount==null))return {note:"板料待核价"};
      return {value:data.plateSubtotal,note:data.trial?" · 参考":""};
    };
    async function read(kind:"sale"|"cost",reader:(old:boolean)=>Promise<Amount>){
      const now=await reader(false).catch(()=>({note:"暂无法试算"}));
      if(signal.aborted)return;
      const prior=previous&&changed.length?await reader(true).catch(()=>undefined):undefined;
      if(!signal.aborted)update(result=>({...result,[kind]:show(now,prior)}));
    }
    void read("sale",sale);
    void read("cost",cost);
    return ()=>{control.abort();window.removeEventListener(materialsChanged,invalidate);};
  },[visible,key]);
  useEffect(()=>{open("");},[key]);
  return <div className="tune-impact">
    <button type="button" disabled={!!disabled} title={disabled||"仅试算，不更改本次报价"} aria-expanded={!!visible}
      onClick={()=>{update({});open(visible?"":key);}}>
      {visible?<X size={13}/>:<Calculator size={13}/>}{previous&&changed.length?"试算差额":"选型试算"}</button>
    {visible&&<div aria-live="polite">
      <div>销售单价<span>{report.sale||"试算中…"}</span></div>
      <div>单台板材成本<span>{report.cost||"核对用料…"}</span></div>
      <small>{previous&&!!changed.length?"对比已存选型 · "+changed.join("、"):"按当前选型试算"}。板材成本单列，未另加至售价。</small>
    </div>}
  </div>;
}