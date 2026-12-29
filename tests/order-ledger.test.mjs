import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeOwner, arrange, deadline, deliveryInfo, emptyFilters, matches, orderProducts, overview, sortOrders, statusKnown
} from "../arc-segmented-control/src/order-ledger/data.ts";
import { productionBoardCards } from "../sales-workbench/arc-segmented-control/src/production-board-data.ts";

const stages = { sales: { label: "已转单" }, technical: { label: "技术处理中" }, closed: { label: "已完成" } };
const person = (key, name) => name || ({ zhou: "周临", lin: "林予安" })[key] || key || "";
const order = { id: "PO-98", customer: "榕影机柜", name: "东区增容", stage: "technical", owner: "lin",
  currentNode: "校图", due: "2026-12-13", sourceQuote: { code: "S00048", version: "V2" },
  lines: [{ name: "双门柜", specification: "AE-202", quantity: 5, unit: "台" }], handoff: { technicalOwner: "zhou" } };
const hit = (row, query, extra = {}) => matches(row, { query, filters: { ...emptyFilters, ...extra } }, stages, person);

test("生产看板按订单和合同事实归入五阶段，并区分质检和实际入库", () => {
  const cards = productionBoardCards([
    { ...order, id: "未签", stage: "sales" },
    { ...order, id: "设计", handoff: { drawingDue: "2026-12-22" }, stage: "technical" },
    { ...order, id: "排产", stage: "production", work: { production: { state: "waiting", start: "2026-12-24" } } },
    { ...order, id: "生产", due: "2026-12-22", stage: "production", currentNode: "折弯中",
      work: { production: { state: "working" } } },
    { ...order, id: "质检", stage: "quality", currentNode: "质检中" },
    { ...order, id: "历史发货", stage: "closed" },
    { ...order, id: "已入库", stage: "delivery",
      work: { production: { state: "qualified", stockedOn: "2026-12-21" } } },
    { ...order, id: "作废", stage: "technical", cancelled: true },
  ], [{ id: "已签未下单", signedOn: "2026-12-12", href: "/contract" }], "2026-12-22");
  const byId = Object.fromEntries(cards.map(card => [card.id, card]));
  assert.deepEqual(Object.fromEntries(Object.entries(byId).map(([id, card]) => [id, card.stage])), {
    设计: "design", 排产: "schedule", 生产: "production", 质检: "production",
    历史发货: "stock", 已入库: "stock", 已签未下单: "order"
  });
  assert.equal(byId.生产.label, "下料折弯");
  assert.equal(byId.生产.step, "下料折弯");
  assert.equal(byId.质检.step, undefined);
  assert.equal(byId.生产.alerts[0].tone, "late");
  assert.equal(byId.设计.alerts[0].tone, "soon");
  assert.equal(byId.历史发货.label, "入库记录待补");
  assert.equal(byId.已入库.facts[0].value, "2026-12-21");
  assert.equal(byId.已签未下单.alerts[0].tone, "late");
});

test("生产看板按实际工序分列，兼容只保存旧工序名称的订单", () => {
  const stepNames = ["下料折弯", "焊接", "喷涂", "装配"];
  const rows = stepNames.map((step, index) => ({
    ...order, id: step, stage: "production", currentNode: "生产中",
    work: { production: { state: "working", stepNames, steps: stepNames.slice(0, index).map(label => ({ label })) } },
  }));
  rows.push({ ...order, id: "旧单", stage: "production", currentNode: "喷粉中" });
  const cards = productionBoardCards(rows, [], "2026-12-12");
  assert.deepEqual(cards.map(card => card.step), [...stepNames, "喷涂"]);
});

test("业务概览按产品明细显示和排序", () => {
  const cabinet = { ...order, id: "PO-BA", name: "Z", lines: [{ name: "B 柜" }, { name: " B 柜 " }, { code: "AE-2" }] };
  const enclosure = { ...order, id: "PO-AA", name: "A", lines: [{ name: "A 箱" }] };
  const missing = { ...order, lines: [] };
  assert.equal(orderProducts(cabinet), "B 柜、AE-2");
  assert.equal(orderProducts(missing), "");
  const sort = { key: "name", direction: -1 };
  assert.deepEqual(sortOrders([missing, enclosure, cabinet], sort, stages, person, "overview"),
    [cabinet, enclosure, missing]);
});

test("nodo · 多词跨客户、报价版次、产品型号、当前节点和人员，全部命中才返回", () => {
  assert.ok(hit(order, "  榕影  ae-202　s00048 V2 校图 周临 林予安 "));
  assert.ok(!hit(order, "榕影 AE-203"));
  assert.ok(hit(order, "po-98", { owner: "lin", actor: "zhou", node: "校图" }));
  assert.ok(!hit(order, "", { actor: "lin" }));
});

test("nodo · 交期包含首尾两天，缺少交期不匹配日期条件", () => {
  const dates = { from: order.due, through: order.due };
  assert.ok(hit(order, "", dates));
  assert.ok(!hit({ ...order, due: "" }, "", dates));
  assert.ok(!hit(order, "", { from: "2026-12-14" }));
  assert.ok(!hit(order, "", { through: "2026-12-12" }));
});

test("nodo · 待我处理采用当前在办人员，历史节点和已完成订单不认领", () => {
  const node = { label: "校图", startedAt: "2026-12-10", owner: "one" };
  const row = { ...order, currentOwner: "other", activity: [node, { ...node, owner: "two", startedAt: "2026-12-11" },
    { ...node, owner: "three", startedAt: "2026-12-12", completedAt: "2026-12-12" }] };
  assert.equal(activeOwner(row, stages), "two");
  assert.equal(activeOwner({ ...row, stage: "closed" }, stages), "");
  assert.equal(activeOwner(order, stages), "zhou");
  assert.equal(activeOwner({ ...order, stage: "production" }, stages), "");
  assert.equal(activeOwner({ ...order, stage: "sales" }, stages), "");
  assert.equal(activeOwner({ ...order, stage: "sales", currentOwner: "lin" }, stages), "lin");
});

test("nodo · 北京日期今天至第六天，跨月、超期、无交期、已关闭分别显示", () => {
  const when = (due, stage = "sales") => deadline({ due, stage }, "2026-12-30");
  assert.equal(when("2026-12-30").text, "今天到期");
  assert.equal(when("2027-01-05").tone, "soon");
  assert.equal(when("2027-01-06").tone, "");
  assert.equal(when("2026-12-28").text, "逾期 2 天");
  assert.equal(when("").text, "交货日期待确认");
  assert.equal(when("2026-12-25", "closed").text, "");
});

test("nodo · 编号自然排序，金额按数值，缺失始终在末尾，等值保持原顺序", () => {
  const rows = [{ id: "PO-10", amount: 18 }, { id: "PO-2", amount: 105 }, { id: "PO-3", amount: 18 },
    { id: "PO-11" }, { id: "PO-12", amount: 0 }];
  const sorted = (key, direction) => sortOrders(rows, { key, direction }, stages, person).map(item => item.id);
  assert.deepEqual(sorted("id", 1), ["PO-2", "PO-3", "PO-10", "PO-11", "PO-12"]);
  assert.deepEqual(sorted("amount", 1), ["PO-12", "PO-10", "PO-3", "PO-2", "PO-11"]);
  assert.deepEqual(sorted("amount", -1), ["PO-2", "PO-10", "PO-3", "PO-12", "PO-11"]);
  assert.equal(rows[0].id, "PO-10");
});

test("nodo · 发货与签收分开，单位混杂、超出订单或数据缺失不绘制比例", () => {
  const row = { ...order, delivery: { shipped: 2, received: 1 } };
  assert.equal(deliveryInfo(row).percent, 40);
  assert.equal(deliveryInfo(row).signed, "已签收 1 台");
  assert.equal(deliveryInfo({ ...row, lines: [...row.lines, { unit: "件", quantity: 3 }] }).percent, null);
  assert.equal(deliveryInfo({ ...row, delivery: { shipped: 6 } }).percent, null);
  assert.equal(deliveryInfo(order).percent, null);
  assert.equal(deliveryInfo({ ...order, delivery: { shipped: 0 } }).percent, 0);
});

test("nodo · 无记录和可判断的零值区分", () => {
  for (const key of ["invoice", "plan", "change", "ship", "partial", "drawing-overdue"]) {
    assert.equal(statusKnown(order, key), false, key);
  }
  assert.equal(statusKnown({ ...order, delivery: { batches: [] } }, "plan"), true);
  assert.equal(statusKnown(order, "invoice", { settledAmount: 0, invoicedAmount: 0 }), true);
  assert.equal(statusKnown({ ...order, changes: [] }, "change"), true);
});

test("nodo · 列设置去重、限宽，忽略失效字段并保留后续新增字段", () => {
  const result = arrange(overview, [{ key: "amount", width: 592 }, { key: "obsolete", width: 130 },
    { key: "name", width: 10, hidden: true }, { key: "amount", width: 152 }]);
  assert.equal(result.length, overview.length);
  assert.equal(result[0].key, "amount");
  assert.equal(result[0].width, 380);
  assert.equal(result[1].width, 100);
  assert.ok(result[1].hidden);
  assert.equal(overview[0].key, "name");
});

test("nodo · 混合计量单位分别统计发齐和签齐的明细", () => {
  const info = deliveryInfo({ ...order, lines:[{unit:"台",quantity:2},{unit:"件",quantity:3}],
    delivery:{batches:[{}],items:[{ordered:2,sent:2,accepted:1},{ordered:3,sent:3,accepted:3}]} });
  assert.deepEqual(info,{label:"发齐 2 / 2 项",signed:"签齐 1 / 2 项",detail:"",percent:null});
});

test("订单进度按交期状态筛选，使用列表同一业务日期", () => {
  const shown = (due, commitment, extra = {}, filters = {}) => matches({ ...order, due, ...extra },
    { fields: "progress", query: "", filters: { ...emptyFilters, commitment, ...filters } }, stages, person, "2026-12-29");
  assert.equal(shown("2026-12-28", "late"), true);
  assert.equal(shown("2026-12-29", "late"), false);
  assert.equal(shown("2026-12-28", "soon"), false);
  assert.equal(shown("2026-12-29", "soon"), true);
  assert.equal(shown("2027-01-04", "soon"), true);
  assert.equal(shown("2027-01-05", "soon"), false);
  assert.equal(shown("2026-12-29", "soon", {}, { from: "2026-12-30" }), false);
  for (const state of ["late", "soon"]) {
    assert.equal(shown("", state), false);
    const due = state === "late" ? "2026-12-28" : "2026-12-29";
    assert.equal(shown(due, state, { stage: "closed" }), false);
    assert.equal(shown(due, state, { commitmentPending: true }), false);
    assert.equal(shown(due, ""), true);
  }
});
