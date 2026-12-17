import {useEffect,useRef,useState} from "react";
import {pendingHole,type Problem} from "./ae-issues";
import type {CabinetDraft,CabinetHole} from "./engineering-api";
import {focusText,type HoleReview} from "./hole-policy";

type Input={decisions?:import("./fit-check").Decisions;
  policy:HoleReview;sheet?:import("./bom-data").Sheet;issues:Problem[];manual:CabinetHole[];linked:CabinetHole[];current?:Problem;
  draft?:CabinetDraft;canEdit:boolean;busy:boolean;opened:boolean;active:boolean;
  inspect:(d:CabinetDraft,s:import("./bom-data").Sheet)=>Problem[];
  save:(patch:Partial<CabinetDraft>)=>void;visit:(p:Problem)=>void;exit:()=>void;
};

const same=(a:Problem,b:Problem)=>a.finding?a.finding.key===b.finding?.key:a.point===b.point&&a.title===b.title;

export function useHoleFlow({policy,decisions,sheet,issues,manual,linked,current,draft,canEdit,save,inspect,visit,busy,opened,active,exit}:Input){
  const [layer,setLayer]=useState("pending");
  const paused=new Set(policy.disabled);
  const shown=issues.filter(pendingHole);
  const index=current?shown.findIndex(p=>same(p,current)):-1;
  const advance=useRef<{previous:Problem;index:number}|undefined>(undefined);
  const [message,announce]=useState("");
  const all=manual.concat(linked);
  const wasBusy=useRef(false);
  const [moving,move]=useState(false);
  function step(delta:number){
    if(shown.length)visit(shown[((index<0?(delta>0?-1:0):index)+delta+shown.length)%shown.length]);
  }
  function changed(p?:Problem){
    if(current&&index>=0&&active&&!opened&&(!p||same(p,current))){
      advance.current={previous:current,index};
      announce("正在复查…");
    }
  }
  function accept(rows:Problem[],on=true,contact=false){
    if(!canEdit||busy)return;
    const keys=new Set(policy.accepted);
    for(const p of rows)if(p.finding){
      if(on)keys.add(p.finding.key);else keys.delete(p.finding.key);
    }
    if(on&&current&&rows.some(p=>same(p,current)))changed(current);
    const next={...decisions};
    for(const p of rows)if(p.fit&&p.fit.kind!=="process"){
      if(on)next[p.fit.key]=contact?"contact":"ignore";else delete next[p.fit.key];
    }
    save({...(rows.some(q=>q.finding)?{holeReview:{...policy,accepted:[...keys]}}:{}),
      ...(rows.some(q=>q.fit)?{fitReview:next}:{})});
  }
  function pause(ids:string[],on=true){
    if(!canEdit)return;
    const valid=new Set(manual.map(h=>h.id));
    const disabled=new Set(paused);
    for(const id of ids)if(valid.has(id)){
      if(on)disabled.add(id);else disabled.delete(id);
    }
    if(on&&current?.point&&ids.includes(current.point))changed();
    save({holeReview:{...policy,disabled:[...disabled]}});
  }
  function search(value:string){
    const key=value.trim().toUpperCase().replace(/^#?0*(\d+)$/,"H$1");
    const h=all.find(row=>row.id.toUpperCase()===key);
    if(!h)return false;
    visit(issues.find(p=>p.point===h.id)??{title:focusText(h),level:"提醒",go:"board",point:h.id,face:h.face,detail:"查找孔位"});
    return true;
  }
  useEffect(()=>{announce("");advance.current=undefined;},[current]);
  useEffect(()=>{
    if(busy){wasBusy.current=true;return;}
    if(!active||opened||!current)return;
    const job=advance.current;
    if(!job||current!==job.previous)return;
    // Wait for the plate preview and its client inspection to settle before moving the selection.
    const timer=window.setTimeout(()=>{
      if(advance.current!==job)return;
      advance.current=undefined;
      if(index>=0){announce("此处仍需核对");return;}
      const remaining=shown.slice(job.index).concat(shown.slice(0,job.index));
      const next=remaining.find(p=>p.point===current.point)??remaining.find(p=>p.face===current.face)??remaining[0];
      if(next)visit(next);else announce("本轮问题孔已处理");
    },wasBusy.current?140:300);
    return ()=>window.clearTimeout(timer);
  },[busy,active,opened,current,index,issues]);
  useEffect(()=>{
    if(!current||!active||opened||moving)return;
    function handle(e:KeyboardEvent){
      if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||document.querySelector('[role=dialog],[role=alertdialog],[role=listbox]')||
        (e.target as Element)?.closest?.("input,textarea,select,[contenteditable]"))return;
      if(e.key==="Escape")exit();
      else if(e.key==="ArrowUp"||e.key==="ArrowDown")step(e.key==="ArrowUp"?-1:1);
      else if(e.key==="Enter"&&!(e.target as Element)?.closest?.("button"))step(1);
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown",handle);
    return ()=>window.removeEventListener("keydown",handle);
  });
  return {policy,decisions,sheet,issues,linked,inspect,manual,draft,paused,canEdit,busy,opened,all,layer,setLayer,move,moving,step,changed,message,index,shown,
    search,visit,exit,accept,pause,save,mode:(mode:HoleReview["mode"])=>save({holeReview:{...policy,mode}})};
}
export type HoleFlow=ReturnType<typeof useHoleFlow>;
