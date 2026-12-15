import assert from "node:assert/strict";
import { test } from "node:test";
import { candidate, freshDraft, sections } from "../arc-segmented-control/src/bom-data.ts";

const first = {code:"AE-101",parent:"AE",active:true};
const next = {...first,code:"AE-202"};
const info = {families:[{code:"AE",models:[first,next]}],cabinetIndex:{"AE-101":first,"AE-202":next}};

test("an independent draft starts from the selected cabinet or preview", () => {
  const draft = freshDraft(info, "AE");
  assert.equal(draft.spec.model,"AE-101");
  assert.equal(freshDraft(info,"AE-202").spec.model,"AE-202");
  const copied = freshDraft(info,"AE",{...draft.spec, width:"650",selected:["custom"]});
  assert.notEqual(copied.document,draft.document);
  assert.equal(copied.steps[0].id,"custom");
  assert.equal(copied.steps[0].spec.width,650);
  assert.equal(copied.steps[0].qty,undefined);
});

test("material and exact model override family, inactive and reference models are excluded", () => {
  const spec = freshDraft(info,"AE").spec;
  const item = {selectable:true, targets:["AE"],standard:{rules:[{target:"AE",variant:"steel"},
    {target:"AE-101",variant:"stainless"}]}};
  assert.equal(candidate(item,spec,info),false);
  assert.equal(candidate(item,{...spec,model:"AE-202"},info),true);
  for (const extra of [{targets:[]},{selectable:false},{targets:["JA"]}]) {
    assert.equal(candidate({...item,...extra},{...spec,model:"AE-202"},info),false);
  }
  assert.equal(candidate({...item,targets:["*"]},{...spec,model:"absent"},info),false);
});

test("a child stays immediately below its parent even when sourced from another library", () => {
  const a = {id:1,standard:true,kind:"auxiliary",depth:0};
  const b = {id:2,standard:true,kind:"accessory",depth:1};
  const c = {id:3,standard:false,kind:"accessory",depth:0};
  const d = {...a,id:4};
  const groups = sections([a,b,c,d]);
  assert.deepEqual([...groups.keys()],["标配采购件","选配自制件"]);
  assert.deepEqual(groups.get("标配采购件"),[a,b,d]);
  assert.deepEqual(groups.get("选配自制件"),[c]);
});
