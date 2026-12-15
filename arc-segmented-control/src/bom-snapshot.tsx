import { useRef, useState } from "react";
import { ChevronRight, ListTree } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { dateLabel, type Sheet } from "./bom-data";
import { Summary, Tree, Log } from "./bom-views";
import { errorText, options } from "./standard-config";
import "./bom.css";
import "./bound-bom.css";

type Props={sheet:Sheet; label?:string; history?:(version:number)=>Promise<Sheet>; preview?:never; modelRevision?:never}
  | {sheet?:never; label:string; history?:never; preview:()=>Promise<Sheet>; modelRevision:number};

export function BomSnapshot({sheet,label,history,preview,modelRevision}:Props){
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState<Sheet>();
  const [busy,setBusy]=useState(false);
  const [log,setLog]=useState(false);
  const [error,setError]=useState("");
  const source=useRef<HTMLButtonElement>(null);
  const row=selected??sheet;
  const s=row?.spec;
  async function show(){
    if(busy)return;
    setSelected(undefined);setLog(false);setError("");
    if(preview){
      setBusy(true);
      try{setSelected(await preview());}
      catch(e){setError(errorText(e));return;}
      finally{setBusy(false);}
    }
    setOpen(true);
  }
  async function load(v:number){
    if(!history||busy)return;
    setBusy(true);setError("");setLog(false);
    try{setSelected(v===sheet.revision?undefined:await history(v));}
    catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  return <>
    <Button ref={source} size="sm" variant="secondary" type="button" disabled={!open&&busy} onClick={()=>void show()}>
      <ListTree size={15}/>{label||"物料 BOM · V"+sheet?.revision}<ChevronRight size={14}/>
    </Button>
    {!open&&error&&<small role="alert">{error}</small>}
    {open&&row&&s&&<Dialog open onOpenChange={setOpen}>
      <DialogContent className="arc-workbench-theme mat-dialog bom-dialog linked-snapshot" closeLabel="关闭"
        title={preview?"物料 BOM 预览 · 工程 V"+modelRevision:label==="草稿物料 BOM"?label:"物料 BOM · V"+row.revision} description={
          [row.cabinet, [s.width,s.height,s.depth].join(" × ")+" mm",options.material[s.material],s.hinge==="left"?"左铰链":s.hinge==="right"?"右铰链":"",
            row.units+" 台",preview?"按现行规则":""].filter(Boolean).join("　")}
        onCloseAutoFocus={e=>{if(source.current?.isConnected){e.preventDefault();source.current.focus({preventScroll:true});}}}>
        <div className="bound-bom-line">
          {row.edits&&<div className="bom-line bom-nav">
            <button type="button" aria-pressed={!log} onClick={()=>setLog(false)}>BOM 清单</button>
            <button type="button" aria-pressed={log} onClick={()=>setLog(true)}>调整记录</button>
          </div>}
          {row.created&&<small>{row.actor} · {dateLabel(row.created)}</small>}
          {history&&sheet.revision>1&&<select aria-label="查看清单版本" value={row.revision} disabled={busy}
            onChange={e=>void load(Number(e.target.value))}>
            {Array.from({length:sheet.revision},(_,i)=><option key={i} value={sheet.revision-i}>V{sheet.revision-i}{!i?" · 当前":""}</option>)}
          </select>}
        </div>
        {error&&<p role="alert">{error}</p>}
        {row.total!==undefined&&<Summary sheet={row}/>}
        {!!row.warnings.length&&<div className="bom-issues">{row.warnings.map((v,i)=><p key={i}>{v}</p>)}</div>}
        <div key={row.revision+String(log)} className="bom-scroll" aria-busy={busy}>
          {log?<Log sheet={row} items={[]}/>:<Tree sheet={row} items={[]}/>}
        </div>
      </DialogContent>
    </Dialog>}
  </>;
}
