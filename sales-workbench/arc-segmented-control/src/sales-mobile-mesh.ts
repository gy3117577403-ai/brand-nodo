import * as T from "three";
import {closed,goalPose} from "./lock-motion";
import type {SalesModel,Layer,Component} from "./sales-scene";

// The only exportable objects are a few classes of coloured triangles. Never
// serialize a Three object, a complete assembly, userData, textures, or a BOM.
const layers:Layer[]=["body","left","right","mount","inner","roof","base"];
type Chunk=[number,number,number[],number[]];
export type MobileMesh={v:1;size:number[];door:number;partial:boolean;motion:number[][];parts:Chunk[]};
const baked=new WeakMap<SalesModel,MobileMesh>();
const vertex=new T.Vector3();
const snap=(v:number)=>Math.round(v);
const valid=(v:number)=>Number.isFinite(v)&&Math.abs(v)<30000;
function point(m:T.Matrix4){
  return new T.Vector3().setFromMatrixPosition(m);
}
function pigment(m:T.Material,part:Component) {
  if(!(m instanceof T.MeshStandardMaterial || m instanceof T.MeshBasicMaterial || m instanceof T.MeshPhongMaterial))
    return part.major?0:1;
  const {r,g,b}=m.color;
  if(Math.max(r,g,b)<.21)return 2;
  if(r>1.25*g && g>1.3*b)return 3;
  return part.major?0:1;
}
export function mobileMesh(model:SalesModel):MobileMesh {
  const hit=baked.get(model);
  if(hit)return hit;
  const {spec,base,roots}=model;
  const size=[spec.width,spec.height,spec.depth],goal=goalPose(spec,true,false);
  const door=spec.model==="AE-202"?2:spec.hinge==="left"?0:1;
  const buckets=new Map<number,{chunk:Chunk;ids:Map<number,number>}>();
  const movers=new Map<number,{node:T.Object3D;start:T.Vector3}>();
  const motion=layers.map(()=>[0,0,0,0,0,0]);
  let vertexCount=0,triangleCount=0;
  // Sample the installed geometry while the renderer is idle. Bake world
  // coordinates in millimetres and merge by display group and finish only.
  model.sample(closed,0,()=>{
    for(const [node,part] of roots) {
      const id=layers.indexOf(part.layer);
      if(id>0 && (!movers.has(id)||part.major))movers.set(id,{node,start:point(node.matrixWorld)});
    }
    function visit(node:T.Object3D,parent:Component){
      if(!node.visible)return;
      const part=roots.get(node)??parent;
      const group=layers.indexOf(part.layer);
      if(node instanceof T.Mesh && group>=0) {
        const g:T.BufferGeometry=node.geometry,attr=g.getAttribute("position");
        if(!attr || !attr.count)return;
        if(!g.boundingBox)g.computeBoundingBox();
        const span=g.boundingBox!.getSize(vertex);
        // Exclude small fasteners, thread profiles and construction lines.
        if(!part.major && Math.max(span.x,span.y,span.z)<22)return;
        const material=Array.isArray(node.material)?node.material[0]:node.material;
        const swatch=pigment(material,part),key=4*group+swatch;
        const bucket=buckets.get(key)??{chunk:[group,swatch,[],[]] as Chunk,ids:new Map<number,number>()};
        buckets.set(key,bucket);
        const {ids,chunk:[,,coords,faces]}=bucket;
        const remap=new Int32Array(attr.count);
        const grid=part.major?1:2;
        const id=(i:number)=>{
          if(remap[i])return remap[i]-1;
          vertex.fromBufferAttribute(attr,i).applyMatrix4(node.matrixWorld);
          const x=snap(vertex.x/grid)*grid,y=snap(vertex.y/grid)*grid,z=snap(vertex.z/grid)*grid;
          if(!valid(x)||!valid(y)||!valid(z))throw Error("当前模型的展示范围异常。");
          const hash=((x+30000)*60000+y+30000)*60000+z+30000;
          let j=ids.get(hash);
          if(j===undefined){
            if(++vertexCount>180000)throw Error("当前装配过于复杂，请先使用演示视频。");
            j=coords.length/3;ids.set(hash,j);coords.push(x,y,z);
          }
          remap[i]=j+1;return j;
        };
        const index=g.index, count=index?.count??attr.count;
        const first=g.drawRange.start, end=Math.min(first+g.drawRange.count,count);
        for(let i=first;i+2<end;i+=3){
          const a=id(index?index.getX(i):i),b=id(index?index.getX(i+1):i+1),c=id(index?index.getX(i+2):i+2);
          if(a===b||a===c||b===c)continue;
          if(++triangleCount>300000)throw Error("当前装配过于复杂，请先使用演示视频。");
          faces.push(a,b,c);
        }
      }
      for(const child of node.children)visit(child,part);
    }
    visit(base,roots.get(base)!);
  });
  model.sample(closed,1,()=>{
    for(const [i,{node,start}] of movers){
      const d=point(node.matrixWorld).sub(start);
      motion[i]=[snap(start.x),snap(start.y),i===1?-snap(goal.left):i===2?snap(goal.right):0,snap(d.x),snap(d.y),snap(d.z)];
    }
  });
  const parts=Array.from(buckets.values(),b=>b.chunk).filter(c=>c[3].length>0);
  if(!parts.some(c=>c[0]===0)||!parts.some(c=>c[0]===1||c[0]===2))throw Error("未取得完整的柜体和门板，暂不能分享。");
  const data:MobileMesh={v:1,size,door,partial:!!model.missing.length,motion,parts};
  baked.set(model,data);
  return data;
}
