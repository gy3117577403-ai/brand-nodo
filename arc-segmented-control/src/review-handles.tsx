import {useRef,type PointerEvent as DragEvent,type RefObject} from "react";
import {Vector3,type Box3,type Object3D} from "three";
import {zero,type Changes} from "./review-pose";

type Handle={axis:number;startX:number;startY:number;dx:number;dy:number;initial:Changes;first:boolean};
const names=["右","后","上"];
const inverse=["左","前","下"];
type Target=RefObject<HTMLDivElement|null>;

// The projected vector of one real millimetre changes with zoom, camera and door angle.
// Drawing these in the existing viewer frame avoids a React render on every orbit tick.
export function projectHandles(ref:Target,box:Box3,parent:Object3D,point:(v:Vector3)=>number[],w:number,h:number){
  const root=ref.current;
  if(!root||box.isEmpty())return;
  const centre=box.getCenter(new Vector3());
  const [x,y]=point(centre.clone());
  // On an open left-hand leaf the lock can swing behind the floating zoom rail.
  // Try the reverse axis before the draggable label goes under that rail.
  const host=root.parentElement,tools=host?.querySelector(".fit-view-tools");
  const rail=tools?.getBoundingClientRect(),view=rail?.width?host?.getBoundingClientRect():undefined;
  const covered=(a:number,b:number)=>{
    if(!rail||!view)return false;
    const px=view.left+a*view.width/w,py=view.top+b*view.height/h;
    return px>rail.left-20&&px<rail.right+20&&py>rail.top-20&&py<rail.bottom+20;
  };
  root.style.transform="translate("+x+"px,"+y+"px)";
  const endpoints:number[][]=[];
  const scale=Math.hypot(...[0,1,2].map(k=>{
    const [px]=point(centre.clone().add(new Vector3().setComponent(k,1)));return px-x;
  }));
  for(let i=0;i<3;i++){
    const axis=root.children[i] as HTMLElement;
    const button=axis.firstElementChild as HTMLButtonElement;
    const vector=new Vector3().setComponent(i,1).transformDirection(parent.matrixWorld);
    const [u,v]=point(centre.clone().add(vector)),dx=u-x,dy=v-y,length=Math.hypot(dx,dy);
    axis.hidden=axis.dataset.locked!==undefined||length<.18*scale;
    if(axis.hidden)continue;
    let sign=1,dist=72;
    const invalid=()=>{
      const a=x+sign*dist*dx/length,b=y+sign*dist*dy/length;
      return a<23||a>w-23||b<24||b>h-24||covered(a,b)||endpoints.some(([p,q])=>Math.hypot(a-p,b-q)<39);
    };
    if(invalid()){
      sign=-1;
      if(invalid()){
        dist=44;
        if(invalid())sign=1;
      }
    }
    const angle=Math.atan2(sign*dy,sign*dx);
    endpoints.push([x+dist*sign*dx/length,y+dist*sign*dy/length]);
    axis.style.width=dist+"px";
    axis.style.transform="rotate("+angle+"rad)";
    button.style.transform="translate(50%,-50%) rotate("+(-angle)+"rad)";
    button.dataset.dx=String(dx);button.dataset.dy=String(dy);
    button.dataset.sign=String(sign);
    const name=sign>0?names[i]:inverse[i];
    if(button.textContent!==name)button.textContent=name;
    button.title="拖动调整 · 单击向"+name+" 1 mm";
    button.setAttribute("aria-label","沿"+name+"方向移动");
  }
}

export function Handles({target,instance,parts,moves,all,apply,axes}:{
  axes?:number[];
  target:Target;instance:number;parts:number;moves:Changes;all:boolean;apply:(moves:Changes,first:boolean)=>void
}){
  const held=useRef<Handle|null>(null);
  const dragged=useRef(false);
  function move(d:Handle,delta:number){
    const next={...d.initial};
    for(let i=0;i<parts;i++){
      if(i!==instance&&!all)continue;
      const v=next[i]=[...(d.initial[i]??zero)];
      v[d.axis]=Math.min(5000,Math.max(-5000,Math.round(v[d.axis]*1000+Math.round(delta*10)*100)/1000));
      if(v.every(n=>n===0))delete next[i];
    }
    apply(next,d.first);d.first=false;
  }
  const start=(e:DragEvent<HTMLButtonElement>,axis:number)=>{
    if(e.button!==0)return;
    dragged.current=false;
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current={axis,startX:e.clientX,startY:e.clientY,initial:moves,first:true,
      dx:Number(e.currentTarget.dataset.dx),dy:Number(e.currentTarget.dataset.dy)};
  };
  return <div className="mr-handles" ref={target}>{names.map((label,i)=>
    <div className="mr-vector" key={label} data-locked={axes&&!axes.includes(i)||undefined}>
      <button type="button" aria-label={label} onPointerDown={e=>start(e,i)}
        onLostPointerCapture={()=>{held.current=null;}}
        onPointerMove={e=>{
          const d=held.current;
          if(!d||d.axis!==i||!e.currentTarget.hasPointerCapture(e.pointerId))return;
          const x=e.clientX-d.startX,y=e.clientY-d.startY;
          if(d.first&&Math.hypot(x,y)<3)return;
          dragged.current=true;
          move(d,(x*d.dx+y*d.dy)/(d.dx*d.dx+d.dy*d.dy));
        }}
        onClick={e=>{if(!e.detail||!dragged.current)move({axis:i,startX:0,startY:0,initial:moves,first:true,dx:1,dy:1},Number(e.currentTarget.dataset.sign));}}/>
    </div>)}</div>;
}
