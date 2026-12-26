import {useLayoutEffect,useRef,useState} from "react";
import {Focus,Minus,Plus,RotateCcw,Scan} from "lucide-react";
import * as T from "three";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import {accessory,disposeTree,locate} from "./fitting-geometry";
import {piercedPanel} from "./fitting-panel";
import {braces,hardware,solid} from "./panel-geometry";
import {braceVariant} from "./door-brace";
import {mainFace,mirrored,move,physical,span,type Face,type PanelSettings,type layout} from "./panel-layout";
import type {Spec,Mount,MeshData} from "./fitting-layout";
import type {CabinetHole} from "./engineering-api";

type Scene={spec:Spec;face:Face;cfg:PanelSettings;plan:ReturnType<typeof layout>;active:string;select:(id:string)=>void;
  holes:boolean;inside:boolean;spread:number;manual:CabinetHole[];locks:Mount[];assets:Record<string,MeshData>;
  edit?:(cfg:PanelSettings,merge?:boolean)=>void};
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
  const handle=labels.querySelector("button")!;
  let state=initial,object:T.Group,frame=0,width=0,height=0,detailZoom=false;
  const start=new T.Vector3();
  const screen=(v:T.Vector3)=>{
    const out=v.clone().project(camera);
    return new T.Vector2((out.x+1)*width/2,(1-out.y)*height/2);
  };
  function draw(){
    frame=0;
    if(!width||!height)return;
    gpu.render(scene,camera);
    const pt=screen(start);
    const offset=state.active[0]==="v"?0:(detailZoom?78:36);
    const direction=pt.x+offset>width-20?-1:1;
    handle.style.setProperty("--lead",Math.max(0,offset-(detailZoom?32:12))+"px");
    handle.style.setProperty("--direction",String(direction));
    handle.style.left=(pt.x+direction*offset)+"px";handle.style.top=pt.y+"px";
    handle.style.visibility=pt.x<0||pt.x>width||pt.y<0||pt.y>height?"hidden":"visible";
  }
  function queue(){if(!frame)frame=requestAnimationFrame(draw);}
  function home(close=false){
    detailZoom=close;
    const {spec:s,face,inside}=state,{width:w,height:h}=span(s,face);
    const focus=close?start.clone():new T.Vector3(w/2,0,h/2);
    const dir=new T.Vector3(state.holes?0:state.spread?1.1:.24,inside?1:-1,state.holes?0:.14);
    const aspect=width/Math.max(height,1),extent=state.plan.groups.find(g=>g.id===state.active);
    const area=close?Math.max(145,(extent?.b??32)*3.6,((extent?.a??32)*3.8+84+state.spread*1.36)/aspect):
      Math.max(h*1.27,(w+64+state.spread*.8)*1.19/aspect);
    camera.top=area/2;camera.bottom=-camera.top;
    camera.right=aspect*area/2;camera.left=-camera.right;
    camera.position.copy(focus).addScaledVector(dir.normalize(),Math.max(w,h)*3+1000);
    camera.zoom=1;controls.target.copy(focus);
    camera.updateProjectionMatrix();controls.update();queue();
  }
  let signature="";
  function update(input:Scene){
    const last=state;state=input;
    const {spec:s,plan,face:f,cfg,manual,active,inside,holes,spread}=state,{width:w,height:h}=span(s,f);
    const leaf=f.startsWith("door"),t=leaf?s.gauge??2:s.structure?.wrap??1.5;
    const flipped=leaf?f==="door_right"||mirrored(s):f==="back"?!mirrored(s):physical(s,f)==="right";
    const changes=last.face!==f||last.spec.width!==s.width||last.spec.height!==s.height||
      last.spec.depth!==s.depth||last.inside!==inside||last.holes!==holes||!!spread!==!!last.spread;
    const stamp=JSON.stringify([w,h,t,flipped,active,spread,plan.groups,cfg,manual,Object.keys(state.assets),state.locks.map(x=>[x.id,x.x,x.y,x.h]),plan.faults]);
    if(object&&!changes&&stamp===signature)return;
    signature=stamp;
    if(object)disposeTree(object);
    object=new T.Group();scene.add(object);
    const layer=new T.Group();object.add(layer);
    if(flipped){layer.scale.x=-1;layer.position.x=w;}
    const rows=[...manual,...plan.holes].filter(c=>c.face===f);
    solid(layer,piercedPanel(w,h,t,false,rows),holes?"#e1eaf2":"#b4c6d6",0,0,0,true);
    if(!holes){
      if(leaf){
        for(const x of [1,w-1])solid(layer,new T.BoxGeometry(2,14,h-2),"#879cae",x,t+7,h/2,true);
        for(const z of [1,h-1])solid(layer,new T.BoxGeometry(w,14,2),"#879cae",w/2,t+7,z,true);
        braces(layer,s,{...cfg,brace:plan.brace},active,!!plan.faults.length);
      }
      hardware(layer,s,cfg,f,active,spread);
      if(f===mainFace(s))for(const mount of state.locks){
        const asset=state.assets[mount.material.id];
        if(!asset)continue;
        const model=accessory(asset,mount,s);
        locate(model,mount,s,active==="l"+mount.index);
        model.userData.pick="l"+mount.index;
        object.add(model);
      }
    }
    const b=plan.brace,variant=braceVariant(cfg.braceVariant);
    const ref=active==="b1"?w-(variant?b.seamHole:b.seam):(variant?b.hole:b.inset);
    start.set(flipped?w-ref:ref,inside?(variant?t+variant.depth+1:18):-1,
      variant?(h-variant.length)/2+variant.endInset:b.end+3.5);
    for(const g of plan.groups){
      if(g.face!==f)continue;
      const picked=g.id===active;
      const y=inside?t+2:-2;
      if(picked)start.set(flipped?w-g.u:g.u,y,g.v);
      if(holes||picked||g.issue){
        const a=g.a+3,b=g.b+3;
        const ink=g.issue?"#ba3f2c":picked?"#006f71":"#577f9b";
        const path=[[-a,-b],[a,-b],[a,b],[-a,b]].map(([x,z])=>new T.Vector3(g.u+x,y,g.v+z));
        const stroke=new T.LineLoop(new T.BufferGeometry().setFromPoints(path),new T.LineDashedMaterial({color:ink,
          dashSize:5,gapSize:3,depthTest:false,transparent:true,opacity:picked||g.issue?1:.6}));
        stroke.computeLineDistances();stroke.renderOrder=9;layer.add(stroke);
        const hit=new T.Mesh(new T.BoxGeometry(a*2,1,b*2),new T.MeshBasicMaterial({color:ink,opacity:g.issue?.24:0,
          depthTest:false,depthWrite:false,transparent:true}));
        hit.position.set(g.u,y,g.v);hit.userData.pick=g.id;layer.add(hit);
      }
    }
    if(changes)home();
    else if(detailZoom&&active!==last.active)home(true);
    queue();
  }
  function delta(){
    const a=screen(start),dx=object.children[0].scale.x;
    const u=screen(start.clone().add(new T.Vector3(dx,0,0))).sub(a);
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
  const ray=new T.Raycaster();
  return {update,delta,home,hit:(clientX:number,clientY:number)=>{
    const r=canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(2*(clientX-r.x)/r.width-1,1-2*(clientY-r.y)/r.height),camera);
    for(const hit of ray.intersectObject(object)){
      let node:T.Object3D|null=hit.object;
      while(node&&!node.userData.pick)node=node.parent;
      if(node){state.select(node.userData.pick);return;}
    }
  },zoom:(n:number)=>{
    camera.zoom=T.MathUtils.clamp(camera.zoom*n,.35,35);camera.updateProjectionMatrix();queue();
  },dispose:()=>{
    controls.removeEventListener("change",queue);controls.dispose();observer.disconnect();cancelAnimationFrame(frame);
    disposeTree(scene);gpu.dispose();
  }};
}

export function PanelStage(props:Scene){
  const canvas=useRef<HTMLCanvasElement>(null),labels=useRef<HTMLDivElement>(null);
  const live=useRef<ReturnType<typeof renderer>|null>(null),grab=useRef<Grab|null>(null);
  const [error,fail]=useState(false),[zoom,close]=useState(false);
  const {edit,active}=props;
  const click=useRef<[number,number]>([0,0]);
  const selected=props.plan.groups.find(g=>g.id===active&&g.face===props.face);
  const editable=edit&&!props.holes&&(selected||active[0]==="b");
  useLayoutEffect(()=>{
    try{live.current=renderer(canvas.current!,labels.current!,props);}catch{fail(true);}
    return ()=>{live.current?.dispose();live.current=null;};
  },[]);
  useLayoutEffect(()=>{live.current?.update(props);});
  useLayoutEffect(()=>{close(false);},[props.face,props.spec.width,props.spec.height,props.inside,props.holes,!!props.spread]);
  return <div className="fit-stage core-stage panels-stage">
    <canvas ref={canvas} aria-label="门板与通风三维试装" onPointerDown={e=>{click.current=[e.clientX,e.clientY];}}
      onPointerUp={e=>{if(Math.hypot(click.current[0]-e.clientX,click.current[1]-e.clientY)<4)live.current?.hit(e.clientX,e.clientY);}}/>
    <div className="core-pins" ref={labels} data-invalid={selected?.issue?true:undefined}>
      <button type="button" hidden={!editable} title="拖动定位，方向键微调" aria-label={"拖动"+(selected?.name??"弯角件")}
        onPointerDown={e=>{
          if(!live.current||!editable||e.button!==0)return;
          grab.current={x:e.clientX,y:e.clientY,initial:props,delta:live.current.delta(),moved:false};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onLostPointerCapture={()=>{grab.current=null;}}
        onPointerMove={e=>{
          const g=grab.current;if(!g||!edit)return;
          const [x,z]=g.delta(e.clientX-g.x,e.clientY-g.y);
          const snap=(v:number)=>Math.round(v*2)/2;
          if(!g.moved&&!snap(x)&&!snap(z))return;
          const p=g.initial;
          edit(move(p.spec,p.cfg,p.plan.lock,p.active,snap(x),snap(z)),g.moved);g.moved=true;
        }}
        onKeyDown={e=>{
          if(!edit||!["ArrowDown","ArrowUp","ArrowLeft","ArrowRight"].includes(e.key))return;
          e.preventDefault();e.stopPropagation();
          const n=e.shiftKey?1:.1,orientation=live.current?.delta()(e.key==="ArrowLeft"?-1:1,0)[0]??1;
          edit(move(props.spec,props.cfg,props.plan.lock,active,e.key==="ArrowLeft"||e.key==="ArrowRight"?n*Math.sign(orientation):0,
            e.key==="ArrowDown"?-n:e.key==="ArrowUp"?n:0));
        }}><i/></button>
    </div>
    <div className="core-zoom">
      <button type="button" aria-label="查看局部" title="查看局部" aria-pressed={zoom}
        onClick={()=>{live.current?.home(!zoom);close(!zoom);}}><Focus/></button>
      <button type="button" aria-label="放大" onClick={()=>live.current?.zoom(1.3)}><Plus/></button>
      <button type="button" aria-label="缩小" onClick={()=>live.current?.zoom(1/1.3)}><Minus/></button>
      <button type="button" aria-label="还原视角" title="还原视角" onClick={()=>{live.current?.home();close(false);}}>{zoom?<Scan/>:<RotateCcw/>}</button>
    </div>
    {error&&<div className="fit-fail" role="alert">未能加载三维细节，请检查浏览器图形加速</div>}
  </div>;
}
