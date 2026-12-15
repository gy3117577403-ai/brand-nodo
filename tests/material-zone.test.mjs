import assert from "node:assert/strict";
import { test } from "node:test";
import { inZone, progress } from "../arc-segmented-control/src/material-zone.ts";

const model = (code, parent = "") => ({ code, parent, active: true });
const ae = { ...model("AE"), models: [model("AE-101", "AE"), model("AE-202", "AE")] };
const ja = { ...model("JA"), models: [] };
const info = {
  families: [ae, ja],
  cabinetIndex: Object.fromEntries([ae, ja, ...ae.models].map(m => [m.code, m])),
};
const enabled = { enabled: true };
const item = {
  targets: ["AE"], modelStatus: "available", meshUrl: "/mesh", price: "1.00",
  fitting: { revision: 1, rules: { "AE-101": enabled, "AE-202": enabled } },
};

test("专区按物料档案计数，双门专用、通用和待分类各自匹配", () => {
  const rows = [["AE-101", "AE-202"], ["AE"], ["AE-202"], ["*"], [], ["JA"]].map(targets => ({ targets }));
  const count = key => rows.filter(row => inZone(row, info, key)).length;
  assert.deepEqual(["", "AE", "AE-101", "AE-202", "*", "pending", "single", "multiple", "JA"].map(count),
    [6, 4, 3, 4, 1, 1, 2, 2, 2]);
  assert.equal(inZone({ targets: ["AE"] }, info, "JA"), false);
});

test("示例、部分配置和停用的铰链方向均不能认定为已完成", () => {
  assert.deepEqual(progress(item, info, "AE"), ["已完成"]);
  const sample = { ...item, fitting: { ...item.fitting, revision: 0 } };
  assert.deepEqual(progress(sample, info, "AE"), ["待配置"]);
  const single = { ...item, fitting: { revision: 1, rules: { "AE-101": enabled } } };
  assert.deepEqual(progress(single, info, "AE-101"), ["已完成"]);
  assert.deepEqual(progress(single, info, "AE"), ["待配置"]);
  single.fitting.rules["AE-101:left"] = { enabled: false };
  assert.deepEqual(progress(single, info, "AE-101"), ["待配置"]);
});

test("模型和价格缺口可叠加，待核对模型不会标为已完成", () => {
  assert.deepEqual(progress({ ...item, meshUrl: null, price: null }, info, "AE"), ["待建模", "待定价"]);
  assert.deepEqual(progress({ ...item, modelStatus: "pending" }, info, "AE"), ["待核对"]);
  assert.deepEqual(progress({ ...item, selectable: false, price: null }, info, "AE"), ["待核对"]);
});

test("无价权不从完善状态推算是否已定价，封面预览限制不算缺模型", () => {
  for (const price of [null, "1.00"]) {
    assert.deepEqual(progress({ ...item, price, priceHidden: true }, info, "AE"), []);
  }
  assert.deepEqual(progress({ ...item, meshUrl: null, modelStatus: "restricted" }, info, "AE"), []);
});

test("未匹配的价档优先提示核对，参考模型独立浏览，不从相同名称推定关联", () => {
  const rate = { ...item, name: "测试件", meshUrl: null, modelStatus: "unmatched" };
  const ref = { ...item, name: "测试件", selectable: false, targets: [], price: null };
  assert.deepEqual(progress(rate, info, "AE"), ["待核对", "待建模"]);
  assert.deepEqual(progress({ ...rate, targets: [] }, info, ""), ["待核对", "待建模"]);
  assert.equal(inZone(rate, info, "readonly"), false);
  assert.equal(inZone(ref, info, "readonly"), true);
  assert.equal(inZone(ref, info, "AE"), false);
  assert.deepEqual(progress(ref, info, "readonly"), ["待核对"]);
});
