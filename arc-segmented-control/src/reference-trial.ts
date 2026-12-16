import * as T from "three";
import type {MeshData,Spec,Size} from "./fitting-layout";
import type {Sheet} from "./bom-data";
import {mm} from "./ae-linkage";

export const choices=[
  ["CL253-1","CL253-1 铰链","30209000001","AE 铰链","铰链轴线与叶片孔距"],
  ["JN-ATT-026","旧壁挂件","FJ.AE.HDXBGJ","蝴蝶型","背板压型与挂耳中心"],
  ["JN-ATT-027","旧重型壁挂件","FJ.AE.HDXBGJ.40","蝴蝶型 40","挂耳外伸与孔距"],
  ["JN-ATT-033","旧门限位器","2519.000","2519.000 限位","转轴、槽长及活动范围"],
  ["FJ.JP.XCZJ.30","JP 开关支架","JN-ATT-009-LIMIT","行程开关","开关触点与支架焊点"]
] as const;
export type TrialOverlay={mesh:MeshData;at:Size;rotation:Size;span:number;close:boolean;rear:boolean;key:string};
export function dimensionsOf(mesh?:MeshData){
  if(!mesh)return;
  const box=new T.Box3(),pt=new T.Vector3();
  for(const p of mesh.parts)for(const v of p.vertices??[])box.expandByPoint(pt.fromArray(v));
  return box.getSize(pt).toArray().map(mm) as Size;
}

// Trial anchors are envelope centres only. No SKU, rule, price or engineering override is produced.
export function samplePose(i:number,alternate:boolean,mesh:MeshData,s:Spec,sheet:Sheet,offset:Size,turn:number,close:boolean):TrialOverlay{
  const {width:w,height:h,depth:d}=s;
  const size=dimensionsOf(mesh)!,right=s.model==="AE-202"||s.hinge==="right";
  const wall=i===1||i===2,at=sheet.fixingPlan?.stations.find(p=>p.kind==="wall");
  const edge=(n:number)=>right?w-n:n;
  const ctl=sheet.structurePlan?.controls?.config.leaves[0];
  const anchor:Size=wall?[at?.x??w-20,d+size[2]/2,at?.z??h-20]:
    i===0?[edge(17.5),-size[2]/2,sheet.hingePlan?.levels.at(-1)??h-57.5]:
    i===3?[edge(106),43,h-(ctl?.down??86)]:[edge(ctl?.sense??156),54,h-1.5-size[2]/2];
  const rotation:Size=wall||i===0?[Math.PI/2,turn*Math.PI/2,0]:[0,0,turn*Math.PI/2];
  return {mesh,at:anchor.map((v,k)=>v+offset[k]) as Size,rotation,span:Math.max(68,...size.map(v=>v*.8)),rear:wall,
    key:choices[i][alternate?2:0],close};
}

export function trialObject(mesh:MeshData){
  const parent=new T.Group(),model=new T.Group();
  parent.add(model);
  for(const p of mesh.parts){
    if(!p.vertices?.length||!p.triangles?.length)continue;
    const g=new T.BufferGeometry();
    g.setAttribute("position",new T.Float32BufferAttribute(p.vertices.flat(),3));
    g.setIndex(p.triangles.flat());g.computeVertexNormals();
    const node=new T.Mesh(g,new T.MeshStandardMaterial({color:0xda8935,roughness:.48,metalness:.22,side:T.DoubleSide}));
    model.add(node);
  }
  model.position.sub(new T.Box3().setFromObject(model).getCenter(new T.Vector3()));
  return parent;
}
