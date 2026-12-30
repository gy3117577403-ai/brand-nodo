import {useLayoutEffect,useRef,useState} from "react";
import {AlertCircle,Maximize2,Minus,Plus,RotateCcw} from "lucide-react";
import {stage,type Shot} from "./studio-stage";
import {home,sizeName,doorName,metalName,type Lens,type Pin,type Spot} from "./sales-studio";

type Props=Shot&{publicView:boolean;mark:boolean;onMark:(spot:Spot)=>void;onSelect:(p:Pin)=>void;
  onLens:(next:Lens,instant?:boolean)=>void;onRatio:(v:number)=>void;onMiss:()=>void};
type XY={x:number;y:number};
const distance=(a:XY,b:XY)=>Math.hypot(a.x-b.x,a.y-b.y);
const limit=(v:number,a:number,b:number)=>Math.min(b,Math.max(a,v));
export function StudioCanvas(props:Props){
  const paper=useRef<HTMLCanvasElement>(null),ink=useRef<HTMLCanvasElement>(null);
  const markers=useRef<HTMLDivElement>(null),api=useRef<ReturnType<typeof stage>|undefined>(undefined);
  const pointers=useRef(new Map<number,XY>()),start=useRef<XY|undefined>(undefined),busy=useRef(false);
  const [broken,fail]=useState(false),[attempt,retry]=useState(0);
  const latest=useRef(props);latest.current=props;
  const lens=useRef(props.lens);lens.current=props.lens;
  const single=props.sides.length<2;
  function adjust(next:Partial<Lens>){
    const to={...lens.current,...next};lens.current=to;
    latest.current.onLens(to,true);
  }
  const zoom=(by:number)=>adjust({zoom:limit(lens.current.zoom*by,.5,7)});
  useLayoutEffect(()=>{
    const el=paper.current!;
    function lost(e:Event){e.preventDefault();fail(true);}
    function wheel(e:WheelEvent){e.preventDefault();zoom(Math.exp(-limit(e.deltaY,-130,130)*.0018));}
    el.addEventListener("wheel",wheel,{passive:false});
    el.addEventListener("webglcontextlost",lost);
    try{api.current=stage(el,ink.current!,markers.current!);}catch{fail(true);}
    return ()=>{
      el.removeEventListener("wheel",wheel);el.removeEventListener("webglcontextlost",lost);
      api.current?.dispose();api.current=undefined;
    };
  },[attempt]);
  useLayoutEffect(()=>{if(!broken)try{api.current?.update(props);}catch{fail(true);}},[props,attempt,broken]);
  return <div className="st-viewport">
    <canvas ref={paper} key={attempt} className="st-model" data-mark={props.mark} tabIndex={0}
      aria-label="方案三维视图，拖动旋转，滚轮或双指缩放，按住 Shift 平移"
      onContextMenu={e=>e.preventDefault()} onKeyDown={e=>{
        const v=lens.current;
        if(e.key==="ArrowLeft"||e.key==="ArrowRight")adjust({az:v.az+(e.key==="ArrowRight"?.12:-.12)});
        else if(e.key==="ArrowDown"||e.key==="ArrowUp")adjust({el:limit(v.el+(e.key==="ArrowUp"?.09:-.09),-1.43,1.56)});
        else if(e.key==="+"||e.key==="-")zoom(e.key==="+"?1.15:.87);
        else if(e.key==="Home")props.onLens(home);else return;
        e.preventDefault();
      }}
      onPointerDown={e=>{
        e.currentTarget.setPointerCapture(e.pointerId);
        const pos={x:e.clientX,y:e.clientY};pointers.current.set(e.pointerId,pos);start.current=pos;
        busy.current=pointers.current.size>1;
      }}
      onPointerMove={e=>{
        const map=pointers.current,prev=map.get(e.pointerId);
        if(!prev)return;
        const next={x:e.clientX,y:e.clientY},v=lens.current;
        const peer=Array.from(map.entries()).find(([id])=>id!==e.pointerId)?.[1];
        if(start.current&&distance(start.current,next)>4)busy.current=true;
        map.set(e.pointerId,next);
        const dx=next.x-prev.x,dy=next.y-prev.y;
        if(peer){
          zoom(distance(next,peer)/Math.max(1,distance(prev,peer)));
        }else if(e.shiftKey||e.buttons===2){
          adjust({x:limit(v.x+dx/(e.currentTarget.clientWidth*(props.mode==="pair"?.5:1)),-2,2),
            y:limit(v.y+dy/e.currentTarget.clientHeight,-2,2)});
        }else if(busy.current)adjust({az:v.az-dx*.008,el:limit(v.el+dy*.008,-1.43,1.56)});
      }}
      onPointerCancel={e=>{pointers.current.delete(e.pointerId);busy.current=true;}}
      onLostPointerCapture={e=>pointers.current.delete(e.pointerId)}
      onPointerUp={e=>{
        pointers.current.delete(e.pointerId);
        if(!props.mark||busy.current||e.button!==0||!start.current)return;
        const r=e.currentTarget.getBoundingClientRect(),hit=api.current?.hit(e.clientX-r.left,e.clientY-r.top);
        if(hit)props.onMark(hit);else props.onMiss();
      }}/>
    <canvas ref={ink} className="st-ink" aria-hidden="true"/>
    <div ref={markers} className="st-markers">
      {props.sides.length>0&&props.pins.filter(p=>p.spot).map((p,i)=><button type="button" key={p.id} data-pin={p.id}
        className={"st-pin "+p.state} onClick={()=>props.onSelect(p)} aria-label={p.spot!.label+" "+p.text}>
        {i+1}<span><strong>{p.spot!.label} · {p.role}</strong>{p.text}</span></button>)}
    </div>
    <div className="st-legends" data-pair={!single}>
      {props.sides.map(({plan:p},i)=><div key={i}>
        <b>{props.publicView?"方案 "+String.fromCharCode(65+i):p.name}</b>
        <small>{doorName(p.spec.door)} · {metalName(p.spec.metal)}</small><small>{sizeName(p)}</small>
      </div>)}
    </div>
    {!single&&<div className="st-cut" style={{left:(props.mode==="pair"?50:props.ratio*100)+"%"}}>
      {props.mode==="reveal"&&<button className="st-thumb" role="slider" aria-label="拖动比较两套方案" aria-valuemin={5}
        aria-valuemax={95} aria-valuenow={Math.round(props.ratio*100)}
        onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={e=>{
          if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
          const r=paper.current!.getBoundingClientRect();props.onRatio(limit((e.clientX-r.left)/r.width,.05,.95));
        }} onKeyDown={e=>{
          if(e.key==="ArrowRight"||e.key==="ArrowLeft")props.onRatio(limit(props.ratio+(e.key==="ArrowRight"?.05:-.05),.05,.95));
        }} onDoubleClick={()=>props.onRatio(.5)}>‹ ›</button>}
    </div>}
    <div className="st-zoom st-glass">
      <button aria-label="放大" onClick={()=>zoom(1.2)}><Plus/></button>
      <button aria-label="缩小" onClick={()=>zoom(1/1.2)}><Minus/></button>
      <button aria-label="适合窗口" title="适合窗口" onClick={()=>props.onLens({...props.lens,x:0,y:0,zoom:1})}><Maximize2/></button>
      <button aria-label="重置视角" title="重置视角" onClick={()=>props.onLens(home)}><RotateCcw/></button>
    </div>
    {broken&&<div className="st-empty" role="alert"><AlertCircle/>当前设备无法显示三维视图
      <button onClick={()=>{fail(false);retry(v=>v+1);}}>重新载入</button></div>}
  </div>;
}
