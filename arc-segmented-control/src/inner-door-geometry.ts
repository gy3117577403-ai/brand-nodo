import * as T from "three";
import {sideReturn} from "./fitting-layout";
import {OBB} from "three/addons/math/OBB.js";
import type {MeshData,Spec} from "./fitting-layout";
import type {InteriorPlan} from "./interior-layout";
import {outlinePoints} from "./engineering-manual-opening";
import {innerPatterns} from "./inner-openings";
import {inner,partName,postSections,type InnerPart,type InnerPlan,type InnerView,type Bounds} from "./inner-door-layout";
export {postSections};
import {sheetMetal} from "./sheet-finish";
import {postOffset} from "./inner-post-rule";
import {clampId,type Clamp} from "./inner-post-fit";
import {structureSlot} from "./assembly-structure";
import {releaseInner} from "./inner-hardware";

const rad=Math.PI/180;
const edgeColor=0x345069;
function metal(group:T.Group,shape:T.BufferGeometry,color:string,detail=false){
  const mesh=new T.Mesh(shape,new T.MeshStandardMaterial({color,roughness:.64,metalness:.18,side:T.DoubleSide}));
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.add(new T.LineSegments(new T.EdgesGeometry(shape,32),
    new T.LineBasicMaterial({color:edgeColor,transparent:true,opacity:.36})));
  mesh.userData={color,detail};
  group.add(mesh);return mesh;
}
function box(group:T.Group,x:number,y:number,z:number,w:number,h:number,d:number){
  sheetMetal(metal(group,new T.BoxGeometry(w,h,d),"#b7cad7"),w<h?"x":"y",undefined,true).position.set(x,y,z);
}
export function innerFace(w:number,h:number,t:number,hand:InnerPart["hand"],cuts:InnerPart["cuts"]=[]){
  const shape=new T.Shape();
  shape.moveTo(0,0);shape.lineTo(w,0);shape.lineTo(w,h);shape.lineTo(0,h);shape.closePath();
  for(const cut of cuts){
    const pts=outlinePoints(cut).filter((p,i,a)=>!i||Math.hypot(p.x-a[i-1].x,p.y-a[i-1].y)>1e-8);
    if(pts.length<3)continue;
    const last=pts[pts.length-1];
    if(Math.hypot(last.x-pts[0].x,last.y-pts[0].y)<1e-8)pts.pop();
    const path=new T.Path(pts.map(p=>new T.Vector2(p.x,p.y)));
    path.closePath();
    shape.holes.push(path);
  }
  return new T.ExtrudeGeometry(shape,{depth:t,bevelEnabled:false});
}
// Only pre-blank immutable snapshots lack the explicit cuts array.
function legacyPattern(w:number,h:number,hand:InnerPart["hand"]){
  const {windows,lock}=innerPatterns(w,h,hand);
  return [...windows,lock];
}
function panel(local:T.Group,p:InnerPart){
  const [w,h,fold]=p.size,t=p.gauge;
  sheetMetal(metal(local,innerFace(w,h,t,p.hand,p.cuts??legacyPattern(w,h,p.hand)),"#d2e1ec"),"-z").userData.innerSheet=true;
  for(const x of [t/2,w-t/2])box(local,x,h/2,(t+fold)/2,t,h,fold-t);
  for(const y of [t/2,h-t/2])box(local,w/2,y,(t+fold)/2,w-2*t-.4,t,fold-t);
}
// R5 keeps the wrap-side flange of 03. Only its web, hinge bores and return
// change. Rebuild the actual obrounds rather than scaling the V1 cut edges.
function hingeWeb(p:InnerPart,j:NonNullable<InnerPart["joint"]>){
  const [w,h]=p.size,t=p.gauge,shape=new T.Shape();
  shape.moveTo(t,0);shape.lineTo(w-t,0);shape.lineTo(w-t,h);shape.lineTo(t,h);shape.closePath();
  const [a,b]=j.slot,r=b/2,dx=(a-b)/2,x=j.holeX;
  for(const z of j.levels)for(const y of [z-j.pitch/2,z+j.pitch/2]){
    if(x-a/2<=t||x+a/2>=w-t||y<=r||y>=h-r)continue;
    const hole=new T.Path();
    hole.moveTo(x-dx,y+r);hole.lineTo(x+dx,y+r);
    hole.absarc(x+dx,y,r,Math.PI/2,-Math.PI/2,true);
    hole.lineTo(x-dx,y-r);hole.absarc(x-dx,y,r,-Math.PI/2,Math.PI/2,true);
    hole.closePath();shape.holes.push(hole);
  }
  return new T.ExtrudeGeometry(shape,{depth:t,bevelEnabled:false,curveSegments:20});
}
function pillar(local:T.Group,p:InnerPart,mesh:MeshData){
  const delta=p.size[1]-740;
  for(const part of mesh.parts){
    if(!part.vertices||!part.triangles)continue;
    if(p.joint&&part.id==="post-03-2"){
      sheetMetal(metal(local,hingeWeb(p,p.joint),"#829db2"),"-z");
      continue;
    }
    // Both end patterns retain their own references. Only the straight webs change length.
    const offset=p.section==="Z"?postOffset(part.id,p.gauge):0;
    const dx=p.joint&&part.id==="post-03-3"?p.size[0]-p.joint.stockWidth:0;
    const points=part.vertices.flatMap(([x,y,z])=>[x+dx,y+(y<100?0:y>640?delta:delta/2),z+offset]);
    const g=new T.BufferGeometry();
    g.setAttribute("position",new T.Float32BufferAttribute(points,3));g.setIndex(part.triangles.flat());g.computeVertexNormals();
    const m=metal(local,g,p.kind==="post03"?"#829db2":"#99adbe");
    if(part.id?.endsWith("-2"))sheetMetal(m,"-z");
    else sheetMetal(m,"x",undefined,true);
  }
}
// Closed sections about +X, measured from the cabinet side wall. The nut
// has a real through bore. It shares the nominal thread surface with the stud.
function clampShape(f:Clamp,t:number,role:"stud"|"nut"){
  const r=f.studDiameter/2,h=t+f.nutHeight,l=f.studLength;
  const rings:[number,number,boolean?][]=role==="stud"?
    [[0,0],[0,f.root/2],[f.rootHeight,f.root/2],[f.rootHeight,r],[l-f.pitch/2,r],[l,r-f.pitch/2],[l,0]]:
    [[t,r],[t,f.flange/2],[t+f.rim,f.flange/2],[t+2*f.rim,f.flats/2,true],
      [h-f.pitch/2,f.flats/2,true],[h,f.flats/2],[h,r],[t,r]];
  const points:number[]=[],triangles:number[]=[],n=48;
  for(const [i,[x,a,hex]] of rings.entries()){
    for(let j=0;j<n;j++){
      const angle=2*Math.PI*j/n,radius=hex?a/Math.cos((j%8-4)*Math.PI/24):a;
      points.push(x,radius*Math.cos(angle),radius*Math.sin(angle));
      if(!i)continue;
      const v=(i-1)*n+j,w=(i-1)*n+(j+1)%n;
      if(rings[i-1][1])triangles.push(v,w,w+n);
      if(a)triangles.push(v,w+n,v+n);
    }
  }
  const shape=new T.BufferGeometry();
  shape.setAttribute("position",new T.Float32BufferAttribute(points,3));
  shape.setIndex(triangles);
  const solid=shape.toNonIndexed();
  solid.computeVertexNormals();
  return solid;
}
export function innerMesh(mesh:MeshData,p:InnerPart,id:string){
  const root=new T.Group(),local=new T.Group(),marks=new T.Group();
  root.add(local,marks);root.userData.item=id;
  local.rotation.x=Math.PI/2;
  if(p.kind==="leaf"){
    panel(local,p);
    if(p.ground){
      const {x,y,length,issue}=p.ground;
      for(const [r,len,offset] of [[3,length,length/2],[5.5,1.2,.6]]){
        const pin=metal(local,new T.CylinderGeometry(r,r,len,28),issue?"#c24730":"#c98a39",true);
        pin.rotation.x=Math.PI/2;pin.position.set(x,y,p.gauge+offset);
        pin.userData.earth=true;
      }
    }
    const h=p.size[1];
    const path=new T.BufferGeometry().setFromPoints([new T.Vector3(0,0,-12),new T.Vector3(0,0,h+12)]);
    const axis=new T.LineSegments(path,new T.LineDashedMaterial({color:0xb67323,dashSize:7,gapSize:4,depthTest:false}));
    axis.computeLineDistances();axis.renderOrder=40;marks.add(axis);
    for(const z of p.equipment?.find(k=>k.kind==="tube")?.points.map(pt=>pt[1])??(p.equipment?[]:[inner.jointEnd,h/2,h-inner.jointEnd])){
      const ball=new T.Mesh(new T.SphereGeometry(5,18,12),new T.MeshBasicMaterial({color:0xf5a939,depthTest:false}));
      ball.position.z=z;ball.renderOrder=41;marks.add(ball);
    }
  }else{
    pillar(local,p,mesh);
    const sign=p.hand==="left"?1:-1;
    for(const [i,[,y,z]] of p.studs.entries()){
      if(p.clamp){
        for(const role of ["stud","nut"] as const){
          const part=metal(root,clampShape(p.clamp,p.gauge,role),role==="stud"?"#ab8552":"#a68e6c",true);
          part.rotation.z=sign<0?Math.PI:0;
          part.position.set(0,y-p.bounds[1],z-p.bounds[2]);
          part.userData.assembly=structureSlot(clampId(p,role),i);
        }
      }else{
        // Keep historical plans that predate the trial envelope unchanged.
        const shaft=metal(root,new T.CylinderGeometry(3,3,16,20),"#ab8552",true);
        shaft.rotation.z=Math.PI/2;shaft.position.set(sign*8,y-p.bounds[1],z-p.bounds[2]);
        const nut=metal(root,new T.CylinderGeometry(5.8,5.8,6,6),"#a68e6c",true);
        nut.rotation.z=Math.PI/2;nut.position.set(sign*5,y-p.bounds[1],z-p.bounds[2]);
      }
      const spot=new T.Mesh(new T.SphereGeometry(p.section==="Z"?13:7,18,12),new T.MeshBasicMaterial({color:0xffab35,depthTest:false}));
      spot.position.set(sign*16,y-p.bounds[1],z-p.bounds[2]);spot.renderOrder=42;marks.add(spot);
    }
  }
  return root;
}

export function placeInner(root:T.Group,p:InnerPart,view?:InnerView,release?:number){
  const [local,marks]=root.children,[x,y,z,X]=p.bounds;
  const left=p.hand==="left";
  if(p.kind==="leaf"){
    const [a,b]=view?.pivot??[left?x:X,y];
    root.position.set(a,b,z);
    releaseInner(root,release??((view?.angle??0)>0?1:0));
    root.rotation.z=(left?-1:1)*(view?.angle??0)*rad;
    // Local x grows to the right, y upwards and depth into the cabinet.
    // Changing the hinge never flips the panel through its thickness.
    local.position.set(x-a,y-b,0);
    local.scale.set(1,1,-1);
    root.getObjectByName("inner-leaf-hardware")?.position.copy(local.position);
    marks.visible=view?.mode==="inner";
  }else{
    root.position.set(left?x:X,y,z);
    local.scale.set((p.kind==="post03")===left?1:-1,1,-1);
    marks.visible=view?.mode==="studs";
  }
}

function solid(b:Bounds){
  const [x,y,z,X,Y,Z]=b;
  return new OBB(new T.Vector3((x+X)/2,(y+Y)/2,(z+Z)/2),new T.Vector3((X-x)/2-.005,(Y-y)/2-.005,(Z-z)/2-.005));
}
export function transverseParts(sheet:import("./bom-data").Sheet){
  return (sheet.fixingPlan?.crossbars?.parts??[]).flatMap(q=>[
    {name:q.name,bounds:q.bounds},...(q.supports??[]).map(bounds=>({name:"横装侧支承",bounds}))]);
}

// A single solid envelope fills the empty space between the leaf flanges.
// Split the folded sheet into its face and four returns before sweeping it.
export function leafSections(leaf:InnerPart):Bounds[]{
  const [x,y,z,X,Y,Z]=leaf.bounds,t=leaf.gauge;
  return [[x,y,z,X,y+t,Z],[x,y+t,z,x+t,Y,Z],[X-t,y+t,z,X,Y,Z],
    [x+t+.2,y+t,z,X-t-.2,Y,z+t],[x+t+.2,y+t,Z-t,X-t-.2,Y,Z]];
}

// Rectangular swept envelopes are conservative. They are not production clearances.
export function innerTravel(s:Spec,plan:InnerPlan,other?:InteriorPlan,ground?:import("./fastening-layout").Contact,
  sheet?:import("./bom-data").Sheet,visit?:(name:string,angle:number,part:OBB,other:OBB,bounds?:Bounds)=>void){
  const leaf=plan.parts.find(p=>p.kind==="leaf");
  if(!leaf||!plan.fits||!plan.complete)return {limit:0,warning:""};
  const [a,b]=plan.pivot,dir=leaf.hand==="left"?-1:1;
  const fixed:{name:string;box:OBB;bounds?:Bounds}[]=plan.parts.filter(p=>p!==leaf)
    .flatMap(p=>postSections(p).map(section=>({
      name:partName(p)+(p.supports?.includes(section)?" 短折边":""),box:solid(section),bounds:p.bounds
    })));
  for(const p of plan.parts){
    const f=p.clamp;
    if(!f)continue;
    const sign=p.hand==="left"?1:-1;
    for(const [x,y,z] of p.studs){
      const section=(label:string,start:number,end:number,d:number)=>{
        const a=x+sign*start,b=x+sign*end,r=d/2;
        fixed.push({name:partName(p)+" "+label,bounds:p.bounds,box:solid([Math.min(a,b),y-r,z-r,Math.max(a,b),y+r,z+r])});
      };
      section("焊钉根部",0,f.rootHeight,f.root);
      section("M6×16",f.rootHeight,f.studLength,f.studDiameter);
      section("法兰螺母",p.gauge,p.gauge+f.nutHeight,f.flange);
    }
  }
  for(const p of other?.parts??[])fixed.push({name:p.name,box:solid(p.bounds),bounds:p.bounds});
  if(sheet){
    for(const obj of transverseParts(sheet))fixed.push({name:obj.name,box:solid(obj.bounds),bounds:obj.bounds});
    for(const obj of sheet.structurePlan?.controls?.seats??[])fixed.push({name:obj.name,box:solid(obj.bounds),bounds:obj.bounds});
  }
  // Use the formed side returns used by the cabinet, including the 45° tip.
  for(const right of [false,true]){
    const t=plan.wrap,x=right?s.width-22:0;
    fixed.push({name:"柜框折边",box:solid([x,20,0,x+22,20+t,s.height])});
    for(const f of sideReturn(s.width,t,right)){
      const box=solid([f.x-f.w/2,f.y-f.d/2,0,f.x+f.w/2,f.y+f.d/2,s.height]);
      box.rotation.setFromMatrix4(new T.Matrix4().makeRotationZ(f.angle));
      fixed.push({name:"柜框折边",box});
    }
  }
  fixed.push({name:"左围板",box:solid([0,20,0,plan.wrap,s.depth,s.height])},
    {name:"右围板",box:solid([s.width-plan.wrap,20,0,s.width,s.depth,s.height])});
  const moving=(plan.postRule||leaf.joint?leafSections(leaf):[leaf.bounds]).map(section=>({name:"内门",box:solid(section)}));
  if(ground){
    const x=leaf.bounds[0]+ground.x,y=leaf.bounds[1]+plan.gauge,z=leaf.bounds[2]+ground.y;
    moving.push({name:"接地螺柱",box:solid([x-5,y,z-5,x+5,y+ground.length,z+5])});
  }
  const sweep=moving.map(m=>({...m,dx:m.box.center.x-a,dy:m.box.center.y-b}));
  const motion=sheet?.structurePlan?.controls?.sequence;
  let first=motion?.issue&&motion.blockedAt!==undefined
    ?{limit:Math.max(0,Math.ceil(motion.blockedAt)-1),warning:motion.issue}:undefined;
  const seen=new Set<Bounds|OBB>();
  for(let i=0;i<=180;i++){
    const theta=dir*i/2*rad,c=Math.cos(theta),t=Math.sin(theta);
    for(const {name,box,dx,dy} of sweep){
      box.center.x=a+c*dx-t*dy;box.center.y=b+t*dx+c*dy;
      box.rotation.set(c,-t,0,t,c,0,0,0,1);
      for(const hit of fixed){
        if(seen.has(hit.bounds??hit.box)||!box.intersectsOBB(hit.box))continue;
        if(!first||i/2<=first.limit)first={limit:Math.max(0,Math.floor((i-1)/2)),warning:name+"开至约 "+i/2+"° 时与"+hit.name+"干涉"};
        if(!visit)return first;
        seen.add(hit.bounds??hit.box);
        visit(hit.name,i/2,box,hit.box,hit.bounds);
      }
    }
  }
  return first??{limit:90,warning:""};
}
