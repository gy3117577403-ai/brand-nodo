import {useRef,useState} from "react";
import {Pencil,ChevronRight,Check,X} from "lucide-react";
import {amount,materialRequest,PriceRequestError,type PriceRecord} from "./price-library-api";
import type {PriceGroup} from "./price-material-groups";
import type {Entry} from "./price-list-data";
import {notifyMaterialsChanged} from "./material-events";
import {errorText} from "./standard-config";
import "./ae-kit-detail.css";

type Pair=PriceGroup&{paired:true};
type Field="price"|"salesPrice";
type Props={
  kit:Entry;pair:Pair;busy:boolean;lock:(on:boolean)=>void;
  dirty:(on:boolean)=>void;edit:(key?:string)=>void;
};
function versions(parts:PriceRecord[]){
  return Object.fromEntries(parts.map(p=>[p.id,p.revision]));
}
export function KitSummary({pair,kit,edit,dirty,busy,lock}:Props){
  const [form,setForm]=useState<{field:Field;value:string;initial:string;versions:Record<string,number>}>();
  const [status,report]=useState("");
  const [problem,fail]=useState("");
  const sending=useRef(false);
  const visible=pair.parts.every(p=>!p.priceHidden);
  const formula=kit.partFilters?.some(r=>r.formula);
  const editable=visible&&!formula&&pair.parts.every(p=>p.editable&&p.kitId===pair.kitId);
  function begin(field:Field,value:number|null){
    const initial=value==null?"":String(value);
    setForm({field,value:initial,initial,versions:versions(pair.parts)});
    edit(pair.kitId+field);report("");fail("");
  }
  function end(){
    setForm(undefined);edit();dirty(false);fail("");
  }
  async function submit(){
    if(!form||sending.current||busy||!editable)return;
    const value=form.value.trim();
    if(value===form.initial){end();return;}
    if(value&&(!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value)||Number(value)<=0)){
      fail("请填写大于零的套价，最多两位小数");return;
    }
    sending.current=true;lock(true);fail("");
    try{
      await materialRequest("rates",{kit:pair.kitId,versions:form.versions,field:form.field,value:value||null});
      end();report(value?"整套价格已保存":"整套价格已清空");
      notifyMaterialsChanged();
    }catch(e){
      fail(errorText(e));
      if(e instanceof PriceRequestError&&e.status===409)notifyMaterialsChanged();
    }finally{sending.current=false;lock(false);}
  }
  function row(field:Field,title:string,value:number|null){
    return <div className="ak-line"><span>{title}</span>
      {form?.field===field?<form onSubmit={e=>{e.preventDefault();void submit();}}>
        <input autoFocus inputMode="decimal" disabled={busy} value={form.value}
          placeholder="留空清除" aria-label={title+"（元/套）"} onFocus={e=>e.target.select()}
          onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();end();}}}
          onChange={e=>{setForm({...form,value:e.target.value});dirty(e.target.value!==form.initial);fail("");}}/>
        <button type="submit" aria-label="保存套价" disabled={busy}><Check size={16}/></button>
        <button type="button" aria-label="取消改价" disabled={busy} onClick={end}><X size={15}/></button>
      </form>:<button type="button" disabled={busy||!editable||!!form} title={editable?"修改整套"+title:undefined}
        onClick={()=>begin(field,value)}><strong>{value==null?(field==="price"?"—":"无"):amount(value)}</strong>
        {editable&&<Pencil size={13}/>}</button>}
    </div>;
  }
  return <div className="ak-summary">
    <h3>套件信息 <span>1 套</span></h3>
    <div className="ak-line"><span>跟随装配</span><b>{pair.kitId.endsWith("rods")?"MS821 大锁":"AE04 内门板"}</b></div>
    <div className="ak-line"><span>组成</span><b>{pair.kitId.endsWith("rods")?"上、下各一根":"铰链侧、锁侧各一件"}</b></div>
    {visible&&<><h3>整套价格 <span>元 / 套</span></h3>
      {row("price","单价",kit.price)}{row("salesPrice","面价",kit.face)}
      {problem?<small role="alert">{problem}</small>:status&&<small role="status">{status}</small>}</>}
    <details><summary><ChevronRight size={14}/>装配位置与图号</summary>
      {pair.parts.map((p,i)=><div key={p.id} className="ak-line"><span>{pair.labels[i]}</span><b>{p.code} · V{p.version??"—"}</b></div>)}
    </details>
  </div>;
}
