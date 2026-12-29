import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import * as Hint from "@radix-ui/react-tooltip";
import { SearchField } from "./arc/search-field/search-field";
import Button from "./arc/button/button";
import tip from "./arc/tooltip/tooltip.module.css";

export function IntakeProgress({ label }: { label:string }) {
  const [seconds,setSeconds]=useState(0);
  useEffect(()=>{
    const start=performance.now();
    const timer=window.setInterval(()=>setSeconds(Math.floor((performance.now()-start)/1000)),1000);
    return ()=>window.clearInterval(timer);
  },[]);
  return <span className="start-progress"><span role="status">{label}…</span>
    {seconds>0 && <span role="timer" aria-live="off"> {seconds} 秒</span>}</span>;
}

// Only show a tip if the rendered name is actually clipped. A touch user can also read the full selection.
export function ResultName({ text, query="" }: { text:string; query?:string }) {
  const name=useRef<HTMLSpanElement>(null);
  const [show,setShow]=useState(false);
  const start=query.trim() ? text.toLowerCase().indexOf(query.trim().toLowerCase()) : -1;
  const end=start+query.trim().length;
  return <Hint.Root delayDuration={1000} disableHoverableContent open={show} onOpenChange={next=>{
    const node=name.current;
    setShow(!!(next && node && node.scrollWidth>node.clientWidth));
  }}>
    <Hint.Trigger asChild><span ref={name} className="start-name">{start<0 ? text :
      <>{text.slice(0,start)}<mark>{text.slice(start,end)}</mark>{text.slice(end)}</>}</span></Hint.Trigger>
    <Hint.Portal><Hint.Content side="bottom" sideOffset={12} collisionPadding={12} className={tip.tooltip+" start-name-tip"}>
      {text}
    </Hint.Content></Hint.Portal>
  </Hint.Root>;
}

export type ResultRow={key:string; label:string; content:ReactNode; disabled?:boolean; selected?:boolean};

// Both highlight layers live inside the scrolling list. Measure the actual row so a
// multi-line customer name or a font/width change never offsets the check mark.
function highlight(list:HTMLElement, row:HTMLElement|null, layer:"pick"|"hover"){
  if(row){
    list.style.setProperty("--"+layer+"-y",row.offsetTop+"px");
    list.style.setProperty("--"+layer+"-h",row.offsetHeight+"px");
  }
  list.toggleAttribute("data-"+layer,!!row);
}

export function StartSearch({ id, input, label, placeholder, value, change, choose, rows, disabled,
  controls, status, more, resetKey, invalid, loadingMore }: {
  id:string; input:RefObject<HTMLInputElement|null>; label:string; placeholder:string; value:string;
  change:(value:string)=>void; choose:(key:string)=>void; rows:ResultRow[]; disabled:boolean;
  controls?:ReactNode; status?:ReactNode; more?:()=>void; resetKey:string; invalid?:boolean; loadingMore?:boolean;
}) {
  const [active,focus]=useState("");
  const list=useRef<HTMLDivElement>(null);
  const options=useRef<HTMLDivElement>(null);
  const selected=rows.find(row=>row.selected)?.key;
  const listId=id+"-listbox";
  const statusId=useId();
  const activeIndex=rows.findIndex(row=>row.key===active && !row.disabled);
  const optionId=(key:string)=>id+"-option-"+key;
  useLayoutEffect(()=>{
    focus("");
    if(list.current) list.current.scrollTop=0;
  },[resetKey]);
  useLayoutEffect(()=>{
    if(active) document.getElementById(optionId(active))?.scrollIntoView({block:"nearest"});
  },[active]);
  useLayoutEffect(()=>{
    const host=options.current;
    if(!host || !controls)return;
    const current=host.querySelector<HTMLElement>('[aria-selected="true"]');
    const measure=()=>highlight(host,current,"pick");
    measure();
    if(!current)return;
    const viewport=list.current;
    if(viewport && (current.offsetTop<viewport.scrollTop ||
        current.offsetTop+current.offsetHeight>viewport.scrollTop+viewport.clientHeight)){
      viewport.scrollTop=current.offsetTop;
    }
    const observer=new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(current);
    return ()=>observer.disconnect();
  },[selected,resetKey,rows.length,!!controls]);
  return <section className="start-search">
    <SearchField id={id} ref={input} label={controls?"选择客户":label} aria-label={label} clearLabel="清除选择" value={value}
      aria-invalid={invalid||undefined} aria-describedby={status ? statusId : undefined}
      placeholder={placeholder} disabled={disabled} maxLength={500} autoComplete="off"
      role="combobox" aria-controls={listId} aria-expanded={true} aria-autocomplete="list"
      aria-activedescendant={activeIndex>=0?optionId(active):undefined}
      onValueChange={next=>{if(!disabled)change(next);}} onBlur={()=>focus("")}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing || e.nativeEvent.keyCode===229 || e.ctrlKey || e.metaKey)return;
        if(e.key==="Enter"){
          e.preventDefault();
          const current=activeIndex>=0 ? rows[activeIndex] : !invalid && !rows.some(r=>r.selected) && rows.find(r=>!r.disabled);
          if(current && (activeIndex>=0 || !current.selected)) choose(current.key);
        } else if(e.key==="ArrowDown" || e.key==="ArrowUp"){
          e.preventDefault();
          const step=e.key==="ArrowDown"?1:-1;
          if(step>0 && activeIndex>=0 && activeIndex===rows.length-1 && more) {more();return;}
          let next=activeIndex<0 && step<0 ? rows.length : activeIndex;
          for(let i=0;i<rows.length;i++) {
            next=(next+step+rows.length)%rows.length;
            if(!rows[next].disabled){focus(rows[next].key);break;}
          }
        }
      }}/>
    {controls && <div className="start-search-tools">{controls}</div>}
    <div className="start-results" ref={list} onScroll={e=>{
      const el=e.currentTarget;
      if(!loadingMore && el.scrollHeight-el.clientHeight-el.scrollTop<32) more?.();
    }}>
      <Hint.Provider delayDuration={1000} skipDelayDuration={0}>
        <div id={listId} ref={options} role="listbox" aria-label={label}
          onPointerOver={e=>{
            if(controls && e.pointerType==="mouse")
              highlight(e.currentTarget,(e.target as Element).closest<HTMLElement>(".start-row:enabled"),"hover");
          }}
          onPointerLeave={e=>highlight(e.currentTarget,null,"hover")}>
          {rows.map(row=><button key={row.key} type="button" role="option" className="start-row"
            id={optionId(row.key)} tabIndex={-1} aria-selected={!!row.selected} aria-label={row.label}
            disabled={disabled||row.disabled} data-active={active===row.key||undefined}
            onMouseDown={e=>e.preventDefault()} onClick={()=>choose(row.key)}>{row.content}</button>)}
        </div>
      </Hint.Provider>
      {status && <div id={statusId} className="start-result-status">{status}</div>}
      {more && <Button variant="ghost" size="sm" type="button" disabled={disabled||loadingMore}
        onClick={more}>加载更多</Button>}
    </div>
  </section>;
}
