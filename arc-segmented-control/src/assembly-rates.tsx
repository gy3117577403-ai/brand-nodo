import {useEffect, useState} from "react";
import {Check, ChevronDown, History} from "lucide-react";
import {Dialog, DialogContent} from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import {materialRequest} from "./price-library-api";
import {notifyMaterialsChanged} from "./material-events";
import type {RateState} from "./standard-api";
import "./assembly-rates.css";

type Rate = RateState & {
  id?:string; price?:string|null; revision?:number;
  history?:{date:string;revision:number;before:string|null;after:string|null}[];
};
const money=(s?:string|null)=>s?Number(s).toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:4}):"未维护";
const errorText=(e:unknown)=>e instanceof Error?e.message:"读取失败，请重新打开。";
const details={
  foam:"外门按实际轨迹计米。双门包含搭边，内门单独取量，按圈展示。",
  stud:"随安装板按实际焊接点数计根，板料另计。",
  earth:"按柜体实际接地点数计根，不含内门专用螺柱。",
};
export function AssemblyRates({start,close}:{start:string;close:()=>void}){
  const [rows,setRows]=useState<Rate[]>(),[active,choose]=useState("");
  const [draft,edit]=useState(""),[error,fail]=useState(""),[busy,save]=useState(false);
  const [saved,mark]=useState(""),[attempt,retry]=useState(0);
  function select(row:Rate){
    choose(row.key);edit(row.price?String(Number(row.price)):"");fail("");mark("");
  }
  useEffect(()=>{
    if(!start)return;
    const c=new AbortController();
    setRows(undefined);fail("");mark("");
    const timer=window.setTimeout(()=>{c.abort();fail("读取超时，请重新读取。");},12000);
    materialRequest<Rate[]>("rates?scope=assembly",undefined,c.signal).then(next=>{
      if(c.signal.aborted)return;
      const selected=next.find(r=>r.key===start)??next.find(r=>!r.ready)??next[0];
      if(!selected)throw new Error("暂无可维护单价。");
      setRows(next);select(selected);
    }).catch(e=>{if(!c.signal.aborted)fail(errorText(e));}).finally(()=>clearTimeout(timer));
    return ()=>{clearTimeout(timer);c.abort();};
  },[start,attempt]);
  const row=rows?.find(r=>r.key===active);
  const valid=/^(?:0|[1-9]\d{0,9})(?:\.\d{1,4})?$/.test(draft.trim())&&Number(draft)>0;
  const dirty=row&&!row.issue&&draft!== (row.price?String(Number(row.price)):"");
  async function submit(){
    if(!valid||busy||!row?.id||row.issue)return;
    fail("");save(true);mark("");
    const c=new AbortController(),timer=window.setTimeout(()=>c.abort(),15000);
    try{
      const result=await materialRequest<{count:number;rows:Rate[]}>("rates",{
        assemblyRate:row.key,id:row.id,revision:row.revision,price:draft.trim()
      },c.signal);
      setRows(result.rows);
      const next=result.rows.find(r=>r.key===active);
      if(next)select(next);
      mark(result.count?"单价已保存":"单价未变化");
      if(result.count)notifyMaterialsChanged();
    }catch(e){
      fail(c.signal.aborted?"保存结果未确认，请重新读取后核对。":errorText(e));
    }finally{clearTimeout(timer);save(false);}
  }
  return <Dialog open={!!start} onOpenChange={on=>{if(!on&&!busy)close();}}>
    <DialogContent title="AE 箱 · 标配单价" className="arc-workbench-theme ar-dialog" closeLabel="关闭"
      aria-describedby={undefined} onPointerDownOutside={e=>{if(busy||dirty)e.preventDefault();}}>
      <div className="ar-body">
        {!rows&&!error&&<p role="status">读取单价中…</p>}
        {!!rows&&<div className="ar-list" role="group" aria-label="标配物料">
          {rows.map(item=><button type="button" key={item.key} aria-pressed={item.key===active}
            disabled={busy} onClick={()=>{if(active!==item.key)select(item);}}>
            <span>{item.name} <small>{item.specification}</small></span>
            <strong data-missing={!item.ready}>{item.issue?"待核对":item.ready?money(item.price)+" 元/"+item.unit:"待补单价"}</strong>
          </button>)}
        </div>}
        {row&&(row.issue?<p role="alert">{row.issue}</p>:<form onSubmit={e=>{e.preventDefault();void submit();}}>
          <div className="ar-edit">
            <label htmlFor="ar-price">{row.name} · {row.specification}</label>
            <div><input id="ar-price" key={active} disabled={busy} value={draft} placeholder="输入单价" autoComplete="off"
              inputMode="decimal" maxLength={15} onFocus={e=>e.target.select()}
              onChange={e=>{edit(e.target.value);fail("");mark("");}}/><span>元/{row.unit}</span></div>
            <Button size="sm" type="submit" disabled={!valid||busy||Number(row.price)===Number(draft)}>{busy?"保存中…":"保存单价"}</Button>
          </div>
          {draft&&!valid&&<p role="alert">请输入大于零的单价，最多四位小数。</p>}
          {saved&&<p role="status"><Check size={15}/>{saved}</p>}
          <p>{details[row.key]}</p>
          <p>用于 AE 左单门、右单门和双开门。新单和未定稿单据下次核算使用新价，历史报价保留原值。</p>
          {!!row.history?.length&&<details key={active}>
            <summary><History size={15}/>最近调价 <ChevronDown size={14}/></summary>
            {row.history.map(h=><div className="ar-revision" key={h.revision}>
              <time>{new Date(h.date).toLocaleString("zh-CN",{hour12:false})}</time>
              <span>{money(h.before)} → {money(h.after)} 元/{row.unit}</span>
            </div>)}
          </details>}
        </form>)}
        {!!error&&<p role="alert">{error}<button onClick={()=>retry(n=>n+1)}>重新读取</button></p>}
      </div>
    </DialogContent>
  </Dialog>;
}
