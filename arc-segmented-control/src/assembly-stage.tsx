import {useEffect, useRef, useState} from "react";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {DoorOpen, Layers, RotateCcw, ScanEye} from "lucide-react";
import {assemble, type Assembly, type SalesModel} from "./ae-preview-assembly";
import {advance, closed, goalPose, samePose, type Pose} from "./lock-motion";
import {inspect, failed, type Input} from "./assembly-readout";

type View={open:boolean;spread:boolean;clear:boolean;local:boolean;amount:number};
const initial:View={open:false,spread:false,clear:false,local:false,amount:.68};
function stage(canvas:HTMLCanvasElement, model:SalesModel, pick:(key:string,detail:boolean)=>void) {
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
  const companion=new T.MeshStandardMaterial({color:0x5e97d9,emissive:0x113363,roughness:.55,side:T.DoubleSide});
  const visibility=new Map([...surfaces.keys()].map(mesh=>[mesh,mesh.visible]));
  const shifted=new Map<T.Object3D,T.Vector3>();
  const offset=new T.Vector3(),world=new T.Vector3();
  let target:T.Vector3|undefined,zoom=1,local=0,near=false;
  let frame=0,prev=0,view=initial,pose:Pose=closed,level=0,keys:string[]=[];
  const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
  function reset(){
    target=undefined;
    camera.position.set(.64,-1.34,.42).normalize().multiplyScalar(radius*6).add(center);
    controls.target.copy(center);camera.zoom=1;controls.update();invalidate();
  }
  function cancelFlight(){target=undefined;}
  controls.addEventListener("start",cancelFlight);
  function aim(){
    const bounds=new T.Box3();
    const box=new T.Box3();
    model.base.updateMatrixWorld(true);
    for(const mesh of surfaces.keys()){
      if(!mesh.visible||!keys.includes(items.get(mesh)||""))continue;
      if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
      if(mesh.geometry.boundingBox)bounds.union(box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld));
    }
    target=bounds.isEmpty()||!near?center.clone():bounds.getCenter(new T.Vector3());
    const size=bounds.getSize(new T.Vector3()).length();
    zoom=near&&size?T.MathUtils.clamp(radius*1.55/size,1,10):1;
  }
  function invalidate(){if(!frame)frame=requestAnimationFrame(draw);}
  function draw(time:number){
    frame=0;
    const step=reduced?5000:Math.max(8,Math.min(42,time-prev||16));
    prev=time;
    const gate=view.open&&level===0&&local===0;
    const goal=gate?goalPose(model.spec,true,false):closed;
    for(const p of advance(pose,goal,step))pose=p;
    const expanded=view.spread&&samePose(pose,closed);
    const partial=expanded&&view.local&&keys.length>0;
    const end=expanded&&!partial?view.amount:0;
    const desired=partial?view.amount:0;
    local+=Math.sign(desired-local)*Math.min(step/400,Math.abs(desired-local));
    const distance=Math.min(step/430,Math.abs(end-level));
    level+=Math.sign(end-level)*distance;
    for(const [node,position] of shifted)node.position.copy(position);
    shifted.clear();
    model.apply(pose,level);
    if(local){
      model.base.updateMatrixWorld(true);
      for(const [node,id] of model.identities){
        if(!keys.includes(id)||!node.parent)continue;
        let ancestor:T.Object3D|null=node.parent;
        while(ancestor&&!keys.includes(model.identities.get(ancestor)||""))ancestor=ancestor.parent;
        if(ancestor)continue;
        shifted.set(node,node.position.clone());
        node.getWorldPosition(world);
        offset.copy(world).sub(center).multiplyScalar(.18*local);
        offset.y-=radius*.38*local;
        node.position.copy(node.parent.worldToLocal(world.add(offset)));
      }
    }
    if(near&&(view.spread||view.open)&&target)aim();
    if(target){
      const t=reduced?1:1-Math.exp(-step/72);
      offset.copy(target).sub(controls.target);
      if(offset.length()<radius*.003&&Math.abs(camera.zoom-zoom)<.01){
        camera.position.add(offset);controls.target.copy(target);camera.zoom=zoom;target=undefined;
      }else{
        camera.position.addScaledVector(offset,t);controls.target.addScaledVector(offset,t);
        camera.zoom+=(zoom-camera.zoom)*t;invalidate();
      }
      controls.update();
    }
    const ratio=Math.max(.1,canvas.clientWidth/Math.max(1,canvas.clientHeight));
    const half=radius*(1.08+Math.max(pose.left,pose.right)/245+level*1.16)/Math.min(1,ratio);
    camera.left=-half*ratio;camera.right=half*ratio;camera.top=half;camera.bottom=-half;
    camera.updateProjectionMatrix();renderer.render(scene,camera);
    if(!samePose(pose,goal)||level!==end||local!==desired||gate!==view.open)invalidate();
  }
  function update(next:View,highlight:string[],related:string[],hidden:string[],close:boolean) {
    const changed=keys.join("/")!==highlight.join("/")||near!==close;
    view=next;keys=highlight;near=close;
    for(const [mesh,material] of surfaces) {
      const id=items.get(mesh);
      mesh.visible=!!visibility.get(mesh)&&(!id||!hidden.includes(id));
      mesh.material=id&&keys.includes(id)?focus:id&&related.includes(id)?companion:
        near||(!id&&view.clear)?glass:material;
    }
    if(changed||(near&&(view.spread||view.open)))aim();
    invalidate();
    return !keys.length||[...items.values()].some(k=>keys.includes(k));
  }
  let last="",lastAt=0;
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
      if(id){
        const now=performance.now();
        pick(id,id===last&&now-lastAt<340);
        lastAt=now;last=id;break;
      }
      if(!view.clear&&!near)break;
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
    companion.dispose();focus.dispose();glass.dispose();renderer.dispose();model.dispose();
  }};
}

export function AssemblyStage({input,highlight,related,hidden:masked,closeUp,pick,reset}:{input:Input;highlight:string[];
  related:string[];hidden:string[];closeUp:boolean;pick:(k:string,double:boolean)=>void;reset:()=>void}){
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
      try{renderer.current=stage(canvas.current,model,(key,double)=>pickRef.current(key,double));}
      catch(e){model.dispose();throw e;}
      note(model.missing.length?"未显示 · "+model.missing.join("、"):"");
      mark(true);
    }).catch(e=>{if(!controller.signal.aborted)fail(failed(e));});
    return ()=>{controller.abort();renderer.current?.dispose();renderer.current=null;};
  },[input,retry]);
  useEffect(()=>{if(ready&&renderer.current)hide(!renderer.current.update(view,highlight,related,masked,closeUp));},[view,highlight,related,masked,closeUp,ready]);
  return <div className="ab-stage">
    <canvas ref={canvas} aria-label="AE 三维装配，可拖动旋转、滚轮缩放或点选零件"/>
    {!ready?<div className="ab-loading" role="status">{error||"正在读取装配模型…"}
      {error&&<button onClick={()=>again(retry+1)}>重试</button>}</div>:<>
      {(missing||hidden)&&<span role="status">{missing||(hidden?"此项没有独立可选网格":"")}</span>}
      {view.spread&&<div className="ad-level">
        {!!highlight.length&&<button aria-pressed={view.local} onClick={()=>set({...view,local:!view.local})}>{view.local?"仅当前部件":"整柜分解"}</button>}
        <input type="range" min="0" max="1" step=".01" aria-label="分解距离" value={view.amount}
          onChange={e=>set({...view,amount:Number(e.target.value)})}/>
      </div>}
      <div className="ab-switch">
        <button aria-pressed={view.open} onClick={()=>set({...view,open:!view.open,spread:false})}><DoorOpen/>{view.open?"关门":"开门"}</button>
        <button aria-pressed={view.spread} onClick={()=>set({...view,open:false,spread:!view.spread,local:!!highlight.length})}><Layers/>{view.spread?"合拢":"分解"}</button>
        <button aria-pressed={view.clear} onClick={()=>set({...view,clear:!view.clear})}><ScanEye/>透视</button>
        <button onClick={()=>{renderer.current?.reset();set(initial);reset();}}><RotateCcw/>复位</button>
      </div></>}
  </div>;
}
