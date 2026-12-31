import {useEffect,useRef,useState} from "react";
import * as Popover from "@radix-ui/react-popover";
import {ChevronDown,Copy,Ellipsis,History,Layers,Pencil,Search,Star} from "lucide-react";
import {amount,chooseDisplay,PriceRequestError,type PriceRecord} from "./price-library-api";
import {partFacts,type Entry} from "./price-list-data";
import {Rate,canWrite,useReceipt,type Field,type PriceCell} from "./price-list-rate";
import type {DetailFamily,DetailLine} from "./material-detail-data";
import {notifyMaterialsChanged} from "./material-events";
import {errorText} from "./standard-config";
import "./material-summary.css";


type Props={
  family:DetailFamily;line?:DetailLine;item:PriceRecord;kit?:Entry;
  showPart:(id:string)=>void;change:(key:string)=>void;choose:boolean;allowFaces:boolean;
  quick?:string;edit:(v?:string)=>void;dirty:(v:boolean)=>void;
  busy:boolean;lock:(v:boolean)=>void;
};

const format=new Intl.NumberFormat("zh-CN",{maximumFractionDigits:5});
function Formula({line}:{line:DetailLine}){
  const {trial,dims}=line;
  if(!trial)return null;
  return <details className="ms-formula" open>
    <summary>成本计算公式<ChevronDown size={15}/></summary>
    <div tabIndex={0} aria-label="成本计算步骤">
      {line.reason?<p role="status">{line.reason}</p>:<>
        <p>{Object.entries(dims??{}).map(([name,d])=>name+" "+d+" mm").join(" · ")}</p>
        {trial.rate&&<p>密度 {trial.rate.density} · 材质单价 {amount(trial.rate.price)} · 喷塑单价 {amount(trial.rate.spray)}</p>}
        {trial.rows.filter(step=>step.unit==="元").length>1&&<p className="ms-equation">
          {trial.rows.filter(step=>step.unit==="元").map(step=>step.label).join(" + ")} = {amount(trial.total)}
        </p>}
        {trial.rows.map(step=><div className="ms-step" key={step.label}>
          <span>{step.label}</span>
          <b>{step.unit==="元"?amount(Math.round(step.result*100)/100):format.format(step.result)+" "+step.unit}</b>
          <small>{step.expression}</small>
        </div>)}
      </>}
    </div>
  </details>;
}

export function MaterialSummary({family,item,line,kit,showPart,change,choose,allowFaces,quick,edit,dirty,busy,lock}:Props){
  const [search,filter]=useState("");
  const receipt=useReceipt();
  const list=useRef<HTMLDivElement>(null);
  const pending=useRef(false);
  const hidden=!!item.priceHidden;
  const locked=busy||receipt.undoing;
  const multi=family.lines.length>1&&!kit;
  const pair=kit?.group?.paired?kit.group:undefined;
  const inPair=!!pair&&family.lines.length===1&&family.lines[0].original;
  const q=search.trim().toLowerCase();
  const rows=family.lines.filter(row=>!q||[row.spec,row.metal,row.p.code].join(" ").toLowerCase().includes(q));
  const active=line?.key;
  useEffect(()=>{
    const host=list.current;
    const target=host?.querySelector<HTMLElement>('[data-current="true"]');
    if(!host||!target||search)return;
    const slot=target.getBoundingClientRect(),box=host.getBoundingClientRect();
    if(slot.top<box.top||slot.bottom>box.bottom)host.scrollTop+=slot.top-box.top-6;
  },[active,search]);
  function select(row:DetailLine){
    if(!quick&&!locked&&row.key!==active)change(row.key);
  }
  async function mark(row:DetailLine){
    if(pending.current||quick||locked||!choose||!row.sale)return;
    pending.current=true;lock(true);
    try{
      await chooseDisplay(row.p,family.anchor,family.saved?.generation??0,row.dims,row.trial?.face?.revision);
      change(row.key);
      receipt.set({text:"已设为标准展示规格"});
      notifyMaterialsChanged();
    }catch(e){
      receipt.set({text:errorText(e),error:true});
      if(e instanceof PriceRequestError&&e.status===409)notifyMaterialsChanged();
    }finally{lock(false);pending.current=false;}
  }
  function cellFor(row:DetailLine,field:Field):PriceCell{
    const cost=field==="cost";
    return {p:row.p,field,key:row.key+"/"+field,label:[row.p.name,row.spec,row.metal].filter(v=>v!=="—").join(" "),
      value:cost?row.price:row.sale,face:row.trial?.face,issue:cost?row.reason:row.faceIssue,
      locked:cost?!!row.trial:!!(row.trial&&!allowFaces)||(!row.original&&!row.trial?.face)};
  }
  function price(row:DetailLine,field:Field,index:number){
    const cell=cellFor(row,field);
    return <Rate cell={cell} compact editing={quick===cell.key} busy={locked||!!quick&&quick!==cell.key}
      start={()=>{change(row.key);edit(cell.key);}} lock={lock} dirty={dirty} report={receipt.set}
      close={direction=>{
        if(direction){
          for(let i=index+direction;i>=0&&i<rows.length;i+=direction){
            const next=cellFor(rows[i],field);
            if(canWrite(next)){change(rows[i].key);edit(next.key);return;}
          }
        }
        edit();
      }}/>;
  }
  return <div className="ms-overview">
    <div className="ms-heading">
      <h3>{pair?"套件组成":hidden?"规格材质":"规格与价格"}</h3>
      {!hidden&&<span>{pair?"金额（元）":"元 / "+(line?.p.unit||item.unit)}</span>}
      {family.lines.length>5&&<label><Search size={13}/><input value={search} type="search" disabled={!!quick||locked}
        onChange={e=>filter(e.target.value)} aria-label="筛选规格材质" placeholder="规格或材质"/></label>}
    </div>
    {hidden?<dl className="ms-spec">
      <div><dt>规格</dt><dd>{item.specification||"—"}</dd></div>
      <div><dt>材质</dt><dd>{item.material||"—"}</dd></div>
    </dl>:<>
      {kit&&pair&&<div className="ms-kit">
        <div className="ms-kit-grid ms-head"><span>分件</span><span>规格 / 材质</span><span>单价</span><span>面价</span></div>
        {kit.partFilters?.map(({p,price:cost,face},i)=>{
          const current=p.id===item.id;
          return <div key={p.id} className="ms-kit-grid" data-current={current}>
            <button type="button" aria-pressed={current} disabled={locked||!!quick} onClick={()=>showPart(p.id)}>
              <strong>{pair.labels[i]}</strong><small>1 {p.unit}</small>
              <span>{partFacts(p)}</span>
            </button>
            {current&&inPair?<>{price(family.lines[0],"cost",0)}{price(family.lines[0],"sale",0)}</>:
              <><span>{cost==null?"—":amount(cost)}</span><span>{face==null?"无":amount(face)}</span></>}
          </div>;
        })}
        <div className="ms-kit-grid ms-kit-total">
          <span>整套合计</span><b>{kit.price==null?"—":amount(kit.price)}</b>
          <b>{kit.face==null?"无":amount(kit.face)}</b>
        </div>
      </div>}
      {!inPair&&<div className="ms-matrix" data-many={multi||undefined} data-star={multi&&choose||undefined}>
        <div className="ms-head"><span>规格</span><span>材质</span><span>单价</span><span>面价</span></div>
        <div className="ms-options" ref={list}>
          {rows.map((v,i)=>{
            const current=active===v.key,standard=family.standard===v;
            return <div className="ms-row" key={v.key} data-current={current} onClick={e=>{
              if(!(e.target as Element).closest("button,input"))select(v);
            }}>
              <button className="ms-variant" type="button" disabled={!multi||!!quick||locked} aria-pressed={current}
                aria-label={v.spec+" "+v.metal} onClick={()=>select(v)}>
                <span>{v.spec}</span><span>{v.metal}</span>
              </button>
              {price(v,"cost",i)}{price(v,"sale",i)}
              {multi&&choose&&<button className="ms-star" type="button" data-default={standard||undefined}
                disabled={!!quick||locked||standard||!v.sale} onClick={()=>void mark(v)}
                aria-label={standard?"标准规格":"设为标准规格"} title={standard?"标准规格":!v.sale?"录入面价后可设为标准":"设为标准规格"}>
                <Star size={13} fill={standard?"currentColor":"none"}/></button>}
            </div>;
          })}
          {!rows.length&&<div className="ms-empty">{q?"没有匹配的规格":"暂无可用规格"}</div>}
        </div>
      </div>}
      {line?.trial&&<Formula line={line}/>}
      {line?.faceIssue&&line.faceIssue!==line.reason&&<small role="status">{line.faceIssue}</small>}
    </>}
    {receipt.notice}
  </div>;
}

export type Panel="summary"|"archive"|"assembly";
export function MaterialActions({editable,disabled,activate,code}:{
  code?:string;
  editable:boolean;disabled:boolean;activate:(value:Panel|"edit")=>void
}){
  const [open,toggle]=useState(false);
  const [copied,copy]=useState("");
  const label=useRef<HTMLSpanElement>(null);
  async function copyCode(){
    if(!code)return;
    try{await navigator.clipboard.writeText(code);copy("已复制");}
    catch{
      const range=document.createRange(),selection=window.getSelection();
      if(!selection||!label.current){copy("请手动复制");return;}
      range.selectNodeContents(label.current);
      selection.removeAllRanges();selection.addRange(range);
      try{
        if(document.execCommand("copy")){selection.removeAllRanges();copy("已复制");return;}
      }catch{/* Preserve the selection for Ctrl+C on HTTP intranets. */}
      copy("按 Ctrl+C 复制");
    }
  }
  function select(value:Panel|"edit"){toggle(false);activate(value);}
  return <Popover.Root open={open} onOpenChange={value=>{toggle(value);copy("");}}>
    <Popover.Trigger type="button" disabled={disabled} className="ms-more" title="更多操作" aria-label="更多操作">
      <Ellipsis size={18}/>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="ms-menu" aria-label="物料操作" align="end" sideOffset={6}>
        {code&&<button className="ms-code" type="button" title="复制物料编码" onClick={copyCode}><Copy size={14}/><span ref={label} style={{userSelect:"text"}}>{code}</span>{copied}</button>}
        {editable&&<button onClick={()=>select("edit")}><Pencil size={15}/>编辑资料</button>}
        <button onClick={()=>select("assembly")}><Layers size={15}/>装配与管理</button>
        <button onClick={()=>select("archive")}><History size={15}/>档案与价格记录</button>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
