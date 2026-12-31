import {useLayoutEffect,useRef,useState,type CSSProperties} from "react";
import {motionTokens} from "./arc/lib/motion-tokens";
import {Box,ArrowRight,Check,ChevronRight,LockKeyhole,RefreshCw} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import Button from "./arc/button/button";
import {Checkbox} from "./arc/checkbox/checkbox";
import Segments from "./arc/segmented-control/segmented-control";
import {SearchField} from "./arc/search-field/search-field";
import {materialRequest,PriceRequestError,type PriceRecord} from "./price-library-api";
import {cabinetName,cabinetView} from "./material-zone";
import type {Proposal} from "./material-management";
import {labels,states,type Data,type Subject} from "./mount-review";
import {partTitle} from "./part-review-data";
import {errorText} from "./standard-config";
import {canTrial,excludedModel,includesModel,matchesPreview,rangeText,sameTargets,scopeAllowed,targetLabel} from "./mount-scope-data";
import "./mount-scope.css";
import {details,RuleButton,step,useRuleFeedback,type Reason} from "./rule-feedback";

export type OpenScope=(item:PriceRecord,trigger:HTMLButtonElement,review?:()=>void)=>void;
export type ScopeTarget={item:PriceRecord;trigger:HTMLButtonElement;trialScope?:string;dirty?:boolean;review?:()=>void};
type Props={exitTrial:()=>void;tryOn:(scope:string)=>void;target:ScopeTarget;data:Data;list:Subject[];close:()=>void;refresh:()=>void;saved:(batch:number)=>void};

const cases=["AE-101:left","AE-101:right","AE-202"];
export function ScopeEditor({target,data,list,close,refresh,saved,tryOn,exitTrial}:Props){
  const {item,trigger,trialScope}=target;
  const [allowExit,approveExit]=useState(false);
  const exiting=useRef(false);
  const [origin]=useState(()=>{
    const rect=trigger.getBoundingClientRect();
    return {"--msr-x":rect.left+rect.width/2+"px","--msr-y":rect.top+rect.height/2+"px"} as CSSProperties;
  });
  const info=data.info,blocked=excludedModel(item);
  const [old]=useState(()=>cabinetView(data.items,info)(item).targets??[]);
  const [mode,choose]=useState(old.includes("*")?"all":old.length?"models":"pending");
  const [checked,set]=useState(()=>old.filter(t=>t!=="*"));
  const [query,search]=useState("");
  const [proposal,preview]=useState<Proposal>();
  const [busy,wait]=useState(false),[error,fail]=useState(""),[stale,conflict]=useState(false);
  const [open,show]=useState(true);
  const lock=useRef(false),completed=useRef<number|undefined>(undefined),reload=useRef(false);
  const body=useRef<HTMLDivElement>(null),back=useRef<HTMLButtonElement>(null);
  const height=useRef(0),resize=useRef<Animation|null>(null);
  const next=mode==="all"?["*"]:mode==="pending"?[]:checked;
  const same=sameTargets(old,next), allowed=scopeAllowed(item,info,next);
  const canPreview=allowed&&!same&&(mode!=="models"||checked.length>0);
  const match=(name:string)=>name.toLowerCase().includes(query.trim().toLowerCase());
  const families=info.families.filter(f=>f.active||checked.includes(f.code)||f.models.some(m=>checked.includes(m.code)));
  const visible=families.filter(f=>match(f.code+" "+f.name)||f.models.some(m=>match(m.code+" "+m.name)));
  const unknown=checked.filter(t=>!info.cabinetIndex[t]);
  const change=proposal?.plan.changes.find(c=>c.id===item.id)??proposal?.plan.changes[0];
  const current=list.filter(row=>row.item.id===item.id);
  const directed=canTrial(item,"AE-202");
  const fresh=directed&&!current.some(row=>row.scope==="AE-202");
  const offer=useRef("");
  const start=(scope:string)=>{if(!lock.current&&!stale){offer.current=scope;show(false);}};
  const enter=fresh&&mode==="models"&&checked.includes("AE-202");
  const mixed=enter&&!sameTargets(checked,[...old,"AE-202"]);
  const requiresDiscard=!!change&&!!target.dirty;
  const shown=change?.after.targets??next;
  const relevant=cases.filter(key=>{
    const model=key.split(":")[0];
    return current.some(row=>row.scope===key)||model!==blocked&&info.cabinetIndex[model]?.active&&includesModel(shown,info,model);
  });
  function toggle(k:string,on:boolean){
    const node=info.cabinetIndex[k],parent=node?.parent;
    const result=new Set(checked);
    if(!parent&&on)info.families.find(f=>f.code===k)?.models.forEach(m=>result.delete(m.code));
    if(parent&&result.delete(parent)){
      info.families.find(f=>f.code===parent)?.models.forEach(m=>{if(m.active&&m.code!==blocked)result.add(m.code);});
    }
    if(on)result.add(k);else result.delete(k);
    set([...result]);fail("");
  }
  useLayoutEffect(()=>{
    if(body.current)body.current.scrollTop=0;
    if(proposal)back.current?.focus({preventScroll:true});
  },[proposal]);
  // Keep text at its normal size when the preview or the selection changes height.
  useLayoutEffect(()=>{
    const box=body.current?.closest<HTMLElement>(".ms-range");
    if(!box||!open)return;
    const from=resize.current?.playState==="running"?box.offsetHeight:height.current;
    resize.current?.cancel();
    height.current=box.offsetHeight;
    if(!from||from===height.current||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    resize.current=box.animate([{height:from+"px"},{height:height.current+"px"}],
      {duration:motionTokens.duration.standard*1000,easing:"cubic-bezier("+motionTokens.ease.standard.join(",")+")"});
  },[mode,proposal,checked,query,error,open]);
  async function submit(){
    if(lock.current||stale||!open||!canPreview||(requiresDiscard&&!allowExit))return;
    lock.current=true;wait(true);fail("");
    try{
      if(proposal){
        const result=await materialRequest<{id:number}>("apply",{...proposal.input,check:proposal.plan.check});
        completed.current=result.id;
        show(false);
      }else{
        const input={action:"scope",ids:[item.id],mode:mode==="all"?"all":"replace",targets:next};
        const plan=await materialRequest<Proposal["plan"]>("preview",input);
        if(!matchesPreview(plan,item,info,next,data.items)){
          conflict(true);fail("物料或适用柜型已变化，请重新读取后核对。");
        }else {approveExit(false);preview({input,plan});}
      }
    }catch(e){
      conflict(e instanceof PriceRequestError&&e.status===409);
      fail(errorText(e));
      if(proposal)help.show("confirm",errorText(e));
    }finally{lock.current=false;wait(false);}
  }
  const dismiss=()=>{if(!lock.current)show(false);};
  const limited=blocked==="AE-202"?"单开门":"双开门";
  const reasons:Reason[]=[];
  const editRange=step("返回修改",()=>{preview(undefined);fail("");});
  if(requiresDiscard&&!allowExit)reasons.push(details("当前试装有未保存的调整",
    "同步会放弃本次调整。可先取消并保留试装，或核实后自行勾选放弃调整。",editRange));
  if(mixed)reasons.push(details("双开门试装与原柜型变更需分开处理","请仅保留新增的双开门，再单独修改其他柜型。",editRange));
  if(!canPreview)reasons.push(details(same?"适用柜型未变化":"当前柜型范围不适用",
    blocked?"此物料在 AE 箱中仅适用于"+limited+"。":"请核对所选柜型及其启用状态。",editRange));
  const help=useRuleFeedback({subject:partTitle(item)+" · 适用柜型",reasons});
  return <Dialog open={open} onOpenChange={value=>{if(!value)dismiss();}}>
    <DialogContent className="arc-workbench-theme mr-sub ms-range" style={origin} title={change?"确认适用柜型":"适用柜型"}
      closeLabel="关闭适用柜型" aria-describedby={undefined}
      onPointerDownOutside={e=>e.preventDefault()}
      onOpenAutoFocus={e=>{
        e.preventDefault();body.current?.focus({preventScroll:true});
        height.current=body.current?.closest<HTMLElement>(".ms-range")?.offsetHeight??0;
      }}
      onCloseAutoFocus={e=>{
        e.preventDefault();
        if(trigger.isConnected)trigger.focus({preventScroll:true});
        close();
        if(exiting.current)exitTrial();
        else if(offer.current)tryOn(offer.current);
        else if(completed.current!=null)saved(completed.current);
        else if(reload.current)refresh();
      }}
      onEscapeKeyDown={e=>{
        e.preventDefault();
        if(lock.current)return;
        if(proposal&&!stale)preview(undefined);
        else if(query&&!stale)search("");
        else dismiss();
      }}>
      <div className="msr-stage" onKeyDown={e=>e.stopPropagation()}>
        <div className="msr-scroll" tabIndex={-1} ref={body}>
          <div className="msr-id">
            <strong>{partTitle(item)}</strong><span>{item.kind==="accessory"?"自制件":"采购件"}</span>
            <small>{[item.code,item.specification].filter(Boolean).join("　·　")}</small>
          </div>
          {!change?<div className="msr-section" inert={busy||stale} key="edit">
            <Segments label="适用方式" fullWidth value={mode} onValueChange={v=>{choose(v);fail("");}}
              options={[{value:"models",label:"指定柜型"},{value:"all",label:"通用",disabled:!!blocked||directed},
                {value:"pending",label:"柜型待分类",disabled:!!blocked}]}/>
            {mode==="models"&&<>
              {families.length>4&&<SearchField label="搜索柜型" clearLabel="清空搜索" value={query}
                onValueChange={search} placeholder="搜索系列或柜型"/>}
              <div className="msr-families">
                {visible.map(f=>{
                  const group=checked.includes(f.code),limitedSeries=!!blocked&&(info.cabinetIndex[blocked]?.parent||"AE")===f.code;
                  return <section key={f.code} className="msr-family">
                    <div className="msr-row msr-parent">
                      <strong>{cabinetName(f)}</strong>
                      {directed&&f.code==="AE"&&!group?<small>按柜型试装</small>:<Checkbox label="全系列" aria-label={cabinetName(f)+"全系列"} checked={group}
                        disabled={!group&&(!f.active||limitedSeries)} onCheckedChange={v=>toggle(f.code,!!v)}/>}
                    </div>
                    {f.models.filter(m=>m.active||checked.includes(m.code)||group).map(m=>{
                      const direct=checked.includes(m.code),forbidden=m.code===blocked;
                      const disabled=(!f.active||!m.active||forbidden)&&!direct&&!group;
                      return <div key={m.code} className="msr-row" data-selected={direct||group} data-restricted={forbidden||undefined}>
                        <Checkbox label={cabinetName(m)} checked={direct||group} disabled={disabled}
                          onCheckedChange={v=>toggle(m.code,!!v)}/>
                        {forbidden?<span className="msr-lock"><LockKeyhole size={13}/>不适用</span>:
                          !m.active||!f.active?<small>已停用</small>:
                          trialScope==="AE-202"&&m.code==="AE-202"?
                            !fresh||direct||group?<small>当前试装</small>:
                            <Button className="msr-open" type="button" size="sm" variant="secondary"
                              onClick={()=>{exiting.current=true;show(false);}}>退出试装</Button>:
                          directed&&m.code==="AE-202"?<Button disabled={mixed} className="msr-open" type="button" size="sm" variant="secondary"
                            onClick={()=>start("AE-202")}><Box size={14}/>试装</Button>:
                          <small>{m.code==="AE-101"?"左开门、右开门":m.code==="AE-202"?"双门":"仅维护选料范围"}</small>}
                      </div>;
                    })}
                    {group&&<small className="msr-hint">全系列包含以后新增的柜型</small>}
                  </section>;
                })}
                {unknown.map(key=><Checkbox key={key} label={targetLabel(key,info)} checked onCheckedChange={()=>toggle(key,false)}/>)}
                {!visible.length&&!unknown.length&&<span className="msr-hint">没有匹配的柜型</span>}
              </div>
            </>}
            {fresh&&mode==="models"&&<small className="msr-note">{mixed?"试装只添加双开门，原柜型请单独变更。":"试装不更改物料范围。保存柜型规则时再同步。"}</small>}
            {blocked?<div className="msr-limit"><LockKeyhole size={14}/>此物料在 AE 箱中仅适用于{limited}。{!allowed&&next.length>0?"已有范围超出装配限制，请收窄后再保存。":""}</div>:
              mode!=="models"&&<div className="msr-hint">{mode==="all"?"适用于全部系列及后续新增柜型，安装条件仍需单独核对。":"清空关联后，物料退出 AE 规则库与新选配。"}</div>}
            {checked.length>0&&mode==="models"&&families.length>1&&<small>已选　{rangeText(checked,info)}</small>}
          </div>:<div className="msr-section" key="preview">
            <div className="msr-diff">
              <div><small>当前物料组</small><strong>{rangeText(old,info)}</strong></div><ArrowRight size={16}/>
              <div><small>变更后</small><strong>{rangeText(change.after.targets,info)}</strong></div>
            </div>
            <div className="msr-scenes">
              {relevant.map(key=>{
                const existing=current.find(row=>row.scope===key);
                const keep=includesModel(shown,info,key.split(":")[0]);
                return <div key={key} className="msr-row">
                  <span>{labels[key]}</span>
                  <span data-effect={!keep?"remove":!existing?"add":"keep"}>{!keep?"移出 · 保留记录":
                    existing?"保留 · "+states[existing.state]:"加入 · 重新读取规则"}</span>
                </div>;
              })}
              {!relevant.length&&<small>未涉及当前 AE 装配场景</small>}
            </div>
            {requiresDiscard&&<Checkbox label="同步时放弃本次未保存的试装调整" checked={allowExit} onCheckedChange={v=>approveExit(!!v)}/>}
            <small>仅更新选料范围。已有校正和记录保留，新柜型不沿用其他柜型的核对结果。</small>
            {Object.values(change.refs).some(n=>n>0)&&<small>历史关联　报价 {change.refs.quotes}　核算 {change.refs.receipts}　草稿 {change.refs.drafts}　工程 {change.refs.projects}</small>}
          </div>}
        </div>
        {error&&<div className="msr-error" role="alert">{error}</div>}
        <div className="msr-actions">
          <Button type="button" size="sm" ref={back} variant="secondary" disabled={busy}
            onClick={()=>{if(proposal&&!stale){preview(undefined);fail("");}else dismiss();}}>{proposal&&!stale?"返回修改":"取消"}</Button>
          {stale?<Button type="button" size="sm" onClick={()=>{reload.current=true;dismiss();}}><RefreshCw size={14}/>重新读取</Button>:
            change&&reasons.length?<RuleButton help={help} busy={busy} blocked label="暂无法确认"/>:
            <Button type="button" size="sm" loading={busy} disabled={!canPreview||busy||mixed||(requiresDiscard&&!allowExit)} onClick={enter&&!change?()=>start("AE-202"):submit}>
              {change?<><Check size={15}/>确认同步</>:<>{enter?trialScope==="AE-202"?"返回核对":"进入试装":"预览变更"}<ChevronRight size={15}/></>}</Button>}
        </div>
      </div>
      {help.dialog}
    </DialogContent>
  </Dialog>;
}
