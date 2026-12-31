import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SortState, DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { deferMaterialImages } from "./material-scroll";
import DirectoryTable from "./directory-table";
import { columnNames, minimum, type Layout, type Entry } from "./price-list-data";

type Props = {
  rowHeight:number;rows:Entry[];columns:DataColumn<Entry>[];layout:Layout;arrange:(next:Partial<Layout>)=>void;
  caption:string;sort?:SortState;onSort:(state:SortState)=>void;top:number;pin:string;
  onScroll:(top:number)=>void;onOpen:(id:string,target:HTMLElement)=>void;
};
const portions:Record<string,number>={name:29,spec:32,unit:0,price:7,face:7,cabinet:10,config:6,assembly:9,method:6};
const clamp=(id:string,w:number)=>Math.min(520,Math.max(minimum[id],Math.round(w)));

// One tooltip for the whole window, including recycled rows. Measure only
// after dwell so passing over a long list does not trigger layout per row.
function useOverflowTip(){
  const tip=useRef<HTMLDivElement>(null);
  const root=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(!root.current||!tip.current)return;
    const host=root.current, node=tip.current;
    let active:HTMLElement|undefined, timer=0;
    function clear(){
      window.clearTimeout(timer);
      node.hidden=true;active=undefined;
    }
    function enter(event:Event){
      const el=(event.target as Element).closest<HTMLElement>("[data-overflow-tip]");
      if(!el||el===active)return;
      clear();active=el;
      const value=el.dataset.overflowTip;
      timer=window.setTimeout(()=>{
        const label=el.querySelector("strong,span")??el;
        if(!value||!el.isConnected||value!==el.dataset.overflowTip||label.scrollWidth<=label.clientWidth)return;
        node.textContent=value;node.hidden=false;
        const r=el.getBoundingClientRect(), gap=8;
        const x=Math.max(gap,Math.min(r.left,window.innerWidth-node.offsetWidth-gap));
        const y=r.top>=node.offsetHeight+gap*2?r.top-node.offsetHeight-gap:r.bottom+gap;
        node.style.left=x+"px";node.style.top=y+"px";
      },600);
    }
    function leave(event:Event){
      const next=(event as MouseEvent).relatedTarget;
      if(!active||!(next instanceof Node)||!active.contains(next))clear();
    }
    host.addEventListener("pointerover",enter);
    host.addEventListener("pointerout",leave);
    host.addEventListener("focusin",enter);
    host.addEventListener("focusout",leave);
    host.addEventListener("pointerdown",clear);
    host.addEventListener("keydown",clear);
    window.addEventListener("scroll",clear,true);
    window.addEventListener("resize",clear);
    return ()=>{
      clear();
      host.removeEventListener("pointerover",enter);
      host.removeEventListener("pointerout",leave);
      host.removeEventListener("focusin",enter);
      host.removeEventListener("focusout",leave);
      host.removeEventListener("pointerdown",clear);
      host.removeEventListener("keydown",clear);
      window.removeEventListener("scroll",clear,true);
      window.removeEventListener("resize",clear);
    };
  },[]);
  return {root,tip};
}

export function PriceTable({rowHeight,rows,columns,layout,arrange,sort,onSort,caption,top,pin,onScroll,onOpen}:Props) {
  const {root:ref,tip}=useOverflowTip();
  const [available,measure]=useState(0);
  const drag=useRef<{origin:number;width:number} | null>(null);
  const sticky=available>=440;
  const limits={...minimum};
  for(const key of ["price","face"] as const){
    if(!columns.some(c=>c.key===key))continue;
    for(const row of rows){
      const digits=String(Math.floor(Math.abs(row[key]??0))).length;
      limits[key]=Math.max(limits[key],80+digits*9+Math.floor((digits-1)/3)*4);
    }
  }
  const initial={...limits,name:rowHeight===38?178:201,spec:165,actions:48} as Record<string,number>;
  const widthOf=(key:string)=>key==="actions"?48:key==="name"&&sticky&&layout.widths.name
    ?Math.min(layout.widths.name,Math.floor(available*.43)):layout.widths[key]?Math.max(limits[key],layout.widths[key]):undefined;
  const free=columns.filter(c=>!widthOf(c.key));
  const weight=free.reduce((acc,c)=>acc+portions[c.key],0);
  const base=columns.reduce((n,c)=>n+(widthOf(c.key)??initial[c.key]),0);
  const extra=Math.max(0,available-base);
  let total=0;
  const edges:Record<string,number>={};
  const resolved=columns.map(c=>{
    const width=widthOf(c.key)??(initial[c.key]+extra*portions[c.key]/(weight||1));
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
  return <div ref={ref} className="md-table pc-table" data-sticky={sticky||undefined}
    style={{"--pc-width":total+"px","--pc-row":rowHeight+"px","--pc-title":sticky?edges.name+"px":"0px",
      "--pc-end":available?(available-(sticky?48:0))+"px":"100%"} as React.CSSProperties}
    onClick={e=>{
      const hit=e.target as HTMLElement;
      if(hit.closest("button,a,input,select,label,[role=dialog]")||!ref.current?.contains(hit))return;
      const entry=hit.closest("tr")?.querySelector<HTMLElement>("[data-item]");
      const trigger=entry?.querySelector<HTMLElement>(".md-name");
      if(entry?.dataset.item&&trigger)onOpen(entry.dataset.item,trigger);
    }}>
    {createPortal(<div hidden ref={tip} className="pc-overflow-tip" aria-hidden="true"/>,document.body)}
    <DirectoryTable buffered rowHeight={rowHeight} rows={rows} columns={resolved} caption={caption}
      defaultSort={sort} onSortChange={onSort} top={top} pin={pin} onRestore={onScroll} />
    <div className="pc-rails">
      {resolved.filter(c=>c.key!=="actions").map(({key:id,width,label})=>
        <span role="separator" aria-orientation="vertical" tabIndex={0} key={id} style={{left:edges[id]}} data-fixed={sticky&&id==="name"||undefined}
          aria-label={"调整"+(columnNames[id]||label)+"列宽"} title="拖动调整列宽，双击复位"
          aria-valuenow={Math.round(width)} aria-valuemin={limits[id]} aria-valuemax={520}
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
