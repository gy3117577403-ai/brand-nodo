import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import profile from "../arc-segmented-control/src/ae-linkage.json" with {type:"json"};
import {foamPath,walkFoam} from "../arc-segmented-control/src/ae-linkage.ts";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {closed,advance,goalPose}=await import("../arc-segmented-control/src/lock-motion.ts");
hook.deregister();

test("both open beads face the seam and the separate lap strip is counted once",()=>{
  const {defaults,foamRule,foamSeamRule:meeting}=profile;
  const base={...defaults,foamRule},trial={...defaults,foamRule:{...foamRule,meeting}};
  assert.deepEqual([meeting.scopes,meeting.rightInset,meeting.radius,meeting.pending],[["AE-202"],15,6,true]);
  assert.deepEqual(foamPath(595,794,trial),foamPath(595,794,base));
  for(const height of [694,794]){
    const old=foamPath(495,height,base,true);
    const {length,pair}=foamPath(495,height,trial,true);
    assert.equal(old.pair,undefined);
    assert.equal(pair.right,length);
    const left=[],right=[];
    assert.equal(walkFoam(495,height,trial,"right",(x,z)=>left.push([x,z])),true);
    assert.equal(walkFoam(495,height,trial,"left",(x,z)=>right.push([x,z])),true);
    assert.deepEqual([left.at(0),left.at(-1)],[[480,height-17],[480,17]]);
    assert.deepEqual([right.at(0),right.at(-1)],[[15,17],[15,height-17]]);
    assert.equal(left.length,right.length);
    for(const [i,[x,z]] of left.entries()){
      const [u,v]=right.at(-1-i);
      assert.ok(Math.abs(x+u-495)<1e-7 && Math.abs(z-v)<1e-7);
    }
    const previous=foamPath(495,height,{...base,foamRule:{...foamRule,meeting:{...meeting,leftOpen:false}}},true);
    assert.equal(previous.length,old.length);
    assert.equal(previous.pair.right,length);
    assert.equal(previous.pair.strip,pair.strip);
    assert.equal(+pair.strip.toFixed(2),height-46.55);
    assert.equal(+pair.total.toFixed(2),height===794?4131.86:3831.86);
  }
});

test("right door moves first after release, left seats before the right door locks",()=>{
  const open=goalPose({model:"AE-202"},true,false);
  assert.deepEqual(open,{left:90,right:90,release:1});
  const released={...closed,release:1},lead={...released,right:16};
  assert.deepEqual(advance(closed,open,2000),[released,lead,open]);
  assert.deepEqual(advance(open,closed,2000),[lead,released,closed]);
});
