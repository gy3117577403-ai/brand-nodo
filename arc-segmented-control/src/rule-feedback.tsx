import {useRef,useState,type ReactNode} from "react";
import {Check,ChevronRight,Flag,TriangleAlert} from "lucide-react";
import Button from "./arc/button/button";
import {Dialog,DialogContent} from "./arc/dialog/dialog";
import "./rule-feedback.css";

type Link={label:string;run:()=>void;stay?:boolean};
export type Reason={title:string;detail?:ReactNode;links?:Link[]};
type Guide={
  subject:string; reasons:Reason[]; pending?:boolean; saveReasons?:Reason[];
  history?:()=>void; record?:ReactNode; report?:()=>void; inspect?:(open:boolean)=>void; resolved?:string;
};
type Notice="confirm"|"save"|"record";
export const step=(label:string,run:()=>void,stay=false):Link=>({label,run,stay});
export const details=(title:string,detail:ReactNode,...links:Link[]):Reason=>({title,detail,links});
export function uniqueReasons(reasons:Reason[]){
  return [...new Map(reasons.map(r=>[r.title,r])).values()];
}

// The editor owns the current result. Never retain a previous trial or a write callback in the dialog.
export function useRuleFeedback(guide:Guide){
  const [notice,set]=useState<{kind:Notice;failure?:string}>();
  const anchor=useRef<HTMLElement|null>(null);
  const destination=useRef<(()=>void)|undefined>(undefined);
  function show(kind:Notice="confirm",failure?:string){
    if(kind==="record"&&guide.history){guide.history();return;}
    anchor.current=document.activeElement as HTMLElement|null;
    destination.current=undefined;
    guide.inspect?.(kind==="confirm");
    set({kind,failure});
  }
  function leave(run?:()=>void){
    destination.current=run;
    guide.inspect?.(false);
    set(undefined);
  }
  function follow(link:Link){if(link.stay)link.run();else leave(link.run);}
  const record=notice?.kind==="record",saving=notice?.kind==="save";
  const reasons=uniqueReasons(saving&&guide.saveReasons?guide.saveReasons:guide.reasons);
  if(notice?.failure&&!reasons.some(r=>r.title===notice.failure))reasons.unshift({title:notice.failure});
  const pending=!!guide.pending&&!notice?.failure;
  const title=record?"确认记录":saving?"暂无法保存":pending?"正在核对":!reasons.length&&guide.resolved?"已重新核对":"暂无法确认";
  const dialog=<Dialog open={!!notice} onOpenChange={v=>{if(!v)leave();}}>
    <DialogContent className="arc-workbench-theme rule-feedback" title={title} description={guide.subject}
      closeLabel="关闭提示" onCloseAutoFocus={e=>{
        e.preventDefault();
        const run=destination.current;
        destination.current=undefined;
        if(anchor.current?.isConnected)anchor.current.focus({preventScroll:true});
        run?.();
      }}>
      <div className="rf-body" aria-live="polite" aria-busy={pending}>
        {record?guide.record:pending?<div role="status">正在读取当前规格的试装结果…</div>:
          reasons.length?<ol>{reasons.map((reason,i)=><li key={reason.title}>
            <span className="rf-number" aria-hidden>{String(i+1).padStart(2,"0")}</span>
            <div className="rf-reason">
              <strong>{reason.title}</strong>
              {reason.detail&&<div className="rf-detail">{reason.detail}</div>}
              {!!reason.links?.length&&<div className="rf-links">{reason.links.map(link=>
                <button type="button" key={link.label} onClick={()=>follow(link)}>{link.label}<ChevronRight size={14}/></button>)}</div>}
            </div>
          </li>)}</ol>:<div role="status">{guide.resolved||"未取得完整的核对结果，请重新读取当前规则。"}</div>}
      </div>
      <div className="rf-foot">
        {!pending&&!saving&&!record&&guide.report&&!!reasons.length&&
          <Button size="sm" variant="ghost" onClick={()=>leave(guide.report)}><Flag/>标记问题</Button>}
        <Button size="sm" onClick={()=>leave()}>知道了</Button>
      </div>
    </DialogContent>
  </Dialog>;
  return {show,dialog,pending:!!guide.pending};
}
export type Feedback=ReturnType<typeof useRuleFeedback>;

export function RuleButton({help,busy,blocked,done,save,label,action}:{
  help:Feedback;busy:boolean;blocked:boolean;done?:boolean;save?:boolean;label:string;action?:()=>void;
}){
  if(busy||help.pending&&!done)return <Button size="sm" disabled aria-busy>{busy?"提交中…":"核对中…"}</Button>;
  if(done)return <Button size="sm" variant="secondary" title="查看确认记录" onClick={()=>help.show("record")}><Check/>已确认</Button>;
  if(blocked||!action)return <Button size="sm" className="rf-blocked" variant="secondary" aria-haspopup="dialog"
    onClick={()=>help.show(save?"save":"confirm")}><TriangleAlert/>{save?"暂无法保存":"暂无法确认"}</Button>;
  return <Button size="sm" className={label==="确认无误"?"rf-confirm":undefined} onClick={action}>{label==="确认无误"&&<Check/>}{label}</Button>;
}
