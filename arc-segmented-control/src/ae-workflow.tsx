import {Repair,type RepairInput} from "./ae-repairs";
import type {PriceRecord} from "./price-library-api";
import {createContext,useContext,useEffect,useRef,useState} from "react";
import {ArrowRight,CheckCircle2,CircleAlert,RotateCw} from "lucide-react";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import {Button} from "./arc/button/button";
import {Badge} from "./arc/badge/badge";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import type {Note} from "./cabinet-review";
import type {CabinetView} from "./engineering-cabinet-views";
import {actions,blocks,ignored,type Problem} from "./ae-issues";
import "./ae-workflow.css";

export type CameraState={az:number;pitch:number;zoom:number;x:number;y:number;z:number;focus?:{x:number;y:number}};
export type ViewMemory={capture?:()=>CameraState;restore?:CameraState;startup?:CameraState};
type Work={visit:(q:Problem)=>void;finish:()=>void;track:(q?:Problem)=>void;openPlate:()=>void;flow:import("./hole-flow").HoleFlow;moving:(on:boolean)=>void;camera:ViewMemory;report:(rows:Note[],records:PriceRecord[])=>void;error:(message:string)=>void;show:()=>void;showIgnored:()=>void;
  next?:Problem;ready:()=>void;issues:Problem[];back:()=>void;fixing?:Problem};
export const WorkContext=createContext<Work|null>(null);
export const useWork=()=>useContext(WorkContext);
export type Origin={point?:string;camera?:CameraState;list?:number;view:CabinetView;face?:string;part:string;action?:"save"|"holes"|"drawings"|"change";scroll:number;spec:string};
export function IssueList({rows,open,showIgnored,dismiss,resolve,again,proceed,label,busy,repair}:{
  repair?:RepairInput;rows:Problem[];open:boolean;showIgnored?:boolean;dismiss:()=>void;resolve:(p:Problem)=>void;again:()=>void;
  proceed?:()=>void;label:string;busy:boolean;
}){
  const work=useWork()!;
  const flow=work.flow;
  const [tab,choose]=useState("all"),[cursor,select]=useState(0);
  const [batch,confirm]=useState<Problem[]>([]);
  const scroller=useRef<HTMLDivElement>(null),pos=useRef(0);
  const pending=rows.filter(p=>!ignored(p)),archived=rows.filter(ignored);
  const errors=pending.filter(blocks).length;
  const list=tab==="ignored"?archived:tab==="all"?pending:pending.filter(p=>(tab==="error")===blocks(p));
  const available=pending.filter(p=>p.finding||p.fit&&p.fit.kind!=="process");
  const active=Math.min(cursor,Math.max(0,list.length-1));
  function switchTab(v:string){choose(v);select(0);pos.current=0;if(scroller.current)scroller.current.scrollTop=0;}
  useEffect(()=>{
    if(open&&showIgnored)switchTab("ignored");
    else if(open&&scroller.current)scroller.current.scrollTop=pos.current;
    else confirm([]);
  },[open]);
  useEffect(()=>{
    if(!open||busy||batch.length)return;
    const key=(e:KeyboardEvent)=>{
      if((e.target as Element)?.closest?.('input,textarea,select')||!list.length||e.defaultPrevented)return;
      if(e.key==="ArrowDown"||e.key==="ArrowUp"){
        const next=(active+(e.key==="ArrowUp"?-1:1)+list.length)%list.length;
        e.preventDefault();select(next);
        (scroller.current?.children[next] as HTMLElement)?.focus({preventScroll:true});
        scroller.current?.children[next]?.scrollIntoView({block:"nearest"});
      }else if(e.key==="Enter"&&!(e.target as Element).closest("button")){
        e.preventDefault();resolve(list[active]);
      }
    };
    document.addEventListener("keydown",key);
    return ()=>document.removeEventListener("keydown",key);
  });
  useEffect(()=>{
    if(!open||busy||list.length||tab==="all")return;
    if(tab==="ignored"&&archived.length===0||tab!=="ignored"&&pending.length)switchTab("all");
  },[open,busy,tab,list.length,archived.length,pending.length]);
  return <Dialog open={open} onOpenChange={v=>{if(!v)dismiss();}}>
    <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog ae-issue-dialog hole-review-dialog"
      title={busy?"正在核对本柜":rows.length?"问题清单":"已完成检查"} closeLabel="关闭问题清单"
      description={busy?"正在检查装配和板面孔位":errors?errors+" 项需处理 · 可继续编辑草稿":pending.length?"可继续操作 · 点击问题查看位置":"当前没有待处理项"}>
      {rows.length>0&&<SegmentedControl label="筛选问题" fullWidth value={tab} onValueChange={switchTab}
        options={[{value:"all",label:"全部待办 "+pending.length},{value:"error",label:"生成前 "+errors},{value:"check",label:"提示 "+(pending.length-errors)},{value:"ignored",label:"已忽略 "+archived.length}]}/>}
      <div className="ae-issues" ref={scroller} onScroll={e=>pos.current=e.currentTarget.scrollTop}>
        {list.map((q,i)=>{
          const similar=q.finding?available.filter(p=>p.finding?.code===q.finding!.code):
            q.fit&&q.fit.kind!=="process"?available.filter(p=>p.fit?.code===q.fit!.code):[];
          return <div key={q.fit?.key??q.finding?.key??q.title+"-"+i} className="ae-issue" tabIndex={i===active?0:-1}
            onFocus={()=>select(i)} data-point={q.point} onClick={e=>{
              if(!busy&&(q.point||q.fit)&&!(e.target as Element).closest("button"))resolve(q);
            }}>
            <div><strong>{q.title}</strong>
              <div className="ae-sub"><Badge size="sm" tone={ignored(q)?"neutral":q.level==="冲突"||q.level==="阻断"?"danger":q.level==="提醒"?"neutral":"warning"}>
                {ignored(q)?"已忽略":q.level}</Badge>{q.detail}</div>
              {repair&&!q.finding&&!q.fit&&<Repair input={repair} problem={q}/>}</div>
            <div className="hr-actions">
              {(q.finding||q.fit&&q.fit.kind!=="process")&&flow.canEdit&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>flow.accept([q],!ignored(q))}>{ignored(q)?"恢复":"忽略"}</Button>}
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={()=>resolve(q)}>{q.action??actions[q.go]}<ArrowRight size={14}/></Button>
              {!ignored(q)&&flow.canEdit&&similar.length>1&&similar[0]===q&&<button type="button" disabled={busy} onClick={()=>confirm(similar)}>忽略同类 {similar.length} 项</button>}
            </div>
          </div>;
        })}
        {!busy&&!list.length&&<div className="ae-sub"><CheckCircle2 size={17}/>{tab==="ignored"?"暂无忽略记录":"没有待处理项"}</div>}
      </div>
      {batch.length>0?<div className="hr-confirm">
        <span>仅忽略本柜这 {batch.length} 项，保留孔和配件。几何变化后重新检查。</span>
        <Button size="sm" variant="ghost" onClick={()=>confirm([])}>取消</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={()=>{flow.accept(batch);confirm([]);}}>确认忽略</Button>
      </div>:<div className="eng-config-dialog-actions">
        {flow.canEdit&&tab!=="ignored"&&available.length>0&&<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>confirm(available)}>忽略全部可忽略项 ({available.length})</Button>}
        {flow.canEdit&&tab==="ignored"&&archived.length>0&&<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>flow.accept(archived,false)}>全部恢复</Button>}
        <Button type="button" variant="secondary" size="sm" onClick={again} loading={busy}><RotateCw size={14}/>重新检查</Button>
        <Button type="button" variant={proceed?"ghost":"secondary"} size="sm" onClick={()=>{dismiss();if(!proceed&&!errors&&flow.manual.length)work.openPlate();}}>{proceed?"返回编辑":errors?"稍后处理":flow.manual.length?"继续开孔":"关闭"}</Button>
        {proceed&&!busy&&<Button type="button" className="eng-primary-action" variant="primary" size="sm" disabled={busy} onClick={proceed}>{label}</Button>}
      </div>}
    </DialogContent>
  </Dialog>
}

export function IssueButton(){
  const work=useWork();
  if(!work)return null;
  const count=work.issues.filter(p=>!ignored(p)&&p.level!=="提醒").length;
  return work.fixing?<Button size="sm" variant="secondary" onClick={work.back} title={work.fixing.title}>复查并返回</Button>:
    (count||work.issues.some(ignored))?<button type="button" className="ae-issue-button" data-risk={work.issues.some(blocks)||undefined}
      onClick={work.show} aria-haspopup="dialog"><CircleAlert size={15}/>{count?"问题 "+count:"已忽略 "+work.issues.filter(ignored).length}</button>:null;
}
