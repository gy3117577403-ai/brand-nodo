import * as T from "three";
import {sheetMetal,sheetBend} from "./sheet-finish";
import {doubleHeaderDrop} from "./header-section";
import {RoundedBoxGeometry} from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type {Spec,Size} from "./fitting-layout";
import {opening} from "./fitting-panel";
import {isPunch} from "./engineering-hole-placement";
import {groundPoints,slot,type Structure,type Detail,type EarthSide} from "./structure-layout";

const steel="#b8c9d6",base="#d8e2e9",brass="#bc8135",ink="#2e4959",accent="#137e80";
function solid(root:T.Group,geo:T.BufferGeometry,position:Size,color:string,surface:string,edge=.36){
  const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({color,roughness:.55,metalness:.18,side:T.DoubleSide}));
  mesh.position.set(...position);
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.userData.surface=surface;
  if(edge)mesh.add(new T.LineSegments(new T.EdgesGeometry(geo,30),new T.LineBasicMaterial({color:ink,transparent:true,opacity:edge})));
  root.add(mesh);
  return mesh;
}
function box(root:T.Group,at:Size,size:Size,color:string,key:string){
  return solid(root,new T.BoxGeometry(...size),at,color,key);
}
function press(shape:T.Shape,depth:number){
  return new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:16});
}
function shaft(root:T.Group,at:Size,earth:number,threads:boolean){
  const r=earth?3:4,l=earth?14:32,key=earth?"earth":"stud";
  const stud=solid(root,new T.CylinderGeometry(r,r,l,32),at,earth?brass:"#557080",key,.52);
  if(earth)stud.rotation.z=Math.PI/2;
  if(!threads)return;
  const direction=earth===-1?-1:1;
  const pitch=earth?1:1.25;
  const points=[];
  for(let i=0;i<Math.floor((l-1)/pitch*24);i++){
    const a=i*Math.PI/12;
    points.push(new T.Vector3(Math.cos(a)*(r+.06),direction*(l/2-.5-i*pitch/24),Math.sin(a)*(r+.06)));
  }
  stud.add(new T.Line(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({color:ink,opacity:.46,transparent:true})));
}
export function mounting(root:T.Group,s:Spec,p:Structure,pull=0){
  const {width:w,height:h,gauge:{mount:t},config,folded}=p;
  if(w<=36||h<=32)return;
  const [left,base]=p.origin??[27.5,17.5];
  const c=s.model==="AE-101"?12.5:10,r=folded?t+1:0;
  const back=s.depth-25-pull;
  const profile=new T.Shape();
  const slots=(low:boolean)=>p.studs.filter(([x,z])=>(z-base<h/2)===low && x-left>=18&&left+w-x>=18&&z>base&&z<base+h)
    .map(([x,z])=>[x-left,(low?z-base:h-z+base)+2.5]).sort(([a],[b])=>a-b);
  profile.moveTo(c,0);
  for(const [x,stop] of slots(true)){
    profile.lineTo(x-5,0);profile.lineTo(x-5,stop);
    profile.absarc(x,stop,5,Math.PI,0,true);profile.lineTo(x+5,0);
  }
  profile.lineTo(w-c,0);profile.lineTo(w-r,c);profile.lineTo(w-r,h-c);profile.lineTo(w-c,h);
  for(const [x,stop] of slots(false).reverse()){
    profile.lineTo(x+5,h);profile.lineTo(x+5,h-stop);
    profile.absarc(x,h-stop,5,0,-Math.PI,true);profile.lineTo(x-5,h);
  }
  profile.lineTo(c,h);profile.lineTo(r,h-c);profile.lineTo(r,c);profile.closePath();
  const reverse=s.model==="AE-101"&&s.hinge==="right",cross:T.Vector3[]=[];
  for(const hole of s.bodyCuts??[]){
    if(hole.face!=="mount")continue;
    const path=opening(hole);
    const points=path.getPoints(24);
    if(!points.every(pt=>pt.x>r&&pt.x<w-r&&pt.y>0&&pt.y<h))continue;
    if(reverse)profile.holes.push(new T.Path(points.map(pt=>new T.Vector2(w-pt.x,pt.y))));
    else profile.holes.push(path);
    if(isPunch(hole)){
      const x=left+(reverse?w-hole.u:hole.u),y=back-t-.2,z=base+hole.v;
      cross.push(new T.Vector3(x-3,y,z),new T.Vector3(x+3,y,z),new T.Vector3(x,y,z-3),new T.Vector3(x,y,z+3));
    }
  }
  if(cross.length)root.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(cross),new T.LineBasicMaterial({color:"#8245cb"})));
  const mesh=sheetMetal(solid(root,press(profile,t),[left,back,base],steel,"mount",.54),"z");
  mesh.rotation.x=Math.PI/2;
  if(!folded)return;
  const edge=new T.Shape();
  edge.moveTo(r,0);edge.absarc(r,-r,r,Math.PI/2,Math.PI,false);
  edge.lineTo(0,-config.lip);edge.lineTo(t,-config.lip);edge.lineTo(t,-r);
  edge.absarc(r,-r,1,Math.PI,Math.PI/2,true);edge.closePath();
  for(const side of [0,1]){
    const geo=press(edge,h-2*c);
    const lip=sheetBend(solid(root,geo,[left+side*w,back,base+c],"#7e9cae","mount",.55));
    if(side)lip.scale.x=-1;
  }
}
export function posts(root:T.Group,s:Spec,p:Structure,detail=false){
  const {depth:d,width:w}=s;
  for(const [x,z] of p.studs)shaft(root,[x,d-p.wrap-16,z],0,detail);
  for(const [face,y,z] of groundPoints(p)){
    const side=face==="left"?1:-1;
    shaft(root,[(side===1?0:w)+side*(p.wrap+7),y,z],side,detail);
  }
}

// The front return has a rectangular opening. Its upper lip has a separate open relief.
export function socket(root:T.Group,s:Spec,p:Structure,upper:boolean,span=s.width-44){
  const {width:w,height:h}=s,t=upper?p.panel.top:p.panel.bottom;
  const y=slot.front,mid=w/2,side=upper?-1:1,z=(v:number)=>upper?h-v:v;
  const face=new T.Shape();
  const depth=upper?doubleHeaderDrop:22;
  face.moveTo(-span/2,0);face.lineTo(span/2,0);face.lineTo(span/2,depth);face.lineTo(-span/2,depth);face.closePath();
  const a=slot.width/2,b=slot.height/2,c=slot.base;
  const hole=new T.Path();
  hole.moveTo(-a,c-b);hole.lineTo(-a,c+b);hole.lineTo(a,c+b);hole.lineTo(a,c-b);hole.closePath();
  face.holes.push(hole);
  const panel=solid(root,press(face,t),[mid,y+t,z(0)],base,"slot",.56);
  panel.userData.feature=upper?"slot-top":"slot-bottom";
  panel.rotation.x=Math.PI/2;panel.scale.y=side;
  const front=slot.tip+1.5-t;
  box(root,[mid,(front+y)/2,z(depth-t/2)],[span,y-front,t],steel,"slot");
  for(const n of [-1,1]){
    const width=(span-slot.relief)/2,x=mid+n*(slot.relief+width)/2;
    box(root,[x,(front+11)/2,z(depth-t/2)],[width,front-11,t],steel,"slot");
    box(root,[x,(11+5.7)/2,z(18.45)],[width,8.2,t],base,"slot").rotation.x=side*Math.PI/4;
  }
}
export function detailModel(s:Spec,p:Structure,mode:Detail,pull:number,earthSide:EarthSide="left"){
  const root=new T.Group();
  const {width:w,depth:d,height:h}=s,t=mode==="top"?p.panel.top:mode==="bottom"?p.panel.bottom:p.wrap;
  if(mode==="top"||mode==="bottom"){
    const top=mode==="top",z=top?h-slot.base:slot.base;
    const {sealWidth:a,sealHeight:b,sealThickness:c,sealDepth:y,sealX:x}=p.pad;
    socket(root,s,p,top,118);
    box(root,[w/2,54,top?h-t/2:t/2],[118,68,t],base,"slot");
    if(p.slots.length){
      const v=top?h-p.pad.sealTop-b/2:p.pad.sealBottom+b/2;
      const pad=solid(root,new RoundedBoxGeometry(a,c,b,3,Math.min(2,b/3,c/3,a/3)),[w/2+x,y+c/2-pull,v],
        p.slots[top?0:1].issue?"#bc592d":accent,"pad",.28);
      pad.material.roughness=.94;
    }
    const y0=slot.front-.1;
    for(const side of [-1,1]){
      const data=new T.BufferGeometry().setFromPoints([new T.Vector3(w/2+side*slot.width/2,y0,z),
        new T.Vector3(w/2+side*slot.width/2,y0-pull,z)]);
      if(pull&&p.slots.length)root.add(new T.Line(data,new T.LineDashedMaterial({color:accent,dashSize:2,gapSize:1})).computeLineDistances());
      else data.dispose();
    }
    return root;
  }
  if(mode==="earth"){
    const points=groundPoints(p);
    if(!points.some(([face])=>face===earthSide))earthSide=points[0][0];
    const sign=earthSide==="left"?1:-1;
    const x=(offset:number)=>sign===1?offset:w-offset;
    const floor=p.panel.bottom;
    box(root,[x(t/2),d/2+10,h/2],[t,d-20,h],base,earthSide);
    box(root,[x(t+12),20+t/2,h/2],[24,t,h],steel,earthSide);
    box(root,[x(t+26),d/2+10,floor/2],[52,d-20,floor],steel,"bottom");
    for(const [face,y,z] of points)if(face===earthSide)shaft(root,[x(t+7),y,z],sign,true);
    return root;
  }
  if(mode==="stud"){
    box(root,[w/2,d-t/2,h/2],[w,t,h],base,"back");
    for(const x of [20,w-20])for(const z of [20,h-20])
      solid(root,new T.RingGeometry(4.25,9,32),[x,d-t-.2,z],"#798d9c","back").rotation.x=Math.PI/2;
  }else{
    const border=[[0,0],[w,0],[w,h],[0,h]].map(([x,z])=>new T.Vector3(x,d-21,z));
    const outline=new T.LineLoop(new T.BufferGeometry().setFromPoints(border),new T.LineDashedMaterial({color:"#8398af",dashSize:7,gapSize:5}));
    outline.computeLineDistances();
    root.add(outline);
    mounting(root,s,p,pull);
  }
  for(const [x,z] of p.studs){
    shaft(root,[x,d-t-16,z],0,true);
    if(mode==="stud")solid(root,new T.RingGeometry(5,8,32),[x,d-t-.4,z],accent,"stud").rotation.x=Math.PI/2;
  }
  return root;
}
