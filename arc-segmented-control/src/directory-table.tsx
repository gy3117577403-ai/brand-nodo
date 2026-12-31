import { useLayoutEffect, useMemo, useRef, useState } from "react";
import Table, { sortDataTableRows, type DataColumn, type SortState } from "./arc/sortable-data-table/sortable-data-table";
import { rowHeight as defaultRowHeight, windowRange } from "./table-window";

type Props<T>={
  rows:T[];
  columns:DataColumn<T>[];
  caption:string;
  defaultSort?:SortState;
  onSortChange:(value:SortState)=>void;
  top:number;
  pin?:string;
  onRestore?:(top:number)=>void;
  locate?:(row:T)=>boolean;
  minWidth?:number;
  buffered?:boolean;
  rowHeight?:number;
};

// The Arc table owns header controls, keyboard navigation and sorting animation.
// Slice only after the complete directory has been sorted with the same comparator.
export default function DirectoryTable<T extends {id:string}>({
  rows,columns,caption,defaultSort,onSortChange,top,pin,onRestore,locate,minWidth=621,buffered=false,rowHeight=defaultRowHeight
}:Props<T>){
  const host=useRef<HTMLDivElement>(null);
  // Keep mounted cells referentially stable while the window advances. Changing
  // data, permissions or editor state supplies a new column set and clears it.
  const cells=useMemo(()=>buffered?columns.map(column=>{
    const render=column.render;
    if(!render)return column;
    const nodes=new WeakMap<T,React.ReactNode>();
    return {...column,render:(value:unknown,row:T)=>{
      if(!nodes.has(row))nodes.set(row,render(value,row));
      return nodes.get(row);
    }};
  }):columns,[columns,buffered]);
  const sorted=useMemo(()=>sortDataTableRows(rows,defaultSort??null),[rows,defaultSort]);
  const [position,setPosition]=useState(()=>{
    const height=Math.max(100,window.innerHeight-150);
    const index=locate?sorted.findIndex(locate):-1;
    const outside=index>=0&&(index*rowHeight<top||(index+1)*rowHeight>top+height);
    return {height,fixed:window.innerWidth>=minWidth,top:outside?Math.max(0,(index+.5)*rowHeight-height/2):top};
  });
  const pinned=pin?sorted.findIndex(r=>r.id===pin):-1;
  const count=sorted.length;
  const {indices,before,after,shift}=useMemo(
    ()=>windowRange(count,position.top,position.height,position.fixed,pinned,buffered?9:undefined,rowHeight),[count,position,pinned,buffered,rowHeight]);
  const slice=useMemo(()=>indices.map(i=>sorted[i]),[sorted,indices]);
  const starting=useRef(position.top);
  useLayoutEffect(()=>{
    const table=host.current?.querySelector("table");
    if(!table)return;
    const body=table.tBodies[0];
    table.setAttribute("aria-rowcount",String(count+1));
    Array.from(body.rows).forEach((row,i)=>row.setAttribute("aria-rowindex",String(indices[i]+2)));
  },[indices,count,slice]);
  useLayoutEffect(()=>{
    const table=host.current?.querySelector("table"), area=table?.parentElement;
    if(!area||!table)return;
    const wide=window.matchMedia("(min-width: "+minWidth+"px)");
    let raf=0;
    let previous=starting.current;
    const threshold=rowHeight*(buffered?5:2);
    const read=()=>{
      const height=area.clientHeight;
      if(!height)return;
      const top=area.scrollTop, fixed=wide.matches;
      previous=top;
      setPosition(old=>old.height===height&&old.fixed===fixed&&Math.abs(old.top-top)<threshold?old:{top,height,fixed});
    };
    const scroll=()=>{
      if(!raf&&Math.abs(area.scrollTop-previous)>=threshold)raf=requestAnimationFrame(()=>{raf=0;read();});
    };
    const resize=new ResizeObserver(read);
    resize.observe(area);
    wide.addEventListener("change",read);
    area.scrollTop=starting.current;
    area.addEventListener("scroll",scroll,{passive:true});
    read();
    return ()=>{
      if(raf)cancelAnimationFrame(raf);
      resize.disconnect();
      wide.removeEventListener("change",read);
      area.removeEventListener("scroll",scroll);
    };
  },[host,minWidth,rowHeight,buffered]);
  // A filter or a restored scroll position can reset the DOM offset without a wheel event.
  useLayoutEffect(()=>{
    if(top===0&&position.top>0){
      const area=host.current?.querySelector("table")?.parentElement;
      if(area&&area.scrollTop===0)setPosition(old=>({...old,top:0}));
    }
  },[top,rows]);
  // Commit both spacers with the rows. Arc measures in a child layout effect;
  // a temporarily shorter table would clamp scrollTop before we could restore it.
  const spacers={"--nodo-before":before*rowHeight+"px","--nodo-after":after*rowHeight+"px",
    "--nodo-shift":shift*rowHeight+"px"};
  return <div ref={host} className="md-window" style={spacers as React.CSSProperties}
    data-pinned={shift<0?"first":shift>0?"last":undefined}
    onFocusCapture={event=>{
      // A popover returns focus before the next scroll frame. Bring its trigger
      // into the live range before closing the editor releases the pinned row.
      if(pinned<0||!event.currentTarget.contains(event.target))return;
      const row=event.target.closest("tr");
      const area=row?.closest("table")?.parentElement;
      if(!area||row?.getAttribute("aria-rowindex")!==String(pinned+2))return;
      row.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
      onRestore?.(area.scrollTop);
      if(shift)setPosition(old=>({...old,top:area.scrollTop}));
    }}>
    <Table rows={slice} rowKey="id" columns={cells} windowed={buffered} caption={caption} defaultSort={defaultSort}
      onSortChange={onSortChange} getSortLabel={label=>"按"+label+"排序"}/>
  </div>;
}
