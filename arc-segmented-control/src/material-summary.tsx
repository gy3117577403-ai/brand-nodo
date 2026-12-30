import {useEffect,useRef,useState} from "react";
import * as Popover from "@radix-ui/react-popover";
import {Check,ChevronDown,Ellipsis,History,Layers,Pencil,Star,X} from "lucide-react";
import {amount,chooseDisplay,materialRequest,PriceRequestError,saveFacePrices,savePrice,type PriceRecord} from "./price-library-api";
import {editable,type Entry} from "./price-list-data";
import {validSale} from "./material-cost";
import type {DetailFamily,DetailLine} from "./material-detail-data";
import {notifyMaterialsChanged} from "./material-events";
import {errorText} from "./standard-config";
import "./material-summary.css";

type Field="cost"|"sale";
type Props={
  family:DetailFamily;line?:DetailLine;item:PriceRecord;kit?:Entry;
  change:(key:string)=>void;custom:boolean;choose:boolean;allowFaces:boolean;
  quick?:Field;edit:(v?:Field)=>void;dirty:(v:boolean)=>void;
  busy:boolean;lock:(v:boolean)=>void;
};

function RateEditor({field,line,dirty,busy,lock,finish}:Pick<Props,"dirty"|"busy"|"lock">&{
  field:Field;line:DetailLine;finish:(message?:string)=>void
}){
  // Pin the original revision throughout editing. A refresh must not silently rebase a draft.
  const [original]=useState(line);
  const {p,dims,trial}=original;
  const cost=field==="cost";
  const initial=(cost?p.price:original.sale)??"";
  const [value,setValue]=useState(initial);
  const [basis,setBasis]=useState(p.basis);
  const [note,setNote]=useState("");
  const [issue,warn]=useState("");
  const sending=useRef(false);
  const input=useRef<HTMLInputElement>(null);
  const source=useRef<HTMLInputElement>(null);
  const changed=value.trim()!==initial||note!==""||basis!==p.basis;
  const stale=p.id!==line.p.id||p.revision!==line.p.revision||p.costRuleVersion!==line.p.costRuleVersion||
    trial?.face?.revision!==line.trial?.face?.revision;
  useEffect(()=>{dirty(changed);},[changed,dirty]);
  useEffect(()=>{input.current?.select();},[]);
  async function save(){
    if(busy||stale||sending.current)return;
    const price=value.trim();
    if(!validSale(price)){warn("金额须大于零，最多四位小数");input.current?.select();return;}
    if(!changed||(!cost&&Number(price)===Number(initial))){finish();return;}
    if(cost&&!note.trim()){warn("请填写取价依据");source.current?.focus();return;}
    sending.current=true;lock(true);
    try{
      if(cost){
        await materialRequest("rates",{rows:[{id:p.id,revision:p.revision,price,basis,note:note.trim()}]});
      }else if(trial?.face&&dims&&p.costRuleVersion){
        const face=trial.face;
        await saveFacePrices([{id:p.id,revision:p.revision,rule:face.rule,ruleVersion:p.costRuleVersion,
          material:face.material,unit:face.unit,dims,sale:price,faceRevision:face.revision}]);
      }else{
        if(!original.original||trial?.face)throw new Error("规格已变化，请重新选择。");
        await savePrice(p.kind,{price:p.price??"",basis:p.basis,note:p.note,details:{salesPrice:price}},p);
      }
      notifyMaterialsChanged();
      finish((cost?"成本价":"面价")+"已保存");
    }catch(e){
      if(e instanceof PriceRequestError&&e.status===409)notifyMaterialsChanged();
      warn(errorText(e));
    }finally{sending.current=false;lock(false);}
  }
  return <form className="ms-editor" onSubmit={e=>{e.preventDefault();void save();}}
    onKeyDown={e=>{if(e.key==="Escape"&&!busy&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();finish();}}}>
    <div><input autoFocus ref={input} aria-label={cost?"成本价":"面价"} placeholder="金额" inputMode="decimal"
      maxLength={15} value={value} disabled={busy} onChange={e=>{setValue(e.target.value);warn("");}}/>
      <span>元/{p.unit}</span>
      <button type="button" disabled={busy} onClick={()=>finish()} aria-label="取消改价" title="取消 · Esc"><X size={16}/></button>
      <button type="submit" disabled={busy||stale} aria-label="保存价格" title="保存 · Enter"><Check size={17}/></button>
    </div>
    {cost&&<div>
      <select aria-label="价格性质" value={basis} disabled={busy} onChange={e=>setBasis(e.target.value as PriceRecord["basis"])}>
        <option>业务价</option><option>参考价</option>{p.basis==="试算参考价"&&<option>试算参考价</option>}
      </select>
      <input ref={source} aria-label="取价依据" disabled={busy} placeholder="取价依据" value={note} maxLength={240}
        onChange={e=>{setNote(e.target.value);warn("");}}/>
    </div>}
    {(stale||issue)&&<small role="alert">{stale?"价格已更新，请取消后重新核对":issue}</small>}
  </form>;
}

function FacePicker({family,line,change,choose,busy,lock,feedback,disabled}:Pick<Props,"family"|"line"|"change"|"choose"|"busy"|"lock">&{
  feedback:(s:string)=>void;disabled:boolean
}){
  const [open,toggle]=useState(false);
  const [pending,confirm]=useState<DetailLine>();
  const [error,warn]=useState("");
  const submitting=useRef(false);
  const list=useRef<HTMLDivElement>(null);
  function flip(value:boolean){if(!busy){toggle(value);confirm(undefined);warn("");}}
  async function apply(row:DetailLine){
    if(submitting.current||busy||!choose||!row.sale)return;
    submitting.current=true;lock(true);
    try{
      await chooseDisplay(row.p,family.anchor,family.saved?.generation??0,row.dims,row.trial?.face?.revision);
      change(row.key);toggle(false);confirm(undefined);
      feedback("已设为标准展示规格");notifyMaterialsChanged();
    }catch(e){
      warn(errorText(e));
      if(e instanceof PriceRequestError&&e.status===409)notifyMaterialsChanged();
    }finally{lock(false);submitting.current=false;}
  }
  const count=family.lines.filter(l=>l.sale).length;
  return <Popover.Root open={open} onOpenChange={flip}>
    <Popover.Trigger className="ms-pick" disabled={disabled||busy} title="切换查看规格与面价">
      {count>1?count+" 档面价":family.lines.length+" 个规格"}<ChevronDown size={14}/>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="ms-choices" align="end" sideOffset={7} collisionPadding={12}
        aria-label="规格与面价" onOpenAutoFocus={e=>{
          e.preventDefault();
          const target=list.current?.querySelector<HTMLElement>('[aria-pressed="true"]')??list.current?.querySelector("button");
          target?.focus({preventScroll:true});target?.scrollIntoView({block:"nearest"});
        }}>
        <div className="ms-option-list" ref={list} onKeyDown={e=>{
          if(e.key!=="ArrowDown"&&e.key!=="ArrowUp")return;
          const options=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(".ms-option"));
          const index=options.indexOf(e.target as HTMLButtonElement);
          if(index<0)return;
          e.preventDefault();options[(index+(e.key==="ArrowDown"?1:-1)+options.length)%options.length]?.focus();
        }}>
          {family.lines.map(v=><div key={v.key}>
            <button className="ms-option" type="button" aria-pressed={v.key===line?.key} disabled={busy}
              onClick={()=>{change(v.key);flip(false);}}>
              <span>{v.key===line?.key&&<Check size={14}/>}</span>
              <span>{v.spec} {v.metal!=="—"&&v.metal}{v===family.standard&&<em>标准</em>}</span>
              <b>{v.faceIssue?"待核对":amount(v.sale)}{v.sale&&<small> / {v.p.unit}</small>}</b>
            </button>
            {choose&&v!==family.standard&&editable(v.p)&&v.sale&&<button type="button" className="ms-star"
              disabled={busy} title="设为标准展示规格" aria-label={"设为标准展示规格 "+v.spec+" "+v.metal}
              onClick={()=>{confirm(v);warn("");}}><Star size={14}/></button>}
          </div>)}
        </div>
        {pending&&<div className="ms-confirm">
          <span>将 {pending.spec} {pending.metal!=="—"?pending.metal:""} 设为默认展示规格？仅影响展示。</span>
          <button disabled={busy} onClick={()=>{warn("");confirm(undefined);}}>取消</button>
          <button disabled={busy} onClick={()=>void apply(pending)}>设为标准</button>
        </div>}
        {error&&<small role="alert">{error}</small>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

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

export function MaterialSummary(props:Props){
  const {family,item,line,kit,custom,quick,edit,dirty,busy,lock,allowFaces}=props;
  const [feedback,tell]=useState("");
  const {p=item,trial}=line??{};
  const multi=!kit&&family.lines.length>1;
  const many=family.lines.filter(l=>l.sale).length>1;
  const unresolved=!custom&&!family.standard&&(!!family.saved||multi&&family.lines.some(l=>l.sale));
  const hidden=item.priceHidden||p.priceHidden;
  const pending=!line||!!line.reason;
  const reference=kit?kit.partFilters?.some(r=>r.p.basis!=="业务价"):!trial&&p.basis!=="业务价";
  useEffect(()=>{
    if(!feedback)return;
    const timer=window.setTimeout(()=>tell(""),2200);
    return ()=>window.clearTimeout(timer);
  },[feedback]);
  function finish(message=""){
    dirty(false);edit(undefined);tell(message);
  }
  function block(field:Field){
    const cost=field==="cost";
    const title=cost?"成本价":"面价";
    const value=kit?(cost?kit.price:kit.face):cost?line?.price:line?.sale;
    const issue=!kit&&(cost?pending:!!line?.faceIssue);
    const text=!cost&&unresolved?(family.saved?"标准待核":"待设标准"):issue?"待核对":amount(value??null);
    const canChange=!kit&&line&&editable(p)&&!issue&&(cost?!trial:
      !unresolved&&(!trial||allowFaces)&&(!p.price||!!p.note||!!trial?.face));
    return <div className={cost?"ms-cost":"ms-sale"}>
      <div className="ms-label">
        <span>{title}</span>
        {cost&&value!=null&&reference&&<em>参考</em>}
        {!cost&&multi&&line===family.standard&&<em>标准</em>}
        {canChange&&<button className="ms-pencil" type="button" aria-label={"编辑"+title} title={"编辑"+title}
          disabled={!!quick||busy} onClick={()=>edit(field)}><Pencil size={13}/></button>}
        {!cost&&multi&&many&&<FacePicker {...props} disabled={!!quick} feedback={tell}/>}
      </div>
      {quick===field&&line?<RateEditor field={quick} {...{line,dirty,busy,lock,finish}}/>:
        <div className="ms-amount" key={line?.key} title={issue?(cost?line?.reason:line?.faceIssue):undefined}
          data-missing={value==null||issue||(!cost&&unresolved)||undefined}>
          <strong>{text}</strong>
          {value!=null&&!issue&&(cost||!unresolved)&&<small>/ {kit?"套":p.unit}</small>}
          {kit&&line&&<small>当前分件 {amount((cost?line.price:line.sale)??null)}</small>}
        </div>}
    </div>;
  }
  return <div className="ms-overview">
    <dl className="ms-spec">
      <div><dt>规格</dt><dd>{line?.spec??(item.specification||"—")}
        {multi&&!many&&!hidden&&<FacePicker {...props} disabled={!!quick} feedback={tell}/>}</dd></div>
      <div><dt>材质</dt><dd>{line?.metal??(item.material||"—")}</dd></div>
    </dl>
    {!hidden&&<>
      <div className="ms-prices">{block("cost")}{block("sale")}</div>
      {line?.trial&&<Formula key={line.key} line={line}/>}
    </>}
    {feedback&&<span role="status" className="ms-toast">{feedback}</span>}
  </div>;
}

export type Panel="summary"|"archive"|"assembly";
export function MaterialActions({editable,disabled,activate}:{
  editable:boolean;disabled:boolean;activate:(value:Panel|"edit")=>void
}){
  const [open,toggle]=useState(false);
  function select(value:Panel|"edit"){toggle(false);activate(value);}
  return <Popover.Root open={open} onOpenChange={toggle}>
    <Popover.Trigger type="button" disabled={disabled} className="ms-more" title="更多操作" aria-label="更多操作">
      <Ellipsis size={18}/>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="ms-menu" aria-label="物料操作" align="end" sideOffset={6}>
        {editable&&<button onClick={()=>select("edit")}><Pencil size={15}/>编辑资料</button>}
        <button onClick={()=>select("assembly")}><Layers size={15}/>装配与管理</button>
        <button onClick={()=>select("archive")}><History size={15}/>档案与价格记录</button>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
