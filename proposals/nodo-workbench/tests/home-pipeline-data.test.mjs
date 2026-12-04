import assert from "node:assert/strict";
import { test } from "node:test";
import { currentOrderLane, currentProductionStep, preparationExamples, productionFlow, productionOrders } from "../arc-segmented-control/src/home-pipeline-data.ts";

test("订单按当前部门或工序归位，已完工记录没有活动列", () => {
  assert.deepEqual(productionFlow.map(step => step.label), ["下料", "折弯", "焊接", "装配"]);
  assert.deepEqual(preparationExamples.map(currentOrderLane), ["sales", "technical"]);
  assert.deepEqual(productionOrders.map(currentOrderLane), ["bending", "assembly", "cutting", "quality"]);
  assert.equal(currentOrderLane({ ...productionOrders[0], completed: 3 }), "welding");
  const done = { ...productionOrders[0], id: "MO-0", completed: productionOrders[0].steps.length };
  assert.equal(currentOrderLane(done), undefined);
  assert.equal(currentProductionStep(productionOrders[0]), "折弯");
  assert.equal(currentProductionStep(done), "已完工");
});
