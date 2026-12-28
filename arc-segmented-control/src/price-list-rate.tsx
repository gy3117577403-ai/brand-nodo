import { useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowDown, Check, Pencil, Plus, X } from "lucide-react";
import Button from "./arc/button/button";
import { amount, PriceRequestError, type PriceRecord } from "./price-library-api";
import { notifyLibrary, persist, PriceTrail } from "./material-pricing";
import { errorText, pricing, rateModes, validPrice } from "./standard-config";
import { costLabel, editable, type Entry } from "./price-list-data";
import { specificationLabel, validSale } from "./material-cost";

const rateTitle=({name,p}:Entry)=>[name,specificationLabel(p.specification)||p.code].filter(Boolean).join(" · ");

type AmountProps={
  row:Entry; mode:"cost"|"faces"; readOnly:boolean; familyCount?:number;
  show:(p:PriceRecord,mode:"cost"|"faces",origin:HTMLButtonElement)=>void;
};

export function TrialAmount({row,mode,readOnly,show,familyCount}:AmountProps){
  const {p,formula,faceStatus}=row;
  if(p.priceHidden)return null;
  const cost=mode==="cost";
  const value=cost?row.price:row.face;
  const label=cost?costLabel(p.kind):"面价";
  const hint=cost?row.reason:row.faceIssue;
  const archive=cost?(row.rateIssue?null:p.price):p.salesPrice;
  const text=cost&&row.rateIssue?"板料待补":hint?(validSale(archive)?"原价 "+amount(archive):"待核对"):value===null?(cost?"待试算":faceStatus):amount(value);
  const link=cost?(!formula?"查看档案":value===null?"按尺寸试算":"查看公式"):
    formula||value!==null?"查看面价":hint?"查看档案":editable(p)?"维护面价":"查看档案";
  const caption=familyCount?"多规格面价（"+familyCount+"）":!cost&&row.faceCount>1?"查看 "+row.faceCount+" 档":link;
  const detail=hint?["待核",hint,text+" / "+p.unit].join(" · "):[label,text,p.unit].join(" · ");
  if(p.selectable===false&&value===null&&!formula&&!hint)return <span className="pc-money">—</span>;
  const content=<span className="pc-money">
    {hint?<span className="pc-pending">{text}</span>:value===null?<span className="pc-missing">{text}</span>:
      <span>{text}<small> / {p.unit}</small></span>}
    {!readOnly&&<small className="pc-price-link">{hint&&validSale(archive)?"待核 · ":""}{caption}</small>}
  </span>;
  if(readOnly)return content;
  return <button type="button" className="pc-rate pc-inspect-price" title={detail}
    aria-label={familyCount?row.name+"多规格面价":[link,rateTitle(row),label,detail].join(" · ")}
    onClick={e=>{e.stopPropagation();show(p,mode,e.currentTarget);}}>
    {content}
  </button>;
}

type Props={row:Entry;open:boolean;readOnly:boolean;select:(id:string)=>void;next?:Entry;done:(message:string)=>void};
export function Rate({row,open,readOnly,select,next,done}:Props) {
  const p=row.p;
  const anchor=useRef<HTMLButtonElement>(null);
  const [busy,setBusy]=useState(false);
  if(p.priceHidden)return null;
  const canEdit=editable(p)&&!readOnly;
  const content=<span className="pc-money">
    {p.price===null ? p.selectable===false?<small>—</small>:<span className="pc-missing">{canEdit&&<Plus size={13}/>}待定价</span>:
      <><span>{amount(p.price)}<small> / {p.unit}</small></span>
        {p.basis!=="业务价"&&<small className="pc-reference">{p.basis}</small>}</>}
  </span>;
  if(!canEdit)return content;
  return <Popover.Root open={open} onOpenChange={v=>{if(!busy)select(v?p.id:"");}}>
    <Popover.Trigger asChild>
      <button ref={anchor} type="button" className="pc-rate" title={"编辑"+costLabel(p.kind)} aria-label={"录入"+costLabel(p.kind)+" "+rateTitle(row)+" "+(p.price===null?"待定价":amount(p.price))}>
        <Pencil size={12}/>{content}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="arc-workbench-theme md-fly pc-rate-panel" sideOffset={6} collisionPadding={12}
        aria-label={"编辑"+costLabel(p.kind)+" "+rateTitle(row)} onCloseAutoFocus={e=>e.preventDefault()}
        onOpenAutoFocus={e=>{
          e.preventDefault();
          anchor.current?.scrollIntoView({block:"nearest",inline:"nearest"});
          (e.target as HTMLElement).querySelector("input")?.select();
        }}
        onEscapeKeyDown={e=>{if(busy)e.preventDefault();else anchor.current?.focus({preventScroll:true});}}
        onInteractOutside={e=>{if(busy)e.preventDefault();}}>
        <EditRate row={row} busy={busy} setBusy={setBusy} next={next} finish={(message,advance)=>{
          if(message)done(message);
          select(advance&&next?next.id:"");
          if(!advance||!next)anchor.current?.focus({preventScroll:true});
        }}/>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function EditRate({row,busy,setBusy,next,finish}:{
  row:Entry;busy:boolean;setBusy:(b:boolean)=>void;next?:Entry;finish:(msg?:string,advance?:boolean)=>void;
}) {
  const item=row.p;
  // Snapshot the revision and unit together. A background reload must never rebase an unsaved price.
  const original=useRef(item).current;
  const [value,setValue]=useState(original.price??"");
  const [basis,setBasis]=useState(original.basis);
  const [note,setNote]=useState("");
  const [error,warn]=useState("");
  const priceInput=useRef<HTMLInputElement>(null),noteInput=useRef<HTMLInputElement>(null);
  const stale=original.revision!==item.revision;
  async function save(advance:boolean){
    if(busy||stale)return;
    if(!validPrice(value)){warn("单价须大于零，最多四位小数");priceInput.current?.select();return;}
    if(!note.trim()){warn("请填写取价依据");noteInput.current?.focus();return;}
    setBusy(true);
    try{
      await persist([{id:original.id,revision:original.revision,price:value.trim(),basis,note:note.trim()}]);
      finish(row.name+" 已保存 · "+amount(value)+" / "+original.unit,advance);
    }catch(e){
      if(e instanceof PriceRequestError && e.status===409)notifyLibrary();
      warn(errorText(e));
    }
    finally{setBusy(false);}
  }
  return <>
    <header><strong>{rateTitle(row)}</strong>
      <Button size="sm" variant="ghost" disabled={busy} aria-label="取消录价" onClick={()=>finish()}><X size={15}/></Button>
    </header>
    <small>{[original.code,rateModes[pricing(original)],"原价 "+amount(original.price)].filter(Boolean).join(" · ")}</small>
    <div className="pc-fields" onKeyDown={e=>{
      if(e.key!=="Enter"||e.nativeEvent.isComposing||!(e.target instanceof HTMLInputElement))return;
      e.stopPropagation();e.preventDefault();
      if(e.target===priceInput.current&&!note.trim()&&validPrice(value))noteInput.current?.focus();
      else void save(!!next);
    }}>
      <label>{costLabel(original.kind)}（元/{original.unit}）
        <input ref={priceInput} value={value} maxLength={15} inputMode="decimal" placeholder="请输入单价" disabled={busy}
          onChange={e=>{setValue(e.target.value);warn("");}}/>
      </label>
      <label>价格性质
        <select value={basis} disabled={busy} onChange={e=>setBasis(e.target.value as PriceRecord["basis"])}>
          {["参考价","业务价","试算参考价"].map(v=><option key={v}>{v}</option>)}
        </select>
      </label>
      <label>取价依据
        <input ref={noteInput} value={note} placeholder="如供应商报价单号" maxLength={240} disabled={busy}
          onChange={e=>{setNote(e.target.value);warn("");}}/>
      </label>
    </div>
    {(stale||error)&&<div role="alert" className="mat-warning">{stale?"此价档已有更新，请重新打开核对后再录价。":error}</div>}
    {!busy&&<PriceTrail item={item} done={finish}/>}
    <footer>
      <Button size="sm" variant="ghost" onClick={()=>finish()} disabled={busy}>取消</Button>
      <Button size="sm" variant={next?"secondary":"primary"} disabled={busy||stale} onClick={()=>void save(false)}><Check size={14}/>保存</Button>
      {next&&<Button size="sm" title={"回车保存并录入 "+rateTitle(next)} disabled={busy||stale}
        onClick={()=>void save(true)}>保存并下一项<ArrowDown size={14}/></Button>}
    </footer>
  </>;
}
