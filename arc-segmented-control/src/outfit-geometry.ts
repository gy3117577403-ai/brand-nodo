import * as T from "three";
import type {Mount,Spec} from "./fitting-layout";
import type {CabinetHole} from "./engineering-api";
import {piercedPanel} from "./fitting-panel";

type XY=[number,number];
type XYZ=[number,number,number];
const rect=(w:number,h:number,x=0,y=0):XY[]=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
const circle=(x:number,y:number,r:number)=>new T.Path().absarc(x,y,r,0,2*Math.PI);
const polygon=(points:XY[])=>new T.Path(points.map(([x,y])=>new T.Vector2(x,y))).closePath();
const tint="#879cab", edge="#3d5668";

function surface(root:T.Group,geometry:T.BufferGeometry,color:string){
  const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({color,roughness:.54,metalness:.14,side:T.DoubleSide}));
  mesh.userData.color=color;
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.add(new T.LineSegments(new T.EdgesGeometry(geometry,34),new T.LineBasicMaterial({color:edge,transparent:true,opacity:.56})));
  root.add(mesh);
  return mesh;
}

// Each sheet has its own true gauge and local sketch. Pitch changes never scale drill diameters.
function sheet(root:T.Group,outline:XY[],holes:T.Path[],thickness:number,pos:XYZ,rotation:XYZ,color=tint){
  const sketch=new T.Shape(outline.map(([x,y])=>new T.Vector2(x,y)));
  sketch.holes=holes;
  const mesh=surface(root,new T.ExtrudeGeometry(sketch,{depth:thickness,bevelEnabled:false,curveSegments:12}),color);
  mesh.position.set(...pos);
  mesh.rotation.set(...rotation,"ZXY");
  return mesh;
}
const half=Math.PI/2,flat:XYZ=[0,0,0];
const sign=[-1,1];
const bores=(width:number,height:number,r:number)=>sign.flatMap(i=>sign.map(j=>circle(width/2+i*80,height/2+j*30,r)));

export function outfitMesh(m:Mount,spec:Spec){
  const root=new T.Group(),p=m.outfit!;
  root.userData.item=m.id;
  const {width:w,depth:d,height:h,pitchX:px,pitchY:py}=p;
  const x0=(spec.width-w)/2,y0=p.front??(spec.depth+20-d)/2;
  if(p.invalid)return root;
  if(p.kind==="base"){
    // Four 2 mm sides, fixed 150×50 service openings and mitred returns on both edges.
    for(let n=0;n<4;n++){
      const span=n%2?d:w, start:XYZ=[[x0,y0,-h],[x0+w,y0,-h],[x0+w,y0+d,-h],[x0,y0+d,-h]][n] as XYZ;
      const side=new T.Group();
      side.position.set(...start);side.rotation.z=n*half;root.add(side);
      const wall=rect(span-4,h,2);
      const window=polygon(rect(150,50,span/2-75,h/2-25));
      sheet(side,wall,[window,...bores(span,h,2.1)],2,[0,2,0],[half,0,0]);
      const rim:XY[]=[[2,2],[span-2,2],[span-50,50],[50,50]];
      for(const z of [0,h-2]){
        const squares=n%2||p.issue&&!(px>=100&&px<=w-100&&d-py>=20&&d-py<=80)?[]:
          sign.map(i=>polygon(rect(14,14,(span+i*px)/2-7,(d-py)/2-7)));
        sheet(side,rim,squares,2,[0,0,z],flat);
      }
    }
  }else if(p.kind==="cover"){
    const n=["front","right","back","left"].indexOf(p.side!);
    const side=new T.Group();root.add(side);
    side.position.set(spec.width/2,(spec.depth+20)/2,-m.baseHeight!/2);
    side.rotation.z=n*half;
    sheet(side,rect(180,80),bores(180,80,3),1.5,[-90,-(n%2?spec.width-1:spec.depth-20)/2,-40],[half,0,0],"#b7c7d4");
  }else if(p.kind==="weld"){
    const rise=h-25,angle=Math.atan2(rise,d),t=1.5,z=spec.height;
    sheet(root,rect(w,Math.hypot(d,rise)),[],t,[x0,y0,z+25-t],[angle,0,0]);
    for(const x of [x0,x0+w-t])
      sheet(root,[[0,0],[d-45,0],[d-37,18],[d,h-25],[d,h-t],[0,25-t]],[],t,[x,y0,z],[half,0,half]);
    for(const back of [false,true])
      sheet(root,rect(w-2*t,25-t),[],t,[x0+t,y0+(back?d:t),z+(back?rise:0)],[half,0,0]);
    for(const i of sign){
      const x=spec.width/2+i*px/2, length=d-48;
      const holes=py>=30&&py<=length-27?sign.map(j=>polygon(rect(10.5,12.5,12.75,(length+j*py)/2-6.25))):[];
      const support=sheet(root,rect(36,length),holes,t,[x-18,y0+24,z],flat,"#526d82");
      const lip=sheet(root,rect(length,15.5),[],t,[x+(i>0?16.5:-18),y0+24,z+t],[half,0,half],"#526d82");
      support.userData.support=lip.userData.support=true;
    }
  }else{
    const z=spec.height,t=1.5,slant=Math.hypot(60,30),angle=Math.atan2(30,60);
    // The closed eave faces the door (−Y). The 40 mm datum is on the open, rear edge.
    sheet(root,rect(w-120,d-60),[],t,[x0+60,y0+60,z+h-t],flat);
    for(const i of sign){
      const x=x0+(i<0?0:w);
      const offset=(w-px)/2;
      const holes=offset>5&&offset<48.5&&py>=30&&py<=d-60?
        sign.map(j=>circle(i<0?offset:53.5-offset,(d+j*py)/2+20.05-t,4.5)):[];
      sheet(root,rect(53.5,d-t),holes,t,[x-(i<0?0:53.5),y0+t,z],flat);
      sheet(root,rect(d,30-t),[],t,[x-(i<0?0:t),y0,z+t],[half,0,half]);
      sheet(root,rect(d-53.5,10-t),[],t,[x+(i<0?52:-53.5),y0+53.5,z+t],[half,0,half]);
      const slope=sheet(root,[[0,0],[slant,60],[slant,d],[0,d]],[],t,[x,y0,z+30],[0,i<0?-angle:Math.PI+angle,0]);
      if(i<0)slope.translateZ(-t);
    }
    const front=sheet(root,[[0,0],[w,0],[w-60,slant],[60,slant]],[],t,[x0,y0,z+30],[angle,0,0]);
    front.translateZ(-t);
    sheet(root,rect(w-2*t,30-t),[],t,[x0+t,y0+t,z+t],[half,0,0]);
    sheet(root,rect(w-107,53.5),[],t,[x0+53.5,y0,z],flat);
    sheet(root,rect(w-107,10-t),[],t,[x0+53.5,y0+53.5,z+t],[half,0,0]);
  }
  return root;
}

import {adjustPose,reviewBase} from "./review-pose";
export function positionOutfit(root:T.Group,m:Mount,split:boolean){
  const p=m.outfit!;
  root.quaternion.identity();
  root.position.set(0,0,split?(p.face==="top"?92:-80):0);
  if(m.editionPose){
    reviewBase(root,m);
    adjustPose(root,m.editionPose);
  }
  if(split&&p.side)root.position.add(new T.Vector3(0,-60,0).applyAxisAngle(new T.Vector3(0,0,1),
    half*["front","right","back","left"].indexOf(p.side)));
  for(const child of root.children)if(child.userData.support)child.position.z=Number(child.userData.start??=child.position.z)-(split?45:0);
}

export function outfitPlate(spec:Spec,selected:Mount,mounts:Mount[],manual:CabinetHole[],split:boolean){
  const face=selected.outfit!.face,top=face==="top",group=new T.Group();
  const active=mounts.find(m=>m.outfit?.face===face&&m.outfit.kind!=="cover")??selected;
  const p=active.outfit!,gauge=p.gauge??1.5,wrap=active.wrap??spec.frameGauge??1.5;
  const cuts=manual.filter(h=>h.face===face);
  for(const h of cuts.filter(h=>p.blocked?.includes(h.id))){
    const width=h.type==="circle"?h.diameter:h.width,depth=h.type==="circle"?h.diameter:h.height;
    const marker=new T.Mesh(new T.BoxGeometry(width,depth,.8),new T.MeshBasicMaterial({color:0xd14030,
      transparent:true,opacity:.6,depthWrite:false}));
    marker.position.set(spec.hinge==="right"?spec.width-wrap-h.u:wrap+h.u,spec.depth-wrap-.1-h.v,-.5);
    marker.userData.item=active.id;group.add(marker);
  }
  for(const a of p.points){
    if(!p.issue&&a.source!=="off"&&!cuts.some(c=>c.id===a.holeId))cuts.push({id:"outfit-"+cuts.length,type:"circle",
      face,u:a.u,v:a.v,diameter:a.diameter,anchor:"left",anchorV:"bottom"});
    const color=p.issue?0xd14030:a.source==="off"?0x8594a4:a.source==="preview"?0xb7771e:0x087a73;
    const ring=new T.Mesh(new T.RingGeometry(a.diameter/2+.8,a.diameter/2+3.6,48),new T.MeshBasicMaterial({color,side:T.DoubleSide}));
    ring.position.set(a.x,a.y,top?spec.height+.2:-.2);
    ring.userData.item=active.id;group.add(ring);
    if(split){
      const line=new T.LineSegments(new T.BufferGeometry().setFromPoints([new T.Vector3(0,0,0),new T.Vector3(0,0,top?125:-115)]),
        new T.LineDashedMaterial({color,dashSize:4,gapSize:2}));
      line.position.copy(ring.position);line.computeLineDistances();group.add(line);
    }
  }
  const mesh=surface(group,piercedPanel(Math.max(1,spec.width-2*wrap),Math.max(1,spec.depth-22.6-wrap),
    gauge,spec.hinge==="right",cuts),"#c9d8e4");
  mesh.rotation.x=half;
  mesh.position.set(wrap,spec.depth-wrap-.1,top?spec.height-gauge:0);
  return group;
}
