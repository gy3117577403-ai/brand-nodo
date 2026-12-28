import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boundCost, computeCostStep, evaluateCost, faceReferences, readDimension,
  modelPriceRows, specificationCategory, specificationLabel, specificationRows, validDimension, validSale,
} from "../arc-segmented-control/src/material-cost.ts";

test("自制件规格隐藏柜型，保留完整型号、尺寸、材质及原档案", () => {
  const glass = { kind: "accessory", specification: "控制箱 · 玻璃门宽380 玻璃门高300 mm · SECC", salesPrice: "97.8851" };
  const shelf = { kind: "accessory", specification: "JP · JP791164 · SECC" };
  const [first, second] = modelPriceRows([glass, shelf]);
  assert.equal(first.spec, "宽380 高300 mm · SECC");
  assert.equal(modelPriceRows([{...glass, specification:"控制柜 · 玻璃门宽600 玻璃门高1800 mm · SECC"}])[0].spec,
    "宽600 高1800 mm · SECC");
  assert.equal(first.sale, glass.salesPrice);
  assert.equal(first.p.specification, "控制箱 · 玻璃门宽380 玻璃门高300 mm · SECC");
  assert.equal(second.spec, "JP791164 · SECC");
});

test("自制件和采购件共用规格显示规则，保留原始规格", () => {
  const ae = { kind: "accessory", name: "防雨顶", purpose: "控制箱附件", specification: "AE · 宽600 深350 mm · SECC" };
  const jp = { ...ae, purpose: "控制柜附件", specification: "JP/JS · 宽600 深600 mm · SECC" };
  const rows = modelPriceRows([ae, jp, { ...ae, name: "内门" }, { ...jp, kind: "auxiliary" }]);
  assert.deepEqual(rows.map(r => r.spec), ["宽600 深350 mm · SECC", "宽600 深600 mm · SECC", "宽600 深350 mm · SECC", "宽600 深600 mm · SECC"]);
  assert.equal(modelPriceRows([{ ...jp, specification: "JP / JS 超宽" }])[0].spec, "超宽");
  assert.equal(rows[0].p.specification, "AE · 宽600 深350 mm · SECC");
});

test("采购件规格隐藏控制箱、控制柜用途及分类副标题，不改变型号和辅材", () => {
  const p = {kind:"auxiliary", specification:"控制箱用", firstCategory:"控制箱附件"};
  assert.equal(specificationLabel(p), "标准规格");
  assert.equal(specificationCategory(p), "");
  assert.equal(specificationCategory({...p,firstCategory:"锁具"}), "锁具");
  assert.equal(specificationLabel({...p,specification:"JA/JE · FU-9803A · 控制柜用 · 7035色"}), "FU-9803A · 7035色");
  assert.equal(specificationLabel({...p,supplySource:true}), p.specification);
});

test("安装板、底座、托盘仅移除独立柜型，纯柜型规格回退到编码", () => {
  const specs = ["JP/JS · 宽600 高1800 mm · SECC", "JK · 宽150 高150 mm · SECC", "JP/JS · 宽600 底座高100 深400 mm · SECC",
    "JP · JP760240 · SECC", "JM", "JP760240", "A3 · 304 不锈钢", "AE · 高度减25 mm"];
  const rows = modelPriceRows(specs.map(specification => ({ kind: "accessory", code: "JN-XL-06-000", specification })));
  assert.deepEqual(rows.map(r => r.spec), ["宽600 高1800 mm · SECC", "宽150 高150 mm · SECC", "宽600 底座高100 深400 mm · SECC",
    "JP760240 · SECC", "JN-XL-06-000", "JP760240", "A3 · 304 不锈钢", "高度减25 mm"]);
});

function fixture() {
  const dims = { 宽度: 500, 深度: 200 };
  const other = { 宽度: 500, 深度: 250 };
  const ref = { model: "示例一", dims, unit: "件", sale: "21.00", row: 13 };
  const rule = {
    id: 1, name: "试算件", group: "", series: "演示", unit: "件",
    dimensions: ["宽度", "深度"], defaults: other,
    steps: [
      { label: "材料重量", unit: "kg", tokens: ["宽度", "深度", "*", "材质密度", "*", 1000000, "/"] },
      { label: "材料成本", unit: "元", tokens: ["材料重量", "材质单价", "*"] },
      { label: "喷塑面积", unit: "㎡", tokens: ["宽度", "深度", "*", 500000, "/"] },
      { label: "喷塑成本", unit: "元", tokens: ["喷塑面积", "喷塑单价", "*"] },
      { label: "辅材", unit: "元", tokens: [0.105] },
      { label: "人工", unit: "元", tokens: [0.105] },
    ].map(step => ({ ...step, expression: "计算只读 tokens" })),
    references: [ref, { ...ref, dims: other, row: 14, model: "示例二", sale: "23.00" }],
  };
  const library = { rules: [rule], referenceMaterial: "X", materials: [
    { code: "Y", price: 11, density: 8, spray: 0 }, { code: "X", price: 5, density: 7.855, spray: 13 },
  ] };
  const face = { rule: 1, ruleVersion: "v1", material: "X", dims, sale: "18.00", unit: "件", revision: 1 };
  const item = {
    id: "A", kind: "accessory", unit: "件", salesPrice: "19.0000", price: "14.0000", costRuleVersion: "v1",
    costRule: { rule: 1, material: "X", cabinet: dims }, facePrices: [face],
  };
  return { library, rule, item, dims, other, face, ref };
}

test("family prices preserve overrides and extra sizes, excluding hidden or obsolete records", () => {
  const { item, library, face, other } = fixture();
  const extra = { ...face, dims: other, sale: "23.00" };
  const active = { ...item, facePrices: [face, extra, { ...face, ruleVersion: "old" }] };
  const archived = { ...item, costRule: undefined, facePrices: [] };
  const rows = modelPriceRows([active, archived, { ...item, priceHidden: true }], library);
  assert.deepEqual(rows.map(row => row.sale), ["18.00", "23.00", "19.0000"]);
  assert.equal(modelPriceRows([{ ...item, facePrices: [face, face] }], library)[0].sale, undefined);
});

test("the sales expression is never executed and only complete arithmetic stacks are accepted", () => {
  const step = { unit: "元", expression: 'throw new Error("do not execute")' };
  const values = new Map([["A", 2]]);
  const calculate = (...tokens) => computeCostStep({ ...step, tokens }, values);
  assert.equal(calculate("A", 1, "+", 0.005, "-"), 3);
  for (const bad of [[], ["?"], [1, 2], [1, "+"], [1, 0, "/"], [1, 2, "-"], [2, 2, "eval"],
    [NaN], [Infinity], [1, 1e308, 1e308, "*", "/"]])
    assert.ok(Number.isNaN(calculate(...bad)));
  assert.ok(Number.isNaN(computeCostStep({ unit: "kg", tokens: [1, 2, "-", 4, "+"] }, values)));
});

test("bound costs use real cabinet dimensions and preserve weight precision before rounding each amount", () => {
  const { item, library, dims } = fixture();
  const saved = structuredClone({ library, item });
  const result = boundCost(item, library);
  assert.equal(result.rows[0].result, 0.7855);
  assert.equal(result.total, 3.93 + 2.6 + 0.22);
  assert.equal(result.sameSpec, true);
  assert.equal(result.face.sale, "18.00");
  assert.equal(result.sale, "18.00");
  assert.equal(result.reference.sale, "21.00");
  assert.equal(boundCost(item, library, dims, "Y").total, 9.02);
  assert.deepEqual({ library, item }, saved);
});

test("a live material rate replaces only density and sheet price, while missing rates block stale totals", () => {
  const { item, library } = fixture();
  const rate = library.materials.find(m => m.code === "X");
  const before = boundCost(item, library);
  Object.assign(rate, { price: 32.4, density: 7.98 });
  const after = boundCost(item, library);
  assert.equal(after.rows[0].result, 0.798);
  assert.equal(after.rows[1].result, 25.86);
  assert.deepEqual(after.rows.slice(2), before.rows.slice(2));
  assert.equal(after.sale, before.sale);
  rate.rateIssue = "缺少匹配的板材单价";
  const pending = boundCost(item, library);
  assert.match(pending.reason, /板料待补/);
  assert.equal(pending.total, null);
  assert.equal(pending.rate, undefined);
  assert.deepEqual(pending.rows, []);
  delete rate.price;
  delete rate.density;
  assert.equal(boundCost(item, library).total, null);
});

test("no inferred material, default size, item, duplicate identity, unit conversion or hidden price", () => {
  const { library, item, rule } = fixture();
  const copy = mods => ({ ...item, costRule: { ...item.costRule, ...mods } });
  for (const invalid of [copy({ material: undefined }), copy({ material: "Z" }), copy({ cabinet: undefined }),
    copy({ cabinet: { 宽度: 500 } }), copy({ rule: 999 }), { ...item, id: "" }, { ...item, unit: "根" },
    { ...item, priceHidden: true }, { ...item, facePriceIssue: "参数待核" }]) {
    const result = boundCost(invalid, library);
    assert.equal(result.total, null);
    assert.equal(result.sale, undefined);
    assert.equal(result.reference, undefined);
    assert.ok(result.reason);
  }
  assert.equal(boundCost(item, undefined).total, null);
  assert.equal(boundCost(item, { ...library, rules: [rule, rule] }).total, null);
  assert.equal(boundCost(item, { ...library, materials: [...library.materials, library.materials[1]] }).total, null);
  assert.equal(faceReferences({ ...item, priceHidden: true }, library).length, 0);
});

test("changed dimensions and materials never inherit the original sale or a nearby reference", () => {
  const { library, item, other, dims } = fixture();
  const result = boundCost(item, library, other);
  assert.equal(result.sameSpec, false);
  assert.equal(result.sale, undefined);
  assert.equal(result.reference.sale, "23.00");
  const near = boundCost(item, library, { ...other, 宽度: 500.001 });
  assert.equal(near.sale, undefined);
  assert.equal(near.reference, undefined);
  const changed = boundCost(item, library, dims, "Y");
  assert.equal(changed.sale, undefined);
  assert.equal(changed.reference, undefined);
  assert.ok(changed.referenceIssue);
  assert.equal(boundCost(item, { ...library, referenceMaterial: undefined }).reference, undefined);
});

test("only aligned version, rule, material, dimensions and unit can supersede the exact archive price", () => {
  const { library, item, other, face } = fixture();
  for (const mods of [{ rule: 2 }, { ruleVersion: "v0" }, { material: "Y" }, { dims: other }, { unit: "副" }]) {
    const result = boundCost({ ...item, facePrices: [{ ...face, ...mods }] }, library);
    assert.equal(result.face, undefined);
    assert.equal(result.sale, item.salesPrice);
  }
  const next = { ...face, dims: other, sale: "23.5000" };
  item.facePrices.push(next);
  assert.equal(boundCost(item, library, other).sale, next.sale);
  assert.equal(boundCost({ ...item, costRule: undefined }, library).sale, item.salesPrice);
  assert.equal(boundCost({ ...item, costRule: undefined }, library, other).sale, undefined);
  assert.equal(boundCost({ ...item, costRule: undefined, salesPrice: null }, library).sale, undefined);
});

test("duplicate amounts remain unresolved, with one selectable row per specification regardless of key order", () => {
  const { library, item, rule, ref, face } = fixture();
  item.facePrices.push({ ...face, sale: "22.00" });
  rule.references.push({ ...ref, dims: { 深度: 200, 宽度: 500 }, sale: "26.00" });
  const result = boundCost(item, library);
  assert.equal(result.sale, undefined);
  assert.equal(result.reference, undefined);
  assert.ok(result.faceIssue && result.referenceIssue);
  const rows = specificationRows(library, rule, "X", item);
  assert.equal(rows.length, 2);
  assert.ok(rows[0].cost.faceIssue && rows[0].cost.referenceIssue);
  assert.equal(specificationRows(library, rule, "X", { ...item, priceHidden: true }).length, 0);
});

test("a free trial has no archive price and can use explicit zero coating or reinforcement weight", () => {
  const { library, rule, dims } = fixture();
  const free = evaluateCost(library, rule, dims, "X");
  assert.equal(free.sale, undefined);
  assert.equal(free.sameSpec, false);
  const glass = { ...rule, steps: [
    { label: "喷塑面积", unit: "㎡", expression: "0", tokens: [0] },
    { label: "喷塑成本", unit: "元", expression: "", tokens: ["喷塑面积", "喷塑单价", "*"] },
    { label: "人工", unit: "元", expression: "", tokens: [7] },
  ] };
  assert.equal(evaluateCost(library, glass, dims, "").total, 7);
  glass.steps.push({ label: "材料重量", unit: "kg", expression: "0", tokens: [0] },
    { label: "材料成本", unit: "元", expression: "", tokens: ["材料重量", "材质单价", "*"] });
  assert.equal(evaluateCost(library, glass, dims, "").total, 7);
  glass.steps[3].tokens = [1];
  assert.equal(evaluateCost(library, glass, dims, "").total, null);
});

test("explicit empty dimensions are valid for fixed items, invalid dimensions and monetary strings cannot enter pricing", () => {
  const { library, rule, item } = fixture();
  rule.dimensions = [];
  rule.steps = [rule.steps[4]];
  item.costRule = { rule: rule.id };
  const fixed = boundCost(item, library);
  assert.equal(fixed.total, 0.11);
  assert.equal(fixed.sameSpec, true);
  for (const text of ["", "0", "-7", "0x20", "3e5", "NaN", "Infinity", "1,5", "0.1001", "100001"])
    assert.equal(validDimension(readDimension(text)), false);
  assert.ok(validDimension(readDimension(" 600.125 ")));
  for (const price of ["", "0", "0.00", "-2", "1e2", "3.00001", null, undefined])
    assert.equal(validSale(price), false);
  assert.ok(validSale("0.0001"));
});
