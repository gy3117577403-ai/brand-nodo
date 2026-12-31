import {useEffect, useRef, useState} from "react";
import {Check, Pencil, Undo2, X} from "lucide-react";
import {amount, materialRequest, PriceRequestError, saveFacePrices, type FacePrice, type PriceRecord} from "./price-library-api";
import {notifyMaterialsChanged} from "./material-events";
import {validSale} from "./material-cost";
import {errorText} from "./standard-config";
import {editable} from "./price-list-data";

export type Field = "cost" | "sale";
export type PriceCell = {
  p:PriceRecord; key:string; field:Field; label:string; value:number|string|null;
  face?:FacePrice; locked?:boolean; issue?:string;
};
export const canWrite=(cell:PriceCell)=>!cell.locked&&!cell.issue&&editable(cell.p);
type Receipt={text:string;undo?:()=>Promise<unknown>;error?:boolean};
export function useReceipt(){
  const [receipt,set]=useState<Receipt>();
  const [undoing,lock]=useState(false);
  const sending=useRef(false);
  useEffect(()=>{
    if(!receipt||undoing||receipt.error)return;
    const t=window.setTimeout(()=>set(undefined),receipt.undo?9000:2400);
    return ()=>window.clearTimeout(t);
  },[receipt,undoing]);
  async function revert(){
    if(!receipt?.undo||sending.current)return;
    sending.current=true;
    lock(true);
    try{
      await receipt.undo();
      notifyMaterialsChanged();
      set({text:"已撤销本次录价"});
    }catch(e){
      set({text:errorText(e),error:true});
      if(e instanceof PriceRequestError&&e.status===409)notifyMaterialsChanged();
    }finally{lock(false);sending.current=false;}
  }
  const notice=receipt&&<div className="mr-receipt" role="status" data-error={receipt.error||undefined}>
    <span>{receipt.text}</span>
    {receipt.undo&&<button type="button" disabled={undoing} onClick={revert}><Undo2 size={14}/>撤销</button>}
    <button type="button" aria-label="关闭反馈" disabled={undoing} onClick={()=>set(undefined)}><X size={14}/></button>
  </div>;
  return {notice,set,undoing};
}

// Use the same optimistic write from the catalogue and the comparison table.
// An existing dimension override has its own revision. Never also update the parent.
async function commit({p,field,face,label}:PriceCell,value:string):Promise<Receipt>{
  const text=label+" · "+(field==="cost"?"单价":"面价")+"已保存";
  if(field==="sale"&&face){
    const entry={id:p.id,revision:p.revision,unit:face.unit,material:face.material,dims:face.dims,
      rule:face.rule,ruleVersion:face.ruleVersion,faceRevision:face.revision,sale:value};
    await saveFacePrices([entry]);
    return {text,undo:()=>saveFacePrices([{...entry,faceRevision:face.revision+1,sale:face.sale}])};
  }
  const change=field==="cost"?{price:value}:{salesPrice:value};
  await materialRequest("rates",{rows:[{id:p.id,revision:p.revision,...change}]});
  return {text,undo:()=>materialRequest("rates",{rows:[{id:p.id,revision:p.revision+1,undo:p.revision+1}]})};
}

const decimal=new Intl.NumberFormat("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:4});
export function TableAmount({value,field}:{value:PriceCell["value"];field:Field}){
  if(value==null)return <span className="mr-value mr-amount" data-empty>{field==="sale"?"无":"—"}</span>;
  const text=decimal.format(Number(value));
  const places=text.split(".")[1]?.length??0;
  // Reserve the unused decimal positions without displaying false precision.
  return <span className="mr-value mr-amount" style={{paddingInlineEnd:(4-places)+"ch"}}>{text}</span>;
}

type Props={
  cell:PriceCell; editing:boolean; busy:boolean; compact?:boolean; table?:boolean;
  start:()=>void; close:(advance?:number)=>void; lock:(v:boolean)=>void; dirty?:(v:boolean)=>void;
  report:(receipt:Receipt)=>void; inspect?:(origin:HTMLButtonElement)=>void;
};

export function Rate(props:Props){
  const {cell,editing,busy,start,inspect,compact}=props;
  if(cell.p.priceHidden)return null;
  if(editing)return <EntryInput key={cell.key} {...props}/>;
  const {field,label,value,p,issue}=cell;
  const write=canWrite(cell);
  const caption=label+" "+(field==="cost"?"单价":"面价");
  const text=value==null?(field==="cost"?"—":"无"):amount(value);
  const display=props.table?<TableAmount value={value} field={field}/>:<span className="mr-value" data-empty={value==null||undefined}>
    {text}{!compact&&value!=null&&<small> / {p.unit}</small>}</span>;
  if(!write&&!inspect)return <span title={issue}>{display}</span>;
  return <button type="button" className="mr-price" disabled={busy}
    title={issue||((write?"编辑":"查看")+caption+(props.table?" · "+text+" / "+p.unit:""))} aria-label={caption+" "+text+" 元/"+p.unit}
    onClick={e=>{e.stopPropagation();if(write)start();else inspect?.(e.currentTarget);}}>
    {write&&<Pencil size={12}/>}{display}
  </button>;
}

function EntryInput({cell,busy,close,lock,dirty,report}:Props){
  const original=useRef(cell).current;
  const initial=original.value==null?"":String(original.value);
  const [value,set]=useState(initial);
  const [error,warn]=useState("");
  const input=useRef<HTMLInputElement>(null);
  const posting=useRef(false);
  const stale=original.p.revision!==cell.p.revision||original.p.id!==cell.p.id||
    original.face?.revision!==cell.face?.revision||cell.p.costRuleVersion!==original.p.costRuleVersion||!canWrite(cell);
  useEffect(()=>{
    const el=input.current;
    el?.focus({preventScroll:true});el?.select();
    el?.scrollIntoView({block:"nearest",inline:"nearest"});
  },[]);
  function cancel(){
    if(posting.current)return;
    dirty?.(false);close();
  }
  async function submit(advance=0){
    if(stale||busy||posting.current)return;
    const price=value.trim();
    if(price===initial||(!price&&!initial)||(initial&&validSale(price)&&Number(price)===Number(initial))){
      dirty?.(false);close(advance);return;
    }
    if(!validSale(price)){warn("金额须大于零，最多四位小数");input.current?.select();return;}
    posting.current=true;lock(true);
    try{
      const receipt=await commit(original,price);
      report(receipt);dirty?.(false);close(advance);
      notifyMaterialsChanged();
    }catch(e){
      warn(errorText(e));
      if(e instanceof PriceRequestError&&e.status===409)notifyMaterialsChanged();
    }finally{posting.current=false;lock(false);}
  }
  return <div className="mr-edit" onClick={e=>e.stopPropagation()}>
    <input ref={input} inputMode="decimal" maxLength={15} value={value} disabled={busy||stale}
      aria-label={cell.label+(cell.field==="cost"?" 单价":" 面价")+" 元/"+cell.p.unit}
      title="回车保存，Tab 保存并继续，Esc 取消" aria-invalid={!!error||stale}
      onChange={e=>{set(e.target.value);warn("");dirty?.(e.target.value.trim()!==initial);}}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing||!["Enter","Escape","Tab"].includes(e.key))return;
        e.stopPropagation();e.preventDefault();
        if(e.key==="Escape")cancel();
        else if(!e.repeat)void submit(e.key==="Tab"?(e.shiftKey?-1:1):0);
      }}/>
    <button type="button" disabled={busy||stale} aria-label="保存" onClick={()=>void submit()}><Check size={14}/></button>
    <button type="button" disabled={busy} aria-label="取消" onClick={cancel}><X size={13}/></button>
    {(stale||error)&&<small role="alert">{stale?"价格已变化，请重新打开":error}</small>}
  </div>;
}
