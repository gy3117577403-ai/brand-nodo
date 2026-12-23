import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import profile from "../arc-segmented-control/src/ae-linkage.json" with {type:"json"};
import {foamPath} from "../arc-segmented-control/src/ae-linkage.ts";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {closed,advance,goalPose}=await import("../arc-segmented-control/src/lock-motion.ts");
hook.deregister();

test("the active leaf gains 4 mm and only a registered pair gets a lap strip",()=>{
  const {defaults,foamRule,foamSeamRule:meeting}=profile;
  const base={...defaults,foamRule},trial={...defaults,foamRule:{...foamRule,meeting}};
  assert.deepEqual([meeting.scopes,meeting.rightInset,meeting.radius,meeting.pending],[["AE-202"],15,6,true]);
  assert.deepEqual(foamPath(595,794,trial),foamPath(595,794,base));
  for(const height of [694,794]){
    const old=foamPath(495,height,base,true);
    const {length,pair}=foamPath(495,height,trial,true);
    assert.equal(old.pair,undefined);
    assert.equal(length,old.length);
    assert.equal(pair.right-length,4);
    assert.equal(+pair.strip.toFixed(2),height-46.55);
    assert.equal(+pair.total.toFixed(2),height===794?5620.39:5120.39);
  }
});

test("right door moves first after release, left seats before the right door locks",()=>{
  const open=goalPose({model:"AE-202"},true,false);
  assert.deepEqual(open,{left:90,right:90,release:1});
  const released={...closed,release:1},lead={...released,right:16};
  assert.deepEqual(advance(closed,open,2000),[released,lead,open]);
  assert.deepEqual(advance(open,closed,2000),[lead,released,closed]);
});
