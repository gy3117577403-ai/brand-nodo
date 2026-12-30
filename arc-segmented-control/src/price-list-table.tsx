import { useLayoutEffect, useRef, useState } from "react";
import type { SortState, DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { deferMaterialImages } from "./material-scroll";
import DirectoryTable from "./directory-table";
import { columnNames, minimum, type Layout, type Entry } from "./price-list-data";

type Props = {
  rows:Entry[];columns:DataColumn<Entry>[];layout:Layout;arrange:(next:Partial<Layout>)=>void;
  caption:string;sort?:SortState;onSort:(state:SortState)=>void;top:number;pin:string;
  onScroll:(top:number)=>void;onOpen:(id:string,target:HTMLElement)=>void;
};
const portions:Record<string,number>={name:36,spec:21,price:10,face:10,cabinet:16,config:8,assembly:8};
const clamp=(id:string,w:number)=>Math.min(520,Math.max(minimum[id],Math.round(w)));

export function PriceTable({rows,columns,layout,arrange,sort,onSort,caption,top,pin,onScroll,onOpen}:Props) {
  const ref=useRef<HTMLDivElement>(null);
  const [available,measure]=useState(0);
  const drag=useRef<{origin:number;width:number} | null>(null);
  const free=columns.filter(c=>c.key!=="actions"&&!layout.widths[c.key]);
  const weight=free.reduce((acc,c)=>acc+portions[c.key],0);
  // Reserve room for the thumbnail, checkbox and review tag without changing saved column widths.
  const initial:Record<string,number>={...minimum,name:columns.some(c=>c.key==="assembly")?218:196,spec:134};
  const base=columns.reduce((n,c)=>n+(layout.widths[c.key]??initial[c.key]??48),0);
  const extra=Math.max(0,available-base);
  let total=0;
  const edges:Record<string,number>={};
  const resolved=columns.map(c=>{
    const width=c.key==="actions"?48:layout.widths[c.key]??(initial[c.key]+extra*portions[c.key]/weight);
    total+=width;
    edges[c.key]=total;
    return {...c,width};
  });
  useLayoutEffect(()=>{
    const root=ref.current, scroll=root?.querySelector("table")?.parentElement;
    if(!root||!scroll)return;
    // The scroller can occupy a fractional CSS pixel at Windows display scaling.
    const update=()=>measure(scroll.clientWidth-1);
    let left=0;
    const move=()=>{
      if(left!==scroll.scrollLeft){
        left=scroll.scrollLeft;
        root.querySelector<HTMLElement>(".pc-rails")?.style.setProperty("--pc-pan",-left+"px");
      }
      deferMaterialImages(scroll);
      onScroll(scroll.scrollTop);
    };
    const watch=new ResizeObserver(update);
    watch.observe(scroll);update();
    scroll.scrollTop=top;
    scroll.addEventListener("scroll",move,{passive:true});
    return ()=>{watch.disconnect();scroll.removeEventListener("scroll",move);};
  },[]);
  useLayoutEffect(()=>{
    const scroll=ref.current?.querySelector("table")?.parentElement;
    if(scroll&&top===0)scroll.scrollTop=0;
  },[top,sort]);
  function change(id:string,width?:number){
    const widths={...layout.widths};
    if(width===undefined)delete widths[id];else widths[id]=clamp(id,width);
    arrange({widths});
  }
  return <div ref={ref} className="md-table pc-table" style={{"--pc-width":total+"px"} as React.CSSProperties}
    onClick={e=>{
      const hit=e.target as HTMLElement;
      if(hit.closest("button,a,input,select,label,[role=dialog]")||!ref.current?.contains(hit))return;
      const entry=hit.closest("tr")?.querySelector<HTMLElement>("[data-item]");
      const trigger=entry?.querySelector<HTMLElement>(".md-name");
      if(entry?.dataset.item&&trigger)onOpen(entry.dataset.item,trigger);
    }}>
    <DirectoryTable buffered rows={rows} columns={resolved} caption={caption}
      defaultSort={sort} onSortChange={onSort} top={top} pin={pin} onRestore={onScroll} />
    <div className="pc-rails">
      {resolved.filter(c=>c.key!=="actions").map(({key:id,width,label})=>
        <span role="separator" aria-orientation="vertical" tabIndex={0} key={id} style={{left:edges[id]}}
          aria-label={"调整"+(id==="price"?label:columnNames[id])+"列宽"} title="拖动调整列宽，双击复位"
          aria-valuenow={Math.round(width)} aria-valuemin={minimum[id]} aria-valuemax={520}
          onPointerDown={e=>{
            if(e.button!==0)return;
            drag.current={origin:e.clientX,width};
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={e=>{
            if(drag.current&&e.currentTarget.hasPointerCapture(e.pointerId))
              change(id,drag.current.width+e.clientX-drag.current.origin);
          }}
          onLostPointerCapture={()=>{drag.current=null;}}
          onDoubleClick={()=>change(id)}
          onKeyDown={e=>{
            if(e.key==="Home")change(id);
            else if(["ArrowLeft","ArrowRight"].includes(e.key))change(id,width+(e.key==="ArrowLeft"?-10:10));
            else return;
            e.preventDefault();
          }}/>)}
    </div>
  </div>;
}
