import {useLayoutEffect,useRef,useState} from "react";
import {anchorNames,dragBoard} from "./mount-layout";
import {Move,Focus,Minus,Plus,RotateCcw,Scan} from "lucide-react";
import * as T from "three";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import {disposeTree} from "./fitting-geometry";
import {detailModel} from "./structure-geometry";
import {dragCore,earthStandard,type Core,type Detail,type Structure,type EarthSide} from "./structure-layout";
import type {Spec} from "./fitting-layout";

type Scene={spec:Spec;p:Structure;detail:Detail;pull:number;earthSide?:EarthSide;edit?:(v:Core,merge?:boolean)=>void};
type Grab={x:number;y:number;initial:Scene;delta:(dx:number,dy:number)=>[number,number];moved:boolean};

function renderer(canvas:HTMLCanvasElement,labels:HTMLDivElement,initial:Scene){
  const gpu=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  gpu.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.01,50000);
  camera.up.set(0,0,1);
  const controls=new OrbitControls(camera,canvas);
  controls.minZoom=.35;controls.maxZoom=35;
  controls.minPolarAngle=.15;controls.maxPolarAngle=Math.PI-.15;
  controls.zoomToCursor=true;
  const key=new T.DirectionalLight(0xfffaf1,2.05);
  key.position.set(-3,-5,7);
  const rim=new T.DirectionalLight(0xe1f7ff,1.1);rim.position.set(4,1,4);
  const sky=new T.HemisphereLight(0xffffff,0xb7c9de,1.86);sky.position.set(0,0,1);
  scene.add(key,rim,sky);
  const handle=labels.querySelector("button")!,stamp=labels.querySelector("span")!;
  let state=initial,object:T.Group,frame=0,width=0,height=0,detailZoom=false;
  const start=new T.Vector3(),reference=new T.Vector3();
  const screen=(v:T.Vector3)=>{
    const out=v.clone().project(camera);
    return new T.Vector2((out.x+1)*width/2,(1-out.y)*height/2);
  };
  const guides=labels.querySelectorAll<SVGGElement>(".earth-guides g");
  function dimensions(){
    const {p,spec,earthSide}=state;
    const sign=earthSide==="right"?-1:1;
    const x=sign===1?p.wrap:spec.width-p.wrap;
    const [y,z]=p.earth,front=(p.earthRule??earthStandard).frontPlane;
    const project=(u:number,v:number)=>screen(new T.Vector3(x,u,v));
    const center=project(y,z);
    function measure(g:SVGGElement,a:T.Vector2,b:T.Vector2,c:T.Vector2,value:number){
      const length=b.distanceTo(c),room=c.distanceTo(center);
      const text=Number(value.toFixed(2))+" mm";
      // Don't leave labels floating over the far side or an edge-on view.
      const visible=(camera.position.x-controls.target.x)*sign>0&&length>26&&room>20&&
        Math.abs(b.clone().sub(c).normalize().dot(center.clone().sub(c).normalize()))<.86;
      g.style.display=visible?"":"none";
      if(!visible)return;
      const mid=b.clone().lerp(c,.5);
      const dir=c.clone().sub(center).normalize();
      const t=mid.addScaledVector(dir,12+Math.abs(dir.x)*text.length*3.6);
      const edge=(pt:T.Vector2,n:number)=>pt.clone().addScaledVector(dir,n).toArray().join(" ");
      if(t.x<text.length*4+3||t.x>width-text.length*4-3||t.y<12||t.y>height-12||
        (t.x<83&&Math.abs(t.y-height/2)<88)){g.style.display="none";return;}
      g.querySelector("path")!.setAttribute("d","M"+edge(a,0)+"L"+edge(b,4)+"M"+edge(b,0)+"L"+edge(c,0)+
        "M"+edge(center,10)+"L"+edge(c,4));
      const label=g.querySelector("text")!;
      label.setAttribute("x",String(t.x));label.setAttribute("y",String(t.y));
      if(label.textContent!==text)label.textContent=text;
    }
    measure(guides[0],project(front,z),project(front,z+15),project(y,z+15),y-front);
    measure(guides[1],project(y,0),project(y+18,0),project(y+18,z),z);
  }
  function draw(){
    frame=0;
    if(!width||!height)return;
    gpu.render(scene,camera);
    if(state.detail==="earth")dimensions();
    if(state.detail==="plate"){
      const {p,spec,pull}=state,[left,base]=p.origin??[27.5,17.5];
      labels.querySelectorAll<HTMLElement>("[data-board-handle]").forEach(pin=>{
        const i=Number(pin.dataset.boardHandle);
        const point=new T.Vector3(left+p.width*(i%3)/2,spec.depth-25-pull-p.gauge.mount,base+p.height*(2-Math.floor(i/3))/2);
        const {x,y}=screen(point);
        pin.style.left=x+"px";pin.style.top=y+"px";
        pin.style.visibility=x<4||x>width-4||y<6||y>height-6?"hidden":"visible";
      });
    }
    for(const [el,pt] of [[handle,start],[stamp,reference]] as const){
      if(el===stamp&&(state.detail==="top"||state.detail==="bottom")){
        stamp.removeAttribute("style");continue;
      }
      const {x,y}=screen(pt);
      el.style.left=x+"px";el.style.top=y+"px";
      el.style.visibility=x<4||x>width-4||y<6||y>height-6?"hidden":"visible";
    }
  }
  function queue(){if(!frame)frame=requestAnimationFrame(draw);}
  function home(close=false){
    detailZoom=close;
    const {spec:{width:w,depth:d,height:h},detail,p}=state;
    const seat=detail==="top"||detail==="bottom",earth=detail==="earth";
    const focus=seat?new T.Vector3(w/2,5,detail==="top"?h-12:12):
      earth?new T.Vector3(state.earthSide==="right"?w-4:4,p.earth[0],p.earth[1]):close?start.clone():new T.Vector3(w/2,d-27,h/2);
    const dir=seat?new T.Vector3(.43,-1,detail==="top"?-.49:.49):earth?new T.Vector3(state.earthSide==="right"?-1:1,-.35,.27):
      close?new T.Vector3(-.7,-1,.47):detail==="plate"?new T.Vector3(.44,-1,.22):new T.Vector3(.1,-1,.07);
    const aspect=width/Math.max(height,1);
    const span=seat?Math.max(76,132/aspect):earth||close?Math.max(142,204/aspect):
      Math.max(h*1.26,(w+66)*1.2/aspect);
    camera.top=span/2;camera.bottom=-camera.top;
    camera.right=aspect*span/2;camera.left=-camera.right;
    camera.position.copy(focus).addScaledVector(dir.normalize(),Math.max(w,h,d)*2+1000);
    camera.zoom=1;controls.target.copy(focus);
    camera.updateProjectionMatrix();controls.update();queue();
  }
  function update(input:Scene){
    const last=state;
    state=input;
    const {spec:s,p,detail,pull}=state;
    const changes=last.detail!==detail||last.earthSide!==input.earthSide||
      last.spec.width!==s.width||last.spec.height!==s.height||last.spec.depth!==s.depth;
    if(object&&last.p===p&&last.pull===pull&&!changes)return;
    if(object)disposeTree(object);
    object=detailModel(s,p,detail,pull,input.earthSide);scene.add(object);
    const [x,z]=p.studs[0],d=s.depth;
    if(detail==="top"||detail==="bottom"){
      const pad=p.pad;
      start.set(s.width/2+pad.sealX,pad.sealDepth-pull,detail==="top"?s.height-pad.sealTop-pad.sealHeight/2:pad.sealBottom+pad.sealHeight/2);
      reference.set(s.width/2,19,detail==="top"?s.height-5:5);
    }else if(detail==="earth"){
      start.set(input.earthSide==="right"?s.width-p.wrap-14:p.wrap+14,...p.earth);
    }else{
      start.set(x,d-p.wrap-32,z);
      reference.set(x,d-25-pull,z+26);
    }
    if(changes)home();
    queue();
  }
  function delta(){
    // Invert the projected two-axis basis so dragging follows the rotated work plane.
    const a=screen(start),earth=state.detail==="earth";
    const u=screen(start.clone().add(new T.Vector3(earth?0:1,earth?1:0,0))).sub(a);
    const v=screen(start.clone().add(new T.Vector3(0,0,1))).sub(a);
    const det=u.x*v.y-u.y*v.x;
    return (x:number,y:number):[number,number]=>Math.abs(det)<.05*u.length()*v.length()?[0,0]:
      [(x*v.y-y*v.x)/det,(y*u.x-x*u.y)/det];
  }
  function size(){
    width=canvas.clientWidth;height=canvas.clientHeight;
    if(!width||!height)return;
    gpu.setSize(width,height,false);home(detailZoom);
  }
  update(initial);size();
  controls.addEventListener("change",queue);
  const observer=new ResizeObserver(size);observer.observe(canvas);
  return {update,delta,home,front:()=>{
    home(false);camera.position.copy(controls.target).add(new T.Vector3(0,-3000,0));
    controls.update();queue();
  },zoom:(n:number)=>{
    camera.zoom=T.MathUtils.clamp(camera.zoom*n,.35,35);camera.updateProjectionMatrix();queue();
  },dispose:()=>{
    controls.removeEventListener("change",queue);controls.dispose();observer.disconnect();cancelAnimationFrame(frame);
    disposeTree(scene);gpu.dispose();
  }};
}

export function StructureStage(input:Scene){
  const points=input.p.earthPoints;
  const props=points?.length&&!points.some(([face])=>face===input.earthSide)?{...input,earthSide:points[0][0]}:input;
  const canvas=useRef<HTMLCanvasElement>(null),labels=useRef<HTMLDivElement>(null);
  const live=useRef<ReturnType<typeof renderer>|null>(null),grab=useRef<Grab|null>(null);
  const [error,fail]=useState(false),[zoom,close]=useState(false);
  const {spec,p,detail,edit}=props;
  const slot=detail==="top"||detail==="bottom",ground=detail==="earth";
  const editable=edit&&(!slot||p.slots.length>0);
  const plate=detail==="plate";
  const [front,straight]=useState(false);
  useLayoutEffect(()=>{
    try{live.current=renderer(canvas.current!,labels.current!,props);}catch{fail(true);}
    return ()=>{live.current?.dispose();live.current=null;};
  },[]);
  useLayoutEffect(()=>{live.current?.update(props);});
  useLayoutEffect(()=>{close(false);straight(false);},[detail,spec.width,spec.depth,spec.height]);
  return <div className="fit-stage core-stage">
    <canvas ref={canvas} aria-label="基础结构三维细节"/>
    <div ref={labels} className="core-pins" data-slot={slot||undefined}>
      <button type="button" hidden={!editable||plate||detail==="stud"&&(!!p.config.mounting?.stations||p.config.mounting?.weld==="cabinet")} title="拖动调整，方向键微调"
        aria-label={slot?"拖动密封胶":ground?"拖动接地焊点":"拖动安装板焊点"}
        onPointerDown={e=>{
          if(!live.current||!editable||e.button!==0)return;
          grab.current={x:e.clientX,y:e.clientY,initial:props,delta:live.current.delta(),moved:false};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onLostPointerCapture={()=>{grab.current=null;}}
        onPointerMove={e=>{
          const g=grab.current;if(!g||!edit)return;
          const [x,z]=g.delta(e.clientX-g.x,e.clientY-g.y);
          const snap=(v:number)=>Math.round(v*(slot?10:2))/(slot?10:2);
          if(!g.moved&&!snap(x)&&!snap(z))return;
          edit(dragCore(detail,spec,g.initial.p,snap(x),snap(z)),g.moved);g.moved=true;
        }}
        onKeyDown={e=>{
          if(!edit||!["ArrowDown","ArrowUp","ArrowLeft","ArrowRight"].includes(e.key))return;
          e.preventDefault();e.stopPropagation();
          const n=e.shiftKey?1:.1;
          edit(dragCore(detail,spec,p,e.key==="ArrowLeft"?-n:e.key==="ArrowRight"?n:0,
            e.key==="ArrowDown"?-n:e.key==="ArrowUp"?n:0));
        }}><i/></button>
      {plate&&editable&&anchorNames.map((name,i)=><button type="button" key={i} data-board-handle={i}
        aria-label={i===4?"移动安装板":"调整安装板"+name} title={i===4?"拖动移动 · 方向键微调":"拖动"+name+"调整尺寸"}
        onPointerDown={e=>{
          if(!live.current||e.button!==0)return;
          grab.current={x:e.clientX,y:e.clientY,initial:props,delta:live.current.delta(),moved:false};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onLostPointerCapture={()=>{grab.current=null;}}
        onPointerMove={e=>{
          const g=grab.current;if(!g||!edit||!e.currentTarget.hasPointerCapture(e.pointerId))return;
          const [dx,dz]=g.delta(e.clientX-g.x,e.clientY-g.y);
          if(!g.moved&&Math.abs(dx)+Math.abs(dz)<.4)return;
          edit(dragBoard(spec,g.initial.p,i,Math.round(dx*2)/2,Math.round(dz*2)/2,!e.altKey),g.moved);
          g.moved=true;
        }}
        onKeyDown={e=>{
          if(!edit||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
          e.preventDefault();e.stopPropagation();
          const n=e.shiftKey?1:.1;
          edit(dragBoard(spec,p,i,e.key==="ArrowLeft"?-n:e.key==="ArrowRight"?n:0,e.key==="ArrowUp"?n:e.key==="ArrowDown"?-n:0));
        }}>{i===4?<Move/>:<i/>}</button>)}
      <span hidden={!slot&&!zoom}>{slot?"原槽 29 × 5":"M8 × 32"}</span>
      <svg aria-hidden="true" className="earth-guides" style={{display:ground?"block":"none"}}>
        <g><path/><text/></g><g><path/><text/></g>
      </svg>
    </div>
    <div className="core-zoom">
      {plate&&<button type="button" aria-pressed={front} title="正视安装板" aria-label="正视安装板"
        onClick={()=>{if(front)live.current?.home();else live.current?.front();straight(!front);close(false);}}><Scan/></button>}
      {!slot&&!ground&&<button type="button" aria-label="放大焊点" title="放大焊点" aria-pressed={zoom}
        onClick={()=>{live.current?.home(!zoom);close(!zoom);straight(false);}}><Focus/></button>}
      <button type="button" aria-label="放大" onClick={()=>live.current?.zoom(1.3)}><Plus/></button>
      <button type="button" aria-label="缩小" onClick={()=>live.current?.zoom(1/1.3)}><Minus/></button>
      <button type="button" aria-label="还原视角" title="还原视角" onClick={()=>{live.current?.home();close(false);straight(false);}}>{zoom?<Scan/>:<RotateCcw/>}</button>
    </div>
    {error&&<div className="fit-fail" role="alert">未能加载三维细节，请检查浏览器图形加速</div>}
  </div>;
}
