import {useLayoutEffect,useRef,useState} from "react";
import {Focus,Minus,Plus,RotateCcw} from "lucide-react";
import * as T from "three";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import type {CabinetHole} from "./engineering-api";
import {accessory,disposeTree,locate} from "./fitting-geometry";
import {placeInner} from "./inner-door-geometry";
import {piercedPanel} from "./fitting-panel";
import {braces} from "./panel-geometry";
import {panelSize,type MeshData,type Spec} from "./fitting-layout";
import type {Preview,View} from "./fastening-layout";

type Props={spec:Spec;active:number;view:View;plan:Preview;assets:Record<string,MeshData>;manual:CabinetHole[];
  pull:number;angle:number;mark:boolean;pick:(n:number)=>void;slide?:(index:number,x:number,y:number,merge:boolean,snap?:boolean)=>void};
type Hit={i:number;x:number;y:number;mx:number;my:number;delta:(x:number,y:number)=>number[];moved:boolean};
const blue=0x306fc7,green=0x00825e,amber=0xd38210,red=0xd7462d;
const clamp=(n:number)=>Math.max(.35,Math.min(18,n));

function geometry(p:Props){
  const {spec:s,plan,active,assets,view}=p;
  const scene=new T.Group(),target=plan.boxes.find(b=>b.index===active),leaf=active<0&&plan.inner;
  const {width:w,height:h}=panelSize(s),gauge=s.gauge??2;
  const points=view==="points",exploded=view==="explode";
  let swing:(angle:number)=>void=()=>{};
  const moves:((a:number)=>void)[]=[];
  function move(obj:T.Object3D,dx:number,dy:number,dz=0){
    const {x,y,z}=obj.position;
    moves.push(a=>obj.position.set(x+a*dx,y+a*dy,z+a*dz));
  }
  function piece(shape:T.BufferGeometry,color:number,x:number,y:number,z:number,opacity=1){
    const m=new T.Mesh(shape,new T.MeshStandardMaterial({color,roughness:.52,metalness:.15,
      transparent:opacity<1,opacity,depthWrite:opacity===1,side:T.DoubleSide}));
    m.position.set(x,y,z);
    const edges=new T.LineSegments(new T.EdgesGeometry(shape,35),new T.LineBasicMaterial({color:0x405766,transparent:true,opacity:.52}));
    m.add(edges);scene.add(m);return m;
  }
  function marker(x:number,y:number,z:number,color:number,i:number,large=false){
    const pin=new T.Group();
    const disc=(r:number,c:number,order:number)=>{
      const o=new T.Mesh(new T.CircleGeometry(r,36),new T.MeshBasicMaterial({color:c,depthTest:false,transparent:true}));
      o.renderOrder=order;pin.add(o);
    };
    disc(large?12:9,0xffffff,100);disc(large?9:6.6,color,101);disc(2.6,0xffffff,102);
    pin.position.set(x,y,z);pin.userData.grip=i;scene.add(pin);
    return pin;
  }
  function line(from:number[],to:number[],color:number,dashed=false){
    const g=new T.BufferGeometry().setFromPoints([new T.Vector3(...from),new T.Vector3(...to)]);
    const a=new T.LineSegments(g,dashed?new T.LineDashedMaterial({color,dashSize:5,gapSize:4}):new T.LineBasicMaterial({color}));
    a.computeLineDistances();scene.add(a);return a;
  }
  if(leaf){
    const cfg=leaf.config;
    for(const m of plan.mounts){
      const part=m.inner,file=assets[m.material.id];
      if(!part || !file)continue;
      const obj=accessory(file,m,s);locate(obj,m,s,false);scene.add(obj);
      if(part.kind==="leaf"){
        move(obj,0,-135);
        if(view==="detail")swing=angle=>placeInner(obj,part,{mode:"cabinet",angle,pivot:leaf.pivot});
        obj.traverse(node=>{
          if(node.userData.earth){node.userData.grip=-1;move(node,0,0,62);}
          if(points&&node instanceof T.Mesh&&!node.userData.earth){
            node.material.transparent=true;node.material.opacity=.29;node.material.depthWrite=false;
          }
        });
      }else{
        const sign=part.hand==="left"?1:-1;
        move(obj,sign*42,0);
        for(const node of obj.children.slice(2)){
          if(node instanceof T.Mesh)move(node,node.geometry.parameters.height===16?-sign*42:sign*58,0);
        }
        for(const [x,y,z] of part.studs){
          if(!exploded)marker(x+sign*15,y,z,part.issue?red:p.mark?amber:blue,-2);
          if(exploded)line([x,y,z],[x+sign*120,y,z],0x946938,true);
        }
      }
    }
    if(plan.ground){
      const {x,y,issue,length}=plan.ground;
      const top=cfg.recess+leaf.gauge+length;
      const pin=marker(x+30,top,y+30,issue?red:p.mark?amber:blue,-1,true);
      move(pin,0,-73);
      if(view==="detail"){
        const rotate=swing,[x0,y0]=leaf.pivot,dx=pin.position.x-x0,dy=top-y0;
        swing=angle=>{
          rotate(angle);
          const theta=(cfg.hand==="left"?-1:1)*angle*Math.PI/180,c=Math.cos(theta),t=Math.sin(theta);
          pin.position.set(x0+c*dx-t*dy,y0+t*dx+c*dy,y+30);
        };
      }
      if(exploded)line([x+30,top-135-length,y+30],[x+30,top-73,y+30],0x97681f,true);
    }
  }else{
    const right=(target?.mount.hand??s.hinge)==="right";
    const face=s.model==="AE-202"&&right?"door_right":"door";
    const holes=[...p.manual,...s.structure?.panels?.holes??[],...plan.holes].filter(v=>v.face===face);
    const board=piece(piercedPanel(w,h,gauge,right,holes),0xd5e3ed,0,0,0);
    board.receiveShadow=true;
    const panels=s.structure?.panels,brace=panels?.brace,offset=brace?.inset??31,end=brace?.end??30;
    if(panels?.config.braceVariant){
      const layer=new T.Group();
      if(right){layer.scale.x=-1;layer.position.x=w;}
      braces(layer,s,{...panels.config,brace:panels.brace});
      scene.add(layer);
    }else if(!panels?.config.braceDisabled)for(const u of [offset,w-(brace?.seam??offset+(s.model==="AE-202"?35:0))]){
      const x=right?w-u:u;
      piece(new T.BoxGeometry(12,10,Math.max(1,h-end*2)),0x93aabd,x,gauge+5,h/2);
      for(let k=32.5;k<=h-end*2-32.5;k+=25){
        const hole=new T.Mesh(new T.CircleGeometry(2.25,12),new T.MeshBasicMaterial({color:0x546e7e}));
        hole.rotation.y=Math.PI;hole.rotation.x=Math.PI/2;hole.position.set(x,gauge+10.1,k+end);scene.add(hole);
      }
    }
    for(const m of plan.mounts){
      const file=assets[m.material.id];
      if(m.inner||m.profile==="box"||m.hand!==target?.mount.hand||!file||(!m.direction&&m.profile!=="lock"))continue;
      const obj=accessory(file,m,s);locate(obj,m,s,false);scene.add(obj);
    }
    for(const item of plan.boxes){
      const {mount:m,option:o,index,issue}=item,selected=index===active;
      if((m.hand==="right")!==right)continue;
      const file=assets[m.material.id];
      const color=issue?red:o.mode==="screw"?green:o.mode==="weld"?amber:blue;
      if(file){
        const obj=accessory(file,{...m,fastening:undefined},s);locate(obj,m,s,selected);
        obj.userData.grip=index;
        if(points) obj.traverse(node=>{
          if(node instanceof T.Mesh){node.material.transparent=true;node.material.opacity=.115;node.material.depthWrite=false;}
        });
        scene.add(obj);if(selected)move(obj,0,130);
      }
      if(selected&&points){
        const a=m.x-m.w/2,b=m.y-m.h/2,c=a+m.w,d=b+m.h;
        const corners=[[a,4,b],[a,4,d],[c,4,d],[c,4,b]];
        corners.forEach((q,i)=>line(q,corners[(i+1)%4],color,true));
      }
      for(const pt of item.points){
        const x=right?w-pt.u:pt.u,z=pt.v;
        if(!exploded||o.mode==="locate"){
          const dot=marker(x,gauge+1,z,color,index);
          if(selected&&exploded)move(dot,0,130);
        }
        if(o.mode==="locate")continue;
        const weld=o.mode==="weld",radius=weld?3:Math.max(.7,o.bore/2-.35);
        const pin=piece(new T.CylinderGeometry(radius,radius,16,24),weld?0xb77833:0x607b93,x,weld?gauge+8:8,z);
        const head=piece(new T.CylinderGeometry(radius+2.5,radius+2.5,3.5,6),weld?0xdbad65:0x54798c,x,weld?gauge+5:-1.75,z);
        if(!weld){
          const nut=piece(new T.CylinderGeometry(radius+2.5,radius+2.5,4,6),0x54798c,x,gauge+4.5,z);
          if(selected)move(nut,0,186);
        }
        const collar=piece(new T.CylinderGeometry(radius+3,radius+3,1,26),0xc8b69b,x,gauge+2,z);
        if(selected){
          move(pin,0,weld?0:-55);move(head,0,weld?186:-55);move(collar,0,165);
          if(exploded)line([x,-55,z],[x,195,z],color,true);
        }
      }
    }
  }
  return {scene,animate:(t:number,camera:T.Camera,angle:number)=>{
    moves.forEach(fn=>fn(t));swing(angle);
    for(const node of scene.children)if(node.userData.grip!=null&&node.children[0]?.renderOrder===100)node.quaternion.copy(camera.quaternion);
  }};
}

function renderer(canvas:HTMLCanvasElement,initial:Props){
  const gpu=new T.WebGLRenderer({canvas,alpha:true,antialias:true});
  gpu.setPixelRatio(Math.min(2,devicePixelRatio||1));
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,60000);
  camera.up.set(0,0,1);
  const orbit=new OrbitControls(camera,canvas);
  orbit.minZoom=.35;orbit.maxZoom=18;orbit.zoomToCursor=true;
  const ambient=new T.HemisphereLight(0xffffff,0xe1ebf6,1.75);
  const sun=new T.DirectionalLight(0xfffaf1,1.85),fill=new T.DirectionalLight(0xe0f5ff,1.05);
  sun.position.set(4,6,8);fill.position.set(-4,2,1);
  scene.add(ambient,sun,fill);
  const ray=new T.Raycaster(),reduced=window.matchMedia("(prefers-reduced-motion: reduce)");
  let model:ReturnType<typeof geometry>,p=initial,w=0,h=0,frame=0,amount=0,target=0,last=0,key="";
  function queue(){if(!frame)frame=requestAnimationFrame(draw);}
  function draw(time:number){
    frame=0;if(!w||!h||!model)return;
    if(target!==amount){
      const step=reduced.matches?1:Math.min(.12,Math.max(.012,(time-last)/420));
      amount+=Math.sign(target-amount)*Math.min(step,Math.abs(target-amount));
      last=time;queue();
    }
    model.animate(amount,camera,p.angle);gpu.render(scene,camera);
  }
  function home(close=false){
    if(!w||!h)return;
    const {spec:s,plan,active,view}=p;
    const inner=active<0&&plan.inner,ex=view==="explode",flat=view==="points";
    const m=plan.boxes.find(v=>v.index===active)?.mount;
    const {width:a,height:b}=inner?s:panelSize(s);
    let x=a/2,z=b/2,dx=a,dz=b;
    if(close&&m){x=m.x;z=m.y;dx=m.w;dz=m.h;}
    if(close&&inner&&plan.ground){x=plan.ground.x+30;z=plan.ground.y+30;dx=dz=200;}
    const y = inner?inner.config.recess-(ex?50:0):ex?72:15;
    const span=Math.max((dx+(ex?155:0))*h/w,dz)*(close?1.45:(ex?1.38:1.23)*(h<330?1.24:1));
    camera.top=span/2;camera.bottom=-span/2;camera.left=-span*w/h/2;camera.right=-camera.left;
    camera.zoom=1;camera.updateProjectionMatrix();
    orbit.target.set(x,y,z);
    const at=flat?[0,1,0]:ex?[1.4,1,.58]:[.3,1,.23];
    camera.position.copy(orbit.target).addScaledVector(new T.Vector3(...at).normalize(),Math.max(1600,span*1.5));
    orbit.update();queue();
  }
  function update(next:Props){
    const k=[next.view,next.active<0,next.spec.model,next.spec.width,next.spec.height].join("/");
    const dirty=!model||k!==key||p.plan!==next.plan||p.active!==next.active||p.mark!==next.mark||
      p.manual!==next.manual||next.plan.mounts.some(m=>next.assets[m.material.id]!==p.assets[m.material.id]);
    p=next;target=p.view==="explode"?p.pull:0;
    if(p.view!=="explode")amount=0;
    if(dirty){
      if(model)disposeTree(model.scene);
      model=geometry(next);scene.add(model.scene);
    }
    if(k!==key){key=k;home();}
    queue();
  }
  const observer=new ResizeObserver(()=>{
    w=canvas.clientWidth;h=canvas.clientHeight;
    if(w&&h){gpu.setSize(w,h,false);home();}
  });
  observer.observe(canvas);orbit.addEventListener("change",queue);
  function hit(x:number,y:number){
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(2*(x-rect.left)/w-1,1-2*(y-rect.top)/h),camera);
    for(const item of ray.intersectObject(model.scene,true)){
      let node:T.Object3D|null=item.object;
      while(node){
        if(node.userData.grip!=null)return node.userData.grip as number;
        node=node.parent;
      }
    }
  }
  function delta(){
    const screen=(x:number,z:number)=>{
      const a=new T.Vector3(x,0,z).project(camera);
      return new T.Vector2(a.x*w/2,-a.y*h/2);
    };
    const origin=screen(0,0),u=screen(1,0).sub(origin),v=screen(0,1).sub(origin),det=u.cross(v);
    if(Math.abs(det)<.003)return;
    return (x:number,y:number)=>[(x*v.y-y*v.x)/det,(y*u.x-x*u.y)/det];
  }
  return {update,home,hit,delta,zoom:(rate:number)=>{
    camera.zoom=clamp(camera.zoom*rate);camera.updateProjectionMatrix();queue();
  },dispose:()=>{
    observer.disconnect();orbit.removeEventListener("change",queue);orbit.dispose();cancelAnimationFrame(frame);
    disposeTree(scene);gpu.dispose();
  }};
}

export function FasteningStage(props:Props){
  const canvas=useRef<HTMLCanvasElement>(null),live=useRef<ReturnType<typeof renderer>|null>(null),drag=useRef<Hit|null>(null);
  const [error,fail]=useState(false);
  useLayoutEffect(()=>{
    try{live.current=renderer(canvas.current!,props);}catch{fail(true);}
    return ()=>{live.current?.dispose();live.current=null;};
  },[]);
  useLayoutEffect(()=>{live.current?.update(props);});
  const position=(i:number)=>{
    const p=i<0?props.plan.ground:props.plan.boxes.find(b=>b.index===i)?.mount;
    return p&&[p.x,p.y];
  };
  const canMove=props.slide&&props.view!=="explode"&&!props.angle;
  return <div className="fit-stage core-stage mount-stage"
    onPointerDownCapture={e=>{
      const r=live.current;
      if(!r||e.button||!e.isPrimary||e.target!==canvas.current)return;
      const i=r.hit(e.clientX,e.clientY);
      if(i==null||i===-2)return;
      props.pick(i);
      const pt=position(i),delta=r.delta();
      if(!pt||!canMove||!delta)return;
      drag.current={i,mx:e.clientX,my:e.clientY,x:pt[0],y:pt[1],moved:false,delta};
      e.preventDefault();e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);canvas.current?.focus({preventScroll:true});
    }}
    onLostPointerCapture={()=>{drag.current=null;}}
    onPointerMove={e=>{
      const g=drag.current;
      if(!g||!props.slide||!e.isPrimary){
        if(!e.buttons&&canvas.current===e.target&&canvas.current){
          const hit=live.current?.hit(e.clientX,e.clientY);
          canvas.current.style.cursor=hit!=null&&hit>=-1?(canMove?"move":"pointer"):"grab";
        }
        return;
      }
      const dx=e.clientX-g.mx,dy=e.clientY-g.my;
      if(!g.moved&&Math.hypot(dx,dy)<3)return;
      const [x,y]=g.delta(dx,dy);
      props.slide(g.i,g.x+Math.round(x),g.y+Math.round(y),g.moved);g.moved=true;
    }}>
    <canvas tabIndex={0} ref={canvas} aria-label="固定点三维试装，拖动资料盒或接地点，方向键微调"
      onKeyDown={e=>{
        const xy=position(props.active);
        if(!xy||!canMove||!props.slide||!e.key.startsWith("Arrow"))return;
        e.preventDefault();e.stopPropagation();
        const n=e.shiftKey?10:1;
        props.slide(props.active,xy[0]+(e.key==="ArrowLeft"?n:e.key==="ArrowRight"?-n:0),
          xy[1]+(e.key==="ArrowUp"?n:e.key==="ArrowDown"?-n:0),false,false);
      }}/>
    <div className="core-zoom">
      <button type="button" title="聚焦固定点" aria-label="聚焦固定点" onClick={()=>live.current?.home(true)}><Focus/></button>
      <button type="button" aria-label="放大" onClick={()=>live.current?.zoom(1.3)}><Plus/></button>
      <button type="button" aria-label="缩小" onClick={()=>live.current?.zoom(1/1.3)}><Minus/></button>
      <button type="button" aria-label="还原视角" title="还原视角" onClick={()=>live.current?.home()}><RotateCcw/></button>
    </div>
    {error&&<div className="fit-fail" role="alert">三维视图未能加载，请检查图形加速</div>}
  </div>;
}
