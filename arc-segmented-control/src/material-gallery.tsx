import {useLayoutEffect,useRef,useState,type ReactNode,type RefObject} from "react";
import {deferMaterialImages} from "./material-scroll";
import type {Entry} from "./price-list-data";

// Card heights vary with the number of specifications and tags. Keep a measured
// placeholder for each row, so unmounting its previews never changes the scroll range.
function GalleryRow({render,items,pin,estimate,initial}:{
  render:(r:Entry)=>ReactNode;items:Entry[];pin:string;estimate:number;initial:boolean
}){
  const node=useRef<HTMLDivElement>(null);
  const [near,setNear]=useState(initial);
  const [focus,setFocus]=useState(false);
  const measured=useRef<{width:number;height:number}|null>(null);
  const live=near||focus||items.some(row=>row.id===pin);
  useLayoutEffect(()=>{
    const holder=node.current!;
    const observer=new IntersectionObserver(([entry])=>setNear(entry.isIntersecting),
      {root:holder.parentElement?.parentElement,rootMargin:"700px 0px"});
    observer.observe(holder);
    return ()=>observer.disconnect();
  },[]);
  useLayoutEffect(()=>{
    if(!live)return;
    const observer=new ResizeObserver(([entry])=>{
      if(entry.contentRect.height>0)measured.current={width:estimate,height:entry.contentRect.height};
    });
    observer.observe(node.current!);
    return ()=>observer.disconnect();
  },[live,estimate]);
  return <div ref={node} className="price-grid" onFocusCapture={()=>setFocus(true)}
    onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget))setFocus(false);}}
    style={live?undefined:{height:measured.current?.width===estimate?measured.current.height:estimate}}>
    {live&&items.map(render)}
  </div>;
}

export function MaterialGallery({host,rows,caption,top,remember,pin,render}:{
  host:RefObject<HTMLDivElement|null>;rows:Entry[];caption:string;top:number;
  remember:(top:number)=>void;pin:string;render:(row:Entry)=>ReactNode
}){
  const [width,setWidth]=useState(0);
  const start=useRef(top);
  const cols=width>1120?4:width>820?3:width>510?2:1;
  const estimate=Math.round(((width-(cols-1)*14)/cols)*2/3)+224;
  useLayoutEffect(()=>{
    const area=host.current!;
    const observer=new ResizeObserver(([entry])=>setWidth(Math.round(entry.contentRect.width)));
    observer.observe(area);
    setWidth(area.clientWidth-32);
    return ()=>observer.disconnect();
  },[host]);
  useLayoutEffect(()=>{
    if(width>0&&start.current){host.current!.scrollTop=start.current;start.current=0;}
  },[width,host]);
  return <div ref={host} className="pc-scroll" aria-label={caption}
    onScroll={e=>{deferMaterialImages(e.currentTarget);remember(e.currentTarget.scrollTop);}}>
    <div className="pc-gallery" style={{"--pc-columns":cols} as React.CSSProperties}>
      {width>0&&Array.from({length:Math.ceil(rows.length/cols)},(_,n)=>{
        const items=rows.slice(n*cols,(n+1)*cols);
        return <GalleryRow key={items.map(r=>r.id).join("/")} items={items} estimate={estimate} pin={pin}
          initial={Math.abs(n*(estimate+14)-top)<window.innerHeight+estimate} render={render}/>;
      })}
    </div>
  </div>;
}
