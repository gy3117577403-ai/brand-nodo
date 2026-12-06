import assert from "node:assert/strict";
import { test } from "node:test";
import fixtures from "./fixtures/workbench-data.js";
import { collectPipeline, currentProductionStep, groupProductionByStep } from "../arc-segmented-control/src/home-pipeline-data.ts";

const { productionOrders } = fixtures;

const project = (id, stage, amount) => ({
  id, stage, amount, name: id, updated: "2026-12-02", statusLabel: "原单状态"
});
const quote = (id, stage, unitPrice) => ({
  id, stage, unitPrice, customer: "试用客户", subject: id, quantity: 3,
  updated: "2026-12-03T10:00:00+08:00", statusLabel: "报价原状态", statusTone: "blue"
});

test("阶段按实际单据类型和状态归类，采购及已完成项目不计作在制或待回款", () => {
  const snapshot = collectPipeline([
    project("PRJ-1", "quote", 100), project("PRJ-2", "review", 40),
    project("PRJ-3", "claim", null), project("PRJ-4", "technical", 1.10),
    project("PRJ-5", "order", 1000), project("PRJ-6", "follow", 1000),
    project("PRJ-7", "closed", 1000)
  ], [quote("S1", "selection", null), quote("S2", "approved", 0.01), quote("S3", "sent", 0.22)], []);
  assert.deepEqual(snapshot.counts, { inquiry: 4, engineering: 2, quoted: 1, production: 0, payment: 0 });
  assert.equal(snapshot.total, 141.79);
  assert.equal(snapshot.rows.find(row => row.id === "PRJ-3").status, "原单状态");
  assert.equal(snapshot.rows.find(row => row.id === "PRJ-3").amount, null);
});

test("在制订单和管线阶段引用同一份生产单，进度依据实际工序数", () => {
  const done = { ...productionOrders[0], id: "MO-0", completed: productionOrders[0].steps.length };
  const snapshot = collectPipeline([], [], [...productionOrders, done]);
  assert.equal(snapshot.counts.production, 4);
  assert.equal(snapshot.openOrders.length, 4);
  assert.equal(snapshot.rows[0].id, snapshot.openOrders[0].id);
  assert.equal(snapshot.rows[0].status, "折弯");
  assert.equal(currentProductionStep(done), "已完工");
});

test("看板按当前工序归组，同工序按交期排列并排除已完工单", () => {
  const order = productionOrders[0];
  const earlier = { ...order, id: "MO-早交", due: "2026-12-06", steps: ["备料", "折弯", "终检"], completed: 1 };
  const undated = { ...order, id: "MO-未定", due: "" };
  const done = { ...order, id: "MO-完工", completed: order.steps.length };
  const { openOrders } = collectPipeline([], [], [...productionOrders, done, undated, earlier]);
  const groups = groupProductionByStep(openOrders);
  assert.deepEqual(groups.map(group => group.step), ["冲孔", "折弯", "装配", "终检"]);
  assert.deepEqual(groups.find(group => group.step === "折弯").orders, [earlier, order, undated]);
  assert.deepEqual(groups.flatMap(group => group.orders.map(row => row.id)).sort(), openOrders.map(row => row.id).sort());
  assert.deepEqual(groupProductionByStep([]), []);
});
