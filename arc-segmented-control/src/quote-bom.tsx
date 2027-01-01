import {sheetUnits} from "./ae-unit-list";
import { useEffect, useState } from "react";
import { ArrowRight, FileCheck2, Settings2 } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { costingUrl, previewLineBom, type SelectionLine, type Specs } from "./selection-api";
import type { MaterialCatalog, PriceRecord } from "./price-library-api";
import { BomStudio } from "./bom-studio";
import { BomSnapshot } from "./bom-snapshot";
import { errorText } from "./standard-config";
import type { Plan, Sheet, Version } from "./bom-data";
import { isAE, type TrialItem } from "./fitting-layout";
import "./bound-bom.css";

type Result = {sheet:Sheet; info:MaterialCatalog; items:PriceRecord[]; templates:Version[]};
type Props = {quote:string; line:SelectionLine; fields:Specs; edit:(fields:Specs)=>void; disabled:boolean;
  locked:boolean; unsaved:boolean; confirm?:()=>void; send?:()=>void; fit?:(items:TrialItem[])=>void};

export function isBound(f:Specs) {
  return !!(f.bomEnabled || f.materialBom || f.bomPlan) && f.kind==="cabinet" && isAE(f.model);
}
export function onCabinetChanged(old:Specs,next:Specs){
  if(next.kind==="cabinet"&&isAE(next.model)){
    const changed=old.model!==next.model||old.kind!==next.kind;
    return {...next, bomEnabled:changed||old.bomEnabled, detachBom:false,
      frontDoor:next.model==="AE-101"?"SINGLE":"DOUBLE",
      doorHinge:next.model==="AE-101"?next.doorHinge:"",
      ...(changed?{bomPlan:undefined}: {})};
  }
  return {...next, bomPlan:undefined, bomEnabled:false};
}

export function QuoteBom({quote,line,fields:f,edit,disabled,locked,unsaved,confirm,send,fit}:Props){
  const [editor,setEditor]=useState<Result>();
  const [prompt,setPrompt]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [sample,setSample]=useState<{key:string;result:Result}>();
  const [issue,setIssue]=useState<{key:string;error:string}>();
  const saved=line.fields.materialBom;
  const prior=line.fields;
  const isAe=f.kind==="cabinet"&&isAE(f.model);
  const active=isBound(f);
  const params=(v:Specs)=>[v.model,v.material,v.width,v.height,v.depth,v.thickness,v.baseHeight,v.doorHinge,v.quantity,v.unit];
  const hasChanges=!!saved && JSON.stringify(params(f))!==JSON.stringify(params(prior));
  const update=active&&!locked&&(!saved||hasChanges||!!f.bomPlan);
  const { materialBom:_ignored,bomPlan:_plan,...input }=f;
  const key=JSON.stringify([quote,line.key,line.revision,params(f),f.catalogParts,f.bomPlan]);
  const current=update&&key===sample?.key?sample.result:undefined;
  const sheet=update?current?.sheet:saved;
  const fail=error||(update&&issue?.key===key?issue.error:"");
  const needsApply=!!(current&&(hasChanges||f.bomPlan)&&current.sheet.check!==f.bomPlan?.check);
  const request=(plan:Plan,options=false)=>previewLineBom<Result>(quote,line.key,{
    revision:line.revision,fields:input,plan,options
  });
  const base=f.bomPlan??{steps:[]};
  useEffect(()=>{
    if(!update)return;
    let live=true;
    const timer=window.setTimeout(()=>{
      request(base).then(result=>{if(live){setSample({key,result});setIssue(undefined);}})
        .catch(e=>{if(live)setIssue({key,error:errorText(e)});});
    },200);
    return ()=>{live=false;window.clearTimeout(timer);};
  },[key,update]);
  useEffect(()=>{setError("");setEditor(undefined);setPrompt(false);},[key]);
  async function open(){
    if(pending)return;
    setPending(true);setError("");
    try{setEditor(await request(base,true));}
    catch(e){setError(errorText(e));}
    finally{setPending(false);}
  }
  const roots=sheet?.rows.filter(r=>!r.depth)??[];
  const standards=sheet&&sheetUnits(sheet);
  const optional=roots.filter(r=>!r.standard).map(r=>({id:r.id,code:r.code,version:r.modelVersion??null,name:r.name,perUnit:r.perUnit}));
  const adjusted=Object.keys(sheet?.edits??{}).length;
  const review=line.engineering;
  const waiting=review&&review.state!=="done";
  const needsConfirm=active&&confirm&&!locked&&(unsaved||line.status!=="confirmed");
  const allowSend=send&&!locked&&!unsaved&&saved&&line.status==="confirmed"&&!waiting;
  const version=sheet&&(!update&&saved?" · V"+saved.revision:" · 预览");
  if(!isAe){
    if(!saved||f.detachBom||locked)return null;
    return <div className="bound-bom-card">
      <strong>已切换柜型</strong><span>原 AE 清单与新柜型不一致。</span>
      <Button size="sm" type="button" disabled={disabled} variant="secondary"
        onClick={()=>edit({...f,detachBom:true,materialBom:undefined,catalogParts:{accessory:[],auxiliary:[]}})}>解除当前明细的 AE 清单</Button>
    </div>;
  }
  if(!active&&locked)return null;
  return <section className="bound-bom-card" aria-label="物料 BOM">
    <div className="bound-bom-line">
      <strong>物料 BOM{version}</strong>
      {sheet&&<span>{sheet.units} 台</span>}
    </div>
    {sheet&&<div className="bound-bom-pills">
      <span>标配 {standards?.count??roots.filter(r=>r.standard).length} 项</span>
      <span>选配 {optional.length} 项</span>
      {adjusted>0&&<span>调整 {adjusted}</span>}
    </div>}
    {!active&&<small>沿用原选型。可带入原有选配，核对后切换。</small>}
    {active&&!sheet&&!fail&&<small role="status">正在核对物料…</small>}
    {fail&&<small role="alert">{fail}</small>}
    {needsApply&&<small role="status">参数或价档有变化，请核对后应用清单。</small>}
    {sheet&&!!sheet.warnings.length&&<small role="alert">{sheet.warnings[0]}</small>}
    <div className="bound-bom-actions">
      {sheet&&!pending&&!fail&&<BomSnapshot sheet={sheet} label="三维装配" assembly context={{quote,line:line.key}}/>}
      {saved&&<BomSnapshot sheet={saved} context={{quote,line:line.key}} label={"查看 V"+saved.revision} history={async v=>
        (await previewLineBom<Result>(quote,line.key,{revision:line.revision,history:v})).sheet}/>}
      {!locked&&<Button type="button" size="sm" variant={!active||needsApply?"primary":"secondary"} disabled={disabled||pending}
        onClick={()=>void open()}><Settings2 size={15}/>{!active?"采用新 BOM":!update&&saved?"按现价调整":"核对与调整"}</Button>}
      {needsApply&&current&&!sheet?.warnings.length&&<Button type="button" size="sm" variant="secondary"
        disabled={disabled||pending} onClick={()=>edit({...f,bomPlan:{...base,check:current.sheet.check}})}>应用当前清单</Button>}
      {active&&fit&&optional.length>0&&
        <Button size="sm" variant="ghost" type="button" onClick={()=>fit(optional)}>选配试装</Button>}
    </div>
    {needsConfirm?<div className="bound-bom-handoff">
      <small>{unsaved?"尚未保存":"待确认"}</small>
      <Button type="button" size="sm" disabled={disabled||pending||!sheet||!!sheet.warnings.length||needsApply}
        onClick={confirm}><FileCheck2 size={15}/>确认明细</Button>
    </div>:active&&send&&<div className="bound-bom-handoff">
      {line.receipt?<a href={costingUrl(line.receipt)} target="_blank" rel="noreferrer">查看核算回执</a>:
      <><small>{waiting?"等待技术核对":allowSend?"只交物料清单":"确认明细后可交核算岗"}</small>
        <Button size="sm" type="button" disabled={!allowSend||disabled} onClick={()=>setPrompt(true)}>
          交核算岗<ArrowRight size={14}/></Button></>}
    </div>}
    {editor&&<BomStudio info={editor.info} scope={f.model} close={()=>setEditor(undefined)} link={{...editor,context:{quote,line:line.key},plan:base,
      compute:async plan=>(await request(plan)).sheet,apply:plan=>{
        setEditor(undefined);
        edit({...f,bomEnabled:true,bomPlan:plan,frontDoor:f.model==="AE-101"?"SINGLE":"DOUBLE"});
      }}}/>}
    {prompt&&saved&&allowSend&&<Dialog open onOpenChange={setPrompt}>
      <DialogContent className="arc-workbench-theme mat-dialog bound-confirm" title="将清单交给核算岗？" closeLabel="关闭"
        description={line.name+" · "+saved.spec.model+" · "+saved.units+" 台"}>
        <p>交接 BOM V{saved.revision} 和随单原图。交接后本项只读，不生成报价。</p>
        <div className="bound-bom-actions">
          <Button type="button" size="sm" variant="secondary" onClick={()=>setPrompt(false)}>取消</Button>
          <Button type="button" size="sm" disabled={disabled} onClick={()=>{setPrompt(false);send();}}>
            <FileCheck2 size={15}/>确认交核算岗</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </section>;
}
