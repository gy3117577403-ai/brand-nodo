import {read,resources,planAssembly,advice} from "./scene.mjs";
import {writeFileSync} from "node:fs";
import assert from "node:assert/strict";
const root=process.argv[2],{records}=resources(root),out={};
for (const id of read(root+"/layout-input.json")){
  const row=read(root+"/cases/"+id+".json"),sheet=row.plan;
  const plan=planAssembly(sheet,records);
  const ctx={plan,sheet,records,manual:[],pins:[]};
  const a=advice.railAdvice(ctx),b=advice.boxAdvice(ctx),c=advice.controlAdvice(ctx);
  const all=[...a,...b,...c];
  if(!all.length)console.log("missing",id,row.name);
  out[id]=all;
  if(a.length){
    const pins=[advice.specPin(sheet.fixingPlan.interior.parts[0].item)];
    assert.ok(advice.railAdvice({...ctx,pins}).every(q=>!q.swap));
    const locked=advice.railAdvice({...ctx,pins:[sheet.fixingPlan.innerDoor.parts[0].item+"/0"]});
    assert.ok(locked.every(q=>q.fixing.innerDoor.recess===sheet.fixingPlan.innerDoor.config.recess));
  }
  if(c.length){
    assert.equal(advice.controlAdvice({...ctx,pins:["control/lift/0"]}).length,0);
    const next=c[0].fixing.structure.controls;
    for(const key of ["lift","stop","angle","sensor"])assert.equal(next.leaves[0][key],sheet.structurePlan.controls.config.leaves[0][key]);
    assert.ok(next.light.enabled);
  }
  if(b.length){
    const pins=plan.mounts.filter(m=>m.fastening).map(m=>m.id);
    assert.equal(advice.boxAdvice({...ctx,pins}).length,0);
    if(b[0].size){
      const options=advice.oneBox(ctx);
      assert.ok(options.length);
      assert.ok(options.every(v=>!!v.omit&&!v.size));
      assert.ok(b.every(v=>!v.omit));
      assert.equal(advice.oneBox({...ctx,pins}).length,0);
    }
  }
}
writeFileSync(root+"/proposals.json",JSON.stringify(out));
console.log("options",Object.values(out).flat().length);
