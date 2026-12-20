import {useLayoutEffect,useRef,useState,type KeyboardEvent,type ReactNode,type ReactElement} from "react";
import * as Popover from "@radix-ui/react-popover";
import {Check,ChevronDown,Layers,LoaderCircle,RefreshCcw,SearchX} from "lucide-react";
import Segments from "./arc/segmented-control/segmented-control";
import Button from "./arc/button/button";
import {firstFace,bundledBoards,type Binding} from "./mount-registry";
import {isBoard,type BoardView} from "./mount-faces";
import type {Mount,Spec} from "./fitting-layout";
import "./mount-board-picker.css";

export type Tile={id:string;name:string;count?:number;active?:boolean;pending?:boolean;failed?:boolean;plain?:boolean};
type Root=(el:HTMLDivElement|null)=>void;
type TilesProps={root:Root;rows:Tile[];current?:string;pick:(id:string)=>void;retry?:()=>void;label:string};

// Arrow keys move focus without changing a filter or a placement. Enter or
// Space activates the focused button, like every other Arc control here.
export function BoardTiles({root,rows,current,pick,retry,label}:TilesProps){
  const selected=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{selected.current?.scrollIntoView({block:"nearest",inline:"nearest"});},[current]);
  function move(e:KeyboardEvent<HTMLDivElement>){
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const keys=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    const i=keys.indexOf(e.target as HTMLButtonElement);
    if(i===-1)return;
    const width=getComputedStyle(e.currentTarget).gridTemplateColumns.split(" ").length;
    const deltas:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-width,ArrowDown:width,Home:-i,End:keys.length-i-1};
    if(!Object.hasOwn(deltas,e.key))return;
    e.preventDefault();e.stopPropagation();
    let index=i+deltas[e.key];
    const step=e.key==="Home"?1:e.key==="End"?-1:Math.sign(deltas[e.key]);
    while(keys[index]?.disabled)index+=step;
    keys[index]?.focus();
  }
  return <div role="group" aria-label={label} className="mg-tiles md-boards" ref={root} onKeyDown={move}>
    {rows.map(r=><button key={r.id} type="button" ref={current===r.id?selected:undefined}
      className="mg-tile" data-tag={r.plain||undefined} aria-label={r.failed?"重新载入"+r.name:r.name}
      aria-current={current===r.id||undefined} aria-pressed={!!r.active} disabled={r.pending}
      title={r.failed?"重新载入"+r.name:(r.plain?"筛选 · ":"")+r.name+(r.count!=null?" · "+r.count+" 种关联物料":"")}
      onClick={()=>r.failed?retry?.():pick(r.id)}>
      {r.plain?<Layers size={15}/>:r.pending?<LoaderCircle className="mg-spinner" size={18}/>:
        r.failed?<RefreshCcw size={18}/>:<canvas width="160" height="160" data-panel={r.id} aria-hidden="true"/>}
      <span><b>{r.name}</b>{r.count!=null&&<small>{r.count}</small>}</span>
      {r.active&&<i><Check size={12} strokeWidth={2.6}/></i>}
    </button>)}
    {!rows.length&&<div className="mg-empty" role="status"><SearchX size={17}/>无匹配位置</div>}
  </div>;
}

export function PanelMenu({view,spec,mounts,boards,root,children,other,onParts,reselect}:{
  view:BoardView;spec:Spec;mounts:Mount[];boards?:Binding[];root:Root;children?:ReactElement;other?:(close:()=>void)=>ReactNode;onParts?:boolean;reselect?:boolean
}){
  const [open,setOpen]=useState(false);
  const [parts,showParts]=useState(!!onParts);
  const inner=mounts.some(m=>m.inner?.kind==="leaf");
  const available=(boards??bundledBoards(spec.model,inner)).filter(b=>isBoard(b.id)&&
    (!b.assembly||!view.moving&&b.id==="inner"&&inner));
  const current=available.find(b=>b.id===view.value?.board);
  if(!available.length)return null;
  return <Popover.Root open={open} onOpenChange={next=>{if(next)showParts(!!onParts);setOpen(next);}}>
    <Popover.Trigger asChild>
      {children??<Button type="button" variant="ghost" size="sm" aria-label="查看安装位置" className="mf-choose">
        {current?.name??(view.moving?"试装板件":"查看板件")}<ChevronDown size={14}/>
      </Button>}
    </Popover.Trigger>
    <Popover.Portal><Popover.Content className="arc-workbench-theme md-fly mg-menu" sideOffset={6}
      onOpenAutoFocus={e=>{
        const item=(e.target as HTMLElement).querySelector<HTMLButtonElement>("button[aria-current=true]");
        if(item){e.preventDefault();item.focus();}
      }}
      align={children?"end":"start"} collisionPadding={12} aria-label="选择安装板件" onEscapeKeyDown={e=>e.stopPropagation()}>
      {other&&<Segments label="安装对象" fullWidth options={[{value:"board",label:"柜体板件"},{value:"parts",label:"其他部件"}]}
        value={parts?"parts":"board"} onValueChange={n=>showParts(n==="parts")}/>}
      {other&&parts?other(()=>setOpen(false)):<BoardTiles label="可选安装板件" root={root} current={current?.id}
        rows={available.map(b=>({id:b.id,name:b.name,active:b.id===current?.id}))}
        pick={id=>{
          const target=available.find(row=>row.id===id);
          if(target&&isBoard(id)&&(reselect||id!==current?.id))view.pick(firstFace(id,target));
          setOpen(false);
        }}/>}
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}
