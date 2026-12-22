import assert from "node:assert/strict";
import {test} from "node:test";
import {foamPath} from "../arc-segmented-control/src/ae-linkage.ts";
import profile from "../arc-segmented-control/src/ae-linkage.json" with {type:"json"};

test("door foam keeps the seam and replaces only the outer corners",()=>{
  const {defaults,foamRule}=profile;
  const {radius,outer,blend,seam,pending}=foamRule;
  assert.deepEqual([radius,outer,blend,seam,pending],[6,8,40,16,true]);
  const settings={...defaults,foamRule};
  for(const [dual,width,length] of [[false,595,2654.41],[true,495,2434.47]]){
    const run=foamPath(width,794,settings,dual);
    assert.equal(run.issue,"");
    assert.equal(Number(run.length.toFixed(2)),length);
    assert.equal(foamPath(width+50,894,settings,dual).length-run.length,300);
    assert.ok(foamPath(80,794,settings,dual).issue);
  }
  assert.notEqual(foamPath(595,794,defaults).length,foamPath(595,794,settings).length);
});
