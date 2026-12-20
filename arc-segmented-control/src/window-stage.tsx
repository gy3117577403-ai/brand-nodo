import {useLayoutEffect,useRef,useState} from "react";
import {Maximize,Minus,Plus} from "lucide-react";
import * as T from "three";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import Segments from "./arc/segmented-control/segmented-control";
import type {Mount,Spec} from "./fitting-layout";
import {outfitMesh} from "./outfit-geometry";
import type {OutfitPart} from "./outfit-layout";
import {faces,memberAt,seatName,type Face} from "./window-attachment";
import {memberNames,type Member} from "./welded-assemblies";
import {windowFit} from "./window-fit";

export type Readings=Partial<Record<Face,ReturnType<typeof windowFit>>>;
type Frame={base:OutfitPart;panels:OutfitPart[];turn:number;active?:Face;level:number;member?:Member};
type Props=Omit<Frame,"level">&{pick:(k:Face)=>void;report:(v:Readings)=>void;onError:()=>void};
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const up=V(0,0,1),quarter=Math.PI/2;
const normal=(side:Face)=>V(0,-1).applyAxisAngle(up,faces.indexOf(side)*quarter);
const modes=[{value:"0",label:"装配"},{value:"1",label:"拆焊件"},{value:"2",label:"拆盖板"}];
const dispose=(group:T.Group)=>{
  group.traverse(o=>{
    if(o instanceof T.Mesh||o instanceof T.LineSegments){o.geometry.dispose();o.material.dispose();}
  });group.clear();
};
type Element3D={node:T.Group;side:Face;plate:boolean;start:T.Vector3;anchor:T.Vector3;entry:number};
function create(el:HTMLDivElement,pick:(s:Face)=>void,report:(r:Readings)=>void){
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(2.5,Math.max(1.5,devicePixelRatio)));
  const canvas=renderer.domElement;el.prepend(canvas);
  const scene=new T.Scene(),cam=new T.OrthographicCamera(-1,1,1,-1,.1,120000);
  cam.up.copy(up);
  const control=new OrbitControls(cam,canvas);
  control.zoomToCursor=true;
  const root=new T.Group(),main=new T.DirectionalLight(0xffffff,1.88),rim=new T.DirectionalLight(0xe0edff,1.48);
  main.position.set(340,-470,630);rim.position.set(-340,480,380);
  scene.add(root,new T.HemisphereLight(0xffffff,0xe8f0fc,2.1),main,rim);
  const markers=Array.from(el.querySelectorAll<HTMLButtonElement>(".wc-pin"));
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  let state:Frame|undefined,parts:Element3D[]=[],guide:T.LineSegments,raf=0,width=0,height=0,level=0;
  let scale=1,zoom=1,azimuth=0,goalAngle=0,tilt=.54;
  const guidePoints=new Float32Array(4*4*6);
  function assemble(next:Frame,previous?:Frame){
    const {base,panels,turn}=next;
    const {width:w,depth:d,height:h}=base;
    const previousEntry=parts.filter(o=>o.plate);
    dispose(root);parts=[];
    root.rotation.z=turn*quarter;
    root.position.z=h/2;
    const frame={width:w,depth:d,left:-w/2,front:-d/2};
    const add=(part:OutfitPart,side?:Face)=>{
      const mesh=outfitMesh({outfit:part,baseHeight:h} as Mount,{width:w,depth:d,height:0} as Spec);
      for(const node of [...mesh.children] as T.Group[]){
        const key=side??node.userData.windowFace.name as Face;
        const anchor=normal(key).multiplyScalar((key==="front"||key==="back"?d:w)/2);
        anchor.z=-h/2;
        const entry=previousEntry.find(p=>p.side===key)?.entry??(previous&&!reduce.matches?1:0);
        parts.push({node,side:key,plate:!!side,anchor,start:node.position.clone(),entry:side?entry:0});
        root.add(node);
      }
    };
    add({...base,...frame});
    for(const part of panels)add({...part,frame},part.side as Face);
    // Sample installed geometry before applying any display offsets.
    root.updateMatrixWorld(true);
    const read:Readings={};
    const surface=(p?:Element3D)=>{
      const shape=p?.node.children[0] as T.Mesh|undefined;
      return shape?{matrix:shape.matrixWorld,geometry:shape.geometry}:undefined;
    };
    for(const cap of parts.filter(p=>p.plate))
      read[cap.side]=windowFit(surface(parts.find(o=>!o.plate&&o.side===cap.side)),surface(cap));
    report(read);
    const geo=new T.BufferGeometry();
    geo.setAttribute("position",new T.BufferAttribute(guidePoints,3));
    guide=new T.LineSegments(geo,new T.LineDashedMaterial({color:0x138c86,dashSize:5,gapSize:4,transparent:true,opacity:.88,depthTest:false}));
    guide.frustumCulled=false;guide.renderOrder=4;root.add(guide);
  }
  function paint(){
    const {base,active,member}=state!,owner=member??(active&&memberAt(base,active));
    for(const p of parts){
      const selected=p.plate?p.side===active:memberAt(base,p.side)===owner;
      const issue=p.plate&&state!.panels.find(panel=>panel.side===p.side)?.issue;
      p.node.traverse(o=>{
        if(o instanceof T.Mesh){
          o.material.color.set(issue?"#dc8647":p.plate?selected?"#008983":"#50aaa9":selected?"#7ba1b5":"#abc0d2");
          o.material.roughness=.62;o.material.metalness=.13;
        }else if(o instanceof T.LineSegments){
          o.material.color.set(p.plate?"#074b50":"#334d68");o.material.opacity=selected?.82:.48;
        }
      });
    }
  }
  function pose(){
    const {base}=state!,open=Math.min(1,level),detach=Math.max(0,level-1);
    const sep=Math.min(base.width,base.depth)*.34*open;
    let idx=0;
    for(const p of parts){
      const direction=p.side==="front"||p.side==="right"?1:-1;
      const delta=V(direction*sep,-direction*sep);
      p.node.position.copy(p.start).add(delta);
      if(!p.plate)continue;
      const push=normal(p.side).multiplyScalar(Math.min(148,base.depth*.42)*detach+42*p.entry);
      p.node.position.add(push);
      if(push.length()<1)continue;
      const from=p.anchor.clone().add(delta);
      for(const x of [-80,80])for(const z of [-30,30]){
        const at=V(x,0,z).applyAxisAngle(up,faces.indexOf(p.side)*quarter).add(from);
        at.toArray(guidePoints,idx);at.add(push).toArray(guidePoints,idx+3);idx+=6;
      }
    }
    guide.geometry.setDrawRange(0,idx/3);
    guide.geometry.attributes.position.needsUpdate=true;
    guide.computeLineDistances();guide.visible=!!idx;
    root.updateMatrixWorld(true);
  }
  function draw(){
    if(!state||!height||!width)return;
    cam.updateProjectionMatrix();renderer.render(scene,cam);
    const sight=cam.position.clone().sub(control.target).normalize();
    markers.forEach((mark,i)=>{
      const side=faces[i],p=parts.find(o=>o.side===side&&!o.plate);
      if(!p)return;
      const pos=p.anchor.clone().add(p.node.position).sub(p.start).applyMatrix4(root.matrixWorld).project(cam);
      const x=width*(pos.x+1)/2,y=height*(1-pos.y)/2;
      mark.hidden=!!state!.member||parts.some(o=>o.plate&&o.side===side)||
        normal(side).applyQuaternion(root.quaternion).dot(sight)<.12||x<19||x>width-19||y<19||y>height-19;
      mark.style.transform="translate("+x+"px,"+y+"px) translate(-50%,-50%)";
    });
  }
  function fit(){
    if(!width||!height||!state)return;
    const eye=V(Math.sin(azimuth),-Math.cos(azimuth),tilt).normalize();
    const right=up.clone().cross(eye).normalize(),vertical=eye.clone().cross(right);
    let x=1,y=1;
    for(const p of parts)for(const obj of p.node.children as T.Mesh[]){
      const g=obj.geometry;if(!g.boundingBox)g.computeBoundingBox();
      const {min,max}=g.boundingBox!;
      for(const i of [min.x,max.x])for(const j of [min.y,max.y])for(const k of [min.z,max.z]){
        const a=V(i,j,k).applyMatrix4(obj.matrixWorld);
        x=Math.max(x,Math.abs(a.dot(right)));y=Math.max(y,Math.abs(a.dot(vertical)));
      }
    }
    scale=Math.max(.001,Math.min((width-68)/(2*x),(height-64)/(2*y)));
    control.minZoom=scale*.35;control.maxZoom=scale*12;
    cam.zoom=scale*zoom;control.target.set(0,0,0);cam.position.copy(eye).multiplyScalar(30000);
    control.update();draw();
  }
  const bearing=(s:Frame)=>(s.turn+(s.active?faces.indexOf(s.active):s.member==="two"?2:0))*quarter+
    (s.active==="left" ? .66 : s.active==="right" ? -.66 : .53);
  const reset=()=>{
    if(!state)return;
    cancelAnimationFrame(raf);raf=0;level=state.level;zoom=1;azimuth=goalAngle=bearing(state);tilt=.54;
    for(const item of parts)item.entry=0;
    pose();fit();
  };
  const resize=()=>{
    width=el.clientWidth;height=el.clientHeight;
    if(!width||!height)return;
    renderer.setSize(width,height,false);
    cam.left=-width/2;cam.right=width/2;cam.top=height/2;cam.bottom=-height/2;
    fit();
  };
  const observer=new ResizeObserver(resize);observer.observe(el);resize();
  const ray=new T.Raycaster();
  function hit(e:PointerEvent){
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((e.clientX-rect.left)*2/rect.width-1,1-(e.clientY-rect.top)*2/rect.height),cam);
    const mesh=ray.intersectObjects(parts.flatMap(p=>p.node.children),false)[0]?.object;
    const item=parts.find(p=>p.node===mesh?.parent);
    if(item?.plate)return item.side;
    // The cut-out itself has no triangles. Intersect its plane, respecting
    // the visible side and the actual aperture, including during separation.
    for(const p of parts){
      if(p.plate||parts.some(a=>a.plate&&a.side===p.side))continue;
      const n=normal(p.side).applyQuaternion(root.quaternion);
      if(n.dot(ray.ray.direction)>=0)continue;
      const centre=p.anchor.clone().add(p.node.position).sub(p.start).applyMatrix4(root.matrixWorld);
      const on=ray.ray.intersectPlane(new T.Plane().setFromNormalAndCoplanarPoint(n,centre),V());
      if(!on)continue;
      const d=on.sub(centre);
      const a=state!.base.members?.[memberAt(state!.base,p.side)];
      if(Math.abs(d.z)<(a?.windowHeight??50)/2&&Math.abs(d.dot(up.clone().cross(n)))<(a?.windowWidth??150)/2)return p.side;
    }
  }
  let start:T.Vector2|undefined;
  canvas.onpointerdown=e=>{start=new T.Vector2(e.clientX,e.clientY);};
  canvas.onpointermove=e=>{if(!e.buttons)canvas.style.cursor=hit(e)?"pointer":"grab";};
  canvas.onpointerup=e=>{
    if(!start||start.distanceTo(new T.Vector2(e.clientX,e.clientY))>4)return;
    start=undefined;const k=hit(e);if(k)pick(k);
  };
  control.addEventListener("change",draw);
  control.addEventListener("start",()=>{if(raf)reset();});
  control.addEventListener("end",()=>{
    const a=cam.position.clone().sub(control.target);
    azimuth=goalAngle=Math.atan2(a.x,-a.y);tilt=a.z/Math.max(1,Math.hypot(a.x,a.y));zoom=cam.zoom/scale;
  });
  return {
    reset,
    zoom(by:number){zoom=T.MathUtils.clamp(cam.zoom/scale*by,.35,12);cam.zoom=scale*zoom;draw();},
    update(next:Frame){
      const prev=state;state=next;
      if(prev?.base!==next.base||prev?.panels!==next.panels||prev?.turn!==next.turn)assemble(next,prev);
      paint();cancelAnimationFrame(raf);raf=0;
      if(!prev||reduce.matches){reset();return;}
      const from=level,at=azimuth,rotate=prev.active!==next.active||prev.turn!==next.turn||prev.member!==next.member;
      // A seat change may receive the new geometry midway through a camera turn.
      if(rotate)goalAngle=bearing(next);
      const delta=Math.atan2(Math.sin(goalAngle-at),Math.cos(goalAngle-at));
      const incoming=parts.map(p=>p.entry),begin=performance.now();
      if(!delta&&from===next.level&&!incoming.some(Boolean)){pose();fit();return;}
      const tick=(now:number)=>{
        const t=Math.max(0,Math.min(1,(now-begin)/350)),ease=t*t*(3-2*t);
        level=from+(next.level-from)*ease;azimuth=at+delta*ease;
        parts.forEach((p,i)=>p.entry=incoming[i]*(1-ease));
        pose();fit();raf=t<1?requestAnimationFrame(tick):0;
      };
      raf=requestAnimationFrame(tick);
    },
    dispose(){cancelAnimationFrame(raf);observer.disconnect();control.dispose();dispose(root);renderer.dispose();renderer.forceContextLoss();canvas.remove();}
  };
}
export function WindowStage({base,panels,turn,active,member,pick,report,onError}:Props){
  const el=useRef<HTMLDivElement>(null),viewer=useRef<ReturnType<typeof create>|null>(null);
  const action=useRef(pick),[level,set]=useState(0);
  useLayoutEffect(()=>{if(!panels.length&&level===2)set(1);},[panels,level]);
  useLayoutEffect(()=>{action.current=pick;},[pick]);
  useLayoutEffect(()=>{
    try{viewer.current=create(el.current!,k=>action.current(k),report);}
    catch{onError();}
    return ()=>{viewer.current?.dispose();viewer.current=null;};
  },[]);
  useLayoutEffect(()=>{viewer.current?.update({base,panels,active,member,turn,level});},[base,panels,active,member,turn,level]);
  const panel=panels.find(p=>p.side===active);
  return <div className="rk-stage wc-stage">
    <div className="rk-viewbar">
      <Segments label="拆解层级" value={String(level)} onValueChange={v=>set(Number(v))} options={modes.map(v=>({...v,disabled:v.value==="2"&&!panels.length}))}/>
      <div className="rk-zoom">{([[Plus,"放大",1.25],[Minus,"缩小",.8],[Maximize,"复位",0]] as const).map(([Icon,name,by])=>
        <button type="button" key={name} aria-label={name} title={name} onClick={()=>by?viewer.current?.zoom(by):viewer.current?.reset()}><Icon/></button>)}</div>
    </div>
    <div className="rk-viewport" ref={el} role="group" aria-label="底座盖板三维选装">
      {faces.map(k=><button type="button" key={k} hidden className="wc-pin" onClick={()=>pick(k)}
        aria-label={"安装"+seatName(k,turn)+"盖板"} title={"安装"+seatName(k,turn)+"盖板"}><Plus size={16}/></button>)}
    </div>
    <div className="rk-caption">{active&&panel?<><strong>{memberNames[memberAt(base,active)]} · {seatName(active,turn)}盖板</strong>
      <span>{[panel.width,panel.height,panel.depth].join(" × ")} mm</span></>:
      <><strong>{member?memberNames[member]:"底座"}</strong><span>{member?"外廓 ":""}{[base.width,member?base.depth-2:base.depth,base.height].join(" × ")} mm</span></>}</div>
  </div>;
}
