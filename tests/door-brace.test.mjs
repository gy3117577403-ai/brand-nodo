import assert from "node:assert/strict";
import {test} from "node:test";
import {doorBraces,braceStandard} from "../arc-segmented-control/src/door-brace.ts";

test("door braces measure from the nominal height and the actual finished edge",()=>{
  for(const [h,count] of [[300,8],[600,20],[700,24],[800,28],[1000,36],[1200,44]]){
    for(const dual of [false,true]){
      const b=doorBraces(h,dual);
      assert.deepEqual([b.length,b.perUnit,b.first,b.count],[h-60,dual?4:2,32.5,count]);
      assert.deepEqual([b.inset,b.hole,b.seam,b.seamHole],[31,32,dual?66:31,dual?67:32]);
      assert.equal(b.length,(h-6)-2*27);
      assert.equal(2*b.first+(count-1)*braceStandard.pitch,b.length);
    }
  }
  assert.equal(braceStandard.pending,true);
  assert.equal(braceStandard.endBore,6);
  assert.equal(braceStandard.endInset,6.5);
});

test("irregular heights and saved offsets retain centred hole rows",()=>{
  const b=doorBraces(816,true,braceStandard,{end:32,inset:33});
  assert.deepEqual([b.length,b.first,b.count,b.inset,b.seam],[752,38.5,28,33,68]);
  assert.equal(doorBraces(824,false).count,28);
  assert.equal(doorBraces(825,false).count,29);
});
