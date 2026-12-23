import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import records from "../arc-segmented-control/src/assembly-samples.json" with {type:"json"};

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {chosenProof,confirmed,hands,statusFor,summarize,proof,unitPrice,structureProof}=await import("../arc-segmented-control/src/assembly-evidence.ts");
const {inPickPage}=await import("../arc-segmented-control/src/cabinet-selection.ts");
hook.deregister();

const rule={scopes:hands,revision:1};
const directory={hingeJointRule:rule,wallRule:rule,liftingRule:rule,innerPostRule:rule};
const subject=(code,scope)=>({item:{code,version:1},scope,state:"pending",ready:true,
  entry:{stamp:records.items[code]?.stamps[scope],history:[],revision:0,rule:0,version:1}});
for(const scope of hands)test(scope+" keeps evidence independent from local fit and approvals",()=>{
  const joint={...directory,hingeJointRule:{...rule,family:"ae/door/hinge-joint",revision:2}};
  for(const code of ["30209000001","30209000002"]){
    const item=subject(code,scope);
    assert.equal(statusFor(item,joint).grade,"trial");
    assert.equal(statusFor({...item,entry:{...item.entry,stamp:"stale"}},joint).grade,"pending");
  }
  const s=subject("JN-ATT-010",scope);
  const p=statusFor(s,directory);
  assert.equal(p.grade,"trial");
  assert.equal(confirmed(s),false);
  const pick={p:s.item,proof:p,state:"可试装"};
  assert.equal(inPickPage(pick,"confirmed"),false);
  assert.ok(inPickPage(pick,"trial"));
  assert.ok(inPickPage({...pick,installed:{version:1},state:"已装配"},"trial"));
  assert.equal(chosenProof({p:{version:1},joint:{manual:true,length:25}},scope,p).grade,"trial");
  assert.equal(chosenProof({p:{version:1},joint:{manual:true,length:21.2}},scope,p).grade,"pending");
  for(const state of ["互斥","缺少配套","不适用","尺寸不符"]){
    assert.equal(inPickPage({...pick,state},"trial"),false);
    assert.equal(inPickPage({...pick,state},"candidate"),false);
    assert.ok(inPickPage({...pick,state},"all"));
  }
  for(const v of [{stamp:"changed"},{version:2},{rule:2},{revision:1},{active:{number:2}},{blocked:true},{parameterDraft:{}}]){
    assert.equal(statusFor({...s,entry:{...s.entry,...v}},directory).grade,"pending");
  }
  const r2={p:{code:"FJ.FYD.400.250",version:1,id:"w"},roofMount:{roofRevision:2}};
  const approved=proof("confirmed");
  assert.equal(chosenProof(r2,scope,approved,{id:"w",scopes:hands}).grade,"trial");
  assert.equal(chosenProof(r2,scope,approved).grade,"pending");
  assert.equal(chosenProof({...r2,local:"custom",roofMount:undefined},scope,approved).grade,"pending");
  assert.equal(chosenProof({...r2,roofMode:"compare"},scope,approved).grade,"confirmed");
  assert.equal(structureProof({...rule,family:"ae/door/brace"},scope).grade,"trial");
  assert.equal(structureProof({...rule,family:"ae/door/brace",revision:2},scope).grade,"pending");
});

test("only a current full review counts, even if other records are signed",()=>{
  const s=subject("FJ.FYD.400.250",hands[0]);
  s.state="confirmed";
  s.current={state:"confirmed",matches:true,actor:"test",created:"2026-12-23T00:00:00Z"};
  assert.ok(confirmed(s));
  assert.equal(statusFor(s,directory).label,"原版已确认");
  for(const change of [{matches:false},{created:""},{actor:""},{selected:["direction"]},{kitChange:true},{state:"pending"}])
    assert.ok(!confirmed({...s,current:{...s.current,...change}}));
  assert.equal(confirmed({...s,current:undefined}),false);
  assert.equal(confirmed({...s,state:"pending"}),false);
  assert.equal(confirmed({...s,ready:false}),false);
  assert.equal(summarize([proof("confirmed"),proof("trial")],"").grade,"partial");
  assert.equal(summarize([proof("confirmed"),proof("confirmed")],"").label,"已确认 2/2");
  assert.equal(summarize([proof("pending"),proof("trial")],"").grade,"pending");
});
test("preserve variant and positioning-only boundaries for the full baseline",()=>{
  let count=0,limited=0;
  for(const [code,ref] of Object.entries(records.items)){
    for(const scope of Object.keys(ref.stamps)){
      const s=subject(code,scope);
      const result=statusFor(s,directory);
      const limitedCase=ref.group==="replacement";
      assert.equal(result.grade,limitedCase?"pending":"trial");
      if(limitedCase)limited++;
      count++;
      assert.equal(statusFor({...s,state:"issue"},directory).grade,"issue");
      assert.equal(statusFor({...s,entry:{...s.entry,stamp:"different variant"}},directory).grade,"pending");
    }
  }
  assert.equal(count,63);assert.equal(limited,18);
  assert.equal(statusFor(subject("30209000001",hands[1]),{}).grade,"pending");
  assert.equal(statusFor(subject("AE04.600.800.03",hands[2]),directory).grade,"pending");
});
test("never expose hidden or estimated pricing",()=>{
  const price=(v,hidden)=>unitPrice({p:{price:v,priceHidden:hidden,unit:"件"}});
  assert.equal(price("123.25",true),"");
  for(const v of [null,undefined,""," ", "x"])assert.equal(price(v,false),"");
  assert.equal(price("0",false),"¥0.00/件");
  assert.equal(price("123.25",false),"¥123.25/件");
});
