import { WorkProgress } from "./task-center";
import {useEffect,useState} from "react";
import {ChevronRight,Minus,Plus} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {Button} from "./arc/button/button";
import {previewAssembly,type CabinetDraft} from "./engineering-api";
import {defaultFixing} from "./fixing-layout";
import {changeFilter} from "./cabinet-filters";
import {editConflict} from "./assembly-guard";
import {setBraces,toggleFoam} from "./assembly-relations";
import {lockVariantPatch} from "./purchase-selection";
import type {LockOption} from "./assembly-locks";
import {LockPicker,lockSummary} from "./assembly-lock-picker";
import type {BomRow,Sheet} from "./bom-data";
import {difference,editRow,isLock,lockLabel,lockPatch,restoreRow,
  type Removal,type CabinetEditor} from "./assembly-choices";
import type {PriceRecord} from "./price-library-api";

import {presetLift,controlId,stayEnds,setStayEnd,type StayEnd} from "./control-layout";

export type Operation=
  |{type:"detach";name:string;patch:Partial<CabinetDraft>;impact:string}
  |{type:"placement"}
  |{type:"stay";index:number;end:StayEnd;name:string;restore?:boolean}
  |{type:"lifter";index:number;name:string}
  |{type:"vent";index:number;name:string}
  |{type:"lock";variant?:string}
  |{type:"reset"|"foam"|"brace"|"stock"|"noLock"}
  |{type:"remove"|"quantity"|"replace";row:BomRow;alternatives?:PriceRecord[]}
  |{type:"restore";entry:Removal};
import {trialFixings} from "./fixing-layout";
const titles={placement:"门限位器安装位置",detach:"删除自选件",lifter:"删除门提升器",stay:"删除门限位器",lock:"选择门锁",vent:"删除通风件",noLock:"删除图纸锁",remove:"删除装配件",quantity:"调整数量",replace:"更换装配件",
  restore:"恢复此项",reset:"恢复整柜标配",brace:"恢复弯角件",foam:"发泡条",stock:"恢复标配门锁"};

export function AssemblyActions({editor,action,sheet,records,variants,select,close,onDeleted,restoreLockFocus}:{
  editor:CabinetEditor;action:Operation;sheet:Sheet;records:PriceRecord[];variants:LockOption[];
  select:(id:string)=>void;close:()=>void;onDeleted:(name:string)=>void;restoreLockFocus:()=>void;
}){
  const d=editor.draft!;
  const row="row" in action?action.row:undefined;
  const qtyStep=row?.code==="30209000001"&&sheet.spec.model==="AE-202"?2:1;
  const [qty,setQty]=useState(String((row?.perUnit??1)/qtyStep));
  const [choice,choose]=useState<string|undefined>(action.type==="lock"?action.variant:undefined);
  const [all,setAll]=useState(false);
  const type=action.type;
  const core=sheet.structurePlan,existing=core?.controls?.config??core?.config.controls;
  const currentEnds=(existing?.leaves??[]).map(leaf=>leaf.stopR1?stayEnds(leaf):[]);
  const [desired,changeEnds]=useState<StayEnd[][]>(currentEnds);
  const changeStops=JSON.stringify(currentEnds)!==JSON.stringify(desired);
  const addsPosition=desired.some((list,i)=>list.some(end=>!currentEnds[i]?.includes(end)));
  const count=(leaves:StayEnd[][])=>leaves.reduce((sum,ends)=>sum+ends.length,0);
  const stayUnit=sheet.rows.find(r=>!r.depth&&r.assemblyRole==="stay")?.unit||"套";
  const variant=type==="lock"?variants.find(v=>v.value===choice):undefined;
  const foam=!!sheet.linkage?.settings.foam;
  const deleting=type==="detach"||type==="lifter"||action.type==="stay"&&!action.restore||type==="remove"||type==="noLock"||type==="vent"||type==="foam"&&foam;
  const removal=type==="remove"&&!!row&&isLock(row.code);
  const alt=type==="replace"?action.alternatives:undefined;
  const ventRemoval=action.type==="vent"?changeFilter(d,{type:"delete",index:action.index},sheet):undefined;
  function plan():Partial<CabinetDraft>|undefined{
    switch(action.type){
      case "detach":return action.patch;
      case "reset":return {parts:[],positionPins:[],lockRules:{},fixingSettings:trialFixings(),hingeSettings:{hingeTop:57.5,hingeBottom:57.5,sides:"installed"},assemblyOptions:{reset:true}};
      case "noLock":return lockPatch(sheet,d,"none");
      case "lifter":{
        const core=sheet.structurePlan!,cfg=core.config.controls??core.controls!.config;
        if(!cfg.leaves[action.index]?.liftR1)return;
        const controls={...cfg,approved:undefined,leaves:cfg.leaves.map((leaf,i)=>i===action.index?presetLift(leaf,false):leaf)};
        return {fixingSettings:{...(d.fixingSettings??sheet.fixingPlan?.settings??defaultFixing),structure:{...core.config,controls}}};
      }
      case "placement":{
        if(!changeStops||!existing||!core||!sheet.stayRule)return;
        const structure=addsPosition&&core.panels?.config.braceDisabled?
          setBraces(d,sheet,true).fixingSettings.structure:core.config;
        const leaves=existing.leaves.map((leaf,i)=>{
          if(JSON.stringify(currentEnds[i])===JSON.stringify(desired[i]))return leaf;
          // A change of ends must not reset an existing calibrated pivot.
          if(leaf.stopR1&&desired[i].length)return {...leaf,stopTop:desired[i].includes("top"),stopBottom:desired[i].includes("bottom")};
          const top=setStayEnd(leaf,"top",desired[i].includes("top"),sheet.stayRule);
          return setStayEnd(top,"bottom",desired[i].includes("bottom"),sheet.stayRule);
        });
        const hand=sheet.fixingPlan?.innerDoor?.config;
        const keep=hand&&!count(desired)&&!d.fixingSettings?.innerDoor;
        return {fixingSettings:{...(d.fixingSettings??sheet.fixingPlan?.settings??defaultFixing),
          ...(keep?{innerDoor:hand}:{}),structure:{...structure,controls:{...existing,approved:undefined,leaves}}}};
      }
      case "stay":{
        const core=sheet.structurePlan!,cfg=core.config.controls??d.fixingSettings?.structure?.controls??core.controls?.config;
        const structure=action.restore&&core.panels?.config.braceDisabled?
          setBraces(d,sheet,true).fixingSettings.structure:core.config;
        const {index,end,restore}=action;
        if(!cfg||!cfg.leaves[index]||stayEnds(cfg.leaves[index]).includes(end)===!!restore)return;
        const controls={...cfg,approved:undefined,leaves:cfg.leaves.map((l,i)=>{
          if(i!==index)return l;
          const next=setStayEnd(l,end,!!restore,sheet.stayRule);
          return l.stopR1&&next.stopR1?{...l,stopTop:next.stopTop,stopBottom:next.stopBottom}:next;
        })};
        // Removing the last stay must not flip an already placed inner door.
        const hand=sheet.fixingPlan?.innerDoor?.config;
        const keepInner=hand&&!restore&&!controls.leaves.some(l=>l.stopR1)&&!d.fixingSettings?.innerDoor;
        return {fixingSettings:{...(d.fixingSettings??sheet.fixingPlan?.settings??defaultFixing),
          ...(keepInner?{innerDoor:hand}:{}),structure:{...structure,controls}}};
      }
      case "vent":return ventRemoval?.error?undefined:ventRemoval?.patch;
      case "stock":return lockPatch(sheet,d,"stock");
      case "foam":return toggleFoam(d,!foam);
      case "brace":return setBraces(d,sheet,true);
      case "lock":return variant&&lockVariantPatch(d,sheet,variant);
      case "restore":return restoreRow(d,action.entry);
      case "remove":return removal?lockPatch(sheet,d,all?"none":"stock",1,all?undefined:action.row.id):
          editRow(d,action.row,{type:"remove",id:action.row.id});
      case "replace":if(!choice)return;
        return editRow(d,action.row,{type:"replace",id:action.row.id,target:choice,qty:action.row.perUnit});
      case "quantity":if(+qty>0&&+qty<=10000)
        return editRow(d,action.row,{type:"quantity",id:action.row.id,qty:+qty*qtyStep});
    }
  }
  const patch=plan();
  const [preview,setPreview]=useState<{key:string;sheet?:Sheet;error?:string;conflict?:string}>();
  const [attempt,retry]=useState(0);
  const key=JSON.stringify([editor.project,d,patch,attempt]);
  useEffect(()=>{
    if(!patch)return;
    const controller=new AbortController(),{signal}=controller;
    const timer=setTimeout(()=>previewAssembly(editor.project,{...d,...patch},signal)
      .then(after=>{
        if(!signal.aborted)setPreview({key,sheet:after,conflict:editConflict(sheet,d,after,{...d,...patch},records)});
      })
      .catch(err=>{if(!signal.aborted)setPreview({key,error:err.message||"暂时无法核对，请重试"});}),140);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[key]);
  const result=preview?.key===key?preview:undefined;
  const after=result?.sheet;
  const otherRows=(s:Sheet)=>type==="placement"?{...s,rows:s.rows.filter(r=>r.assemblyRole!=="stay")}:s;
  const delta=after?difference(otherRows(sheet),otherRows(after)):[];
  const stayConflict=((action.type==="stay"&&action.restore)||(type==="placement"&&addsPosition))&&sheet.fixingPlan?.innerDoor?"请先移除内门组件，再恢复门限位器。":"";
  const expected=type==="placement"&&changeStops?desired:type==="stay"?currentEnds.map((ends,index)=>
    action.index!==index?ends:action.restore?[...new Set([...ends,action.end])]:ends.filter(end=>end!==action.end)):undefined;
  const actual=after?.structurePlan?.controls;
  const installed=actual?.config.leaves.map(l=>l.stopR1?stayEnds(l):[])??[];
  const conflict=actual?.issues?.find(v=>!core?.controls?.issues?.includes(v));
  const kits=actual?.kits?.filter(k=>k.name===(actual.innerGuide?.link??after?.stayRule?.name))
    .reduce((n,k)=>n+k.perUnit,0)??0;
  const billed=after?.rows.filter(v=>!v.depth&&v.assemblyRole==="stay");
  const stayIssue=after&&expected&&(
    count(expected)!==count(installed)||expected.some((ends,i)=>ends.some(e=>!installed[i]?.includes(e)))||
    conflict||kits!==count(expected)||
    (billed?.length||sheet.rows.some(r=>!r.depth&&r.assemblyRole==="stay"))&&
      billed?.reduce((n,k)=>n+k.perUnit,0)!==count(expected))?
      conflict||"门限位器联动数量与本柜安装位置不一致，请重新核对。":"";
  const problem=stayConflict||stayIssue||ventRemoval?.error||result?.error||result?.conflict;
  const risk=(deleting&&(after?.warnings[0]||after?.hingePlan?.issue))||after?.lockPlan?.find(l=>l.issue)?.issue||
    (after?.lockPlan?.some(l=>l.check&&!l.confirmed)?"双门小方锁须由技术岗逐把核对锁舌搭接。":"")||
    after?.structurePlan?.panels?.issues[0]||
    after?.fixingPlan?.issues[0]||(after?.structurePlan?.panels?.pending.length?"图纸孔组需技术核对":"");
  const target=action.type==="detach"?action.name:action.type==="lifter"?action.name:action.type==="stay"?action.name:action.type==="vent"?action.name:type==="foam"?"发泡条":type==="noLock"?lockLabel(sheet):row?.name??"配件";
  const title=deleting?"删除 "+target+"？":type==="stay"?"恢复 "+target+"？":type==="foam"?"恢复发泡条":titles[type];
  const summary=deleting?"只从本柜删除，原物料和价格保留。":row?.name??(type==="lock"?lockSummary(sheet):
    action.type==="restore"?action.entry.label:sheet.spec.model+" · "+sheet.spec.width+" × "+sheet.spec.height+" × "+sheet.spec.depth+" mm");
  const changed=type!=="quantity"||+qty*qtyStep!==row?.perUnit;
  return <Dialog open onOpenChange={open=>{if(!open)close();}}>
    <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog asm-dialog" data-lock-picker={type==="lock"||undefined}
      closeLabel={type==="lock"?"关闭选择门锁":undefined} title={title} description={summary}
      onOpenAutoFocus={e=>{
        if(type!=="lock"||!(e.target instanceof HTMLElement))return;
        const button=e.target.querySelector<HTMLElement>('.asm-lock-row[aria-pressed=true], .asm-lock-modes button[aria-pressed=true]')??
          e.target.querySelector<HTMLElement>('.asm-lock-search input');
        if(button){e.preventDefault();button.focus({preventScroll:true});}
      }}
      onEscapeKeyDown={e=>{if(type==="lock"&&e.isComposing)e.preventDefault();}}
      onCloseAutoFocus={e=>{if(type==="lock"){e.preventDefault();restoreLockFocus();}}}>
      <div className="asm-body">
        {type==="placement"&&<div className="asm-stop-choices">
          {desired.map((ends,i)=><div key={i} role="group" aria-label={desired.length===1?"安装位置":i?"左门":"右门"}>
            <span>{desired.length===1?"安装位置":i?"左门":"右门"}</span>
            {([["仅上",["top"]],["仅下",["bottom"]],["上下",["top","bottom"]],["不装",[]]] as const).map(([label,points])=>
              <button type="button" key={label} aria-pressed={ends.length===points.length&&points.every(p=>ends.includes(p))}
                disabled={label!=="仅上"&&label!=="不装"&&(sheet.stayRule?.revision??1)<2}
                onClick={()=>changeEnds(old=>old.map((v,j)=>j===i?[...points]:v))}>{label}</button>)}
          </div>)}
        </div>}
        {type==="lock"&&<LockPicker sheet={sheet} records={records} variants={variants}
          preview={choice===undefined?sheet:after} choice={variant} choose={choose} error={result?.error}/>}
        {removal&&<div className="asm-variants" role="group" aria-label="删除范围">
          <button type="button" onClick={()=>setAll(false)} aria-pressed={!all}><span><b>仅删除当前型号</b><small>换规格仍按规则选其他锁</small></span></button>
          <button type="button" onClick={()=>setAll(true)} aria-pressed={all}><span><b>本柜不装锁</b><small>改尺寸也不装锁和锁杆</small></span></button>
        </div>}
        {type==="noLock"&&<p>本柜不装锁。改尺寸后也不带入锁和锁杆，可随时恢复标配。</p>}
        {alt&&<div className="asm-variants">{alt.map(p=><button type="button" aria-pressed={choice===p.id}
          key={p.id} onClick={()=>choose(p.id)}><span><b>{p.name}</b><small>{p.specification}</small></span><ChevronRight/></button>)}</div>}
        {type==="quantity"&&<div className="asm-stepper">
          <label htmlFor="asm-qty">{qtyStep===2?"每扇数量":"每台用量"}</label>
          <button type="button" aria-label="减少" disabled={+qty<=1} onClick={()=>setQty(String(+qty-1))}><Minus/></button>
          <input id="asm-qty" type="number" min={0} step={row?.unit==="米"?.001:1} value={qty} onChange={e=>setQty(e.target.value)}/>
          <button type="button" aria-label="增加" onClick={()=>setQty(String(+qty+1))}><Plus/></button>
          {qtyStep===2&&<span>双门共 {+qty*2} 件</span>}
        </div>}
        {type==="reset"&&<p>按当前规格重算标配，清除手动选配与装配定位，包括自定义门板和进线设置。保留板材和手动孔。</p>}
        {(type==="lock"||removal||type==="stock")&&Object.keys(d.lockRules??{}).length>0&&<p>换型会按新锁重算位置和自动孔。请重新核对原来的手动定位。</p>}
        <div className="asm-impact" role="status">
          {type==="lock"&&after?.spec.model==="AE-202"&&after.lockPlan?.some(l=>l.kind==="MS813")&&!risk&&
            <p>小方锁装在右侧主动门，开孔前需逐把核对锁舌搭接。</p>}
          {problem?<p className="mat-warning">{problem}</p>:!patch?type==="quantity"?"请输入大于零的用量":type==="lock"?"选择锁型可预览装配与开孔变化，应用后才会修改本柜。":"选择后预览本柜变化":
            !after?<WorkProgress label="正在核对装配与开孔…" delayed />:<>
            <strong>本柜变化</strong>
            {action.type==="detach"&&<span>{action.impact}</span>}
            {type==="vent"&&<span>移除 {target} × 1 组</span>}
            {type==="placement"&&<span>门限位器 {count(currentEnds)} {stayUnit} → {count(desired)} {stayUnit}</span>}
            {type==="stay"&&!delta.length&&<span>{deleting?"移除":"恢复"} {target} × 1 {stayUnit}</span>}
            {type==="lifter"&&!delta.length&&<span>移除 {target} × 1 件</span>}
            {delta.length?delta.map((v,i)=><span key={i}>{v}</span>):type!=="placement"&&type!=="detach"&&type!=="stay"&&type!=="lifter"&&type!=="vent"&&<span>{type==="lock"?"锁型不变，更新选型方式并重置锁具定位":"更新本柜装配设置"}</span>}
            {risk&&<p className="mat-warning">{risk}</p>}
            {d.holes.length>0&&<small>保留 {d.holes.length} 个手动孔</small>}
          </>}
          {type==="lock"&&result?.error&&<Button type="button" size="sm" variant="secondary" onClick={()=>retry(n=>n+1)}>重新核对</Button>}
        </div>
      </div>
      <footer><Button type="button" variant="secondary" onClick={close}>取消</Button>
        <Button type="button" data-delete={deleting||undefined} disabled={!after||!!problem||!patch||!changed} onClick={()=>{
          if(!patch||!after)return;
          if(deleting){
            onDeleted(target);
            select("");
          }else if(action.type==="stay")select(controlId({item:"stop",index:action.index,end:action.end}));
          else if(type==="placement"){
            const index=desired.findIndex(v=>v.length);
            select(index<0?"":controlId({item:"stop",index,end:desired[index][0]}));
          }else if(type==="reset")select("");
          else if(type==="lock"||type==="stock")select(after.lockPlan?.[0]?.id??"");
          editor.apply(patch);close();
        }}>
          {deleting?"确认删除":type==="reset"||type==="brace"||type==="restore"||type==="stock"||type==="stay"?"确认恢复":"应用到本柜"}
        </Button></footer>
    </DialogContent>
  </Dialog>;
}
