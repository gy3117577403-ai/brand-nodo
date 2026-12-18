import * as T from "three";
import type {MeshData,Size,Rule} from "./fitting-layout";
import type {Datum} from "./datum-layout";

export type Geometry={vertices:number[][];triangles:number[][];bounds:[Size,Size];size:Size};
export const mm=(v:number)=>Math.round(v*100000)/100000;
export const pos=(v:T.Vector3)=>v.toArray().map(mm) as Size;
export const mid=(g:Geometry)=>g.bounds[0].map((n,i)=>mm(n+g.size[i]/2)) as Size;
export const centerRule=():Rule=>({enabled:true,face:"right",side:"outside",across:"center",vertical:"center",x:0,y:0,turn:0});

export function geometry(parts:MeshData["parts"]):Geometry{
  const vertices:number[][]=[],triangles:number[][]=[],box=new T.Box3();
  for(const p of parts){
    if(!p.vertices||!p.triangles)continue;
    const start=vertices.length;
    for(const v of p.vertices){vertices.push(v);box.expandByPoint(new T.Vector3(...v));}
    for(const f of p.triangles)triangles.push(f.map(i=>i+start));
  }
  if(!triangles.length||box.isEmpty())throw Error("原模型没有可读的三维面，请选择文件。");
  return {vertices,triangles,bounds:[pos(box.min),pos(box.max)],size:pos(box.getSize(new T.Vector3()))};
}
export function solid(kind:string,[x,y,z]:Size) {
  const raw=kind==="block"?new T.BoxGeometry(x,y,z):new T.CylinderGeometry(x/2,x/2,z,64).rotateX(Math.PI/2);
  const vertices=[],triangles=[];
  for(let i=0;i<raw.attributes.position.count;i++)vertices.push(pos(new T.Vector3().fromBufferAttribute(raw.attributes.position,i)));
  for(let i=0;i<raw.index!.count;i+=3)triangles.push([0,1,2].map(k=>raw.index!.getX(i+k)));
  raw.dispose();
  return geometry([{vertices,triangles}]);
}
export function contact(g:Geometry,axis=2,sign=1){
  const pin=mid(g),normal:Size=[0,0,0];
  pin[axis]=g.bounds[sign>0?0:1][axis];
  normal[axis]=sign;
  return {pin,normal};
}
export function ends(g:Geometry){
  const i=g.size.indexOf(Math.max(...g.size)),pin=mid(g),end=mid(g);
  pin[i]=g.bounds[0][i];end[i]=g.bounds[1][i];
  return {pin,end,normal:contact(g,i===2?1:2).normal};
}
export function adopt(d:Datum,bounds:[Size,Size],g:Geometry):Datum{
  const map=(point:Size)=>point.map((n,i)=>mm(g.bounds[0][i]+g.size[i]*(n-bounds[0][i])/(bounds[1][i]-bounds[0][i]))) as Size;
  return {...d,pin:map(d.pin),end:d.end&&map(d.end)};
}
export function readModelFile(file:File){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(",")[1]);
    reader.onerror=()=>reject(Error("文件读取失败，请重选。"));
    reader.readAsDataURL(file);
  });
}
