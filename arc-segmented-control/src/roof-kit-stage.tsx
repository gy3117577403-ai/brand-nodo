import {useLayoutEffect,useRef,useState} from "react";
import * as T from "three";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import {Maximize,Minus,Plus} from "lucide-react";
import Segments from "./arc/segmented-control/segmented-control";
import {outfitMesh} from "./outfit-geometry";
import type {Mount,Spec} from "./fitting-layout";
import {kitNames,type Role as RoofRole} from "./roof-kit-data";
import {isMember,memberNames,type Welded as Role,type Member} from "./welded-assemblies";
import type {OutfitPart} from "./outfit-layout";
import {originalPair} from "./base-rule-data";
const names={...kitNames,...memberNames};

const modes=[{label:"装配",value:"fit"},{label:"爆炸",value:"split"},{label:"单件",value:"solo"}];
const V=(...p:[number,number,number])=>new T.Vector3(...p);
const fmt=(v:number)=>Number(v.toFixed(3))+" mm";
type State={part:OutfitPart;turn:number;mode:string;role:Role};
type Props<R extends Role>=Omit<State,"mode"|"role">&{role:R;select:(role:R)=>void};
type Dim={a:T.Vector3;b:T.Vector3;value:string;side:number;edge?:T.Vector3[]};

function viewer(el:HTMLDivElement,svg:SVGSVGElement,pick:(role:Role)=>void){
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2.5,Math.max(1.5,window.devicePixelRatio)));
  const canvas=renderer.domElement;
  el.prepend(canvas);
  const scene=new T.Scene(),cam=new T.OrthographicCamera(-1,1,1,-1,.1,120000);
  cam.up.set(0,0,1);
  const orbit=new OrbitControls(cam,canvas);
  orbit.zoomToCursor=true;
  const main=new T.DirectionalLight(0xffffff,2.05),rim=new T.DirectionalLight(0xdbeaff,1.12);
  main.position.set(-200,-300,-550);rim.position.set(300,500,320);
  scene.add(new T.HemisphereLight(0xffffff,0xe7f2ff,2.15),main,rim);
  const root=new T.Group();
  scene.add(root);
  let state:State,model:T.Group,lines:T.LineSegments,frame=0,width=1,height=1;
  let spread=0,focus=0,scale=1;
  let dims:Dim[]=[],origins:T.Vector3[]=[],hover=false;
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  const free=()=>{
    root.traverse(o=>{
      if(o instanceof T.Mesh||o instanceof T.LineSegments){
        o.geometry.dispose();o.material.dispose();
      }
    });
    root.clear();
  };
  const partOf=(o:T.Object3D):Role=>o.userData.weldment??o.userData.support??"lid";
  const xy=(p:T.Vector3)=>{
    const v=p.clone().project(cam);
    return new T.Vector2(width*(1+v.x)/2,height*(1-v.y)/2);
  };
  function labels(){
    const groups=svg.children;
    dims.forEach(({a,b,value,side,edge},i)=>{
      const u=xy(a),v=xy(b),d=v.clone().sub(u),n=new T.Vector2(-d.y,d.x).normalize().multiplyScalar(side);
      const g=groups[i] as SVGGElement;
      // Keep the entire horizontal label outside the projected flange, including
      // when the user zooms into a slot or looks up from beneath the cover.
      const w=Array.from(value).reduce((a,c)=>a+(c.charCodeAt(0)>255?13:7),16);
      const inset=Math.max(0,...(edge??[]).map(p=>xy(p).sub(u).dot(n)));
      const gap=inset+Math.abs(n.x)*w/2+Math.abs(n.y)*12+10;
      const x=u.clone().addScaledVector(n,gap),y=v.clone().addScaledVector(n,gap),m=x.clone().lerp(y,.5);
      g.style.display=d.length()<24||m.x<w/2||m.x>width-w/2||m.y<15||m.y>height-15?"none":"";
      if(g.style.display)return;
      const pair=(p:T.Vector2)=>p.x.toFixed(1)+" "+p.y.toFixed(1);
      const tick=(p:T.Vector2)=>"M"+pair(p.clone().addScaledVector(n,-4))+"L"+pair(p.clone().addScaledVector(n,4));
      g.children[0].setAttribute("d","M"+pair(u)+"L"+pair(x)+"L"+pair(y)+"L"+pair(v)+tick(x)+tick(y));
      g.children[1].setAttribute("transform","translate("+pair(m)+")");
      const badge=g.children[1].children;
      badge[0].setAttribute("x",String(-w/2));badge[0].setAttribute("width",String(w));badge[1].textContent=value;
    });
    const guide=lines.geometry.getAttribute("position");
    for(let i=0;i<4;i++){
      const marker=groups[i+2] as SVGGElement;
      marker.style.display=lines.visible?"":"none";
      if(!lines.visible)continue;
      const v=xy(V(guide.getX(i*2),guide.getY(i*2),guide.getZ(i*2)));
      marker.setAttribute("transform","translate("+v.x+" "+v.y+")");
    }
  }
  const draw=()=>{
    if(!state)return;
    cam.updateProjectionMatrix();renderer.render(scene,cam);labels();
  };
  orbit.addEventListener("change",draw);
  const offset=(role:Role)=>{
    const n=Math.min(state.part.width,state.part.depth)*spread;
    if(isMember(role)){
      const delta=(role===(state.part.members??originalPair).front?1:-1)*n*.39;
      return V(delta,-delta,0);
    }
    return role==="lid"?V(0,0,0):V((role==="left"?-1:1)*Math.max(n*.46,spread*102),0,-n*.5);
  };
  function pose(){
    const {part:p,role,turn,mode}=state;
    const {width:w,depth:d,structure:r}=p;
    const sign=turn===2?-1:1;
    const base=p.kind==="base";
    const angle=base?turn*Math.PI/2:turn===2?Math.PI:0;
    const up=V(0,0,1);
    model.rotation.z=angle;
    model.position.copy(V(-w/2,-d/2,0).applyAxisAngle(up,angle));
    const guides:number[]=[];
    model.children.forEach((o,i)=>{
      const a=offset(partOf(o));if(!base)a.x*=sign;
      o.position.copy(origins[i]).add(a);
    });
    if(base){
      // Witnesses connect each square to its own un-exploded assembly origin.
      const front=(p.members??originalPair).front;
      for(const k of ["one","two"] as const){
        for(const sx of [-1,1]){
          const a=V(sx*p.pitchX/2,(front===k?-1:1)*p.pitchY/2,0);
          const b=a.clone().add(offset(k));
          guides.push(...a.applyAxisAngle(up,angle).toArray(),...b.applyAxisAngle(up,angle).toArray());
        }
      }
    }
    for(const q of r?.plates??[]){
      for(const y of [q.localFirst,q.localFirst+q.pitch]){
        const origin=V(sign*(q.left+q.slotX-w/2),sign*(q.front+y-d/2),q.bearing==="top"?q.height:0);
        const actual=origin.clone().add(offset(q.role));
        guides.push(...origin.toArray(),...actual.toArray());
      }
    }
    lines.visible=spread>.001&&mode!=="solo";
    if(lines.visible){
      const points=lines.geometry.getAttribute("position");
      (points.array as Float32Array).set(guides);points.needsUpdate=true;
      const distances=lines.geometry.getAttribute("lineDistance");
      for(let i=0;i<8;i+=2){
        distances.setX(i,0);
        distances.setX(i+1,V(...guides.slice(i*3,i*3+3) as [number,number,number])
          .distanceTo(V(...guides.slice(i*3+3,i*3+6) as [number,number,number])));
      }
      distances.needsUpdate=true;lines.geometry.computeBoundingSphere();
    }
    const q=r?.plates.find(b=>b.role===role);
    if(base){
      const dir=role===(p.members??originalPair).front?1:-1;
      const at=(x:number,y:number)=>V(dir*x,dir*y,0).add(offset(role)).applyAxisAngle(up,angle);
      const a=at(-w/2,-d/2),b=at(w/2,-d/2),c=at(w/2,d/2);
      const edge=[a,b,c].map(v=>V(v.x,v.y,-p.height));
      dims=[{a,b,side:1,edge,value:"长边 "+fmt(w)},
        {a:at(w/2,-d/2+2),b:at(w/2,d/2-2),side:1,edge,value:"侧边净长 "+fmt(d-4)}];
    }else if(!q){
      const a=V(-w/2,-d/2,0),b=V(w/2,-d/2,0),c=V(w/2,d/2,0);
      const edge=[a,b,c,V(-w/2,d/2,0)].map(v=>V(v.x,v.y,p.height));
      dims=[{a,b,value:"宽 "+fmt(w),side:-1,edge},{a:b,b:c,value:"深 "+fmt(d),side:-1,edge}];
    }else{
      const side=role==="left"?-1:1;
      const x=side*(w/2-q.edge-q.width/2);
      const base=q.bearing==="top"?q.height:0;
      const first=turn===2?q.length-q.localFirst-q.pitch:q.localFirst;
      const point=(u:number,y:number,z=base)=>V(x+u,-d/2+q.end+y,z).add(offset(role));
      const edge=[-1,1].flatMap(i=>[point(i*q.width/2,0,0),point(i*q.width/2,0,q.height)]);
      dims=[{a:point(side*q.width/2,0),b:point(side*q.width/2,q.length),side:-side,edge,value:"板长 "+fmt(q.length)},
        {a:point(-side*q.offset,first),b:point(-side*q.offset,first+q.pitch),side,edge,value:"孔距 "+fmt(q.pitch)}];
    }
    root.updateMatrixWorld(true);
  }
  function fit(){
    if(!state||!width||!height)return;
    const {mode,role,part}=state,solo=mode==="solo";
    const chosen=role==="lid"?V(0,0,part.height*.5):offset(role);
    const q=part.structure?.plates.find(b=>b.role===role);
    if(q)chosen.add(V((role==="left"?-1:1)*(part.width/2-q.edge-q.width/2),q.end+q.length/2-part.depth/2,0));
    const centre=V(0,0,part.height*.35-spread*part.depth*.2);
    const base=part.kind==="base";
    const target=base?V(0,0,-part.height*.5):solo?chosen:centre.clone().add(V(focus*part.width*.05,0,0));
    const eye=(base?V(-.6,-1,.94):V(solo&&role==="right"?-.38:.38,-1,-1.08)).normalize();
    const right=V(0,0,1).cross(eye).normalize(),up=eye.clone().cross(right);
    let maxX=1,maxY=1;
    for(const mesh of model.children){
      if(!mesh.visible)continue;
      const geometry=(mesh as T.Mesh).geometry;
      if(!geometry.boundingBox)geometry.computeBoundingBox();
      const {min,max}=geometry.boundingBox!;
      for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z]){
        const a=V(x,y,z).applyMatrix4(mesh.matrixWorld).sub(target);
        maxX=Math.max(maxX,Math.abs(a.dot(right)));maxY=Math.max(maxY,Math.abs(a.dot(up)));
      }
    }
    scale=Math.max(.001,Math.min(Math.max(60,width-(base?210:166))/(2*maxX),Math.max(60,height-(base?142:114))/(2*maxY)));
    orbit.minZoom=scale*.35;orbit.maxZoom=scale*12;
    cam.zoom=scale;
    orbit.target.copy(target);cam.position.copy(target).addScaledVector(eye,30000);
    orbit.update();draw();
  }
  const reset=()=>{cancelAnimationFrame(frame);spread=state.mode==="split"?1:0;focus=state.role==="lid"?0:state.role==="left"?-1:1;pose();fit();};
  function resize(){
    width=el.clientWidth;height=el.clientHeight;
    if(!width||!height)return;
    renderer.setSize(width,height,false);
    cam.left=-width/2;cam.right=width/2;cam.top=height/2;cam.bottom=-height/2;
    if(state)reset();
  }
  const observer=new ResizeObserver(resize);observer.observe(el);resize();
  const ray=new T.Raycaster();
  let start:[number,number]|undefined;
  function hit(e:PointerEvent){
    if(!model)return;
    const r=canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),cam);
    const o=ray.intersectObjects(model.children.filter(x=>x.visible),false)[0]?.object;
    return o&&partOf(o);
  }
  canvas.onpointerdown=e=>{start=[e.clientX,e.clientY];};
  canvas.onpointermove=e=>{
    if(e.buttons)return;
    const next=!!hit(e);
    if(hover!==next){hover=next;canvas.style.cursor=hover?"pointer":"grab";}
  };
  canvas.onpointerup=e=>{
    if(!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>4)return;
    start=undefined;
    const role=hit(e);if(role)pick(role);
  };
  orbit.addEventListener("start",()=>{if(frame&&state){reset();frame=0;}});
  return {
    update(next:State){
      const prev=state;
      const rebuild=!prev||prev.part!==next.part||prev.turn!==next.turn;
      state=next;
      if(rebuild){
        free();
        model=outfitMesh({outfit:{...state.part,left:0,front:0}} as Mount,
          {width:state.part.width,height:0,depth:state.part.depth} as Spec);
        if(state.part.kind==="base"){
          // Only flatten in this isolated view. The cabinet keeps its window
          // groups intact for attachment selection and the exploded tree.
          for(const side of [...model.children]){
            side.updateMatrix();
            for(const mesh of [...side.children]){
              mesh.userData.weldment=side.userData.weldment;
              mesh.applyMatrix4(side.matrix);model.add(mesh);
            }
            model.remove(side);
          }
        }
        origins=model.children.map(o=>o.position.clone());
        const geometry=new T.BufferGeometry();
        geometry.setAttribute("position",new T.BufferAttribute(new Float32Array(24),3));
        geometry.setAttribute("lineDistance",new T.BufferAttribute(new Float32Array(8),1));
        lines=new T.LineSegments(geometry,new T.LineDashedMaterial({color:0x147971,dashSize:5,gapSize:3,transparent:true,opacity:.92,depthTest:false}));
        lines.renderOrder=3;root.add(model,lines);
      }
      for(const o of model.children){
        const key=partOf(o),on=key===next.role,dim=!on&&(key==="lid"||isMember(key)&&next.mode==="fit");
        o.visible=on||next.mode!=="solo";
        const material=(o as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>).material;
        material.color.set(on?(key==="lid"?"#6bb6bb":"#159590"):dim?"#adc6da":"#7794ac");
        material.transparent=dim;material.opacity=dim?.34:1;material.depthWrite=!dim;material.needsUpdate=true;
        const edge=(o.children[0] as T.LineSegments<T.BufferGeometry,T.LineBasicMaterial>).material;
        edge.color.set(on?"#064d52":"#355577");edge.opacity=on?.86:dim?.26:.55;
      }
      if(frame&&prev?.mode===state.mode&&prev?.role===state.role&&!rebuild)return;
      cancelAnimationFrame(frame);frame=0;
      if(!prev||reduce.matches||prev.mode==="solo"||state.mode==="solo"){reset();return;}
      if(prev.role===state.role&&prev.mode===state.mode){
        spread=state.mode==="split"?1:0;
        focus=state.role==="lid"?0:state.role==="left"?-1:1;
        pose();
        if(prev.part.width!==state.part.width||prev.part.depth!==state.part.depth||prev.part.height!==state.part.height||prev.turn!==state.turn)fit();else draw();
        return;
      }
      const from=spread,goal=next.mode==="split"?1:0,at=focus,to=state.role==="lid"?0:state.role==="left"?-1:1;
      const begin=performance.now();
      const animate=(time:number)=>{
        const t=1-Math.pow(1-Math.min(1,(time-begin)/340),3);
        spread=from+(goal-from)*t;focus=at+(to-at)*t;
        pose();fit();frame=t<1?requestAnimationFrame(animate):0;
      };
      frame=requestAnimationFrame(animate);
    },
    reset,
    zoom(by:number){cam.zoom=T.MathUtils.clamp(cam.zoom*by,orbit.minZoom,orbit.maxZoom);draw();},
    dispose(){
      cancelAnimationFrame(frame);observer.disconnect();orbit.dispose();free();
      renderer.dispose();renderer.forceContextLoss();canvas.remove();
    }
  };
}

export function RoofStage(props:Props<RoofRole>){return <KitStage {...props}/>;}
export function BaseStage(props:Props<Member>){return <KitStage {...props}/>;}
function KitStage({part,turn,role,select}:Props<RoofRole>|Props<Member>){
  const callback=useRef(select);
  useLayoutEffect(()=>{callback.current=select;},[select]);
  const el=useRef<HTMLDivElement>(null),labels=useRef<SVGSVGElement>(null);
  const live=useRef<ReturnType<typeof viewer>|null>(null);
  const [mode,switchMode]=useState(role==="lid"?"fit":"split"),[failed,fail]=useState(false);
  useLayoutEffect(()=>{
    try{live.current=viewer(el.current!,labels.current!,r=>{
      if(isMember(r)&&part.kind==="base")(callback.current as Props<Member>["select"])(r);
      if(!isMember(r)&&part.kind==="weld")(callback.current as Props<RoofRole>["select"])(r);
    });}
    catch{fail(true);}
    return ()=>{live.current?.dispose();live.current=null;};
  },[part.kind]);
  useLayoutEffect(()=>{live.current?.update({part,turn,role,mode});},[part,turn,role,mode]);
  return <div className="rk-stage">
    <div className="rk-viewbar">
      <Segments label="三维显示" options={modes} value={mode} onValueChange={switchMode}/>
      <div className="rk-zoom">{([[Plus,"放大",1.25],[Minus,"缩小",.8],[Maximize,"复位",0]] as const).map(([Icon,name,by])=>
        <button type="button" key={name} aria-label={name} title={name} onClick={()=>by?live.current?.zoom(by):live.current?.reset()}><Icon/></button>)}</div>
    </div>
    <div ref={el} className="rk-viewport" role="img" aria-label={names[role]+"三维装配"}>
      <svg ref={labels} className="fit-guide rk-dims" aria-hidden="true">
        {[0,1].map(i=><g key={i}><path/><g><rect rx="6" y="-12" height="24"/><text y="4" textAnchor="middle"/></g></g>)}
        {[0,1,2,3].map(i=><g key={"pin"+i} className="rk-pin"><circle r="5"/><path d="M-7 0H7M0 -7V7"/></g>)}
      </svg>
      {failed&&<span className="mr-message">无法打开三维视图</span>}
    </div>
    <div className="rk-caption"><strong>{names[role]}</strong>
      <span>{isMember(role)?"外廓 "+[part.width,part.depth-2,part.height].map(v=>+v.toFixed(3)).join(" × "):role==="lid"?[part.width,part.depth,+part.height.toFixed(2)].join(" × "):
        part.structure?.plates.filter(q=>q.role===role).map(q=>[q.length,q.width,q.height].join(" × "))} mm</span>
    </div>
  </div>;
}
