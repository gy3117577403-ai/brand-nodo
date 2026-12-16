// Compare dimensional selection advice with the archived single-component tests.
import {read,choice,smart,resources,build} from "./scene.mjs";
import {writeFileSync} from "node:fs";
import assert from "node:assert/strict";

const [prior,root]=process.argv.slice(2);
const assets=resources(root);
const rows=[];
for(const kind of ["accessory","auxiliary","extra"]){
  for(const key of read(prior+"/"+kind+".json")){
    const row=read(prior+"/cases/"+key+".json");
    const q=read(prior+"/results/"+key+".json");
    if(!q.flags.length)continue;
    const {spec,code,base,name}=row;
    const limit=!q.flags.some(v=>v.includes("直杆段不足"));
    if(kind==="extra"){
      const scene=build(row,assets);
      try{
        const proposal=smart.avoidLight(scene.plan.spec,row.plan.structurePlan.config.controls,row.plan,[],scene.plan.mounts);
        assert.ok(proposal,key+" 灯具建议缺失");
        rows.push([key,base,name,"试调",q.flags[0],proposal.label]);
      }finally{scene.dispose();}
    }else{
      // Suppress the test row itself as if still in the picker.
      const issue=choice({...row.plan,spec},code,row.item);
      assert.equal(issue?.state,limit?"blocked":"adjust",key+" "+code);
      rows.push([key,base,name,limit?"尺寸受限":"需调位",issue.reason,issue.alternative??""]);
    }
  }
}
writeFileSync(root+"/screen.json",JSON.stringify(rows));
console.log("Checked",rows.length,rows.reduce((totals,r)=>({...totals,[r[3]]:(totals[r[3]]??0)+1}),{}));
