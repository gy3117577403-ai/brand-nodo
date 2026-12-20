import {Box3,Vector2,Vector3} from "three";
import type {Surface} from "./explosion-scene";

// Operate on the indexed triangles, in the closed installation frame. Do not
// reuse the drilling path, the mount origin or a display bounding box as a hole.
export type Ring={at:Vector3;radius:number};
type Circle={center:Vector2;r:number};
export type Aperture={center:Vector3;back:number;outline:Vector3[];radius?:number;rect:boolean;w:number;h:number};
export function vertices(s:Surface,local=false){
  const g=s.geometry,pos=g.getAttribute("position"),ids=g.index?new Set(g.index.array):null;
  const points:Vector3[]=[];
  for(let i=0;i<pos.count;i++)if(!ids||ids.has(i)){
    const p=new Vector3().fromBufferAttribute(pos,i);
    points.push(local?p:p.applyMatrix4(s.matrix));
  }
  return points;
}
export const boundsOf=(s:Surface)=>new Box3().setFromPoints(vertices(s));
export function unique<T>(list:T[]){return list.length===1?list[0]:undefined;}

// A few float32 ULPs for recovering topology lost to triangulation / rounding.
// Never use this precision as an engineering allowance or a sign-off criterion.
const resolution=(scale:number)=>Math.max(1,scale)*2**-21;
function fit(points:Vector2[]):Circle|undefined{
  if(points.length<3)return;
  const m=new Vector2();
  for(const p of points)m.add(p);
  m.divideScalar(points.length);
  let xx=0,yy=0,xy=0,sx=0,sy=0;
  for(const p of points){
    const x=p.x-m.x,y=p.y-m.y,d=(x*x+y*y)/2;
    xx+=x*x;yy+=y*y;xy+=x*y;sx+=d*x;sy+=d*y;
  }
  const det=xx*yy-xy*xy;
  if(!(det>Number.EPSILON*xx*yy))return;
  const center=m.add(new Vector2((sx*yy-sy*xy)/det,(sy*xx-sx*xy)/det));
  const r=points.reduce((sum,p)=>sum+p.distanceTo(center),0)/points.length;
  if(Number.isFinite(r)&&r>0)return {center,r};
}
const nearCircle=(p:Vector2,c:Circle,eps:number)=>Math.abs(p.distanceTo(c.center)-c.r)<=eps;

// Two face boundary loops AND the intervening wall triangles are required.
// Only flat generated sheets are accepted. A blind or damaged rim is unknown.
export function throughOpenings(s:Surface):Aperture[]|undefined{
  if(s.geometry.userData.omitted)return;
  const g=s.geometry,a=g.getAttribute("position"),idx=g.index;
  const v=Array.from({length:a.count},(_,i)=>new Vector3().fromBufferAttribute(a,i).applyMatrix4(s.matrix));
  const bounds=new Box3().setFromPoints(v);
  // Merge double-roundoff duplicates created by projecting opposite rims of
  // a rotated extrusion, including z=0 vs z=cos(pi/2)*depth at the lower sill.
  const rounding=Number.EPSILON*bounds.getSize(new Vector3()).length();
  for(const axis of ["x","z"] as const){
    const values=new Map<number,number>();
    let prev=-Infinity;
    for(const x of [...new Set(v.map(p=>p[axis]))].sort((a,b)=>a-b)){
      if(x-prev>rounding)prev=x;
      values.set(x,prev);
    }
    for(const p of v)p[axis]=values.get(p[axis])!;
  }
  const {min,max}=bounds.setFromPoints(v),eps=resolution(Math.max(max.y-min.y,1));
  if(!(max.y-min.y>eps)||v.some(p=>Math.min(p.y-min.y,max.y-p.y)>eps))return;
  const coords=new Map<string,number>(),points:Vector3[]=[];
  const ids=v.map(p=>{
    const key=p.x+","+p.z;
    if(!coords.has(key)){coords.set(key,points.length);points.push(new Vector3(p.x,min.y,p.z));}
    return coords.get(key)!;
  });
  const edges=new Map<string,{i:number;j:number;count:number[]}>();
  const vertex=(i:number)=>idx?idx.getX(i):i;
  const front=(i:number)=>v[i].y-min.y<=eps;
  for(let t=0;t<(idx?.count??v.length);t+=3){
    const tri=[vertex(t),vertex(t+1),vertex(t+2)];
    const wall=tri.some(i=>front(i)!==front(tri[0]));
    if(wall&&new Set(tri.map(i=>ids[i])).size!==2)return;
    for(let k=0;k<3;k++){
      const a=tri[k],b=tri[(k+1)%3];
      if(front(a)!==front(b)||ids[a]===ids[b])continue;
      const i=Math.min(ids[a],ids[b]),j=Math.max(ids[a],ids[b]),key=i+"/"+j;
      const e=edges.get(key)??{i,j,count:[0,0,0,0]};
      e.count[(wall?2:0)+(front(a)?0:1)]++;edges.set(key,e);
    }
  }
  const boundary=new Map<number,number[]>();
  function join(i:number,j:number){const n=boundary.get(i)??[];n.push(j);boundary.set(i,n);}
  for(const {i,j,count} of edges.values()){
    if(!count[2]&&!count[3]&&count[0]!==1&&count[1]!==1)continue;
    if(count.some(n=>n!==1))return;
    join(i,j);join(j,i);
  }
  const loops:Vector3[][]=[];
  while(boundary.size){
    const start=boundary.keys().next().value!;
    let i=start,last=-1;
    const ring:Vector3[]=[];
    do{
      const n=boundary.get(i);
      if(n?.length!==2)return;
      ring.push(points[i]);boundary.delete(i);
      const next=n[0]===last?n[1]:n[0];last=i;i=next;
    }while(i!==start);
    if(ring.length<3)return;
    loops.push(ring);
  }
  const outer=unique(loops.filter(l=>{
    const b=new Box3().setFromPoints(l);
    return b.min.x===min.x&&b.max.x===max.x&&b.min.z===min.z&&b.max.z===max.z;
  }));
  if(!outer)return;
  return loops.filter(l=>l!==outer).map(outline=>{
    const b=new Box3().setFromPoints(outline),center=b.getCenter(new Vector3()),size=b.getSize(new Vector3());
    const pts=outline.map(p=>new Vector2(p.x,p.z)),circle=pts.length>=12?fit(pts):undefined;
    const round=circle&&pts.every(p=>nearCircle(p,circle,resolution(Math.max(Math.abs(p.x),Math.abs(p.y),circle.r))));
    if(circle&&round)center.set(circle.center.x,min.y,circle.center.y);
    const rect=outline.length===4&&outline.every((p,i)=>{
      const next=outline[(i+1)%4];return p.x===next.x||p.z===next.z;
    });
    return {center,back:max.y,outline,rect,radius:round?circle?.r:undefined,w:size.x,h:size.z};
  });
}

// STEP tessellations can contain a cap centre, bevels, and two concentric
// incomplete arcs. Fit the sections in part coordinates before applying pose.
function sections(s:Surface,axis:"y"|"z"){
  const groups=new Map<number,Map<string,Vector2>>();
  let scale=1;
  for(const p of vertices(s,true)){
    const q=new Vector2(p.x,axis==="y"?p.z:p.y);
    scale=Math.max(scale,Math.abs(q.x),Math.abs(q.y));
    const layer=groups.get(p[axis])??new Map<string,Vector2>();
    layer.set(q.x+","+q.y,q);groups.set(p[axis],layer);
  }
  return {eps:resolution(scale),layers:[...groups].map(([z,v])=>({z,pts:[...v.values()]})).sort((a,b)=>a.z-b.z)};
}
function ring(s:Surface,c:Circle,z:number,axis:"y"|"z"):Ring{
  const {x,y}=c.center;
  return {at:(axis==="y"?new Vector3(x,z,y):new Vector3(x,y,z)).applyMatrix4(s.matrix),radius:c.r};
}
function supported(c:Circle,pts:Vector2[],eps:number){
  const good=pts.filter(p=>nearCircle(p,c,eps));
  if(good.length<10)return;
  const angles=good.map(p=>Math.atan2(p.y-c.center.y,p.x-c.center.x)).sort((a,b)=>a-b);
  // Require at least a half revolution of distributed observations.
  if(angles.some((a,i)=>(angles[i+1]??angles[0]+2*Math.PI)-a>Math.PI+eps/c.r))return;
  return fit(good);
}
export function screwAxis(s:Surface){
  const {layers,eps}=sections(s,"z"),[a,b]=layers;
  if(!b||a.pts.length<12)return;
  const approx=fit(a.pts);
  if(!approx)return;
  const outside=a.pts.filter(p=>p.distanceTo(approx.center)>approx.r/2);
  const circle=fit(outside);
  if(!circle||!supported(circle,outside,eps)||outside.some(p=>!nearCircle(p,circle,eps)))return;
  const end=supported(circle,b.pts,eps);
  if(!end)return;
  return [ring(s,circle,a.z,"z"),ring(s,end,b.z,"z")];
}

// Resolve the inner and outer radii from the geometry itself. Start a fit
// with separated points, then include all supporting vertices and refit.
function annulus(pts:Vector2[],eps:number){
  if(pts.length<20||pts.length>256)return;
  const circles:Circle[]=[];
  // STEP and extruded strips often interleave both rims. Vary the stride,
  // but use the full point cloud to support every candidate.
  for(let stride=1;stride<=Math.min(20,pts.length/3);stride++){
    for(let i=0;i+2*stride<pts.length;i++){
      const a=pts[i],b=pts[i+stride],d=pts[i+2*stride];
      if(circles.some(c=>nearCircle(a,c,eps)&&nearCircle(b,c,eps)&&nearCircle(d,c,eps)))continue;
      const first=fit([a,b,d]);
      if(!first||a.distanceTo(d)<first.r/2)continue;
      const seed=supported(first,pts,eps*4);
      const c=seed&&supported(seed,pts,eps);
      if(!c||circles.some(v=>v.center.distanceTo(c.center)<=eps&&Math.abs(v.r-c.r)<=eps))continue;
      circles.push(c);
    }
  }
  return unique(circles.filter(c=>circles.some(o=>o.r>c.r+eps&&o.center.distanceTo(c.center)<=eps)));
}
export function bearing(s:Surface,axis:"y"|"z"){
  const {layers,eps}=sections(s,axis);
  const rings:Ring[]=[];
  for(const {z,pts} of layers){
    const c=annulus(pts,eps);
    if(c)rings.push(ring(s,c,z,axis));
  }
  return rings.sort((a,b)=>a.at.z-b.at.z);
}

export type BoreTrace={
  face:Vector3[];peak:Vector3;wall:Vector3;profile:Vector2[];depth:number;
  gap:number;outside:boolean;
};
// Cut every triangle at each face. For a convex straight bore, maximum
// distance to the axis on a clipped triangle occurs at one of its vertices.
// This includes the flare under the head, which shaft diameter alone misses.
export function boreTrace(s:Surface,h:Aperture):BoreTrace|undefined{
  if(!h.radius)return;
  const g=s.geometry,attr=g.getAttribute("position"),idx=g.index,p=h.center;
  const pts=Array.from({length:attr.count},(_,i)=>new Vector3().fromBufferAttribute(attr,i).applyMatrix4(s.matrix));
  const at=(i:number)=>pts[idx?idx.getX(i):i],inside:Vector3[]=[];
  function slice(distance:(v:Vector3)=>number,collect=false){
    const result:Vector3[]=[];
    for(let i=0;i<(idx?.count??pts.length);i+=3){
      const triangle=[at(i),at(i+1),at(i+2)],cut:Vector3[]=[];
      for(let j=0;j<3;j++){
        const a=triangle[j],b=triangle[(j+1)%3],da=distance(a),db=distance(b);
        if(collect&&a.y>=p.y&&a.y<=h.back)inside.push(a);
        if(da===0)cut.push(a);
        else if(da*db<0)cut.push(a.clone().lerp(b,da/(da-db)));
      }
      if(cut.length===2)result.push(...cut);
    }
    return result;
  }
  const face=slice(v=>v.y-p.y,true),rear=slice(v=>v.y-h.back);
  inside.push(...face,...rear);
  if(!inside.length)return;
  const radial=(a:Vector3)=>Math.hypot(a.x-p.x,a.z-p.z);
  const peak=inside.reduce((a,b)=>radial(a)>radial(b)?a:b);
  const distance=radial(peak);
  if(!distance)return;
  const dx=(peak.x-p.x)/distance,dz=(peak.z-p.z)/distance;
  const wall=new Vector3(p.x+dx*h.radius,peak.y,p.z+dz*h.radius);
  // Local section through the axis and actual extreme point. Coordinates
  // are signed distances from the fitted cylinder, in mm on both axes.
  const profile=slice(v=>(v.x-p.x)*dz-(v.z-p.z)*dx)
    .map(v=>new Vector2(v.y-p.y,(v.x-wall.x)*dx+(v.z-wall.z)*dz));
  const outer=h.outline.reduce((r,q)=>Math.max(r,radial(q)),h.radius);
  // Ignore polygon chord loss. Only flag a definite protrusion beyond the
  // outermost rim, distinguishable at mesh precision. No process tolerance.
  const outside=distance-outer>resolution(Math.max(Math.abs(p.x),Math.abs(p.z),distance));
  return {face,peak,wall,profile,gap:h.radius-distance,outside,depth:h.back-p.y};
}
