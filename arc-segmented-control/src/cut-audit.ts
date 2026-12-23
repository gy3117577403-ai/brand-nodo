import {walkFoam} from "./ae-linkage";
import {opening} from "./fitting-panel";
import {stockCuts} from "./lock-pattern";
import {ventHoles} from "./panel-layout";
import type {CabinetHole} from "./engineering-api";
import type {Sheet} from "./bom-data";
import type {Operation,Note,Board} from "./cabinet-review";

// Work in the same U/V system as the actual cut, including signed bulges on the lock sketch.
type Pt={x:number;y:number};
const gap=(a:Pt,b:Pt)=>Math.hypot(a.x-b.x,a.y-b.y);
export function outline(q:Operation){
  if(q.width<=0||q.height<=0||q.shape==="point")return [];
  if(q.shape==="profile"&&(!q.contour||q.contour.length<3||q.contour.some(p=>p.length!==3||!p.every(Number.isFinite))))return [];
  const path=opening({...q,type:q.shape,anchor:"left",anchorV:"bottom",diameter:q.width} as CabinetHole);
  const points=path.getPoints(48).filter((p,i,a)=>!i||gap(a[i-1],p)>1e-6);
  if(points.length>1&&gap(points[0],points[points.length-1])<1e-6)points.pop();
  return points;
}
const cross=(a:Pt,b:Pt,c:Pt)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
function intersects(a:Pt,b:Pt,c:Pt,d:Pt){
  for(const k of ["x","y"] as const)
    if(Math.min(a[k],b[k])>Math.max(c[k],d[k])+1e-6||Math.min(c[k],d[k])>Math.max(a[k],b[k])+1e-6)return false;
  return cross(a,b,c)*cross(a,b,d)<=1e-8&&cross(c,d,a)*cross(c,d,b)<=1e-8;
}
function inside(p:Pt,ring:Pt[]){
  let hit=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[i],b=ring[j];
    if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)hit=!hit;
  }
  return hit;
}
export function crosses(a:Operation,b:Operation){
  const x=outline(a),y=outline(b);
  if(!x.length||!y.length)return true;
  return inside(x[0],y)||inside(y[0],x)||x.some((p,i)=>y.some((q,j)=>
    intersects(p,x[(i+1)%x.length],q,y[(j+1)%y.length])));
}
function validProfile(q:Operation){
  const ring=outline(q),n=ring.length;
  if(n<3||n>4096||ring.some(p=>Math.abs(p.x-q.u)>q.width/2+.01||Math.abs(p.y-q.v)>q.height/2+.01))return false;
  let area=0;
  for(let i=0;i<n;i++){
    const p=ring[i],r=ring[(i+1)%n];
    area+=p.x*r.y-r.x*p.y;
    for(let j=i+2;j<n;j++)if(!(i===0&&j===n-1)&&intersects(p,r,ring[j],ring[(j+1)%n]))return false;
  }
  return Math.abs(area)>.0001;
}
export function inSeal(q:Operation,b:Pick<Board,"width"|"height">,foam:NonNullable<Sheet["linkage"]>["settings"]){
  // Signed distance to a rounded rectangle. Sample long straight edges as well as arcs.
  const {inset,corner,radius}=foam;
  const dist=(u:number,v:number)=>{
    const x=Math.abs(u-b.width/2)-b.width/2+inset+corner;
    const y=Math.abs(v-b.height/2)-b.height/2+inset+corner;
    return Math.hypot(Math.max(0,x),Math.max(0,y))+Math.min(0,Math.max(x,y))-corner;
  };
  const ring=outline(q);
  const active=q.face==="door_right";
  if((active||q.face==="door")&&foam.foamRule?.meeting?.[active?"rightOpen":"leftOpen"]){
    // Both boards measure from the hinge edge. Only the active door
    // needs its local X coordinates reflected into board coordinates.
    if(!ring.length)return false;
    const outer:Pt[]=[],inner:Pt[]=[],r=foam.foamRule.radius;
    walkFoam(b.width,b.height,foam,active?"left":"right",(x,z,nx,nz)=>{
      const u=active?b.width-x:x,nu=active?-nx:nx;
      outer.push({x:u+r*nu,y:z+r*nz});
      inner.push({x:u-r*nu,y:z-r*nz});
    });
    const band=outer.concat(inner.reverse());
    return inside(ring[0],band)||inside(band[0],ring)||ring.some((p,i)=>band.some((v,j)=>
      intersects(p,ring[(i+1)%ring.length],v,band[(j+1)%band.length])));
  }
  if(inside({x:inset,y:b.height/2},ring))return true;
  return ring.some((p,i)=>{
    const r=ring[(i+1)%ring.length],n=Math.ceil(gap(p,r)/Math.max(radius,1));
    let d=dist(p.x,p.y);
    for(let j=1;j<=n;j++){
      const t=dist(p.x+(r.x-p.x)*j/n,p.y+(r.y-p.y)*j/n);
      if(Math.abs(d)<=radius||d*t<=0)return true;
      d=t;
    }
    return false;
  });
}
export function checkPatterns(sheet:Sheet,rows:Operation[],faces:Record<string,Board>){
  const issues:Note[]=[],ids=new Set<string>();
  const core=sheet.structurePlan,f=sheet.fixingPlan,foam=sheet.linkage?.settings;
  const a=core?.fastening,e=core?.entry,p=core?.panels;
  for(const q of rows){
    if(q.kind!=="开孔"&&q.kind!=="种焊")continue;
    const add=(reason:string)=>issues.push({level:"干涉",face:q.face,point:q.id,text:q.owner+" "+q.id+" · "+reason});
    if(q.kind==="开孔"){
      if(ids.has(q.id))add("同一孔号对应多个孔位");
      ids.add(q.id);
      if(!(q.width>0&&q.height>0)||q.shape==="profile"&&!validProfile(q))add("孔轮廓无效或超出标称尺寸");
    }
    if(foam?.foam&&q.face.startsWith("door")&&faces[q.face]&&inSeal(q,faces[q.face],foam))
      issues.push({level:"干涉",face:q.face,point:q.id,seal:true,text:q.owner+" "+q.id+" · 压住门板发泡密封带",
        basis:[sheet.spec.model,sheet.spec.hinge,faces[q.face].width,faces[q.face].height,foam.inset,foam.corner,foam.radius]});
  }
  function expect(owner:string,face:string,u:number,v:number,width:number,height=width,shape="circle",kind="开孔",id?:string){
    const near=rows.filter(r=>r.face===face&&r.kind===kind&&Math.hypot(r.u-u,r.v-v)<.002);
    if(near.length===1&&near[0].shape===shape&&(!id||id===near[0].id)&&
      Math.abs(width-near[0].width)<.002&&Math.abs(height-near[0].height)<.002)return;
    issues.push({level:"缺项",face,point:id??near[0]?.id,text:owner+" · "+kind+"缺失、重复或不同轴 ("+u+", "+v+")"});
  }
  function pattern(name:string,h:CabinetHole){
    if(h.type==="circle")expect(name,h.face,h.u,h.v,h.diameter);
    else expect(name,h.face,h.u,h.v,h.width,h.height,h.type);
  }
  for(const k of sheet.lockPlan??[])if(k.holes?.length&&!k.issue)
    for(const h of stockCuts(k.kind,k.hand==="right"&&sheet.spec.model==="AE-202"?"door_right":"door",k.u,k.y,k.id,k.rule.allowance??0))pattern(k.kind,h);
  for(const pt of f?.stations??[])if(!pt.issue&&pt.source==="new")
    expect(pt.kind==="wall"?"壁挂件":"吊环",pt.face,pt.u,pt.v,pt.diameter,pt.diameter,"circle","开孔",pt.holeId);
  for(const part of f?.outfit?.parts??[])for(const pt of part.points)if(pt.source==="new")
    expect(part.face==="top"?"防雨顶":"底座",part.face,pt.u,pt.v,pt.diameter,pt.diameter,"circle","开孔",pt.holeId);
  if(a?.check)for(const box of a.boxes)for(const pt of box.points){
    if(box.option.mode==="screw")expect(box.code,pt.face,pt.u,pt.v,box.option.bore);
    if(box.option.mode==="weld")expect(box.code,pt.face,pt.u,pt.v,6,6,"circle","种焊");
  }
  if(e?.check&&e.config.cut)for(const [i,b] of e.plates.entries()){
    expect("进线口","bottom",b.u,b.v,b.clearWidth,b.clearDepth,"rectangle");
    const t=e.config.plates[i];
    for(const pt of b.points)if(t.stud)expect("进线板","bottom",pt.u,pt.v,6,6,"circle","种焊");
    else expect("进线板","bottom",pt.u,pt.v,t.bore);
  }
  if(p&&!p.issues.length){
    for(const g of p.groups)for(const id of g.ids)if(!rows.some(r=>r.face===g.face&&r.id===id&&r.kind==="开孔"))
      issues.push({level:"缺项",face:g.face,point:id,text:g.name+" · 孔组缺少 "+id});
    for(const v of p.config.vents)if(v.cut){
      const b=faces[v.face];
      for(const h of ventHoles(v,b.width*v.x/100,b.height*v.z/100,""))pattern("通风件",h);
    }
  }
  return issues;
}
