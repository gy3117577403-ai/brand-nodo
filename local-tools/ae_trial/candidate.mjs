// Unconfirmed legacy hinge. Use precisely the comparison tool's fixed reference pose.
// Measure bounding-box intersections with installed components, never turn this into a BOM selection.
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import * as T from "three";
import {read,hash,resources,build,reference,cycle} from "./scene.mjs";

const out=process.argv[2],assets=resources(out);
const raw=readFileSync(join(out,"candidate.json"));
const part=Object.values(read(join(out,"support.json"))).find(a=>a.code==="CL253-1");
if(hash(raw)!==part.sha256)throw Error("候选模型指纹错误");
const mesh=JSON.parse(raw),checks=[];
for(const base of ["L","R","D"].flatMap(t=>[1,2,3,4,5].map(n=>t+n))){
  const id=read(join(out,"campaign.json")).find(k=>k.startsWith("C"+base+"-")&&read(join(out,"cases",k+".json")).name==="常规整柜");
  const row=read(join(out,"cases",id+".json"));
  row.motion=true;
  const scene=build(row,assets);
  try{
    if(scene.faults.length||scene.review.notes.some(n=>n.level!=="待核"))throw Error("需先验证对照柜 "+id);
    const pose=reference.samplePose(0,false,mesh,scene.plan.spec,row.plan,[0,0,0],0,true);
    const obj=reference.trialObject(mesh);
    obj.position.fromArray(pose.at);
    obj.rotation.set(...pose.rotation);
    scene.base.add(obj);
    scene.close();
    const bounds=new T.Box3().setFromObject(obj),center=bounds.getCenter(new T.Vector3());
    if(bounds.isEmpty()||center.distanceTo(new T.Vector3(...pose.at))>.01)throw Error("候选定位异常");
    const path=cycle(scene,row),hits=new Map(),q={left:0,right:0,release:1};
    if(!path.restored)throw Error("参照工况没有复位");
    const other=new T.Box3();
    for(let i=0;i<=Math.ceil(Math.max(scene.review.end.left,scene.review.end.right)*2);i++){
      for(const hand of ["left","right"])q[hand]=Math.min(i/2,scene.review.end[hand]);
      scene.pose(q);
      for(const {m,obj} of scene.pieces){
        if(!hits.has(m.id)&&bounds.intersectsBox(other.setFromObject(obj)))hits.set(m.id,[m.material.code,i/2]);
      }
    }
    scene.close();
    checks.push({id,base,at:pose.at,hits:[...hits.values()],poses:path.poses});
  }finally{scene.dispose();}
}
writeFileSync(join(out,"candidate-checks.json"),JSON.stringify(checks));
console.log("候选铰链叠装",checks.length,"包络接近",checks.filter(r=>r.hits.length).length);
