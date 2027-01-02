import {useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from "react";
import type {arranged} from "./assembly-rule-text";

type View={filter:string;text:string;collapsed:string[];scroll:number};
const views=new Map<string,View>();

function layoutKey(target:string,door:string){
  let account:{id?:string;role?:string;flowTrial?:{prefix?:string}}|null=null;
  try{account=JSON.parse(document.getElementById("nodo-account")?.textContent||"null");}
  catch{/* A standalone preview may lack account context. */}
  const workspace=document.documentElement.dataset;
  const actor=account?.id&&workspace.preview!=="frame"?account.id:"";
  const key=["nodo.assembly.folds.1",actor,account?.role,account?.flowTrial?.prefix,
    workspace.workspaceRole,target,door].map(p=>encodeURIComponent(p??"")).join(":");
  return {key,persist:!!actor};
}

function readFolds(key:string):string[]{
  try{
    const list:unknown=JSON.parse(localStorage.getItem(key)||"[]");
    if(Array.isArray(list))return list.filter((k):k is string=>typeof k==="string");
  }catch{/* Unavailable storage does not prevent opening the library. */}
  return [];
}

// The board remounts with the visible door. A trial may use another hinge.
export function useRuleView(target:string,door:string){
  const [{key,persist}]=useState(()=>layoutKey(target,door));
  const [view,update]=useState<View>(()=>views.get(key)??{
    filter:"",text:"",collapsed:persist?readFolds(key):[],scroll:0
  });
  const [temporary,foldSearch]=useState<string[]>([]);
  const scroll=useRef<HTMLDivElement>(null);
  const position=useRef(view.scroll);
  const term=view.text.trim().toLowerCase();
  const activeFilter=!!(term||view.filter);
  useLayoutEffect(()=>{
    if(scroll.current)scroll.current.scrollTop=position.current;
  },[]);
  useLayoutEffect(()=>()=>{views.set(key,{...view,scroll:position.current});},[view,key]);
  function change(patch:Partial<Pick<View,"text"|"filter">>){
    if(scroll.current)scroll.current.scrollTop=0;
    position.current=0;
    foldSearch([]);
    update({...view,...patch});
  }
  function fold(next:string[]){
    if(activeFilter){foldSearch(next);return;}
    update({...view,collapsed:next});
    if(persist)try{localStorage.setItem(key,JSON.stringify(next));}catch{/* Keep session memory. */}
  }
  return {view,change,scroll,position,term,activeFilter,fold,collapsed:activeFilter?temporary:view.collapsed};
}

type RuleRow=ReturnType<typeof arranged>[number][1]["rows"][number];
type Branch={row:RuleRow;children:Branch[]};

// The input is parent-first. Only attach to an actual visible owner, never to
// an adjacent row when a filter has hidden the parent.
export function RuleFamilies({rows,children}:{rows:RuleRow[];children:(row:RuleRow)=>ReactNode}){
  const visible=new Map<string,Branch>();
  const roots:Branch[]=[];
  for(const row of rows){
    const owner=row.depth?visible.get(row.n.parent):undefined;
    const branch:Branch={row,children:[]};
    (owner?.children??roots).push(branch);
    visible.set(row.n.id,branch);
  }
  function render({row,children:items}:Branch):ReactNode{
    const level=Math.min(row.depth,3);
    return <div className="ar-branch" key={row.n.id} data-child={level>0||undefined}
      style={{"--ar-depth":level} as CSSProperties}>
      {children(row)}
      {items.length>0&&<div className="ar-children">{items.map(render)}</div>}
    </div>;
  }
  return roots.map(render);
}
