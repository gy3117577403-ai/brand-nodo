import { useMemo, useRef, useState } from "react";
import { mountedBomSheet } from "./assembly-kits";
import { Box, ChevronRight, ListTree } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { dateLabel, type Sheet } from "./bom-data";
import { Summary, Tree, Log } from "./bom-views";
import { errorText, options } from "./standard-config";
import { AutomaticAssembly } from "./automatic-assembly";
import { EngineeringBom, type EngineeringBomSource } from "./engineering-bom";
import { isAE } from "./fitting-layout";
import "./bom.css";
import "./bound-bom.css";

type Props={sheet:Sheet; label?:string; history?:(version:number)=>Promise<Sheet>; preview?:never; modelRevision?:never}
  | {sheet?:never; label:string; history?:never; preview:()=>Promise<Sheet>; modelRevision:number};

export function BomSnapshot({sheet,compact,label,history,preview,modelRevision,context,assembly=false,hideModels=false,engineering}:Props & {
  engineering?: EngineeringBomSource;
  context?:{quote:string;line:string}; assembly?:boolean; hideModels?:boolean; compact?:boolean
}){
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState<Sheet>();
  const [busy,setBusy]=useState(false);
  const [log,setLog]=useState(false);
  const [view3d,view]=useState(assembly);
  const [error,setError]=useState("");
  const source=useRef<HTMLButtonElement>(null);
  const snapshot=selected??sheet;
  const row=useMemo(()=>open&&engineering&&snapshot?mountedBomSheet(snapshot):snapshot,
    [open,engineering,snapshot]);
  const s=row?.spec;
  async function show(){
    if(busy)return;
    setSelected(undefined);setLog(false);view(assembly);setError("");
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
      {assembly?<Box size={15}/>:<ListTree size={15}/>}{compact?"BOM":label||(sheet?.revision?"物料 BOM · V"+sheet.revision:"物料 BOM")}<ChevronRight size={14}/>
    </Button>
    {!open&&error&&<small role="alert">{error}</small>}
    {open&&row&&s&&<Dialog open onOpenChange={setOpen}>
      {engineering ? <EngineeringBom key={engineering.draft?"draft":engineering.revision}
        sheet={row} source={engineering} preview={!!preview} trigger={source} close={()=>setOpen(false)}/> :
      <DialogContent className="arc-workbench-theme mat-dialog bom-dialog linked-snapshot" closeLabel="关闭"
        title={view3d?"三维装配":preview?"物料 BOM 预览 · 工程 V"+modelRevision:label==="草稿物料 BOM"?label:row.revision?"物料 BOM · V"+row.revision:"物料 BOM"} description={
          [row.cabinet, [s.width,s.height,s.depth].join(" × ")+" mm",options.material[s.material],s.hinge==="left"?"左铰链":s.hinge==="right"?"右铰链":"",
            row.units+" 台",preview?"按现行规则":""].filter(Boolean).join("　")}
        onCloseAutoFocus={e=>{if(source.current?.isConnected){e.preventDefault();source.current.focus({preventScroll:true});}}}>
        <div className="bound-bom-line">
          {(row.edits||(!hideModels&&isAE(s.model)))&&<div className="bom-line bom-nav">
            <button type="button" aria-pressed={!log&&!view3d} onClick={()=>{setLog(false);view(false);}}>BOM 清单</button>
            {!hideModels&&isAE(s.model)&&<button type="button" aria-pressed={view3d} onClick={()=>{view(true);setLog(false);}}>三维装配</button>}
            {row.edits&&<button type="button" aria-pressed={log} onClick={()=>{setLog(true);view(false);}}>调整记录</button>}
          </div>}
          {row.created&&<small>{row.actor} · {dateLabel(row.created)}</small>}
          {history&&sheet.revision>1&&<select aria-label="查看清单版本" value={row.revision} disabled={busy}
            onChange={e=>void load(Number(e.target.value))}>
            {Array.from({length:sheet.revision},(_,i)=><option key={i} value={sheet.revision-i}>V{sheet.revision-i}{!i?" · 当前":""}</option>)}
          </select>}
        </div>
        {error&&<p role="alert">{error}</p>}
        {!view3d&&row.total!==undefined&&<Summary sheet={row}/>}
        {!!row.warnings.length&&<div className="bom-issues">{row.warnings.map((v,i)=><p key={i}>{v}</p>)}</div>}
        <div key={row.revision+String(log)} className="bom-scroll" aria-busy={busy}>
          {view3d&&isAE(s.model)?<AutomaticAssembly context={context} sheet={row}/>:log?<Log sheet={row} items={[]}/>:<Tree sheet={row} items={[]}/>}
        </div>
      </DialogContent>}
    </Dialog>}
  </>;
}
