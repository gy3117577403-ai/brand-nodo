import * as T from "three";
import {opening} from "./fitting-panel";
import {sameOpening} from "./engineering-hole-placement";
import type {MeshData,Spec} from "./fitting-layout";
import type {CabinetHole} from "./engineering-api";

type Part=MeshData["parts"][number];
type Plane={axis:number;outside:number;inside:number;at:(x:number,y:number)=>number[]};

export function cabinetPlane(s:Spec,face:string,t:number):Plane{
  const {width:w,height:h,depth:d}=s;
  const mirror=s.model==="AE-101"&&s.hinge==="right",wrap=s.structure?.wrap??s.frameGauge??1.5;
  if(face==="back")return {axis:1,outside:d,inside:d-t,at:(u,v)=>[mirror?w-u:u,d,v]};
  if(face==="left"||face==="right"){
    const left=(face==="left")!==mirror;
    return {axis:0,outside:left?0:w,inside:left?t:w-t,at:(u,v)=>[left?0:w,d-u,v]};
  }
  const top=face==="top";
  return {axis:2,outside:top?h:0,inside:top?h-t:t,at:(u,v)=>[mirror?w-wrap-u:wrap+u,d-wrap-.1-v,top?h:0]};
}

// Re-triangulate the two flat skins, preserving folds, returns, pressed features
// and every inner loop except retired, through-cut assembly holes.
function pierce(part:Part,plane:Plane,holes:CabinetHole[],retired:CabinetHole[]){
  const vertices=part.vertices!.slice();
  let triangles=part.triangles!.slice();
  const {axis,inside,outside,at}=plane;
  const flat=(v:number[])=>new T.Vector2(v[(axis+1)%3],v[(axis+2)%3]);
  const points=holes.map(h=>opening(h).getPoints(24).map(v=>flat(at(v.x,v.y))));
  for(const ring of points)if(ring[0].distanceTo(ring[ring.length-1])<1e-6)ring.pop();
  const fill=retired.map(h=>flat(at(h.u,h.v)));
  // CAD tessellates the wall and skins with separate indices at the same seam.
  const seam=(i:number)=>vertices[i].map(v=>Math.round(v*1e4)).join("/");
  const walls=new Map<string,T.Vector2>();
  const sides:number[][][]=[];
  for(const z of [outside,inside]){
    const edges=new Map<string,[number,number]>();
    triangles=triangles.filter(tri=>{
      if(!tri.every(i=>Math.abs(vertices[i][axis]-z)<.001))return true;
      tri.forEach((a,i)=>{
        const b=tri[(i+1)%3],key=a<b?a+"/"+b:b+"/"+a;
        if(!edges.delete(key))edges.set(key,[a,b]);
      });
      return false;
    });
    const next=new Map(edges.values());
    if(!next.size||next.size!==edges.size)return;
    const loops:number[][]=[];
    while(next.size){
      const first=next.keys().next().value!;
      const list:number[]=[];
      let cur=first;
      do{
        list.push(cur);
        const to=next.get(cur);
        if(to===undefined)return;
        next.delete(cur);cur=to;
      }while(cur!==first);
      loops.push(list);
    }
    const poly=(loop:number[])=>loop.map(i=>flat(vertices[i]));
    const area=(loop:number[])=>Math.abs(T.ShapeUtils.area(poly(loop)));
    loops.sort((a,b)=>area(b)-area(a));
    const outer=loops[0],shell=poly(outer);
    // Some folds contribute disconnected coplanar tabs. Leave them as separate islands.
    const contains=(p:T.Vector2,ring:T.Vector2[])=>{
      let odd=false;
      for(let i=0,j=ring.length-1;i<ring.length;j=i++){
        const a=ring[i],b=ring[j];
        if((a.y>p.y)!==(b.y>p.y)&&p.x<a.x+(p.y-a.y)*(b.x-a.x)/(b.y-a.y))odd=!odd;
      }
      return odd;
    };
    const append=(border:number[],voids:number[][])=>{
      const refs=[border,...voids].flat(),contour=poly(border);
      const ccw=T.ShapeUtils.area(contour)>0;
      for(const [a,b,c] of T.ShapeUtils.triangulateShape(contour,voids.map(poly)))
        triangles.push(ccw?[refs[a],refs[b],refs[c]]:[refs[a],refs[c],refs[b]]);
    };
    const original:number[][]=[];
    for(const ring of loops.slice(1)){
      if(contains(flat(vertices[ring[0]]),shell))original.push(ring);else append(ring,[]);
    }
    for(const center of fill){
      const index=original.findIndex(r=>contains(center,poly(r)));
      if(index<0)continue;
      const [ring]=original.splice(index,1);
      for(const i of ring)walls.set(seam(i),center);
    }
    if(points.some(r=>r.some(p=>!contains(p,shell)||original.some(o=>contains(p,poly(o))))))return;
    const cuts=points.map(r=>r.map(p=>{
      const v=[0,0,0];v[axis]=z;v[(axis+1)%3]=p.x;v[(axis+2)%3]=p.y;
      return vertices.push(v)-1;
    }));
    append(outer,[...original,...cuts]);
    sides.push(cuts);
  }
  if(walls.size)triangles=triangles.filter(([a,b,c])=>{
    const wall=walls.get(seam(a));
    return !wall||walls.get(seam(b))!==wall||walls.get(seam(c))!==wall;
  });
  sides[0].forEach((ring,i)=>{
    const inner=sides[1][i],reverse=(outside>inside)!==(T.ShapeUtils.area(points[i])>0);
    for(let j=0;j<ring.length;j++){
      const k=(j+1)%ring.length,a=ring[j],b=ring[k],c=inner[k],d=inner[j];
      triangles.push(...(reverse?[[a,c,b],[a,d,c]]:[[a,b,c],[a,c,d]]));
    }
  });
  return {...part,vertices,triangles};
}

export function cutBody(part:Part,s:Spec,archive?:MeshData["parameters"]){
  if(!part.vertices||!part.triangles||!part.id||!["wrap","top","bottom"].includes(part.id))return part;
  const holes=[...s.bodyCuts??[],...s.structure?.entry?.holes??[],...s.structure?.panels?.holes??[]];
  const generated=new Set(archive?.fixingHoleIds);
  const faces=part.id==="wrap"?["left","right","back"]:[part.id];
  for(const face of faces){
    const rows=holes.filter(q=>q.face===face);
    const saved=archive?.holes?.filter(h=>h.face===face)??[];
    // Automatic IDs may be reassigned after a deletion. Resolve ownership in
    // the saved revision and compare the actual openings against the live plan.
    const retired=s.bodyCuts?saved.filter(h=>generated.has(h.id)&&!rows.some(q=>sameOpening(q,h))):[];
    const added=rows.filter(h=>!saved.some(q=>sameOpening(q,h)));
    if(!added.length&&!retired.length)continue;
    const plane=cabinetPlane(s,face,part.thickness??s.frameGauge??1.5);
    // Edge and merged cuts may require the CAD kernel. They must not roll back
    // the removal of an independent fitting on this face.
    if(retired.length)part=pierce(part,plane,[],retired)??part;
    if(added.length)part=pierce(part,plane,added,[])??part;
  }
  return part;
}
