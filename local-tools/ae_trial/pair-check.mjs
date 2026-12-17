// Run isolated instances of the production scene, independent of the UI renderer.
// Use JSONL to checkpoint long runs. Do not serialize the private catalog into a report.
import {read,resources,build,cycle,survey,smart,hash} from "./scene.mjs";
import {auditDoors} from "./door-audit.mjs";
import {openSync,writeSync,closeSync,writeFileSync} from "node:fs";
import {join} from "node:path";

const [root,phase,index="0",parts="1",...requested]=process.argv.slice(2);
const assets=resources(root);
const ids=requested.length?requested:read(join(root,phase+".json"));
const log=openSync(join(root,phase+"-"+index+".jsonl"),"w");
const suggestions={},start=Date.now();
const round=n=>Math.round(n*100)/100;
const mm=x=>x.map(round);
function scan(row,out){
  if(!row.plan)return;
  const sheet=row.plan;
  row.motion=true;
  const scene=build(row,assets);
  try{
    const {review,positions,faults,counts,plan,pieces}=scene;
    const cuts=review.rows.filter(r=>r.kind==="开孔");
    const notes=review.notes.filter(n=>n.level!=="待核");
    const technical=review.notes.filter(n=>n.level==="待核").map(n=>n.text);
    const missing=(row.targetIds||[]).filter(id=>!pieces.some(p=>p.m.material.id===id));
    const warnings=[...new Set([...row.warnings,...notes.map(n=>n.text)])];
    const contacts=notes.filter(q=>q.contact).map(q=>({text:q.text,pose:q.contact.pose,
      inner:q.contact.inner,spot:q.contact.spot?.map(round),peak:q.contact.peak}));
    const signature=hash(JSON.stringify(positions)).slice(0,16);
    const qty=sheet.rows.filter(r=>!r.depth).map(r=>[r.id,r.perUnit]);
    Object.assign(out,{grade:row.spec.material,qty,missing,warnings,technical,contacts,signature,
      mounted:plan.mounts.length,triangles:scene.gross,counts,levels:sheet.hingePlan?.levels,end:review.end,
      swing:review.swing,positions,holes:cuts.map(q=>[q.face,q.owner,q.id,...mm([q.u,q.v])]),
      faults:faults.filter(x=>x!=="没有生成目标几何体"||!warnings.length)});
    if(!warnings.length&&missing.length)out.faults.push("缺少指定装配实体");
    if(!warnings.length){
      out.path=cycle(scene,row);
      delete out.path.trace;
      if(scene.rig&&sheet.structurePlan.controls){
        out.control=auditDoors(row,scene);
        out.faults=[...new Set([...out.faults,...faults])];
      }else if(sheet.fixingPlan?.innerDoor?.complete){
        const panel=pieces.find(p=>p.m.inner?.kind==="leaf")?.obj;
        if(!panel)throw Error("未生成内门板");
        scene.pose({...review.end,release:1,inner:0});
        const closed=panel.matrixWorld.clone();
        let n=0;
        for(let i=0;i<=360;i++){
          const angle=Math.min(i,360-i)*.5;
          scene.pose({...review.end,release:1,inner:angle});
          if(Math.abs(Math.abs(panel.rotation.z)*180/Math.PI-angle)>.0001)throw Error("内门角度不符");
          n++;
        }
        if(!closed.equals(panel.matrixWorld))throw Error("内门未复位");
        out.inner=n;
        scene.close();
      }
      out.survey=survey(scene);
      out.faults.push(...out.survey.faults);
    }else if(!row.moved){
      const move=smart.suggest(sheet,assets.records,plan,[],row.note);
      if(move)suggestions[row.id]=[move];
    }
  }finally{scene.dispose();}
}

let n=0,bad=0;
for(const [i,k] of ids.entries()){
  if(i%Number(parts)!==Number(index))continue;
  const result={id:k};
  try{
    const row=read(join(root,"cases",k+".json"));
    for(const f of ["base","name","targetIds","excluded","rejected","moved","note","category","saved"])result[f]=row[f];
    scan(row,result);
  }catch(error){
    result.error=error.stack;
    bad++;
    if(bad<4)console.error(k,error);
  }
  writeSync(log,JSON.stringify(result)+"\n");
  if(++n%100===0)console.log(k,n,bad,round((Date.now()-start)/1000));
}
closeSync(log);
writeFileSync(join(root,phase+"-"+index+"-moves.json"),JSON.stringify(suggestions));
console.log("done",n,bad,Object.keys(suggestions).length,round((Date.now()-start)/1000));
if(bad)process.exitCode=1;
