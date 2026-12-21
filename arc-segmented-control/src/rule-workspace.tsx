import {useLayoutEffect,useRef,type ReactNode,type RefObject} from "react";
import {ChevronRight,Undo2} from "lucide-react";
import {RuleButton,type Feedback} from "./rule-feedback";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import "./mount-base-rule.css";
import "./rule-workspace.css";

const sections=[{value:"place",label:"安装位置"},{value:"size",label:"尺寸规则"},{value:"check",label:"装配核对"}] as const;
export type RuleSection=typeof sections[number]["value"];

// The scene and editing session live above the three sections. The body alone
// changes on a tab switch, so a pending edit never depends on a mounted input.
export function RulePanel({tab,select,meta,children,scroll,tools,locked,style=""}:{
  tab:RuleSection;select:(key:RuleSection)=>void;meta?:ReactNode;tools?:ReactNode;children:ReactNode;
  scroll?:RefObject<HTMLDivElement|null>;style?:string;locked?:boolean;
}){
  const local=useRef<HTMLDivElement>(null),body=scroll??local;
  useLayoutEffect(()=>{body.current?.scrollTo({top:0});},[tab,body]);
  return <aside className={"br-panel "+style}>
    <div className="br-tabs"><Segments fullWidth label="装配规则" options={sections.map(v=>({...v,disabled:locked}))} value={tab}
      onValueChange={v=>{if(v!==tab)select(v as RuleSection);}}/></div>
    {tools}
    <div className="br-content" ref={body}>
      <div className="br-fields" key={tab}>{children}</div>
    </div>
    {meta&&<div className="br-meta">{meta}</div>}
  </aside>;
}
export function RuleActions({tab,select,changed,busy,undo,save,confirm,done,saveLabel="保存生效",blocked,unavailable,help,editOnly}:{
  tab:RuleSection;select:(key:RuleSection)=>void;changed:boolean;busy:boolean;
  undo:()=>void;save:()=>void;confirm?:()=>void;done?:boolean;saveLabel?:string;blocked?:boolean;unavailable?:boolean;
  help:Feedback;editOnly?:boolean;
}){
  return changed?<><Button variant="ghost" size="sm" disabled={busy} onClick={undo}><Undo2/>撤销修改</Button>
    {tab==="check"&&!editOnly&&!blocked&&<RuleButton help={help} busy={busy} blocked label="暂无法确认"/>}
    <RuleButton help={help} busy={busy} blocked={!!blocked} save action={save} label={saveLabel}/></>:
    tab!=="check"?<Button variant="secondary" size="sm" disabled={busy} onClick={event=>{
      const tabs=event.currentTarget.closest(".br-editor")?.querySelector(".br-tabs");
      select("check");
      requestAnimationFrame(()=>tabs?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus({preventScroll:true}));
    }}>查看核对<ChevronRight/></Button>:
    editOnly?<Button variant="secondary" size="sm" disabled={busy} onClick={()=>select("place")}>返回位置</Button>:
      <RuleButton help={help} busy={busy} blocked={!!unavailable} done={done} action={confirm} label="确认无误"/>;
}
export function ValueLine({title,children}:{title:string;children:ReactNode}){
  return <div className="br-line rule-value"><span>{title}</span><div>{children}</div></div>;
}
