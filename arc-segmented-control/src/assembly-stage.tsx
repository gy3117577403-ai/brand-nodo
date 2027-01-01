import {useEffect, useRef, useState} from "react";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {DoorOpen, Layers, RotateCcw, ScanEye} from "lucide-react";
import {assemble, type Assembly, type SalesModel} from "./ae-preview-assembly";
import {advance, closed, goalPose, samePose, type Pose} from "./lock-motion";
import {inspect, failed, type Input} from "./assembly-readout";

type View={open:boolean;spread:boolean;clear:boolean};
const initial:View={open:false,spread:false,clear:false};
function stage(canvas:HTMLCanvasElement, model:SalesModel, pick:(key:string)=>void) {
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1));
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,1,100000);
  camera.up.set(0,0,1);
  const controls=new OrbitControls(camera,canvas);
  controls.minZoom=.35; controls.maxZoom=15; controls.rotateSpeed=.73;
  const sun=new T.DirectionalLight(0xfffcf4,2.2),rim=new T.DirectionalLight(0xd1f5ff,1.25);
  sun.position.set(-2,-4,6);rim.position.set(4,3,1);
  scene.add(model.base,new T.HemisphereLight(0xf2fcff,0xb4c5cf,1.85),sun,rim);
  const center=model.bounds.getCenter(new T.Vector3());
  const radius=Math.max(1,model.bounds.getSize(new T.Vector3()).length()/2);
  const items=new Map<T.Object3D,string>(),surfaces=new Map<T.Mesh,T.Material|T.Material[]>();
  model.base.traverse(object=>{
    let node:T.Object3D|null=object;
    while(node&&!model.identities.has(node))node=node.parent;
    if(node)items.set(object,model.identities.get(node)!);
    if(object instanceof T.Mesh)surfaces.set(object,object.material);
  });
  const focus=new T.MeshStandardMaterial({color:0x00acb8,emissive:0x005c64,metalness:.23,roughness:.46,side:T.DoubleSide});
  const glass=new T.MeshBasicMaterial({color:0xabcbd1,transparent:true,opacity:.14,depthWrite:false,side:T.DoubleSide});
  let frame=0,prev=0,view=initial,pose:Pose=closed,level=0,keys:string[]=[];
  const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
  function reset(){
    camera.position.set(.64,-1.34,.42).normalize().multiplyScalar(radius*6).add(center);
    controls.target.copy(center);camera.zoom=1;controls.update();invalidate();
  }
  function invalidate(){if(!frame)frame=requestAnimationFrame(draw);}
  function draw(time:number){
    frame=0;
    const step=reduced?5000:Math.max(8,Math.min(42,time-prev||16));
    prev=time;
    const gate=view.open&&level===0;
    const goal=gate?goalPose(model.spec,true,false):closed;
    for(const p of advance(pose,goal,step))pose=p;
    const end=view.spread&&samePose(pose,closed)?1:0;
    const distance=Math.min(step/430,Math.abs(end-level));
    level+=Math.sign(end-level)*distance;
    model.apply(pose,level);
    const ratio=Math.max(.1,canvas.clientWidth/Math.max(1,canvas.clientHeight));
    const half=radius*(1.08+Math.max(pose.left,pose.right)/245+level*1.16)/Math.min(1,ratio);
    camera.left=-half*ratio;camera.right=half*ratio;camera.top=half;camera.bottom=-half;
    camera.updateProjectionMatrix();renderer.render(scene,camera);
    if(!samePose(pose,goal)||level!==end||gate!==view.open)invalidate();
  }
  function update(next:View,highlight:string[]) {
    view=next;keys=highlight;
    for(const [mesh,material] of surfaces) {
      const id=items.get(mesh);
      mesh.material=id&&keys.includes(id)?focus:(!id&&view.clear?glass:material);
    }
    invalidate();
    return !keys.length||[...items.values()].some(k=>keys.includes(k));
  }
  const ray=new T.Raycaster();
  let start:PointerEvent|undefined;
  function down(e:PointerEvent){start=e.isPrimary&&e.button===0?e:undefined;}
  function up(e:PointerEvent){
    if(!start||e.pointerId!==start.pointerId||Math.hypot(start.clientX-e.clientX,start.clientY-e.clientY)>4)return;
    start=undefined;
    const r=canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height),camera);
    for(const hit of ray.intersectObject(model.base,true)) {
      if(!(hit.object instanceof T.Mesh)||!hit.object.visible)continue;
      const id=items.get(hit.object);
      if(id){pick(id);break;}
      if(!view.clear)break;
    }
  }
  canvas.addEventListener("pointerdown",down);canvas.addEventListener("pointerup",up);
  const observer=new ResizeObserver(()=>{
    if(canvas.clientWidth&&canvas.clientHeight){
      renderer.setSize(canvas.clientWidth,canvas.clientHeight,false);invalidate();
    }
  });
  observer.observe(canvas);
  controls.addEventListener("change",invalidate);reset();
  return {reset,update,dispose(){
    observer.disconnect();controls.removeEventListener("change",invalidate);
    canvas.removeEventListener("pointerdown",down);canvas.removeEventListener("pointerup",up);
    cancelAnimationFrame(frame);controls.dispose();
    for(const [mesh,material] of surfaces)mesh.material=material;
    focus.dispose();glass.dispose();renderer.dispose();model.dispose();
  }};
}

export function AssemblyStage({input,highlight,pick}:{input:Input;highlight:string[];pick:(k:string)=>void}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const renderer=useRef<ReturnType<typeof stage>|null>(null);
  const pickRef=useRef(pick);
  const [view,set]=useState(initial),[error,fail]=useState(""),[retry,again]=useState(0);
  const [ready,mark]=useState(false),[hidden,hide]=useState(false),[missing,note]=useState("");
  useEffect(()=>{pickRef.current=pick;},[pick]);
  useEffect(()=>{
    mark(false);fail("");note("");
    const controller=new AbortController();
    inspect<Assembly & {signature:string}>("model",input,controller.signal).then(packet=>{
      if(controller.signal.aborted||!canvas.current)return;
      const model=assemble(packet);
      try{renderer.current=stage(canvas.current,model,k=>pickRef.current(k));}
      catch(e){model.dispose();throw e;}
      note(model.missing.length?"未显示 · "+model.missing.join("、"):"");
      mark(true);
    }).catch(e=>{if(!controller.signal.aborted)fail(failed(e));});
    return ()=>{controller.abort();renderer.current?.dispose();renderer.current=null;};
  },[input,retry]);
  useEffect(()=>{if(ready&&renderer.current)hide(!renderer.current.update(view,highlight));},[view,highlight,ready]);
  return <div className="ab-stage">
    <canvas ref={canvas} aria-label="AE 三维装配，可拖动旋转、滚轮缩放或点选零件"/>
    {!ready?<div className="ab-loading" role="status">{error||"正在读取装配模型…"}
      {error&&<button onClick={()=>again(retry+1)}>重试</button>}</div>:<>
      {(missing||hidden)&&<span role="status">{missing||(hidden?"此项没有独立可选网格":"")}</span>}
      <div className="ab-switch">
        <button aria-pressed={view.open} onClick={()=>set({...view,open:!view.open,spread:false})}><DoorOpen/>{view.open?"关门":"开门"}</button>
        <button aria-pressed={view.spread} onClick={()=>set({...view,open:false,spread:!view.spread})}><Layers/>{view.spread?"合拢":"分解"}</button>
        <button aria-pressed={view.clear} onClick={()=>set({...view,clear:!view.clear})}><ScanEye/>透视</button>
        <button onClick={()=>{renderer.current?.reset();set(initial);}}><RotateCcw/>复位</button>
      </div></>}
  </div>;
}
