import {useRef,useState,type RefObject} from "react";
import {Pencil} from "lucide-react";
import type {OutfitPart} from "./outfit-layout";
import type {Correction} from "./review-pose";
import {edges,edgeNames,rounded,type Edge} from "./mount-parameter-data";

type Layer=RefObject<HTMLDivElement|null>;
export type RoofHandles={
  change:(k:Edge,n:number)=>void;locked:Edge[];linked:boolean;buffer:(on:boolean)=>void;
};
type XY=[number,number];
type Projection=(x:number,y:number,z:number)=>number[];
type Area={x:number;y:number;hw:number;hh:number};
const intersects=(a:Area,b:Area)=>Math.abs(a.x-b.x)<a.hw+b.hw&&Math.abs(a.y-b.y)<a.hh+b.hh;
function obstacles(layer:HTMLElement){
  const bounds=layer.getBoundingClientRect();
  const tools=layer.parentElement?.querySelectorAll<HTMLElement>(".mr-camera,.mr-sights,.fit-view-tools,.fit-door-btn");
  return Array.from(tools??[]).map(tool=>{
    const r=tool.getBoundingClientRect();
    return {x:r.left-bounds.left+r.width/2,y:r.top-bounds.top+r.height/2,hw:r.width/2,hh:r.height/2};
  });
}
function position(tip:XY,center:XY,radius:number,w:number,h:number,taken:Area[],tips:XY[]){
  const [tx,ty]=tip,[cx,cy]=center,dx=tx-cx,dy=ty-cy;
  const l=Math.max(1,Math.hypot(dx,dy)),sx=dx/l,sy=dy/l,offset=w<440?29:38;
  const prefX=tx+sx*(radius+16),prefY=ty+sy*offset;
  const xs=[prefX,tx-radius-14,tx+radius+14,tx,radius,w-radius];
  const ys=[prefY,ty-offset,ty+offset,ty-2*offset,ty+2*offset,20,h-20];
  if(h<280)ys.push(h/2,h/2-37,h/2+37);
  let score=Infinity,best:Area|undefined;
  for(const x0 of xs)for(const y0 of ys){
    const x=Math.min(w-radius,Math.max(radius,x0)),y=Math.min(h-20,Math.max(20,y0));
    const box={x,y,hw:radius,hh:18};
    if(taken.some(r=>intersects(r,box)))continue;
    const obscures=tips.some(([a,b])=>Math.abs(a-x)<radius&&Math.abs(b-y)<22);
    const cost=(obscures?1200:0)+Math.hypot(x-prefX,y-prefY)+Math.max(0,(tx-x)*sx+(ty-y)*sy)*1.2;
    if(cost<score){best=box;score=cost;}
    if(score===0)return box;
  }
  return best;
}

// Project the installed part, including the selected edition's translation and turn.
// The label boxes use screen pixels. Their leader tips always stay on the model.
export function projectRoof(layer:HTMLDivElement,p:OutfitPart,pose:Correction|undefined,z:number,
  w:number,h:number,project:Projection){
  const x=(p.left??0)+(pose?.[0]??0),y=p.front+(pose?.[1]??0),rear=pose?.[5]===2;
  const top=(u:number,v:number)=>project(x+u*p.width,y+v*p.depth,
    z+p.low!+(p.height-p.low!)*(rear?1-v:v)) as XY;
  const [cx,cy]=top(.5,.5),from=top(.5,rear?.25:.75),to=top(.5,rear?.75:.25);
  const tips=[top(0,.5),top(1,.5),top(.5,0),top(.5,1)];
  const svg=layer.children[0],flow=svg.children[0] as SVGGElement;
  // Read once before SVG writes to avoid an extra layout per label during rotation.
  const taken=obstacles(layer);
  const radii=tips.map((_,i)=>Math.max(106,(layer.children[i+1] as HTMLElement).offsetWidth)/2+5);
  const dx=to[0]-from[0],dy=to[1]-from[1],len=Math.hypot(dx,dy);
  const limit=(n:number,low:number,high:number)=>Math.max(low,Math.min(n,high));
  flow.style.visibility=len<18||cy<42||cy>h-40?"hidden":"visible";
  flow.setAttribute("transform","translate("+cx+" "+cy+") rotate("+(Math.atan2(dy,dx)*180/Math.PI)+") scale("+limit(len/70,.54,1.18)+")");
  for(const [i,tip] of tips.entries()){
    const group=svg.children[i+1] as SVGGElement,box=layer.children[i+1] as HTMLElement;
    const [tx,ty]=tip;
    const slot=tx>=0&&ty>=0&&tx<=w&&ty<=h&&w>=245?position(tip,[cx,cy],radii[i],w,h,taken,tips):undefined;
    box.style.visibility=group.style.visibility=slot?"visible":"hidden";
    if(!slot)continue;
    taken.push(slot);
    const {x:bx,y:by}=slot;
    box.style.transform="translate("+bx+"px,"+by+"px) translate(-50%,-50%)";
    group.firstElementChild!.setAttribute("d","M"+tx+" "+ty+" L"+bx+" "+by);
    group.lastElementChild!.setAttribute("cx",String(tx));
    group.lastElementChild!.setAttribute("cy",String(ty));
  }
}

function EdgeLabel({k,n,handles}:{k:Edge;n:number;handles:RoofHandles}){
  const [editing,edit]=useState(false),[bad,warn]=useState(false);
  const button=useRef<HTMLButtonElement>(null),cancel=useRef(false);
  const name=edgeNames[k],locked=handles.locked.includes(k);
  const caption=name+" "+(n===0?"齐平":(n<0?"−":"+")+Math.abs(n)+" mm");
  const linked=handles.linked&&(k==="left"||k==="right");
  const title=locked?"当前为只读标注":(linked?"左右同步，":"")+"正值伸出，负值内缩，0 齐平";
  function finish(input:HTMLInputElement){
    handles.buffer(false);
    if(cancel.current)return;
    const v=Number(input.value),valid=input.value.trim()!==""&&Number.isFinite(v)&&Math.abs(v)<=5000&&rounded(v)===v;
    if(valid&&v!==n)handles.change(k,v);
    edit(false);warn(false);
  }
  return <div className="par-callout" data-edit={editing||undefined}>
    {editing?<><span>{name}</span><input aria-label={name+"边距 (mm)"} autoFocus defaultValue={n}
      onFocus={e=>e.target.select()} onBlur={e=>finish(e.currentTarget)} aria-invalid={bad}
      onChange={e=>{
        const v=Number(e.target.value),invalid=!e.target.value.trim()||!Number.isFinite(v)||Math.abs(v)>5000||rounded(v)!==v;
        warn(invalid);handles.buffer(!invalid&&v!==n);
      }}
      onKeyDown={e=>{
        if(e.key==="Escape"||e.key==="Enter"){
          e.preventDefault();e.stopPropagation();
          if(e.key==="Escape"){cancel.current=true;handles.buffer(false);edit(false);warn(false);}
          else if(bad)return;
          else e.currentTarget.blur();
          requestAnimationFrame(()=>button.current?.focus({preventScroll:true}));
        }
      }}/><small>mm</small>
      {bad&&<span role="alert">±5000 以内，最多两位小数</span>}
    </>:<button ref={button} type="button" aria-label={(locked?"":"修改")+caption} title={title}
        disabled={locked} onClick={()=>{cancel.current=false;edit(true);}}>
        {caption}{!locked&&<Pencil size={11}/>}
      </button>}
  </div>;
}

export function RoofLabels({target,p,pose,width,depth,handles}:{target:Layer;p:OutfitPart;
  pose?:Correction;width:number;depth:number;handles:RoofHandles}){
  const x=p.left!+(pose?.[0]??0),y=p.front+(pose?.[1]??0);
  const offsets=[-x,x+p.width-width,-y,y+p.depth-depth];
  return <div className="par-roof" ref={target}>
    <svg aria-hidden="true">
      <g className="par-flow"><path d="M-33 0H31 M18 -10L32 0 18 10"/><path d="M-33 0H31 M18 -10L32 0 18 10"/></g>
      {edges.map(k=><g key={k}><path/><circle r="3"/></g>)}
    </svg>
    {edges.map((k,i)=><EdgeLabel key={k} k={k} n={rounded(offsets[i])} handles={handles}/>)}
  </div>;
}
