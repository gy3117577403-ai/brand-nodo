import {useLayoutEffect,useRef,useState} from "react";
import {Focus,Minus,Plus,RotateCcw} from "lucide-react";
import * as T from "three";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import {enclosure,disposeTree} from "./fitting-geometry";
import {underside,spacing,spreadFactor} from "./entry-geometry";
import {drag,clamp,type Layout,type View,type Config,type Handle} from "./entry-layout";
import type {Spec} from "./fitting-layout";

type Props={spec:Spec;plan:Layout;view:View;active:number;pull:number;
  pick:(i:number)=>void;edit?:(cfg:Config,merge:boolean)=>void};
type Grip={i:number;key:Handle;x:number;y:number;cfg:Config;moved:boolean;delta:(x:number,y:number)=>number[]};
const knobs=["left","right","front","rear"] as const;
const names={left:"左边",right:"右边",front:"前边",rear:"后边"};

function renderer(canvas:HTMLCanvasElement,labels:HTMLDivElement,initial:Props){
  const gpu=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
  gpu.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.01,50000);
  camera.up.set(0,0,1);
  const orbit=new OrbitControls(camera,canvas);
  orbit.minZoom=.35;orbit.maxZoom=20;orbit.minPolarAngle=.04;orbit.maxPolarAngle=Math.PI-.0001;
  orbit.zoomToCursor=true;
  const sun=new T.DirectionalLight(0xfffaf3,1.84),fill=new T.DirectionalLight(0xe4f5ff,1.16);
  sun.position.set(-3,-5,-6);fill.position.set(4,1,4);
  scene.add(sun,fill,new T.AmbientLight(0xffffff,1.58));
  const ray=new T.Raycaster(),reduce=window.matchMedia("(prefers-reduced-motion: reduce)");
  let state=initial,frame=0,w=0,h=0,root:T.Group,pose:(t:number)=>void,close=false;
  let amount=0,target=0,previous=0;
  const project=(x:number,y:number,z:number)=>{
    const a=new T.Vector3(x,y,z).project(camera);
    return new T.Vector2((1+a.x)*w/2,(1-a.y)*h/2);
  };
  const queue=()=>{if(!frame)frame=requestAnimationFrame(draw);};
  function draw(time:number){
    frame=0;
    if(!w||!h||!root)return;
    if(amount!==target){
      const step=reduce.matches?1:Math.max(.01,Math.min(.12,(time-previous)/460));
      amount+=Math.sign(target-amount)*Math.min(step,Math.abs(amount-target));
      if(Math.abs(target-amount)<.001)amount=target;
      previous=time;queue();
    }
    pose(amount);
    gpu.render(scene,camera);
    const {plan,active}=state,a=plan.plates[active],p=plan.config.plates[active];
    if(!a||!p)return;
    for(const el of labels.querySelectorAll<HTMLElement>("[data-edge]")){
      const k=el.dataset.edge;
      const delta=(a:number,neg:string,pos:string)=>k===neg?-a/2:k===pos?a/2:0;
      const pt=project(a.x+delta(a.width,"left","right"),a.y+delta(a.depth,"front","rear"),-2-p.gauge);
      const center=project(a.x,a.y,-2-p.gauge);
      const {x,y}=pt.clone().sub(center).setLength(10).add(pt);
      el.style.left=x+"px";el.style.top=y+"px";
      el.style.visibility=x<6||x>w-6||y<8||y>h-8||a.width<1||a.depth<1?"hidden":"visible";
    }
  }
  function home(focus=false){
    close=focus;
    const {spec:s,active,plan,view}=state;
    const {width:x,height:z,depth:y}=s;
    const a=focus?plan.plates[active]:undefined;
    const whole=view==="whole",split=view==="explode";
    const from=whole?new T.Vector3(.57,-1,-.82):split?new T.Vector3(.24,-1,-.42):new T.Vector3(0,-.0002,-1);
    const stretch=split?spacing(s)*spreadFactor:0;
    const max=whole?z:Math.max(0,...plan.config.plates.map(p=>p.boss));
    const center=new T.Vector3(a?.x??x/2,a?.y??y/2+10,whole?z/2:-(stretch+max)/2);
    const width=a?Math.max(90,a.width+54):x,depth=a?Math.max(80,a.depth+44):y;
    const aspect=w/Math.max(h,1);
    const span=whole?Math.max(z*.92+.65*y+.37*x,(x+.55*y)/aspect)*1.19:
      split?Math.max((width+.3*depth)*1.18/aspect,(stretch+max)*1.06+depth*.48+width*.10+132):
      Math.max(width*(w<540?1.18:1.24)/aspect,depth*1.2+72);
    if(split)center.z+=span*.045;
    camera.top=span/2;camera.bottom=-camera.top;camera.right=span/2*aspect;camera.left=-camera.right;
    camera.position.copy(center).addScaledVector(from.normalize(),Math.max(x,y,z)*3+2000);
    camera.zoom=1;orbit.target.copy(center);camera.updateProjectionMatrix();orbit.update();queue();
  }
  function update(input:Props){
    const last=state;
    state=input;
    const {spec,view,plan,active,pull}=state;
    const reset=!root||last.view!==view||spec.width!==last.spec.width||spec.height!==last.spec.height||spec.depth!==last.spec.depth;
    if(reset||last.plan!==plan||last.spec!==spec||last.active!==active){
      if(root)disposeTree(root);
      if(view==="whole"){
        root=enclosure(spec,undefined,true).base;
        pose=()=>{};
      }else{
        const layer=underside(spec,plan,active,view==="holes");
        root=layer.root;pose=layer.pose;
      }
      scene.add(root);
    }
    if(reset)home();else if(close&&last.active!==active)home(true);
    const next=view==="explode"?pull:0;
    if(target!==next){target=next;previous=performance.now();}
    if(view==="holes"||view==="whole")amount=0;
    queue();
  }
  function size(){
    w=canvas.clientWidth;h=canvas.clientHeight;
    if(!w||!h)return;
    gpu.setSize(w,h,false);home(close);
  }
  function delta(){
    const a=project(0,0,0),u=project(1,0,0).sub(a),v=project(0,1,0).sub(a);
    const det=u.x*v.y-u.y*v.x;
    return (x:number,y:number)=>Math.abs(det)<.04*u.length()*v.length()?[0,0]:[(v.y*x-v.x*y)/det,(u.x*y-u.y*x)/det];
  }
  function hit(x:number,y:number):number|undefined{
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(2*(x-rect.left)/rect.width-1,1-2*(y-rect.top)/rect.height),camera);
    let node:T.Object3D|null=ray.intersectObject(root,true).find(h=>h.object instanceof T.Mesh)?.object??null;
    while(node){
      if(node.userData.entry!=null)return node.userData.entry;
      node=node.parent;
    }
  }
  update(initial);size();
  orbit.addEventListener("change",queue);
  const observer=new ResizeObserver(size);observer.observe(canvas);
  return {update,home,delta,hit,zoom:(rate:number)=>{
    camera.zoom=clamp(camera.zoom*rate,.35,20);camera.updateProjectionMatrix();queue();
  },dispose:()=>{
    observer.disconnect();orbit.removeEventListener("change",queue);orbit.dispose();cancelAnimationFrame(frame);
    disposeTree(scene);gpu.dispose();
  }};
}

export function EntryStage(props:Props){
  const canvas=useRef<HTMLCanvasElement>(null),labels=useRef<HTMLDivElement>(null);
  const live=useRef<ReturnType<typeof renderer>|null>(null),grab=useRef<Grip|null>(null);
  const [error,fail]=useState(false);
  const {active,edit,pick,plan,view}=props;
  const selected=plan.plates[active],flat=view==="bottom";
  useLayoutEffect(()=>{
    try{live.current=renderer(canvas.current!,labels.current!,props);}catch{fail(true);}
    return ()=>{live.current?.dispose();live.current=null;};
  },[]);
  useLayoutEffect(()=>{live.current?.update(props);});
  function keydown(e:React.KeyboardEvent,key:Handle){
    if(!edit||!selected||!flat||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const n=e.shiftKey?10:1;
    edit(drag(plan.config,active,key,e.key==="ArrowLeft"?-n:e.key==="ArrowRight"?n:0,
      e.key==="ArrowUp"?-n:e.key==="ArrowDown"?n:0),false);
  }
  return <div className="fit-stage core-stage entry-stage" onPointerDownCapture={e=>{
    if(!live.current||!e.isPrimary||e.button!==0||grab.current)return;
    const target=e.target as HTMLElement;
    const key=target.closest<HTMLElement>("[data-edge]")?.dataset.edge as Handle|undefined;
    if(!key&&target!==canvas.current)return;
    const i=key?active:live.current.hit(e.clientX,e.clientY);
    if(i==null)return;
    pick(i);
    if(!flat||!edit)return;
    grab.current={x:e.clientX,y:e.clientY,i,cfg:plan.config,moved:false,key:key??"move",delta:live.current.delta()};
    e.preventDefault();e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);
    (key?target.closest("button"):canvas.current)?.focus({preventScroll:true});
  }} onLostPointerCapture={()=>{grab.current=null;}}
    onPointerMove={e=>{
      const g=grab.current;
      if(!g||!edit||!e.isPrimary){
        if(canvas.current&&e.target===canvas.current&&!e.buttons)
          canvas.current.style.cursor=live.current?.hit(e.clientX,e.clientY)!=null?(flat&&edit?"move":"pointer"):"grab";
        return;
      }
      const dx=e.clientX-g.x,dy=e.clientY-g.y;
      if(!g.moved&&Math.hypot(dx,dy)<3)return;
      const [x,y]=g.delta(dx,dy);
      edit(drag(g.cfg,g.i,g.key,Math.round(x),Math.round(y)),g.moved);g.moved=true;
    }}>
    <canvas ref={canvas} tabIndex={0} aria-label="底部进线三维试装，拖动盖板定位，拖动边点改尺寸，拖动空白旋转" onKeyDown={e=>keydown(e,"move")}/>
    <div ref={labels} className="entry-grips" hidden={!selected||!flat}>
      {knobs.map(key=><button type="button" key={key} hidden={!edit} data-edge={key} aria-label={"拖动"+names[key]+"调整盖板"}
        title={"拖动"+names[key]+"调整盖板"} onKeyDown={e=>keydown(e,key)}><i/></button>)}
      {selected&&<span data-edge="move">{selected.width} × {selected.depth}</span>}
    </div>
    <div className="core-zoom">
      {selected&&view!=="whole"&&<button type="button" aria-label="聚焦当前板" title="聚焦当前板" onClick={()=>live.current?.home(true)}><Focus/></button>}
      <button type="button" aria-label="放大" onClick={()=>live.current?.zoom(1.3)}><Plus/></button>
      <button type="button" aria-label="缩小" onClick={()=>live.current?.zoom(1/1.3)}><Minus/></button>
      <button type="button" aria-label="还原视角" title="还原视角" onClick={()=>live.current?.home()}><RotateCcw/></button>
    </div>
    {error&&<div className="fit-fail" role="alert">未能加载三维细节，请检查浏览器图形加速</div>}
  </div>;
}
