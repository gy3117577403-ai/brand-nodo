import * as T from "three";
import {sheetMetal} from "./sheet-finish";
import type {Mount,Spec} from "./fitting-layout";
import type {CabinetHole} from "./engineering-api";
import {windowPattern as pattern} from "./outfit-layout";
import {memberAt,faces} from "./window-attachment";
import {originalPair} from "./base-rule-data";
import {appendOutfitHardware} from "./outfit-fasteners";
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
function sheet(root:T.Group,outline:XY[],holes:T.Path[],thickness:number,pos:XYZ,rotation:XYZ,color=tint,bend=false){
  const sketch=new T.Shape(outline.map(([x,y])=>new T.Vector2(x,y)));
  sketch.holes=holes;
  const mesh=surface(root,new T.ExtrudeGeometry(sketch,{depth:thickness,bevelEnabled:false,curveSegments:12}),color);
  mesh.position.set(...pos);
  mesh.rotation.set(...rotation,"ZXY");
  return sheetMetal(mesh,"z",undefined,bend);
}
const half=Math.PI/2,flat:XYZ=[0,0,0];
// The high-side relief and the lip radius are drawn in the same sketch frame
// as the .02 print. Old editions keep their earlier straight cuts.
function lipProfile(l:number,h:number,r:number,upper:boolean):XY[]{
  if(!r||r>Math.min(l,h))return rect(l,h);
  const arc=Array.from({length:13},(_,i):XY=>{
    const a=-Math.PI/2+i*Math.PI/24;
    return [l-r+r*Math.cos(a),r+r*Math.sin(a)];
  });
  const outline:XY[]=[[0,0],...arc,[l,h],[0,h]];
  return upper?outline:outline.reverse().map(([x,y])=>[x,h-y]);
}

function sideProfile(d:number,notch:number,rise:number,h:number,low:number,t:number,r:number,upper:number):XY[]{
  const x=d-notch;
  const arc=(cx:number,cy:number,start:number,end:number)=>Array.from({length:13},(_,i):XY=>{
    const a=start+(end-start)*i/12;
    return [cx+r*Math.cos(a),cy+r*Math.sin(a)];
  });
  // A-A: relief at 230 from low end, lower R4.5, upper tangent near 21.07.
  return [[0,0],...arc(x-r,r,-Math.PI/2,0),...arc(x+r,upper,Math.PI,Math.PI/2+Math.atan2(rise,d)),
    [d,rise],[d,h-t],[0,low-t]];
}
const sign=[-1,1];
const stockPitch=[pattern.pitchX,pattern.pitchY];
const bores=(x:number,z:number,r:number,pitch=stockPitch)=>
  sign.flatMap(i=>sign.map(j=>circle(x+i*pitch[0]/2,z+j*pitch[1]/2,r)));

export function outfitMesh(m:Mount,spec:Spec){
  const root=new T.Group(),p=m.outfit!;
  root.userData.item=m.id;
  const {width:w,depth:d,height:h,pitchX:px,pitchY:py}=p;
  const x0=p.left??(spec.width-w)/2,y0=p.front??(spec.depth+20-d)/2;
  if(p.invalid)return root;
  if(p.kind==="base"){
    // In the V1 assembly the low-depth wall and the right return are one L,
    // and the high-depth wall and left return are the other. Attach identities
    // before the parent pose is applied, so rotation never swaps the two IDs.
    const pair=p.members??originalPair;
    for(let n=0;n<4;n++){
      const span=n%2?d:w, start:XYZ=[[x0,y0,-h],[x0+w,y0,-h],[x0+w,y0+d,-h],[x0,y0+d,-h]][n] as XYZ;
      const side=new T.Group();
      side.position.set(...start);side.position.z-=p.baseDrop??0;
      side.rotation.z=n*half;root.add(side);
      const key=memberAt(p,faces[n]);
      side.userData.weldment=key;
      const {flange:f,windowWidth:a,windowHeight:b}=pair[key];
      // Missing windows identifies an archived four-window weldment. [] is a solid side wall.
      const cut=p.windows===undefined?{pitch:undefined,u:span/2,v:h/2,width:a,height:b}:p.windows.find(q=>q.side===faces[n]);
      const wall=n%2?rect(span-4,h,2):rect(span,h);
      const holes:T.Path[]=[];
      if(cut){
        const {u,v,width,height}=cut;
        side.userData.windowFace={name:faces[n],span,height:h,width,opening:height,u,v};
        holes.push(polygon(rect(width,height,u-width/2,v-height/2)),...bores(u,v,pattern.bore/2,cut.pitch));
      }
      sheet(side,wall,holes,2,[0,2,0],[half,0,0]).userData.feature=(cut?"window/":"wall/")+faces[n];
      const relief=n%2 ? .15 : 0; // Short-edge mitre relief measured in both part meshes.
      const rim:XY[]=[[2+relief,2],[span-2-relief,2],[span-f-relief,f],[f+relief,f]];
      for(const z of [0,h-2]){
        const squares=n%2||p.issue&&!(px>=100&&px<=w-100&&d-py>=20&&d-py<=80)?[]:
          sign.map(i=>polygon(rect(14,14,(span+i*px)/2-7,(d-py)/2-7)));
        sheet(side,rim,squares,2,[0,0,z],flat,tint,true);
      }
    }
  }else if(p.kind==="cover"){
    const n=["front","right","back","left"].indexOf(p.side!);
    const side=new T.Group();root.add(side);
    const {frame}=p;
    if(frame)side.position.set(frame.left+frame.width/2,frame.front+frame.depth/2,-m.baseHeight!/2);
    else side.position.set(spec.width/2,(spec.depth+20)/2,-m.baseHeight!/2);
    side.position.z-=p.baseDrop??0;
    if(p.parent)root.userData.reviewPivot=side.position.clone();
    side.rotation.z=n*half;
    // Follow the frozen seat pitch, retaining the R3 corners and Ø6 bores.
    const r=Math.min(3,w/2,h/2),shape=new T.Shape();
    shape.moveTo(r,0).lineTo(w-r,0).absarc(w-r,r,r,-half,0,false).lineTo(w,h-r)
      .absarc(w-r,h-r,r,0,half,false).lineTo(r,h).absarc(r,h-r,r,half,Math.PI,false)
      .lineTo(0,r).absarc(r,r,r,Math.PI,3*half,false);
    const pitch=p.seat?.pitch??stockPitch;
    if(w>pitch[0]+pattern.coverBore&&h>pitch[1]+pattern.coverBore)
      shape.holes=bores(w/2,h/2,pattern.coverBore/2,pitch);
    const cap=sheetMetal(surface(side,new T.ExtrudeGeometry(shape,{depth:d,bevelEnabled:false,curveSegments:12}),"#b7c7d4"),"z");
    const dx=p.seat?p.seat.centre[0]-p.seat.span/2:0,dz=p.seat?p.seat.centre[1]-m.baseHeight!/2:0;
    cap.position.set(dx-w/2,-(n%2?frame?.width??spec.width-1:frame?.depth??spec.depth-20)/2,dz-h/2);
    cap.rotation.x=half;cap.userData.feature="cover/"+p.side;
  }else if(p.kind==="weld"){
    const low=p.low??25,rise=h-low,angle=Math.atan2(rise,d),t=p.structure?.skin??p.skin??1.5,notch=p.structure?.notch??45;
    const z=spec.height-(p.roofSeat?.drop??0);
    // Clip the sloped sheet to the nominal end planes, keeping its gauge normal
    // to the roof. Rotating a flat rectangle around its underside overhangs the datum.
    const drawn=p.structure?.schema===2;
    const wall=drawn?t/Math.cos(angle):t;
    if(drawn)sheetMetal(sheet(root,[[0,low-wall],[d,h-wall],[d,h],[0,low]],[],w,[x0,y0,z],[half,0,half]),"y",wall,false,rise/d);
    else sheet(root,rect(w,Math.hypot(d,rise)),[],t,[x0,y0,z+low-t],[angle,0,0]);
    const side:XY[]=drawn?sideProfile(d,notch,rise,h,low,wall,p.structure!.notchRadius!,p.structure!.notchCenter!):
      [[0,0],[d-notch,0],[d-notch+8,18],[d,rise],[d,h-t],[0,low-t]];
    for(const x of [x0,x0+w-t])sheet(root,side,[],t,[x,y0,z],[half,0,half],tint,true);
    for(const back of [false,true])
      sheet(root,rect(w-2*t,low-wall),[],t,[x0+t,y0+(back?d:t),z+(back?rise:0)],[half,0,0],tint,true);
    for(const part of root.children)part.userData.roofLid=true;
    if(p.structure)for(const q of p.structure.plates){
      if(q.length<=0||q.width<=q.gauge||q.height<=q.gauge)continue;
      const x=x0+q.left,y=y0+q.front,sw=q.slotWidth,sl=q.slotLength;
      const holes=[q.localFirst,q.localFirst+q.pitch]
        .filter(a=>a>sl/2&&a<q.length-sl/2&&q.slotX>sw/2&&q.slotX<q.width-sw/2&&sl<q.pitch)
        .map(a=>polygon(rect(sw,sl,q.slotX-sw/2,a-sl/2)));
      const upper=q.bearing==="top";
      const base=sheet(root,rect(q.width,q.length),holes,q.gauge,[x,y,z+(upper?q.height-q.gauge:0)],flat,"#526d82");
      const lip=sheet(root,lipProfile(q.length,q.height-q.gauge,q.radius??0,upper),[],q.gauge,
        [x+(q.lip>0?q.width-q.gauge:0),y,z+(upper?0:q.gauge)],[half,0,half],"#526d82",true);
      base.userData.support=lip.userData.support=q.role;
    }else for(const i of sign){
      const x=x0+w/2+i*px/2,length=p.supportLength??d-48,sy=y0+(d-length)/2,g=p.supportGauge??t;
      const holes=py>=30&&py<=length-27?sign.map(j=>polygon(rect(10.5,12.5,12.75,(length+j*py)/2-6.25))):[];
      const support=sheet(root,rect(36,length),holes,g,[x-18,sy,z],flat,"#526d82");
      const lip=sheet(root,rect(length,17-g),[],g,[x+(i>0?18-g:-18),sy,z+g],[half,0,half],"#526d82",true);
      support.userData.support=lip.userData.support=(m.editionPose?.[5]===2?-i:i)<0?"left":"right";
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
  appendOutfitHardware(root,p,spec.height);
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
    half*(["front","right","back","left"].indexOf(p.side)+(m.editionPose?.[5]??0))));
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
  sheetMetal(mesh,top?"y":"-y");
  mesh.position.set(wrap,spec.depth-wrap-.1,top?spec.height-gauge:0);
  return group;
}
