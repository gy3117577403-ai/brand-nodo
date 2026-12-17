import {useEffect,useRef,useState} from "react";
import {previewAssembly,type CabinetHole,type ManualHoleBoard} from "./engineering-api";
import {dimensionsOf,outlineDistance,type Point} from "./engineering-hole-placement";
import {boardViewPoint} from "./engineering-manual-opening";
import type {HoleFlow} from "./hole-flow";
import {inSeal} from "./cut-audit";
import {touches} from "./lock-pattern";
import {blocks,type Problem} from "./ae-issues";

const rounded=(x:number)=>Math.round(x*1000)/1000;
function offset(h:CabinetHole,x:number,y:number,board:ManualHoleBoard):CabinetHole{
  const u=h.u+x,v=h.v+y;
  const src=h.sourceDatum;
  if(src)return {...h,u,v,sourceDatum:{...src,targetCorner:null,to:{x:src.to.x+u-h.u,y:src.to.y+v-h.v}}};
  if(h.sourceId)return {...h,u,v};
  return {...h,u,v,manualPlacement:{board,copiedFrom:h.manualPlacement?.copiedFrom}};
}
function within(h:CabinetHole,b:ManualHoleBoard){
  const [w,t]=dimensionsOf(h);
  return h.u+w/2>0&&h.v+t/2>0&&h.u-w/2<b.width&&h.v-t/2<b.height;
}
function options(h:CabinetHole,q:Problem,flow:HoleFlow){
  const nearby=flow.linked.filter(v=>v.face===h.face&&touches(h,v));
  const f=q.finding;
  const d=Math.max(.5,Math.ceil(((f?.limit??0)-(f?.gap??0)+.1)*10)/10);
  const dx=h.u-(f?.at?.[0]??h.u),dy=h.v-(f?.at?.[1]??h.v),l=Math.hypot(dx,dy);
  const normal=l?[[dx/l,dy/l]]:[] as number[][];
  const [w,t]=dimensionsOf(h);
  const clearances=nearby.flatMap(v=>{
    const [a,b]=dimensionsOf(v);
    return [(w+a)/2+Math.abs(v.u-h.u)+.15,(t+b)/2+Math.abs(v.v-h.v)+.15];
  });
  const moves=[d,Math.max(d+1,2),Math.max(w,t)/2+3,Math.max(w,t)+5,...clearances,25,50,100].sort((a,b)=>a-b);
  const sent=new Set<string>();
  return moves.flatMap(n=>[...normal,[1,0],[-1,0],[0,1],[0,-1]].map(([x,y])=>[rounded(n*x),rounded(n*y)]))
    .filter(v=>{const key=v.join();if(sent.has(key))return false;sent.add(key);return true;});
}
export function useHoleAdjustment(flow:HoleFlow|undefined,project:string,board:ManualHoleBoard,h:CabinetHole|undefined,editable:boolean){
  const [raw,set]=useState<{id:string;x:string;y:string}>(),[group,together]=useState(true);
  const [note,say]=useState(""),[checking,check]=useState(false);
  const ac=useRef<AbortController|undefined>(undefined);
  const open=!!raw&&raw.id===h?.id&&editable;
  const row=flow?.issues.find(q=>q.point===h?.id&&q.finding?.key===flow?.shown[flow.index]?.finding?.key)
    ??flow?.issues.find(q=>q.point===h?.id&&!q.finding?.ignored);
  const relatives=(h?.sourceId&&flow?flow.manual.filter(v=>v.face===h.face&&v.sourceId===h.sourceId&&
    JSON.stringify(v.sourceDatum)===JSON.stringify(h.sourceDatum)):h?[h]:[]);
  const ids=new Set((group?relatives:h?[h]:[]).map(v=>v.id));
  const to=(x:number,y:number)=>flow!.manual.map(v=>ids.has(v.id)?offset(v,x,y,board):v);
  const valid=!!(open&&raw?.x.trim()&&raw.y.trim()&&Number.isFinite(+raw.x)&&Number.isFinite(+raw.y));
  const x=valid?+raw!.x-h!.u:0,y=valid?+raw!.y-h!.v:0;
  const candidates=valid?to(x,y):[];
  const ghosts=candidates.filter(v=>ids.has(v.id));
  const outside=ghosts.find(v=>!within(v,board));
  function stop(){ac.current?.abort();check(false);say("");}
  function cancel(){stop();set(undefined);}
  function start(item:CabinetHole){stop();set({id:item.id,x:String(item.u),y:String(item.v)});}
  function shift(dx:number,dy:number){
    if(!h)return;
    stop();
    set({id:h.id,x:String(rounded(h.u+dx)),y:String(rounded(h.v+dy))});
  }
  function apply(){
    if(!valid||!flow||outside||(!x&&!y)||checking)return;
    flow.changed(row);flow.save({holes:candidates});cancel();
  }
  useEffect(()=>{cancel();together(true);return ()=>ac.current?.abort();},[h?.id,h?.u,h?.v,editable]);
  useEffect(()=>{flow?.move(open);return ()=>flow?.move(false);},[open]);
  useEffect(()=>{
    if(!open)return;
    function key(e:KeyboardEvent){
      if(e.defaultPrevented||e.altKey||e.metaKey||e.ctrlKey||document.querySelector("[role=dialog]"))return;
      const delta:Record<string,number[]>={ArrowUp:[0,1],ArrowDown:[0,-1],ArrowLeft:[board.reverseU?1:-1,0],ArrowRight:[board.reverseU?-1:1,0]};
      if(e.key==="Escape")cancel();
      else if(e.key==="Enter"&&!(e.target as Element)?.closest?.("button"))apply();
      else if(delta[e.key]&&!(e.target as Element)?.closest?.("input")){
        const [a,b]=delta[e.key],step=e.shiftKey?10:1;
        shift(x+a*step,y+b*step);
      }else return;
      e.preventDefault();
    }
    window.addEventListener("keydown",key);
    return ()=>window.removeEventListener("keydown",key);
  });
  async function suggest(){
    if(!row||!flow?.draft||!h)return;
    start(h);check(true);
    const ctl=ac.current=new AbortController();
    const known=new Set(flow.issues.map(p=>p.finding?.key??p.title));
    try{
      for(const [dx,dy] of options(h,row,flow)){
        const proposed=to(dx,dy);
        if(proposed.some(v=>{
          if(!ids.has(v.id))return false;
          const [w,t]=dimensionsOf(v);
          if(Math.min(v.u-w/2,v.v-t/2,board.width-v.u-w/2,board.height-v.v-t/2)<0)return true;
          if(flow.linked.some(k=>k.face===v.face&&touches(v,k)))return true;
          const foam=flow.sheet?.linkage?.settings;
          return v.face.startsWith("door")&&foam?.foam&&inSeal({...v,kind:"开孔",owner:"",detail:"",state:"方案",
            shape:v.type,width:w,height:t},board,foam);
        }))continue;
        const sheet=await previewAssembly(project,{...flow.draft,holes:proposed},ctl.signal);
        if(ctl.signal.aborted)return;
        if(sheet.holeFindings?.some(f=>!known.has(f.key)||ids.has(f.point)||ids.has(f.other??"")))continue;
        const issues=flow.inspect({...flow.draft,holes:proposed},sheet);
        if(issues.some(p=>(blocks(p)||p.finding)&&(!known.has(p.finding?.key??p.title)||ids.has(p.point??"")||ids.has(p.finding?.other??""))))continue;
        shift(dx,dy);say("建议位置 · 应用后复查");return;
      }
      say("附近未找到合适位置，可拖动或输入坐标");
    }catch(e){if(!ctl.signal.aborted)say(e instanceof Error?e.message:"复查失败，请重试");}
    finally{if(ac.current===ctl)check(false);}
  }
  function drag(from:Point,at:Point,radius:number){
    if(!h||!open)return;
    const a=boardViewPoint(from,board),b=boardViewPoint(at,board);
    if(outlineDistance(h,{x:h.u,y:h.v},a)>radius&&outlineDistance(h,{x:h.u+x,y:h.v+y},a)>radius)return;
    shift(x+b.x-a.x,y+b.y-a.y);
  }
  return {open,raw,x:rounded(x),y:rounded(y),set,ghosts,valid,relatives,group,together,checking,note,row,start,stop,drag,
    outside,canApply:valid&&!outside&&!!(x||y)&&!checking,apply,cancel,suggest};
}
export type Adjustment=ReturnType<typeof useHoleAdjustment>;
