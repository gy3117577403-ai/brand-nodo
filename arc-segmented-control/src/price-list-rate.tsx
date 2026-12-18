import { useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowDown, Check, Pencil, Plus, X } from "lucide-react";
import Button from "./arc/button/button";
import { amount, PriceRequestError, type PriceRecord } from "./price-library-api";
import { notifyLibrary, persist, PriceTrail } from "./material-pricing";
import { errorText, pricing, rateModes, titleOf, validPrice } from "./standard-config";
import { editable } from "./price-list-data";

type Props={item:PriceRecord;open:boolean;readOnly:boolean;select:(id:string)=>void;next?:PriceRecord;done:(message:string)=>void};
export function Rate({item:p,open,readOnly,select,next,done}:Props) {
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
      <button ref={anchor} type="button" className="pc-rate" title="编辑单价" aria-label={"录入单价 "+titleOf(p)+" "+(p.price===null?"待定价":amount(p.price))}>
        <Pencil size={12}/>{content}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="arc-workbench-theme md-fly pc-rate-panel" sideOffset={6} collisionPadding={12}
        aria-label={"编辑单价 "+titleOf(p)} onCloseAutoFocus={e=>e.preventDefault()}
        onOpenAutoFocus={e=>{
          e.preventDefault();
          anchor.current?.scrollIntoView({block:"nearest",inline:"nearest"});
          (e.target as HTMLElement).querySelector("input")?.select();
        }}
        onEscapeKeyDown={e=>{if(busy)e.preventDefault();else anchor.current?.focus({preventScroll:true});}}
        onInteractOutside={e=>{if(busy)e.preventDefault();}}>
        <EditRate item={p} busy={busy} setBusy={setBusy} next={next} finish={(message,advance)=>{
          if(message)done(message);
          select(advance&&next?next.id:"");
          if(!advance||!next)anchor.current?.focus({preventScroll:true});
        }}/>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function EditRate({item,busy,setBusy,next,finish}:{
  item:PriceRecord;busy:boolean;setBusy:(b:boolean)=>void;next?:PriceRecord;finish:(msg?:string,advance?:boolean)=>void;
}) {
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
      finish(original.name+" 已保存 · "+amount(value)+" / "+original.unit,advance);
    }catch(e){
      if(e instanceof PriceRequestError && e.status===409)notifyLibrary();
      warn(errorText(e));
    }
    finally{setBusy(false);}
  }
  return <>
    <header><strong>{titleOf(original)}</strong>
      <Button size="sm" variant="ghost" disabled={busy} aria-label="取消录价" onClick={()=>finish()}><X size={15}/></Button>
    </header>
    <small>{[original.code,rateModes[pricing(original)],"原价 "+amount(original.price)].filter(Boolean).join(" · ")}</small>
    <div className="pc-fields" onKeyDown={e=>{
      if(e.key!=="Enter"||e.nativeEvent.isComposing||!(e.target instanceof HTMLInputElement))return;
      e.stopPropagation();e.preventDefault();
      if(e.target===priceInput.current&&!note.trim()&&validPrice(value))noteInput.current?.focus();
      else void save(!!next);
    }}>
      <label>单价（元/{original.unit}）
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
      {next&&<Button size="sm" title={"回车保存并录入 "+titleOf(next)} disabled={busy||stale}
        onClick={()=>void save(true)}>保存并下一项<ArrowDown size={14}/></Button>}
    </footer>
  </>;
}
