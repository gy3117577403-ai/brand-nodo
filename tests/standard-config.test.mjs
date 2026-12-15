import assert from "node:assert/strict";
import { test } from "node:test";
import { adjustedPrice, configuration, describeRule, pricing, rulesIn, splitColumn, validPrice }
  from "../arc-segmented-control/src/standard-config.ts";

test("one pasted Excel column preserves intervening blanks and rejects adjacent cells", () => {
  assert.deepEqual(splitColumn("12.75\r\n\r\n 8.9 \r\n"), ["12.75", "", "8.9"]);
  for (const value of ["12\t88", "\t56", "24\t\r\n"]) assert.throws(() => splitColumn(value), /一列/);
  for (const value of ["0", "-1.00", ".01", "12.00001", "2e5", "12345678901"]) assert.equal(validPrice(value), false);
  for (const value of ["0.0001", " 16 ", "1234567890.1234"]) assert.equal(validPrice(value), true);
});

test("percentage adjustment rounds on the fourth decimal in both directions", () => {
  assert.equal(adjustedPrice("16.8123", "10"), "18.4935");
  assert.equal(adjustedPrice("0.0001", "-50"), "0.0001");
  assert.equal(adjustedPrice("0.0003", "+50"), "0.0005");
  assert.equal(adjustedPrice("18.75", "-3.5"), "18.0938");
  assert.equal(pricing({measure: "metre"}), "metre");
  assert.equal(pricing({pricing: "spec"}), "spec");
});

const info = { cabinetIndex: { AE: {active:true},
  "AE-101": {active:true, parent:"AE"}, "AE-202": {active:true, parent:"AE"} } };
const family = {target:"AE", mode:"standard", groups:[], qty:{type:"door", value:3}};
const special = {target:"AE-101", mode:"conditional", qty:{type:"fixed", value:1},
  groups:[[{field:"height", op:"<=", value:800}, {field:"base", op:"=", value:"no"}]]};
const item = {targets:["AE"], standard:{revision:1, rules:[family, special]}};

test("model-specific rules override a series and ignore retired assignments", () => {
  assert.deepEqual(rulesIn(item, info, "AE-101"), [special]);
  assert.deepEqual(configuration(item, info, "AE-202"), ["标配"]);
  assert.deepEqual(configuration(item, info, "AE"), ["标配", "条件标配"]);
  assert.deepEqual(configuration({...item, targets:[]}, info, "AE"), ["选配", "待设置"]);
  assert.deepEqual(configuration({...item, selectable:false}, info, ""), ["仅参考"]);
  assert.equal(describeRule(special, []), "柜高≤800 mm 且 配底座 无 · 每台 × 1");
});
