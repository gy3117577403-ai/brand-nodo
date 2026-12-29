import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import {Ellipsis,X,ArrowRight} from "lucide-react";
import {type Comparison,type ChangeKind} from "./assembly-edit-model";
import "./assembly-edit-tools.css";

export type RowAction={label:string;run:()=>void;danger?:boolean};
export type RowFacts={info:[string,string][];actions:RowAction[];change?:ChangeKind;hover?:(id?:string)=>void};
const labels={removed:"删除",added:"新增",changed:"修改"};

export function AssemblyEntry({name,entryKey,facts,children}:{
  name:string;entryKey:string;facts:RowFacts;children:ReactNode;
}) {
  const anchor=useRef<HTMLDivElement>(null);
  const [side,setSide]=useState<"right"|"top">("right");
  const timer=useRef<number|undefined>(undefined);
  const [open,setOpen]=useState<"hover"|"pinned">();
  const [menu,setMenu]=useState(false);
  const pinAfterMenu=useRef(false);
  function dismiss(){
    window.clearTimeout(timer.current);
    setOpen(undefined);
  }
  function delay(){
    if(open||menu)return;
    window.clearTimeout(timer.current);
    timer.current=window.setTimeout(()=>setOpen("hover"),1000);
  }
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  useLayoutEffect(()=>{
    const row=anchor.current;
    if(!open||!row)return;
    // A full-width list leaves no space on either side. Let Radix flip vertically.
    const position=()=>setSide(document.documentElement.clientWidth-row.getBoundingClientRect().right>=330+8+12?"right":"top");
    position();
    const observer=new ResizeObserver(position);
    observer.observe(row);
    window.addEventListener("resize",position);
    return ()=>{observer.disconnect();window.removeEventListener("resize",position)};
  },[open]);
  const header=<div className="asm-hint-head"><strong>{name}</strong>
    {open==="pinned"&&<button type="button" aria-label="关闭参数" onClick={dismiss}><X size={15}/></button>}</div>;
  return <Popover.Root open={!!open} onOpenChange={v=>{if(!v)dismiss()}}>
    <Popover.Anchor asChild>
      <div ref={anchor} className="cabinet-material-pick" data-change={facts.change}
        onMouseEnter={()=>{facts.hover?.(entryKey);delay();}} onMouseLeave={()=>{facts.hover?.();if(open!=="pinned")dismiss()}}
        onFocus={e=>{if(e.target.matches(":focus-visible"))delay()}}
        onBlur={()=>{if(open!=="pinned")dismiss()}} onPointerDown={dismiss}
        onKeyDown={e=>{
          if(e.key==="Escape"&&open){e.stopPropagation();dismiss()}
          if(e.key==="F1"){e.preventDefault();dismiss();setOpen("pinned")}
        }}>
        {children}
        <Menu.Root open={menu} onOpenChange={v=>{if(v)dismiss();setMenu(v)}} modal={false}>
          <Menu.Trigger className="asm-entry-more" aria-label={name+"更多操作"}><Ellipsis size={17}/></Menu.Trigger>
          <Menu.Portal><Menu.Content className="arc-workbench-theme eng-theme asm-menu" sideOffset={4} collisionPadding={8}
            onEscapeKeyDown={e=>e.stopPropagation()} align="end" loop
            onCloseAutoFocus={e=>{
              if(!pinAfterMenu.current)return;
              e.preventDefault();
              pinAfterMenu.current=false;
              dismiss();
              setOpen("pinned");
            }}>
            {facts.actions.map(action=><Menu.Item key={action.label} onSelect={action.run} data-danger={action.danger}>{action.label}</Menu.Item>)}
            <Menu.Item onSelect={()=>{pinAfterMenu.current=true}}>查看来源</Menu.Item>
          </Menu.Content></Menu.Portal>
        </Menu.Root>
      </div>
    </Popover.Anchor>
    <Popover.Portal>
      <Popover.Content className="arc-workbench-theme eng-theme asm-row-hint" side={side} align={side==="right"?"center":"start"} sideOffset={8} collisionPadding={12}
        role={open==="pinned"?"dialog":"tooltip"} aria-label={name+"参数"} data-hover={open==="hover"||undefined}
        onOpenAutoFocus={e=>e.preventDefault()} onCloseAutoFocus={e=>e.preventDefault()}
        onEscapeKeyDown={e=>{e.stopPropagation();dismiss()}}>
        {header}
        <dl>{facts.info.filter(([,v])=>!!v).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function CompareAssembly({compare}:{compare:Comparison}){
  return <div className="asm-compare">
    <div role="group" className="asm-side-tabs" aria-label="变更前后对照">
      <button type="button" aria-pressed={compare.original} onClick={()=>compare.show(true)}
        title={compare.revision?"V"+String(compare.revision).padStart(2,"0"):undefined}>原配置</button>
      <button type="button" aria-pressed={!compare.original} onClick={()=>compare.show(false)}>修改后</button>
    </div>
    {!!compare.rows.length&&<details>
      <summary>变更明细 · {compare.rows.length}</summary>
      <div className="asm-change-lines">{compare.rows.map(item=>
        <div key={item.id} data-change={item.kind}>
          <strong>{labels[item.kind]} · {item.name}</strong>
          <span>{item.before}{item.before&&item.after&&<ArrowRight size={13}/>}{item.after}</span>
        </div>)}</div>
    </details>}
  </div>;
}