import assert from "node:assert/strict";
import { test } from "node:test";
import { pasteFaces, previewFaces, singleFace } from "../arc-segmented-control/src/face-price-entry.ts";

const dims = { 宽度: 500, 深度: 300 };
const rule = {
  id: 22, dimensions: ["宽度","深度"], unit: "件",
  references: [{ dims, sale: "888.8", unit: "件" }],
};
const item = {
  id: "sample", revision: 14, kind: "accessory", unit: "件", selectable: true, salesPrice: "29.50",
  costRule: { rule: 22, material: "A", cabinet: dims }, costRuleVersion: "v7", facePrices: [],
};
const prior = {
  rule: 22, ruleVersion: "v7", dims, sale: "31.1000", unit: "件", material: "A", revision: 5,
};
const sheet = (source, current=item) => previewFaces(current, rule, pasteFaces(rule, source));

test("single and bulk compare the same original, retaining separate catalog and face revisions", () => {
  const current = { ...item, facePrices: [prior] };
  const single = previewFaces(current, rule, singleFace(rule, { 宽度: "500.0", 深度: "300" }, "33.0901"));
  assert.deepEqual(single, sheet("500.0\t300\t33.0901\r\n",current));
  assert.equal(single.rows[0].state,"修改");
  assert.equal(single.rows[0].old,prior.sale);
  assert.deepEqual(single.entries, [{
    id: "sample", revision: 14, rule: 22, ruleVersion: "v7", dims, material: "A",
    unit: "件", sale: "33.0901", faceRevision: 5,
  }]);
});

test("a tabular paste may have a shuffled header and preserves the source line numbers", () => {
  const data = sheet("面价（元/件）\t柜体深（mm）\t宽度\r\n35.6\t300\t500\r\n37\t320\t500\r\n");
  assert.equal(data.issue,"");
  assert.deepEqual(data.entries.map(x => x.dims),[dims,{ 宽度:500,深度:320 }]);
  assert.deepEqual(data.rows.map(x => x.line),[2,3]);
  assert.deepEqual(data.rows.map(x=>x.old),["29.50",undefined]);
  assert.deepEqual(data.rows.map(x=>x.archive),[true,false]);
  assert.deepEqual(data.entries.map(x=>x.faceRevision),[0,0]);
});

test("neither references nor sibling dimensions, materials, units or old rule versions supply current prices", () => {
  const current = { ...item, salesPrice: null, facePrices: [
    {...prior, ruleVersion:"old"}, {...prior,dims:{...dims,深度:310}}, {...prior,unit:"套"},
    {...prior,material:"B"}, {...prior,rule:23},
  ]};
  const data = sheet("500\t300\t12", current);
  assert.equal(data.rows[0].old,undefined);
  assert.equal(data.entries[0].faceRevision,0);
  assert.equal(data.entries[0].sale,"12");
  assert.equal(sheet("500\t300\t",current).entries.length,0);
  assert.equal(sheet("500\t300\t12",{...item,facePrices:[prior,prior]}).entries.length,0);
});

test("invalid or duplicate rows prevent the entire batch, no partial entries", () => {
  for (const invalid of ["500\t300\t", "501\t\t1", "1\t0\t2", "99.1234\t4\t5",
    "100001\t1\t1", "2\t3\t0", "2\t3\t-1", "2\t3\t1.00001", "2\t3\t1e6", "2\t3\t=SUM(A1)",
    "2\t3\t12345678901", "2\t3", "2\t3\t4\t5", "500.0\t300.000\t9"]) {
    const data=sheet("500\t300\t6\n"+invalid);
    assert.equal(data.entries.length,0,invalid);
    assert.equal(data.rows[1].state,"待修正");
    assert.ok(data.issue);
  }
  const max=sheet("100000\t0.001\t9999999999.9999");
  assert.equal(max.entries.length,1);
});

test("mismatched headers, units, or a cost or reference column cannot be pasted as a face price", () => {
  for (const h of ["宽度\t深度\t参考面价","宽度\t深度\t成本","宽度\t深度\t面价（元/套）",
    "宽度\t宽度\t面价","宽度\t深度（cm）\t销售价","宽度\t深度\t面价\t材质"]) {
    assert.equal(sheet(h+"\n500\t300\t5").entries.length,0,h);
  }
});

test("exactly 500 entries fit, an extra row is never silently trimmed", () => {
  const rows = Array.from({length:500},(_,i)=>(i+1)+"\t1\t0.0001").join("\n");
  assert.equal(sheet("宽\t深\t面价\n"+rows).entries.length,500);
  assert.match(sheet(rows+"\n501\t1\t3").issue,/500/);
});

test("holds, reference-only items, model changes and hidden amounts block submissions", () => {
  for (const patch of [{facePriceIssue:"待核"}, {selectable:false}, {priceHidden:true}, {kind:"auxiliary"},
    {unit:"套"}, {costRuleVersion:""}, {costRule:undefined}]) {
    assert.equal(sheet("500\t300\t5",{...item,...patch}).entries.length,0);
  }
});

test("only changed maintained values append revisions and a fixed item has no paste path", () => {
  const data=sheet("500\t300\t31.1\n500\t400\t28",{...item,facePrices:[prior]});
  assert.deepEqual(data.rows.map(r=>r.state),["未变化","新增"]);
  assert.equal(data.entries.length,1);
  const fixed = {...rule,dimensions:[]};
  const record = {...item,costRule:{rule:22}};
  assert.equal(pasteFaces(fixed,"5\n7").rows.length,0);
  const one=previewFaces(record,fixed,singleFace(fixed,{},"6"));
  assert.equal(one.entries.length,1);
  assert.deepEqual(one.entries[0].dims,{});
  assert.equal(one.entries[0].material,"");
});
