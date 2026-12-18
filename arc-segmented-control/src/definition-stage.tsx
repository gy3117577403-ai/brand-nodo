import {useEffect,useRef,useState} from "react";
import * as T from "three";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import {Crosshair,Maximize,Minus,Plus,ScanEye} from "lucide-react";
import {enclosure,disposeTree} from "./fitting-geometry";
import {cabinetProfile,insertion,mountingFace,solveMount,type Datum} from "./datum-layout";
import {mid,pos,type Geometry} from "./definition-mesh";
import type {Rule,Size,Spec} from "./fitting-layout";

type Props={
  g:Geometry; step:number; d:Datum; spec:Spec; rule:Rule; opened:boolean;
  snap:string; point:"pin"|"end"; count:number; pick:(p:Size,n:Size)=>void; move:(x:number,y:number)=>void;
};
const V=(arr:number[])=>new T.Vector3(...arr);
const purple=0x703cce,teal=0x00807c;
function create(canvas:HTMLCanvasElement,props:{current:Props}){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.01,100000);
  camera.up.set(0,0,1);
  const orbit=new OrbitControls(camera,canvas);
  orbit.minZoom=.08;orbit.maxZoom=300;
  const sun=new T.DirectionalLight(0xffffff,2.25);
  scene.add(sun,new T.HemisphereLight(0xffffff,0xc9d9f0,1.9));
  const draw=()=>{sun.position.copy(camera.position).sub(orbit.target).add(new T.Vector3(0,-300,1700));renderer.render(scene,camera);};
  orbit.addEventListener("change",draw);
  let raw:Geometry|undefined,mesh:T.Mesh,wire:T.LineSegments,layer=new T.Group(),frame:T.Group;
  let shell:ReturnType<typeof enclosure>|undefined,shellKey="",radius=1,key="",focusBox=new T.Box3();
  const objects:T.Mesh[]=[];
  function resize(){
    const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);
    renderer.setSize(w,h,false);
    const k=radius/Math.min(w,h);
    Object.assign(camera,{left:-w*k,right:w*k,top:h*k,bottom:-h*k});
    camera.updateProjectionMatrix();draw();
  }
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  function fit(zoom=false){
    const {step,d,rule,opened}=props.current;
    const face=d.surface;
    const bounds=!zoom&&step===2?new T.Box3().setFromObject(shell!.base).union(focusBox):focusBox;
    const center=bounds.getCenter(new T.Vector3());
    radius=Math.max(.1,bounds.getSize(new T.Vector3()).length()*.58);
    const dir=new T.Vector3(.85,-1.6,1.05);
    if(step===2){
      dir.set(.25,-1,.21);
      if(face==="door"&&opened&&zoom)dir.set(.1,rule.side==="inside"?1:-1,.12).applyQuaternion(frame.getWorldQuaternion(new T.Quaternion()));
      else if(face==="back"&&rule.side==="outside")dir.set(-.21,1,.16);
      else if(face==="left"||face==="right")dir.set(face==="left"?-1:1,-.54,.26);
      else if(face==="top"||face==="bottom")dir.set(.3,-.45,face==="top"?1:-1);
    }
    camera.position.copy(center).addScaledVector(dir.normalize(),30000);
    camera.zoom=1;orbit.target.copy(center);orbit.update();resize();
  }
  function update(ghost:boolean){
    const {step,g,d,rule,spec,opened,count}=props.current;
    const trial=step===2;
    for(const item of objects)item.removeFromParent();
    objects.length=0;
    disposeTree(layer);layer=new T.Group();
    const change=g!==raw;
    if(change){
      if(raw)disposeTree(mesh);
      raw=g;
      const shape=new T.BufferGeometry();
      shape.setAttribute("position",new T.Float32BufferAttribute(g.vertices.flat(),3));
      shape.setIndex(g.triangles.flat());shape.computeVertexNormals();
      mesh=new T.Mesh(shape,new T.MeshStandardMaterial({side:T.DoubleSide,flatShading:true,roughness:.62,metalness:.12}));
      wire=new T.LineSegments(new T.EdgesGeometry(shape,30),new T.LineBasicMaterial({color:0x233955,transparent:true,opacity:.29}));
      mesh.add(wire);
    }
    (mesh.material as T.MeshStandardMaterial).color.setHex(trial?purple:0x9dbcca);
    const next=trial?JSON.stringify([spec,ghost]):"";
    if(next!==shellKey){
      if(shell)disposeTree(shell.base);
      shellKey=next;shell=trial?enclosure(spec,undefined,true):undefined;
      if(shell){
        scene.add(shell.base);
        if(ghost)shell.base.traverse(o=>{
          if(o instanceof T.Mesh||o instanceof T.Line){
            o.material.transparent=true;o.material.depthWrite=false;o.material.opacity=o instanceof T.Line?.28:.13;
          }
        });
      }
    }
    frame=layer;
    if(shell){
      const hand=spec.model==="AE-101"?spec.hinge:rule.face;
      for(const door of Object.values(shell.doors))if(door)door.parent!.rotation.z=opened?(door.userData.hand==="left"?-1:1)*1.65:0;
      frame=d.surface==="door"?shell.doors[hand]!:shell.base;
      frame.add(layer);
    }else scene.add(layer);
    focusBox.makeEmpty();
    const extent=Math.max(...g.size),r=Math.max(trial?5:0,extent*.016);
    function mark(p:Size,color:number){
      const dot=new T.Mesh(new T.SphereGeometry(r,20,16),new T.MeshBasicMaterial({color,transparent:true,depthTest:false}));
      dot.position.fromArray(p);dot.renderOrder=9;layer.add(dot);
    }
    function line(from:Size,to:Size,color:number){
      const l=new T.Line(new T.BufferGeometry().setFromPoints([V(from),V(to)]),new T.LineBasicMaterial({color,depthTest:false,transparent:true}));
      l.renderOrder=8;layer.add(l);
    }
    for(let i=0;i<(trial?count:1);i++){
      const anchor=new T.Group(),item=i?mesh.clone():mesh;
      objects.push(item);anchor.add(item);layer.add(anchor);
      if(trial){
        const opposite=!!(i%2)&&d.surface==="door"&&cabinetProfile(spec).leaves>1;
        const m=solveMount(spec,d,opposite?{...rule,face:rule.face==="left"?"right":"left"}:rule,g.bounds,i);
        if(opposite){
          frame.updateWorldMatrix(true,false);
          const other=shell!.doors[rule.face==="right"?"left":"right"]!;
          other.updateWorldMatrix(true,false);
          const delta=frame.matrixWorld.clone().invert().multiply(other.matrixWorld);
          m.at=V(m.at).applyMatrix4(delta).toArray();
          if(m.target)m.target=V(m.target).applyMatrix4(delta).toArray();
          m.rotation=new T.Quaternion().fromArray(m.rotation).premultiply(new T.Quaternion().setFromRotationMatrix(delta)).toArray();
        }
        anchor.position.fromArray(m.at);anchor.quaternion.fromArray(m.rotation);
        item.position.copy(V(d.pin).negate());
        if(m.target){
          line(m.at,m.target,teal);mark(m.at,purple);mark(m.target,m.issue?0xef8d26:teal);
        }
      }else item.position.setScalar(0);
      if(step===1){
        mark(d.pin,purple);
        if(d.mode==="pair"&&d.end){mark(d.end,teal);line(d.pin,d.end,purple);}
        else{
          const end=V(d.pin).addScaledVector(V(d.normal),extent*.3);
          line(d.pin,pos(end),teal);
          const arrow=new T.Mesh(new T.ConeGeometry(r*1.1,r*3,20),new T.MeshBasicMaterial({color:teal,transparent:true,depthTest:false}));
          arrow.position.copy(end);arrow.quaternion.setFromUnitVectors(V([0,1,0]),V(d.normal).normalize());
          arrow.renderOrder=9;layer.add(arrow);
        }
      }
      if(step>0&&(d.mode==="axis"||d.mode==="through")){
        const ring=new T.Mesh(new T.TorusGeometry((d.diameter??10)/2,r*.22,8,64),new T.MeshBasicMaterial({color:teal,transparent:true,depthTest:false}));
        ring.position.copy(trial?anchor.position:V(d.pin));
        ring.quaternion.setFromUnitVectors(V([0,0,1]),V(d.normal).normalize()).premultiply(anchor.quaternion);
        ring.renderOrder=7;layer.add(ring);
      }
      anchor.updateWorldMatrix(true,true);focusBox.expandByObject(item);
    }
    const newKey=trial?[spec.model,spec.width,spec.height,spec.depth,spec.hinge,d.surface,rule.side,rule.face,opened].join("/"):"model";
    if(key!==newKey||change){key=newKey;fit();}else draw();
  }
  let start=[0,0];
  function down(e:PointerEvent){start=[e.clientX,e.clientY];}
  function pick(e:PointerEvent){
    const {g,d,rule,spec,step,snap,move,pick}=props.current;
    if(!step||e.button||Math.hypot(e.clientX-start[0],e.clientY-start[1])>4)return;
    const bounds=canvas.getBoundingClientRect(),ray=new T.Raycaster();
    ray.setFromCamera(new T.Vector2(2*(e.clientX-bounds.left)/bounds.width-1,1-2*(e.clientY-bounds.top)/bounds.height),camera);
    if(step===2){
      const {origin,u,v,n,t,width,height}=mountingFace(spec,d.surface);
      origin.addScaledVector(n,rule.side==="inside"?-t-insertion(d):insertion(d));
      const local=ray.ray.applyMatrix4(frame.matrixWorld.clone().invert());
      const point=local.intersectPlane(new T.Plane().setFromNormalAndCoplanarPoint(n,origin),new T.Vector3());
      if(!point)return;
      point.sub(origin);
      const x=point.dot(u),y=point.dot(v);
      if(x>=0&&x<=width&&y>=0&&y<=height)move(x,y);
      return;
    }
    const hit=ray.intersectObject(mesh,false)[0];
    if(!hit?.face)return;
    const {a,b,c,normal}=hit.face;
    const p=hit.point.clone(),n=normal.clone();
    if(n.dot(ray.ray.direction)<0)n.negate();
    if(snap==="center"){
      const middle=V(mid(g));
      p.copy(middle.addScaledVector(n,n.dot(hit.point.clone().sub(middle))));
    }else if(snap==="vertex"){
      p.copy([a,b,c].map(i=>V(g.vertices[i])).sort((u,v)=>u.distanceTo(hit.point)-v.distanceTo(hit.point))[0]);
    }
    pick(pos(p.clamp(V(g.bounds[0]),V(g.bounds[1]))),pos(n));
  }
  canvas.addEventListener("pointerdown",down);canvas.addEventListener("pointerup",pick);
  return {update,fit,zoom(factor:number){camera.zoom=T.MathUtils.clamp(camera.zoom*factor,.08,300);resize();},
    destroy(){
      canvas.removeEventListener("pointerdown",down);canvas.removeEventListener("pointerup",pick);
      observer.disconnect();orbit.dispose();disposeTree(scene);renderer.dispose();
    }};
}
export function DefinitionStage(props:Props){
  const canvas=useRef<HTMLCanvasElement>(null),latest=useRef(props),api=useRef<ReturnType<typeof create>|null>(null);
  const [ghost,setGhost]=useState(true),[error,setError]=useState(false);
  latest.current=props;
  useEffect(()=>{
    try{api.current=create(canvas.current!,latest);}
    catch{setError(true);}
    return ()=>{api.current?.destroy();api.current=null;};
  },[]);
  useEffect(()=>api.current?.update(ghost),[props.g,props.d,props.rule,props.spec,props.step,props.opened,props.count,ghost]);
  return <>
    <canvas ref={canvas} aria-label={props.step===2?"柜体装配预览":"零件基准预览"} data-pick={props.step>0}/>
    {error&&<span role="alert">三维视图未启动，请检查浏览器图形加速。</span>}
    <div className="df-camera">
      <button type="button" title="放大" onClick={()=>api.current?.zoom(1.3)}><Plus/></button>
      <button type="button" title="缩小" onClick={()=>api.current?.zoom(1/1.3)}><Minus/></button>
      <button type="button" title="适合窗口" onClick={()=>api.current?.fit()}><Maximize/></button>
      {props.step===2&&<>
        <button type="button" title="聚焦零件" onClick={()=>api.current?.fit(true)}><Crosshair/></button>
        <button type="button" title="柜体透视" aria-pressed={ghost} onClick={()=>setGhost(!ghost)}><ScanEye/></button>
      </>}
    </div>
  </>;
}
