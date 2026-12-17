import {auditDoors} from "./door-audit.mjs";
import {writeFileSync,mkdirSync,existsSync} from "node:fs";
import {gzipSync} from "node:zlib";
import {join} from "node:path";
import {read,resources,hash,build,probe,survey,cycle} from "./scene.mjs";

const [out,phase,...keys]=process.argv.slice(2);
const assets=resources(out);
const folder=join(out,"results");
const library=join(out,"shapes");
mkdirSync(folder,{recursive:true});
mkdirSync(library,{recursive:true});
const cache=new WeakMap();

function bytesOf(a){
  return Buffer.from(a.buffer,a.byteOffset,a.byteLength);
}
function shape(g){
  if(cache.has(g))return cache.get(g);
  const v=g.attributes.position;
  if(!v||!(v.array instanceof Float32Array)||!v.array.every(Number.isFinite))throw Error("模型顶点无效");
  if(g.index&&g.index.array.some(i=>i>=v.count))throw Error("模型索引越界");
  const header=Buffer.alloc(8);
  header.writeUInt32LE(v.count,0);
  header.writeUInt32LE(g.index?.count||0,4);
  const raw=Buffer.concat([header,bytesOf(v.array),g.index?bytesOf(new Uint32Array(g.index.array)):Buffer.alloc(0)]);
  const key=hash(raw).slice(0,24);
  const path=join(library,key+".gz");
  if(!existsSync(path))writeFileSync(path,gzipSync(raw,{level:4}));
  cache.set(g,key);
  return key;
}

const precision=v=>Math.round(v*1000000)/1000000;
function capture(scene){
  const capture=[];
  scene.close();
  const objects=[];
  scene.base.traverseVisible(o=>{
    if(!o.isMesh||o.name==="center-line"||!o.geometry.attributes.position?.count)return;
    const target=scene.highlights.has(o);
    const color=o.material.color?.getHex()??0xb5c6d2;
    objects.push(o);
    capture.push([shape(o.geometry),target?1:0,color,o.matrixWorld.toArray().map(precision)]);
  });
  scene.pose(scene.opened);
  for(const [i,o] of objects.entries()){
    const b=o.matrixWorld.toArray().map(precision);
    if(b.some((v,k)=>v!==capture[i][3][k]))capture[i].push(b);
  }
  if(scene.opened.inner){
    scene.pose({...scene.opened,inner:0});
    for(const [i,o] of objects.entries()){
      const mid=o.matrixWorld.toArray().map(precision);
      if(mid.some((v,k)=>v!==(capture[i][4]??capture[i][3])[k]))capture[i][5]=mid;
    }
  }
  return capture;
}

function run(key){
  const row=read(join(out,"cases",key+".json"));
  if(phase==="layout"){
    row.targetIds=row.plan.rows.filter(r=>/^(FJ\.AE\.(KZG|DZJ)|FJ\.A4|JN-ATT-010)/.test(r.code)).map(r=>r.id);
  }
  const {plan:sheet,...data}=row;
  let scene;
  try{
    if(!sheet)throw Error(data.error||"未生成清单");
    scene=build(row,assets);
    const {review,plan,faults,planned,positions,counts,gross,record}=scene;
    const flags=new Set();
    for(const q of review.notes)if(q.level!=="待核")flags.add(q.text);
    const notes=review.notes.filter(q=>q.level==="待核").map(q=>q.text);
    // The matrix gallery captures projection data only. Its measurements
    // come from the independently verified pair-check and campaign records.
    if(phase!=="gallery"&&phase!=="layout"&&!data.restored)faults.push("未验证移除和恢复");
    const cuts=review.rows.filter(r=>r.kind==="开孔"||r.kind==="种焊").map(r=>[r.face,r.kind,r.owner,r.id,r.u,r.v,r.detail,r.state]);
    const audit=row.phase==="combo"?probe(scene):undefined;
    if(audit)faults.push(...audit.faults);
    const pathCheck=row.survey?cycle(scene,row):undefined;
    const physical=row.survey?survey(scene):undefined;
    if(physical)faults.push(...physical.faults);
    const motion=row.motion&&scene.rig?auditDoors(row,scene):undefined;
    if(phase==="layout"&&sheet.fixingPlan?.innerDoor?.complete){
      // Only show inner poses for a swept solution, never open through a known clash.
      const clear=row.warnings.length===0;
      scene.opened={...review.end,release:1,inner:clear?90:0};
      if(!clear&&scene.rig)scene.opened={left:0,right:0,release:0,inner:0};
    }
    const shapes=capture(scene);
    const allCount=plan.mounts.length;
    const byKind=sheet.rows.filter(r=>!r.depth).map(r=>[r.code,r.name,r.perUnit,row.targetIds?.includes(r.id)||r.id===row.item]);
    const res={...data,motion,physical,pathCheck,checked:audit?.checked,gross,planned,positions,counts,flags:[...flags],faults,notes,shapes,cuts,
      byKind,expect:record?.perUnit,allCount,angles:review.end,swing:review.swing,open:scene.opened,
      holes:sheet.lockPlan?.map(q=>[q.kind,q.hand,q.x,q.y,q.holes?.length]),levels:sheet.hingePlan?.levels,
      kit:review.kits.map(r=>[r.name,r.perUnit]),guide:sheet.structurePlan?.panels?.drive,
      marks:review.rows.filter(r=>r.kind==="定位").length};
    writeFileSync(join(folder,key+".json"),JSON.stringify(res));
    return faults.length||flags.size?"CHECK":"OK";
  }catch(error){
    console.log(key,String(error).slice(0,135));
    writeFileSync(join(folder,key+".json"),JSON.stringify({...data,error:String(error)}));
    return "ERROR";
  }finally{scene?.dispose();}
}

const ids=keys.length?keys:read(join(out,phase+".json"));
const stats={OK:0,CHECK:0,ERROR:0};
let i=0;
for(const key of ids){
  stats[run(key)]++;
  if(++i%20===0||i===ids.length)console.log(new Date().toISOString(),key,JSON.stringify(stats));
}
if(stats.ERROR)process.exitCode=1;
