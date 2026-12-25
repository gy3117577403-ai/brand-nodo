import assert from "node:assert/strict";
import {test} from "node:test";
import {assemblyTree,branchView} from "../arc-segmented-control/src/assembly-list-tree.ts";
import profile from "../arc-segmented-control/src/ae-linkage.json" with {type:"json"};

const codes=profile.innerDoor.codes;
const part=(id,code=id,extra={})=>({id,parts:[],row:{id,code,...extra}});
const panel=host=>({mountEdition:{placement:{kind:"panel",host:{id:host}}}});
test("folded rows preserve linked parts, expose the selected path and surface only hidden branch conflicts",()=>{
  const roof=part("roof"),bolt=part("M6","bolt",panel("roof")),seal=part("seal","seal",panel("roof"));
  const door=part("door"),post=part("post","post",panel("door")),nut=part("nut","nut",panel("post"));
  const items=[roof,bolt,seal,door,post,nut],before=structuredClone(items);
  const {ordered,parents,children}=assemblyTree(items);
  const issue={kind:"collision"};
  const view=(...open)=>branchView(ordered,parents,new Set(open),nut,new Map([[nut,issue]]));
  const shown=(...open)=>view(...open).visible.map(r=>r.entry.id);
  assert.deepEqual(shown(),["roof","door"]);
  assert.deepEqual(shown("roof"),["roof","M6","seal","door"]);
  assert.deepEqual(shown("post"),shown());
  assert.deepEqual(view().path,["post","door"]);
  assert.deepEqual(shown(...view().path),["roof","door","post","nut"]);
  assert.deepEqual([...view().hiddenIssues],[[door,issue]]);
  assert.deepEqual([...view("door").hiddenIssues],[[post,issue]]);
  assert.equal(view("door","post").hiddenIssues.size,0);
  assert.deepEqual(shown(...Array.from(children.keys(),e=>e.id)),items.map(i=>i.id));
  assert.deepEqual(items,before);
});
function check(input,expected,fix){
  const before=structuredClone(input),copy=structuredClone(fix);
  const {ordered,parents}=assemblyTree(input,fix);
  assert.deepEqual(ordered.map(({entry,branches})=>[entry.id,parents.get(entry)?.id??"",branches.length]),expected);
  assert.equal(new Set(ordered.map(v=>v.entry)).size,input.length);
  assert.deepEqual(input,before);
  assert.deepEqual(fix,copy);
  for(const {entry} of ordered)assert.ok(input.includes(entry));
  return ordered;
}

test("selected left post and automatic right post belong to the inner leaf, never the adjacent eye plate",()=>{
  const l=part("03",codes.post03,{source:"选配"}),r=part("03.01",codes.post0301,{innerFollower:true,source:"关联"});
  const leaf=part("leaf",codes.leaf),eye=part("eye",profile.liftingRule.code),plate=part("plate",profile.liftingRule.plate);
  const fix={innerDoor:{parts:[{item:"leaf",kind:"leaf"},{item:"03",kind:"post03"},{item:"03.01",kind:"post0301"}]},
    stations:[{item:"eye",kind:"ring"},{item:"eye",kind:"ring"}]};
  const rows=check([l,part("base"),leaf,eye,plate,r],[["base","",0],["leaf","",0],["03","leaf",1],["03.01","leaf",1],["eye","",0],["plate","eye",1]],fix);
  assert.equal(rows[2].entry.row.innerFollower,undefined);
  assert.equal(rows[3].entry.row.innerFollower,true);
  assert.deepEqual(rows[2].branches,[true]);
  assert.deepEqual(rows[3].branches,[false]);
});

test("two automatic posts stay together in drawing order, even without a live 3D plan",()=>{
  check([part("r",codes.post0301,{innerFollower:true}),part("leaf",codes.leaf),part("other"),part("l",codes.post03,{innerFollower:true})],
    [["leaf","",0],["l","leaf",1],["r","leaf",1],["other","",0]]);
});

test("door rods use the matching lock family and lifting plate follows the actual material id",()=>{
  const family=profile.followerFamilies[0];
  const rods=family.slots.map(s=>part(s.role,s.code,{lockFollower:true}));
  const plate=part("plate",profile.liftingRule.plate,{rule:{qty:{type:"follow",source:"eye2"}}});
  const virtual={id:"foam",parts:[]};
  check([part("eye1",profile.liftingRule.code),part("small","30102000002"),part("lock",family.code),plate,part("eye2",profile.liftingRule.code),...rods,virtual],
    [["eye1","",0],["small","",0],["lock","",0],["top","lock",1],["bottom","lock",1],["eye2","",0],["plate","eye2",1],["foam","",0]]);
});

test("physical hosts take priority over quantity, with nested accessories and base cover windows",()=>{
  const cover=part("cover","c",{mountEdition:{placement:{kind:"window",parent:"base"}}});
  const panelChild=part("filter","filter",{...panel("cover"),rule:{qty:{type:"follow",source:"other"}}});
  const linked=part("bolt","bolt",{mountLink:{instances:[{frame:{parent:"filter/0"}}]}});
  const mate=part("mate","mate",{companions:[{id:"base",count:2}]});
  const rows=check([panelChild,part("base"),cover,part("other"),linked,mate],
    [["base","",0],["cover","base",1],["filter","cover",2],["bolt","filter",3],["mate","base",1],["other","",0]]);
  assert.deepEqual(rows[3].branches,[true,false,false]);
});

test("unresolved, shared and cyclic parent references stay visible once without a false connector",()=>{
  const entries=[part("a","a",panel("b")),part("b","b",panel("a")),part("c","c",panel("c")),
    part("d","d",panel("missing")),part("shared","shared",{companions:[{id:"a"},{id:"b"}]}),
    part("orphan",codes.post0301,{innerFollower:true}),part("unknown","unknown",{dependencies:[{id:"c"}]})];
  check(entries,entries.map(e=>[e.id,"",0]));
  check([],[]);
});
