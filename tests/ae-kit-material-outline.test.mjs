import assert from "node:assert/strict";
import test from "node:test";
import { aeKitPartName, aeMountedPartName, aeKits, kitWords } from "../arc-segmented-control/src/ae-kits.ts";
import { materialOutline, ancestors } from "../arc-segmented-control/src/material-outline.ts";

test("旧编码定位到实际分件，换向后的锁杆按安装位置显示", () => {
  const expected = [
    ["AE04.600.800.03", "内门立柱 03", "铰链侧立柱"],
    ["AE04.600.800.03.01", "内门立柱 03.01", "锁侧立柱"],
    ["30199000155", "配套锁杆（155）", "上锁杆"],
    ["30199000156", "配套锁杆（156）", "下锁杆"],
  ];
  for (const [code, old, label] of expected) {
    assert.equal(aeKitPartName(code, old), label);
    assert.equal(aeKitPartName(undefined, old), label);
    assert.ok(kitWords(code).includes(old));
    assert.ok(kitWords(code).includes(label));
    assert.ok(kitWords(code).includes(code));
  }
  assert.equal(aeKitPartName("JP", "内门立柱 03"), "内门立柱 03");
  assert.equal(aeMountedPartName({ code:"30199000155", name:"配套锁杆（155）" }, -1), "下锁杆");
  assert.equal(aeMountedPartName({ code:"30199000156", name:"配套锁杆（156）" }, 1), "上锁杆");
});

const part = (id, owner, section="hardware", qty="1 件") =>
  Object.freeze({ id, name:id, qty, owner, section, standard:section==="standard" });
const item = (...args) => ({row:part(...args)});

test("同一套件只出现一次，分件、紧固件和告警仍归属原安装面并可沿路径定位", () => {
  const left=part("左立柱","内门板"), right=part("右立柱","内门板");
  const kit=aeKits.find(k=>k.id==="posts");
  const fixture=[
    {row:{...part("种焊钉","左立柱"),risk:"需核对焊点"}},
    {row:left,pair:{kit,key:"posts",parts:[left,right]}},
    item("铰链管","内门铰链"),item("内门铰链","内门板"),
    item("内门板",undefined,"optional"),item("外门提升器",undefined,"standard"),
    item("隔套","内门提升器"),item("内门提升器","内门板"),
    item("外门螺母","外门提升器"),item("安装板",undefined,"structure"),
    item("游离螺钉","不存在")
  ];
  const {sections,index}=materialOutline(fixture);
  assert.deepEqual(sections.map(s=>[s.name,s.qty]),[["标配","1"],["选配","1"],["柜体结构","1"],["待核对","1"]]);
  assert.equal(index.size,fixture.length+1);
  assert.equal(index.get("内门板").risk,"需核对焊点");
  assert.equal(index.get("左立柱").parent.qty,"1 套");
  assert.equal(index.get("左立柱").parent,index.get("右立柱").parent);
  assert.deepEqual(ancestors(index.get("种焊钉")),["item/左立柱","kit/posts","item/内门板","section/optional"]);
  assert.deepEqual(ancestors(index.get("铰链管")),["item/内门铰链","item/内门板","section/optional"]);
  assert.equal(index.get("隔套").parent.line.id,"内门提升器");
  assert.equal(index.get("外门螺母").parent.line.id,"外门提升器");
  assert.equal(index.get("左立柱").line,left);
});

test("历史父子引用成环时保留原物料，并归入待核对", () => {
  const {sections,index}=materialOutline([item("a","b"),item("b","a"),item("c","c")]);
  assert.deepEqual(sections.map(s=>s.name),["待核对"]);
  assert.equal(index.size,3);
  for (const line of index.values()) assert.equal(ancestors(line).at(-1),"section/hardware");
});
