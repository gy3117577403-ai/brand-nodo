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
import {actions,blocks,type Problem} from "./ae-issues";
import "./ae-workflow.css";

export type CameraState={az:number;pitch:number;zoom:number;x:number;y:number;z:number;focus?:{x:number;y:number}};
export type ViewMemory={capture?:()=>CameraState;restore?:CameraState};
type Work={moving:(on:boolean)=>void;camera:ViewMemory;report:(rows:Note[],records:PriceRecord[])=>void;error:(message:string)=>void;show:()=>void;
  next?:Problem;ready:()=>void;issues:Problem[];back:()=>void;fixing?:Problem};
export const WorkContext=createContext<Work|null>(null);
export const useWork=()=>useContext(WorkContext);
export type Origin={camera?:CameraState;list?:number;view:CabinetView;face?:string;part:string;action?:"save"|"holes"|"drawings"|"change";scroll:number;spec:string};
export function IssueList({rows,open,dismiss,resolve,again,proceed,label,busy,repair}:{
  repair?:RepairInput;rows:Problem[];open:boolean;dismiss:()=>void;resolve:(p:Problem)=>void;again:()=>void;
  proceed?:()=>void;label:string;busy:boolean;
}){
  const [tab,choose]=useState("all");
  const scroller=useRef<HTMLDivElement>(null),pos=useRef(0);
  const errors=rows.filter(blocks).length;
  const list=rows.filter(p=>tab==="all"||(tab==="error")===blocks(p));
  useEffect(()=>{if(open&&scroller.current)scroller.current.scrollTop=pos.current;},[open]);
  useEffect(()=>{if(!list.length&&tab!=="all")choose("all");},[list.length,tab]);
  return <Dialog open={open} onOpenChange={v=>{if(!v)dismiss();}}>
    <DialogContent className="arc-workbench-theme eng-theme eng-config-dialog ae-issue-dialog"
      title={busy?"正在核对本柜":rows.length?"问题清单":"已完成检查"} closeLabel="关闭问题清单"
      description={busy?"正在检查装配和板面孔位":errors?errors+" 项需解决 · 可继续编辑草稿":rows.length?"请核对相关工艺和提示":"当前没有待处理项"}>
      {rows.length>0&&<SegmentedControl label="筛选问题" fullWidth value={tab} onValueChange={v=>{choose(v);pos.current=0;if(scroller.current)scroller.current.scrollTop=0;}}
        options={[{value:"all",label:"全部 "+rows.length},{value:"error",label:"需解决 "+errors},{value:"check",label:"待核及提醒 "+(rows.length-errors)}]}/>}
      <div className="ae-issues" ref={scroller} onScroll={e=>pos.current=e.currentTarget.scrollTop}>
        {list.map((q,i)=><div key={q.title+"-"+i} className="ae-issue">
          <div><strong>{q.title}</strong><div className="ae-sub"><Badge size="sm" tone={blocks(q)?"danger":q.level==="提醒"?"neutral":"warning"}>{q.level}</Badge>{q.detail}</div>{repair&&<Repair input={repair} problem={q}/>}</div>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={()=>resolve(q)}>{q.action??actions[q.go]}<ArrowRight size={14}/></Button>
        </div>)}
        {!busy&&!list.length&&<div className="ae-sub"><CheckCircle2 size={17}/>没有待处理项</div>}
      </div>
      <div className="eng-config-dialog-actions">
        <Button type="button" variant="ghost" size="sm" onClick={dismiss}>{rows.length?"稍后处理":"关闭"}</Button>
        <Button type="button" variant="secondary" size="sm" onClick={again} loading={busy}><RotateCw size={14}/>重新检查</Button>
        {proceed&&!busy&&<Button type="button" className="eng-primary-action" variant="primary" size="sm" disabled={busy} onClick={proceed}>{label}</Button>}
      </div>
    </DialogContent>
  </Dialog>
}

export function IssueButton(){
  const work=useWork();
  if(!work)return null;
  const count=work.issues.filter(p=>p.level!=="提醒").length;
  return work.fixing?<Button size="sm" variant="secondary" onClick={work.back} title={work.fixing.title}>复查并返回</Button>:
    count?<button type="button" className="ae-issue-button" data-risk={work.issues.some(blocks)||undefined}
      onClick={work.show} aria-haspopup="dialog"><CircleAlert size={15}/>问题 {count}</button>:null;
}
