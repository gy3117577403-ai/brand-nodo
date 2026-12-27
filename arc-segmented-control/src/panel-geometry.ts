import * as T from "three";
import {sheetMetal,sheetBend} from "./sheet-finish";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";
import {piercedPanel} from "./fitting-panel";
import {innerBend,cornerRadius} from "./assembly-mass";
import {braceStandard,braceVariant,doorBraces} from "./door-brace";
import {keepers,transmission,drawings,isCabinetFilter,mainFace,mirrored,physical,span,type Face,type PanelSettings,type Vent} from "./panel-layout";
import type {CabinetHole} from "./engineering-api";
import type {Spec} from "./fitting-layout";

export function solid(parent:T.Object3D,geo:T.BufferGeometry,color:string,x=0,y=0,z=0,line=false){
  const m=new T.Mesh(geo,new T.MeshStandardMaterial({color,metalness:.21,roughness:.6,side:T.DoubleSide}));
  m.position.set(x,y,z);m.castShadow=m.receiveShadow=true;
  if(line)m.add(new T.LineSegments(new T.EdgesGeometry(geo,28),new T.LineBasicMaterial({color:"#2b4659",transparent:true,opacity:.36})));
  parent.add(m);
  return m;
}
function block(p:T.Object3D,w:number,t:number,h:number,color:string,x:number,y:number,z:number,r=0){
  return solid(p,r?new RoundedBoxGeometry(w,t,h,2,r):new T.BoxGeometry(w,t,h),color,x,y,z);
}
function cylinder(p:T.Object3D,r:number,h:number,color:string,x:number,y:number,z:number){
  return solid(p,new T.CylinderGeometry(r,r,h,32),color,x,y,z);
}
export function frame(s:Spec,face:Face){
  const result=new T.Group(),where=physical(s,face);
  if(face.startsWith("door")){
    if(face==="door_right"||mirrored(s)){result.scale.x=-1;result.position.x=span(s,face).width;}
  }else if(face==="back"){
    result.position.set(mirrored(s)?s.width:0,s.depth,0);result.scale.set(mirrored(s)?-1:1,-1,1);
  }else{
    result.position.set(where==="right"?s.width:0,s.depth,0);
    result.rotation.z=-Math.PI/2;
    result.scale.y=where==="right"?-1:1;
  }
  return result;
}
export function wrapPanel(parent:T.Group,s:Spec,f:Face,t:number,color:string){
  const rows=[...s.structure?.panels?.holes??[],...s.bodyCuts??[]].filter(h=>h.face===f);
  const surf=frame(s,f),{width,height}=span(s,f);
  const m=sheetMetal(solid(surf,piercedPanel(width,height,t,false,rows),color,0,0,0,true),"-y");
  surf.userData.surface=m.userData.surface=physical(s,f);
  parent.add(surf);
}
// Same bearing plane, rounded ends, through slots, hole row and returns as the CAD solid.
export function doorStrips(parent:T.Object3D,s:Spec,face:Face,plan=s.structure?.panels?.strips,r=s.structure?.doorStripRule){
  if(!plan||!r||plan.length<=2*r.relief||!plan.count)return;
  const {length:L,start,seat}=plan,t=r.thickness,w=r.width,h=w/2,a=r.radius;
  for(const [index,point] of plan.points.entries()){
    if(point.face!==face)continue;
    const row=new T.Group();
    row.userData.assembly="structure/door/strip#"+index;
    row.position.set(start,seat+t,point.z);
    const q=new T.Shape();
    q.moveTo(a,-h);
    q.absarc(L-a,-h+a,a,-Math.PI/2,0,false);
    q.absarc(L-a,h-a,a,0,Math.PI/2,false);
    q.absarc(a,h-a,a,Math.PI/2,Math.PI,false);
    q.absarc(a,-h+a,a,Math.PI,Math.PI*1.5,false);
    q.closePath();
    for(const x of [r.end,L-r.end]){
      const path=new T.Path(),radius=r.slotWidth/2,d=(r.slot-r.slotWidth)/2;
      path.absarc(x+d,0,radius,Math.PI/2,-Math.PI/2,true);
      path.absarc(x-d,0,radius,-Math.PI/2,-Math.PI*1.5,true);
      path.closePath();
      q.holes.push(path);
    }
    for(let j=0;j<plan.count;j++)
      q.holes.push(new T.Path().absarc(plan.first+j*r.pitch,0,r.bore/2,0,Math.PI*2,true));
    const geo=new T.ExtrudeGeometry(q,{depth:t,bevelEnabled:false,curveSegments:16});
    sheetMetal(solid(row,geo.rotateX(Math.PI/2),"#819eaa",0,0,0,true),"y");
    for(const k of [-1,1])sheetBend(block(row,L-2*r.relief,r.depth-t,t,"#708b99",L/2,-(r.depth+t)/2,k*(w-t)/2));
    parent.add(row);
  }
}
// Local X runs from the door edge towards its centre. The outer flange carries
// the strip holes, the other flange sits flush on the inside of the door.
function fixedBrace(root:T.Group,r:NonNullable<ReturnType<typeof braceVariant>>,paint:string,back:string){
  const {length:L,depth:d,thickness:t,width:w,frontTrim:a}=r;
  const front=new T.Shape(),rear=new T.Shape();
  let web:T.BufferGeometry;
  if(r.profile==="C"){
    // The long leg has four R5 corners. Both bends and the exposed leg
    // stop 22 mm before the ends, with a 0.3 mm relief at each transition.
    const R=2.5,ri=R-t;
    front.moveTo(R,a);
    front.absarc(w-5,a+5,5,-Math.PI/2,0,false);
    front.absarc(w-5,L-a-5,5,0,Math.PI/2,false);
    front.lineTo(R,L-a);front.closePath();
    rear.moveTo(5,0);
    rear.absarc(w-5,5,5,-Math.PI/2,0,false);
    rear.absarc(w-5,L-5,5,0,Math.PI/2,false);
    rear.absarc(5,L-5,5,Math.PI/2,Math.PI,false);
    rear.lineTo(0,L-a+.3);rear.lineTo(2.1,L-a+.3);rear.lineTo(2.1,L-a);rear.lineTo(R,L-a);
    rear.lineTo(R,a);rear.lineTo(2.1,a);rear.lineTo(2.1,a-.3);rear.lineTo(0,a-.3);
    rear.absarc(5,5,5,Math.PI,Math.PI*1.5,false);rear.closePath();
    const bend=new T.Shape();
    bend.absarc(R,R,R,-Math.PI/2,-Math.PI,true);
    bend.absarc(R,d-R,R,Math.PI,Math.PI/2,true);
    bend.lineTo(R,d-t);
    bend.absarc(R,d-R,ri,Math.PI/2,Math.PI,false);
    bend.absarc(R,R,ri,Math.PI,Math.PI*1.5,false);
    bend.closePath();
    web=new T.ExtrudeGeometry(bend,{depth:L-2*a,bevelEnabled:false,curveSegments:14}).translate(0,0,a);
  }else{
    // The Z section keeps the drawn 25.5 mm envelope and the original
    // web mid-plane while using the title-block thickness for trial fit.
    const x=12.5;
    front.moveTo(6,0);front.lineTo(x-t/2,0);front.lineTo(x-t/2,L);
    front.lineTo(6,L);front.lineTo(0,L-6);front.lineTo(0,6);front.closePath();
    rear.moveTo(x+t/2,0);rear.lineTo(w,0);rear.lineTo(w,L);rear.lineTo(x+t/2,L);rear.closePath();
    web=new T.BoxGeometry(t,d,L).translate(x,d/2,L/2);
  }
  const bore=(face:T.Shape,x:number,z:number,b:number)=>face.holes.push(new T.Path().absarc(x,z,b/2,0,Math.PI*2,true));
  for(let j=0;j<r.count;j++)bore(front,r.frontX,r.first+j*r.pitch,r.bore);
  for(const z of [r.endInset,L-r.endInset])bore(front,r.frontX,z,r.endBore);
  for(let j=0;j<r.backCount;j++)bore(rear,r.backX,r.backInset+j*(L-2*r.backInset)/(r.backCount-1),r.backBore);
  const flange=(face:T.Shape,color:string,y:number,side:"y"|"-y")=>{
    // Triangulate along the long axis. With all the holes on the same X
    // Earcut can bridge across the openings on this narrow flange.
    const across=(p:T.Path)=>p.getPoints(16).map(v=>new T.Vector2(v.y,-v.x));
    const flat=new T.Shape(across(face));
    flat.holes=face.holes.map(p=>new T.Path(across(p)));
    const geo=new T.ExtrudeGeometry(flat,{depth:t,bevelEnabled:false}).rotateZ(Math.PI/2);
    sheetMetal(solid(root,geo.rotateX(Math.PI/2),color,0,y,0,true),side);
  };
  flange(rear,back,t,"-y");
  sheetBend(solid(root,web,paint,0,0,0));
  flange(front,paint,d,"y");
}
export function braces(parent:T.Object3D,s:Spec,cfg:PanelSettings,active="",invalid=false){
  if(cfg.braceDisabled)return;
  const r=s.structure?.doorBraceRule??braceStandard;
  const {inset,length,count,first,seam}=doorBraces(s.height,s.model==="AE-202",r,cfg.brace);
  const half=r.width/2,g=s.braceGauge??r.thickness,outer=innerBend+g;
  const {width,height}=span(s,"door"),t=s.gauge??2;
  const variant=braceVariant(cfg.braceVariant);
  if(length<2*r.minMargin||variant&&Math.abs(length-variant.length)>.001)return;
  const holes:CabinetHole[]=[r.endInset,length-r.endInset].map((v,i)=>({face:"brace",type:"circle",id:"e"+i,
    u:half+r.holeOffset,v,diameter:r.endBore,anchor:"left",anchorV:"bottom"}));
  const flange=holes.slice();
  for(let i=0;i<count;i++)flange.push({...holes[0],id:"r"+i,v:first+i*r.pitch,diameter:r.bore} as CabinetHole);
  for(const i of [0,1]){
    const root=new T.Group(),cx=i?width-seam:inset;
    const paint=active[0]==="b"?invalid?"#db6657":"#25938f":"#879ea8";
    root.scale.x=i?-1:1;root.position.set(cx-half*root.scale.x,t,(height-length)/2);
    root.userData.pick="b"+i;
    if(variant){
      root.name=variant.code;
      root.position.x=cx+(r.holeOffset-variant.frontX)*root.scale.x;
      fixedBrace(root,variant,paint,active[0]==="b"?"#254959":"#627583");
      parent.add(root);
      continue;
    }
    // Use the CAD section, including the rounded free ends and both bends.
    // Only the exposed face has the row of holes. Both faces have end bores.
    const edge=r.width-cornerRadius;
    const leaf=(front:boolean)=>{
      const q=new T.Shape();
      q.moveTo(outer,0);q.lineTo(edge,0);
      q.absarc(edge,cornerRadius,cornerRadius,-Math.PI/2,0,false);
      q.lineTo(r.width,length-cornerRadius);
      q.absarc(edge,length-cornerRadius,cornerRadius,0,Math.PI/2,false);
      q.lineTo(outer,length);q.closePath();
      for(const hole of front?flange:holes)
        q.holes.push(new T.Path().absarc(half+r.holeOffset,hole.v,(hole.type==="circle"?hole.diameter:r.bore)/2,0,Math.PI*2,true));
      const geo=new T.ExtrudeGeometry(q,{depth:g,bevelEnabled:false,curveSegments:20});
      geo.rotateX(Math.PI/2);
      sheetMetal(solid(root,geo,front?paint:active[0]==="b"?"#254959":"#627583",0,front?r.depth:g,0,true),front?"y":"-y");
    };
    leaf(false);
    const web=new T.Shape();
    web.absarc(outer,outer,outer,-Math.PI/2,-Math.PI,true);
    web.lineTo(0,r.depth-outer);
    web.absarc(outer,r.depth-outer,outer,Math.PI,Math.PI/2,true);
    web.lineTo(outer,r.depth-g);
    web.absarc(outer,r.depth-outer,innerBend,Math.PI/2,Math.PI,false);
    web.lineTo(g,outer);web.absarc(outer,outer,innerBend,Math.PI,Math.PI*1.5,false);
    web.closePath();
    sheetBend(solid(root,new T.ExtrudeGeometry(web,{depth:length,bevelEnabled:false,curveSegments:14}),paint,0,0,0));
    leaf(true);
    parent.add(root);
  }
}
function fan(root:T.Group,r:number,y:number){
  const ring=new T.Shape();
  ring.absarc(0,0,r,0,2*Math.PI,false);
  const bore=new T.Path();bore.absarc(0,0,r*.91,0,2*Math.PI,true);ring.holes.push(bore);
  const thickness=Math.min(32,r*.52);
  solid(root,new T.ExtrudeGeometry(ring,{depth:thickness,bevelEnabled:false,curveSegments:32}),"#334354",0,y+thickness,0).rotation.x=Math.PI/2;
  for(let j=0;j<7;j++){
    const blade=new T.Shape();
    blade.moveTo(.22*r,0);blade.bezierCurveTo(.54*r,-.02*r,.75*r,-.2*r,.88*r,-.1*r);
    blade.bezierCurveTo(.9*r,.14*r,.63*r,.47*r,.18*r,.15*r);
    const mesh=solid(root,new T.ExtrudeGeometry(blade,{depth:2,bevelEnabled:false}),"#526c7e",0,y+thickness*.49,0);
    mesh.rotation.set(Math.PI/2,0,j*Math.PI*2/7);mesh.rotateX(.24);
  }
  cylinder(root,r*.32,thickness*.8,"#263846",0,y+thickness*.5,0);
  cylinder(root,r*.21,thickness*.9,"#688590",0,y+thickness*.5,0);
}
export function ventilation(v:Vent,id:string,t:number,spread=0,active=false){
  const root=new T.Group(),drawing=drawings.vents[v.model],a=drawing.pitch+10,r=drawing.size/2;
  root.userData.pick=id;
  // One pick target for both illustrative parts. Local -Y is outside on every physical face.
  const marked=isCabinetFilter(v),filter=marked?new T.Group():root;
  if(marked){
    root.name=drawing.name+" + "+drawing.fan+"（示意）";
    filter.name="外侧 "+drawing.name+" 过滤网（示意）";
    root.add(filter);
  }
  const trim=active?"#117e80":"#435767";
  if(v.kit!=="fan"){
    const y=-spread-4;
    for(const d of [-1,1]){
      block(filter,8,8,a,trim,d*(a-8)/2,y,0,1.4);
      block(filter,a-16,8,8,trim,0,y,d*(a-8)/2,1.4);
    }
    block(filter,a-14,2,a-14,"#273945",0,y+2,0);
    const n=Math.max(7,Math.floor((a-20)/8));
    for(let i=0;i<n;i++)block(filter,a-14,6,(a-18)/n*.65,"#dce7ed",0,y-2,(i-(n-1)/2)*(a-18)/n,.65).rotation.x=.32;
  }
  if(v.kit!=="filter"){
    const m=new T.Group();root.add(m);
    if(marked)m.name="内侧 "+drawing.fan+" 风机（示意）";
    fan(m,r,t+spread);
    if(v.kit==="pair"&&v.model===5){
      const inner=ventilation({...v,kit:"filter",cut:false},id,t);
      inner.rotation.z=Math.PI;
      inner.position.y=t+spread*1.55+Math.min(32,r*.52);
      m.add(inner);
    }
  }
  if(v.cut&&v.kit!=="fan")for(const x of [-1,1])for(const z of [-1,1])
    cylinder(filter,v.bore/2,1.5,"#92abbc",x*drawing.pitch/2,-8-spread,z*drawing.pitch/2);
  return root;
}
export function outlineLock(kind:string){
  // These are drawing locators, never substituted for a catalog mesh.
  const obj=new T.Group(),small=kind==="MS705",big=kind==="MS830";
  const z=small?0:big?-32:-27.5,h=small?30:big?196:95;
  block(obj,small?30:36,7,h,"#b27a39",0,-4,z,3);
  if(!small)block(obj,20,10,h*.7,"#efc58e",0,-11,z,4);
  cylinder(obj,7,6,"#72513a",0,-14,small?0:z+h*.22);
  return obj;
}
function transmissionModel(lock:T.Group,s:Spec,cfg:PanelSettings,h:number){
  const motion=transmission(cfg.lock,h);
  if(!motion)return;
  const depth=drawings.gear.depth,t=s.gauge??2,origin=h*cfg.lock.top/100;
  const dark="#344d64",metal="#86a5b2";
  const body=new T.Group();body.name="ms830-drive";lock.add(body);
  block(body,23,depth-6-t,122,dark,0,(depth-6+t)/2,-32,2);
  cylinder(body,5,depth+2,metal,0,depth/2,-10);
  const gear=cylinder(body,10,6,"#c9934b",0,depth,-32);
  for(let i=0;i<10;i++){
    const a=2*Math.PI*i/10;
    block(gear,3,5,3,"#c9934b",10*Math.sin(a),0,10*Math.cos(a)).rotation.y=a;
  }
  const rods:T.Group[]=[];
  for(const sign of [1,-1]){
    const r=sign>0?motion.upper:motion.lower;
    const rod=new T.Group();
    rod.name=sign>0?"ms830-upper":"ms830-lower";body.add(rod);rods.push(rod);
    if(r.length<=0)continue;
    const mid=(r.start+r.end)/2-origin,seat=r.guide-origin;
    block(rod,8,5,r.length,metal,0,depth,mid,1);
    const rackZ=sign>0?-8:-56;
    block(rod,4,5,80,"#ce9751",sign*12,depth,rackZ);
    block(rod,16,5,6,"#ce9751",sign*6,depth,r.start-origin);
    block(body,24,2,14,dark,0,t+1,seat,1);
    block(body,16,2,14,dark,0,depth+4,seat,1);
    for(const side of [-1,1])block(body,2,depth+1-t,14,dark,side*7,(depth+5+t)/2,seat);
  }
  body.userData.slide=(ratio:number)=>{
    gear.rotation.y=ratio*motion.stroke/10;
    rods[0].position.z=-motion.stroke*ratio;rods[1].position.z=motion.stroke*ratio;
  };
}

export function hardware(parent:T.Object3D,s:Spec,cfg:PanelSettings,face:Face,selected="",spread=0){
  const {width,height}=span(s,face);
  cfg.vents.forEach((item,i)=>{
    if(item.face!==face)return;
    const key="v"+i,t=face.startsWith("door")?s.gauge??2:s.structure?.wrap??1.5;
    const v=ventilation(item,key,t,selected===key?spread:0,selected===key);
    v.position.set(item.x*width/100,0,item.z*height/100);parent.add(v);
  });
  if(face==="door")for(const {z,width:reach} of keepers(s,cfg.lock)){
    const plate=block(parent,reach,.3,30,"#be8329",width+reach/2,19.5+(s.gauge??2)+.15,z);
    plate.name="试装锁扣";plate.userData.pick="keeper";
  }
  if(face===mainFace(s)&&cfg.lock.kind in drawings.templates){
    const lock=outlineLock(cfg.lock.kind);
    lock.position.set(width-cfg.lock.edge,0,height*cfg.lock.top/100);
    transmissionModel(lock,s,cfg,height);
    lock.userData.pick="l0";parent.add(lock);
  }
}
