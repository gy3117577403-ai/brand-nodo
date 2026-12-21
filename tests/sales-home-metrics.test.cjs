const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const home = vm.createContext({
  URL, URLSearchParams,
  getSalesQuoteFlow: () => ({ current: 2, completed: 2, steps: ["选型", "核算", "批准", "发出"] }),
  location: { href: "http://127.0.0.1/" },
  salesRecordUrl: (quote, line, follow) => new URL("?quote=" + quote.id + (follow ? "#customer-followup" : ""), "http://127.0.0.1/"),
  formatQueueDate: value => value,
});
vm.runInContext(readFileSync(join(__dirname, "../sales-workbench/workbench-home.js"), "utf8"), home);

const now = Date.parse("2026-12-10T18:00:00Z");
const ownTask = { id: "Q1", assignee: "lin", stageHref: "?quote=Q1" };
const otherTask = { id: "Q2", assignee: "chen", stageHref: "?quote=Q2" };
const seed = {
  now,
  currentOwner: "lin",
  todoTasks: [],
  todoExamples: [],
  sentQuotes: [],
  available: true,
};

test("销售待办指标随处理人范围变化，并排除已办结事项", () => {
  const todoTasks = [ownTask, otherTask, { ...ownTask, id: "Q3", flow: { completed: 1, steps: ["批准"] } }];
  for (const [todoScope, count] of [["all", "2"], ["mine", "1"], ["waiting", "1"]]) {
    const rows = home.getSalesTodoSummary({ ...seed, todoTasks }).groups[todoScope];
    assert.equal(String(rows.length), count);
    assert.equal(rows[0].stageHref, todoScope === "waiting" ? "?quote=Q2" : "?quote=Q1");
  }
});

function tasks(options) {
  return home.getHomeWorkbenchTasks({ now, projects: [], quotes: [], people: {}, currentOwner: "lin", ...options });
}
test("团队审批按可办理的记录分派，个人送审仅看进度", () => {
  const quote = { id: "Q1", stage: "approval", ownerId: "seller-id", customer: "客户", subject: "产品" };
  const review = { ...quote, teamRead: true, reviewHref: "?role=sales&scope=all&queue=approval&ledgerQuote=quote-id" };
  for (const currentOwner of ["reviewer-a", "reviewer-b"]) {
    const todoTasks = tasks({ currentOwner, quotes: [review] });
    const { groups } = home.getSalesTodoSummary({ ...seed, currentOwner, todoTasks });
    assert.equal(groups.mine.length, 1);
    assert.equal(groups.mine[0].approvalStep, "review");
    assert.equal(groups.waiting.length, 0);
    const route = new URL(groups.mine[0].stageHref);
    assert.equal(route.searchParams.get("ledgerQuote"), "quote-id");
    assert.equal(route.searchParams.get("queue"), "approval");
  }
  for (const currentOwner of ["seller-id", "sales-supervisor"]) {
    const [task] = tasks({ currentOwner, quotes: [{ ...quote, ownerId: currentOwner }] });
    assert.equal(task.assignee, "approval");
    assert.equal(new URL(task.stageHref).searchParams.get("quote"), quote.id);
  }
});

test("报价整单选型后只计一条待提交审核，提交后沿用同一待办标识", () => {
  const quote = { id: "Q1", stage: "selection", ownerId: "lin", intake: { kind: "quote", requestId: "R" } };
  const quoteItems = statuses => tasks({ quotes: [{ ...quote,
    selection: { lines: statuses.map((status, i) => ({ key: "L" + i, status })) } }] });
  assert.equal(home.getSalesTodoSummary({ ...seed, todoTasks: quoteItems(["confirmed", "draft"]) }).groups.all.length, 0);
  const [ready] = quoteItems(["confirmed", "confirmed"]);
  const [pending] = tasks({ quotes: [{ ...quote, stage: "approval" }] });
  assert.equal(ready.id, pending.id);
  assert.equal(ready.activity, "approval");
  assert.equal(ready.approvalStep, "submit");
  assert.equal(pending.approvalStep, "review");
  assert.equal(pending.label, "待主管审核");
});

function counts(todoTasks, todoScope = "all", todoExamples = []) {
  const { groups } = home.getSalesTodoSummary({ ...seed, todoTasks, todoExamples });
  const rows = groups[todoScope];
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  assert.equal(groups.all.length, groups.mine.length + groups.waiting.length);
  // Deadline badges belong to rows. They never add items or create separate cards.
  const count = bucket => rows.filter(task => task.alert?.bucket === bucket).length;
  return [rows.length, count("near"), count("overdue")];
}

test("按北京时间划分临期和逾期，保留未来跟进，范围及示例与列表一致", () => {
  const recordedAt = "2026-12-09T10:35:00+08:00";
  const sentQuotes = ["2026-12-10T17:59:00Z", "2026-12-10T18:00:00Z", "2026-12-11T15:59:00Z",
    "2026-12-14T15:59:00Z", "2026-12-14T16:00:00Z", "无"].map((nextAt, i) => ({
    id: "Q" + i, ownerId: i < 3 ? "lin" : "chen", versionId: "V" + i, nextFollowup: { nextAt, recordedAt }
  }));
  const rows = tasks({ sentQuotes });
  assert.deepEqual(counts(rows), [5, 3, 1]);
  assert.deepEqual(counts(rows, "mine"), [3, 2, 1]);
  assert.deepEqual(counts(rows, "waiting"), [2, 1, 0]);
  assert.deepEqual(counts(rows.slice(0, 2), "all", rows.slice(2)), [5, 3, 1]);
  for (const [i, task] of rows.entries()) {
    assert.equal(task.deadlineAt, Date.parse(sentQuotes[i].nextFollowup.nextAt));
    assert.equal(task.updatedAt, Date.parse(recordedAt));
    assert.equal(new URL(task.stageHref).hash, "#customer-followup");
  }
  assert.equal(rows[0].alert.label, "已逾期");
  assert.equal(rows[1].alert.label, "今日到期");
  assert.equal(rows[3].alert.label, "还有 3 天");
  assert.equal(rows[4].alert, undefined);
});

test("同版跟进和报价到期合为一项，优先提示更早的期限，不同版本分开", () => {
  const quote = { id: "Q", versionId: "v1", validUntil: "2026-12-13", nextFollowup: { nextAt: "2026-12-10" } };
  const rows = tasks({ sentQuotes: [quote, quote, { ...quote, versionId: "v2", nextFollowup: null },
    { ...quote, versionId: "v3", customerOutcome: "lost" }] });
  assert.deepEqual(counts(rows), [2, 1, 1]);
  assert.match(rows[0].label, /跟进.*报价到期/);
  assert.equal(rows[0].alert.label, "已逾期 1 天");
  assert.equal(new URL(rows[1].stageHref).hash, "");
});

test("完全转单不再提示报价到期，部分转单、作废订单和不同版本不误消除", () => {
  const lines = [{name:"机柜",quantity:2,unit:"台"},{name:"安装板",quantity:4,unit:"件"}];
  const sentQuotes = [{ id:"Q", versionId:"v2", approved:{ lineCount:2, firstLine:lines[0] }, validUntil:"2026-12-11" }];
  const order = { id:"A", sourceQuote:{versionId:"v2"}, lines };
  const check = orders => counts(tasks({sentQuotes, orders, versionLines: () => lines}));
  assert.deepEqual(check([order]), [0,0,0]);
  assert.deepEqual(check([{...order, lines:[lines[0]]}]), [1,1,0]);
  assert.deepEqual(check([{...order, lines:[lines[0]]}, {...order, id:"B", lines:[lines[1]]}]), [0,0,0]);
  assert.deepEqual(check([{...order, sourceQuote:{versionId:"v3"}}]), [1,1,0]);
  assert.deepEqual(check([{...order, cancelled:true}]), [1,1,0]);
});

const risk = (kind, ref, due, area="execution") => ({kind,ref,due,area,uid:kind+"."+ref});
const todo = (key, id="A") => ({
  id:"order:"+id+":"+key, docCode:id, assignee:"lin", category:"订单", activity:"order",
  label:key, href:"?project="+id+"&orderTask="+key
});

test("交期、分批预警、履约待办和独立交付记录只计一次，保留审批，定位最早未完成批次", () => {
  const alerts = [risk("交付临期","promise","2026-12-12"), risk("交付逾期","B","2026-12-09")];
  const order = { id:"A", owner:"lin", due:"2026-12-12", work:{risks:alerts} };
  const rows = tasks({ orders:[order], orderTasks:[todo("review"),todo("execution.promise"),todo(alerts[1].uid)],
    deliveryRisks:[{orderId:"A",due:"2026-12-12"}] });
  assert.deepEqual(counts(rows), [2,0,1]);
  assert.equal(new URL(rows[1].stageHref).searchParams.get("orderTask"), "execution.B");
  assert.equal(rows[1].alert.label, "交付异常 · 已逾期 2 天");
  assert.deepEqual(counts(tasks({ orders:[{...order,work:{delivered:true}}, {...order,id:"B",stage:"closed"},
    {...order,id:"C",work:{},delivery:{batches:[{complete:true}],items:[{planned:2,ordered:2}]}}] })), [0,0,0]);
});

test("同一订单不同办理环节保留，同一发货异常不重复，发生日期不当作办理期限", () => {
  const risks = [risk("交付异常","S","2026-12-10"),risk("生产延期","production","2026-12-10"),
    risk("技术延期","TH-1","2026-12-10"),risk("整改延期","RC-1","2026-12-09")];
  const rows = tasks({orders:[{id:"A",owner:"lin",work:{risks}}],
    orderTasks:[todo("execution.production"),todo("TH-1"),todo("RC-1"),todo(risks[0].uid),todo(risks[1].uid)]});
  assert.deepEqual(counts(rows), [3,0,2]);
  assert.equal(rows.find(t=>t.id.endsWith("execution.S")).alert.label,"交付异常");
});

test("客诉台账、履约风险和系统待办合并为一条客诉，已关闭客诉移除", () => {
  const item = { id:"KS-1", orderId:"A", owner:"chen", status:"处理中", due:"2026-12-10" };
  const overdue = risk("客诉逾期",item.id,item.due,"updates");
  const data = {orders:[{id:"A",work:{risks:[overdue],cases:[item]}}], orderTasks:[todo(overdue.uid)]};
  const rows = tasks({...data, complaints:[item]});
  assert.deepEqual(counts(rows),[1,0,1]);
  assert.deepEqual(counts(rows,"mine"),[0,0,0]);
  assert.equal(rows[0].activity,"complaint");
  assert.equal(new URL(rows[0].stageHref).searchParams.get("complaint"),item.id);
  assert.deepEqual(counts(tasks({...data,complaints:[{...item,status:"已关闭"}]})), [0,0,0]);
  assert.deepEqual(counts(tasks({complaints:[{...item,due:"2026-12-12"}]})),[1,1,0]);
  const assigned = { ...item, status:"待验证", verification:{ department:"技术", person:"lin", personName:"林工" } };
  const [verification] = tasks({ complaints:[item], complaintVerifications:[assigned] });
  assert.equal(verification.verificationAction,true);
  assert.equal(verification.assignee,"lin");
  assert.equal(verification.label,"待客户确认");
  assert.equal(tasks({ complaintVerifications:[assigned] }).length,1);
});

test("待发货合并同单交付预警，发齐后才切换到待开票", () => {
  const batch = { id: "DP-1", due: "2026-12-10", items: { 0: { planned: 2, sent: 0 } } };
  const order = { id: "P", name: "订单", customer: "客户", owner: "lin", stage: "delivery",
    work: { ops: ["ship", "invoice"], operators: { dispatcher: "lin" } },
    delivery: { batches: [batch], shipments: [] }, finance: { total: 12000, billed: 0 } };
  const before = tasks({ orders: [order], deliveryRisks: [{ orderId: "P", due: "2026-12-11" }] });
  assert.equal(before.length, 1);
  assert.equal(before[0].activity, "shipment");
  assert.equal(before[0].label, "待发货");
  assert.equal(before[0].alert.bucket, "overdue");
  assert.equal(new URL(before[0].stageHref).searchParams.get("orderTask"), "execution.DP-1");
  const partial = { ...order, delivery: { complete: false, batches: [{ ...batch, items: { 0: { planned: 2, sent: 1 } } }],
    shipments: [{ id: "FH-1" }] } };
  const after = tasks({ orders: [partial] });
  assert.equal(after.length, 1);
  assert.equal(after[0].activity, "shipment");
  const shipped = { ...order, delivery: { complete: true, batches: [{ ...batch, items: { 0: { planned: 2, sent: 2 } } }],
    shipments: [{ id: "FH-1" }, { id: "FH-2" }] } };
  const invoices = tasks({ orders: [shipped] });
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].activity, "invoice");
  assert.equal(new URL(invoices[0].stageHref).searchParams.get("view"), "order-finance");
  assert.equal(tasks({ orders: [{ ...shipped, finance: { total: 12000, billed: 12000 } }] })
    .some(task => task.activity === "invoice"), false);
  const fullyShipped = { ...shipped, work: { ops: ["invoice"], delivered: true }, delivery: { shipments: [{ id: "FH-1" }] } };
  assert.equal(tasks({ orders: [fullyShipped] })[0].activity, "invoice");

  const qualified = { ...order, currentOwner: "lin", due: "2026-12-10", work: {
    phase: "done", production: { state: "qualified" }, ops: ["plan"], operators: { dispatcher: "dispatcher" }
  }, delivery: { batches: [], items: [{ planned: 0, ordered: 2 }] } };
  const ready = tasks({ orders: [qualified], orderTasks: [todo("execution.promise", "P")] });
  assert.equal(ready.length, 1);
  assert.equal(ready[0].activity, "shipment");
  assert.equal(ready[0].label, "待发货");
  assert.equal(ready[0].assignee, "lin");
  assert.equal(new URL(ready[0].stageHref).searchParams.get("orderTask"), "execution.promise");
  assert.equal(new URL(ready[0].stageHref).searchParams.get("project"), "P");
});

test("待出图和待生产显示当前环节并合并同单预警", () => {
  const drawing = { id: "TH-1", type: "handoff", state: "active" };
  const late = risk("技术延期", drawing.id, "2026-12-09");
  const productionRisk = risk("生产延期", "production", "2026-12-10");
  const orders = [
    { id: "A", stage: "technical", work: { tasks: [drawing], risks: [late] } },
    { id: "B", stage: "production", work: {
      production: { state: "waiting", end: "2026-12-10" }, risks: [productionRisk], operators: { factory: "factory-user" }
    } },
    { id: "C", stage: "production", work: { production: { state: "working" } } },
    { id: "D", stage: "technical", work: { local: true, phase: "done" }, owner: "lin" },
    { id: "E", stage: "technical", work: { tasks: [{ ...drawing, state: "returned" }] } },
  ];
  const rows = tasks({ orders, orderTasks: [todo("TH-1"), todo("execution.production", "B"),
    todo(productionRisk.uid, "B"), todo("execution.production", "C"), todo("TH-1", "E")] });
  const forStage = activity => Array.from(rows.filter(task => task.activity === activity), task => task.docCode);
  assert.deepEqual(forStage("drawing"), ["A"]);
  assert.deepEqual(forStage("production"), ["B", "C", "D"]);
  assert.deepEqual(forStage("order"), ["E"]);
  const production = rows.find(task => task.docCode === "B");
  assert.equal(production.assignee, "factory-user");
  assert.equal(production.flow.steps[production.flow.current], "待接收");
  assert.equal(rows.find(task => task.docCode === "C").label, "下料");
  assert.equal(rows.find(task => task.docCode === "A").label, "出图中");
  assert.equal(new URL(production.stageHref).searchParams.get("orderTask"), "execution.production");
  assert.equal(new URL(rows.find(task => task.docCode === "A").stageHref).searchParams.get("orderTask"), "execution.TH-1");
});

test("质检事项复用生产交接记录，交期预警只计一次", () => {
  const order = { id:"A", owner:"lin", currentOwner:"inspect-user", stage:"quality", due:"2026-12-10",
    work:{ production:{ state:"quality" }, operators:{ inspector:"inspect-user" } } };
  const existing = { ...todo("execution.production"), deadlineAt: Date.parse("2026-12-10T15:59:59Z") };
  const rows = tasks({ orders:[order], orderTasks:[existing] });
  assert.deepEqual(counts(rows), [2,0,1]);
  const [inspection] = rows.filter(task => task.activity === "quality");
  assert.equal(inspection.id, existing.id);
  assert.equal(inspection.assignee, "inspect-user");
  assert.equal(inspection.label, "待接收");
  order.work.production.qualityStarted = "2026-12-08T02:00:00Z";
  assert.equal(tasks({ orders:[order], orderTasks:[existing] }).find(task => task.activity === "quality").label, "质检中");
  assert.equal(inspection.alert, undefined);
});

test("订单待提交、主管审核和退回修改按责任阶段分类", () => {
  const values = [
    [{ phase:"draft", actions:["submit"] }, "order", "approval", "submit"],
    [{ phase:"review" }, "review", "approval", "review"],
    [{ phase:"returned", actions:["submit"] }, "order", "revision", undefined],
  ];
  for (const [work, key, activity, approvalStep] of values) {
    const [item] = tasks({ orders:[{id:"A", owner:"lin", work}], orderTasks:[todo(key)] });
    assert.equal(item.activity, activity);
    assert.equal(item.approvalStep, approvalStep);
  }
});

test("发出的报价等待反馈时显示待办，已有客户结论且没有排期时移除", () => {
  const quote = { id:"Q", versionId:"v1", stage:"sent", ownerId:"lin" };
  const [item] = tasks({ sentQuotes:[quote] });
  assert.equal(item.activity, "followup");
  assert.equal(item.label, "等待客户反馈");
  assert.equal(tasks({ sentQuotes:[{...quote, customerOutcome:"won"}] }).length, 0);
  assert.equal(tasks({ sentQuotes:[{...quote, customerOutcome:"lost"}] }).length, 0);
});

test("真实空列表和数据暂不可用分别显示零和横线", () => {
  assert.equal(home.getSalesTodoSummary(seed).known, true);
  assert.equal(home.getSalesTodoSummary(seed).groups.all.length, 0);
  assert.equal(home.getSalesTodoSummary({ ...seed, available: false }).known, false);
});

test("版本一致的导入订单允许简称及型号移入规格，缺件、数量不足或图纸版本不符仍提示", () => {
  const lines = [
    {name:"AE-202 双门控制柜",specification:"1120 × 350 × 850 mm",revision:"B1",unit:"台",quantity:2},
    {name:"端子安装板",specification:"SPCC · 1.5 mm",revision:"A1",unit:"件",quantity:4}
  ];
  const cabinet = {name:"双门控制柜",specification:"AE-202 · 1120 × 350 × 850",drawingVersion:"B1",unit:"台",quantity:2};
  const plate = {name:"安装板",specification:"SPCC · 1.5 mm",drawingVersion:"A1",unit:"件",quantity:4};
  const sentQuotes = [{ id:"Q", versionId:"v2", approved:{lineCount:2}, validUntil:"2026-12-12" }];
  const check = items => counts(tasks({sentQuotes, orders:[{id:"A",sourceQuote:{versionId:"v2"},lines:items}],versionLines:()=>lines}));
  assert.deepEqual(check([cabinet,plate]),[0,0,0]);
  assert.deepEqual(check([cabinet]),[1,1,0]);
  assert.deepEqual(check([cabinet,{...plate,quantity:3}]),[1,1,0]);
  assert.deepEqual(check([cabinet,{...plate,drawingVersion:"A2"}]),[1,1,0]);
  assert.deepEqual(check([{...cabinet,specification:"AE-303 · 1120 × 350 × 850"},plate]),[1,1,0]);
});

test("示例不能与真实待办重复计数，正式任务优先", () => {
  assert.deepEqual(counts([ownTask],"all",[{...ownTask, isExample:true,alert:{bucket:"near"}}]),[1,0,0]);
});

test("销售只保留开票操作与凭证，回款逾期不进入待办和预警，原始订单保持不变", () => {
  const late = risk("回款逾期","P","2026-12-09","finance");
  const delivery = risk("交付逾期","B","2026-12-09");
  const order = {id:"A",work:{risks:[late,delivery], todos:[{uid:late.uid},{uid:delivery.uid}],
    ops:["payment","installment","invoice","reverse"],entries:[{kind:"payment"},{kind:"invoice"}]}};
  const view = home.salesInvoiceOrder(order);
  assert.deepEqual(view.work.ops,["invoice","reverse"]);
  assert.deepEqual(view.work.entries,[{kind:"invoice"}]);
  assert.deepEqual(view.work.risks,[delivery]);
  assert.deepEqual(view.work.todos,[{uid:delivery.uid}]);
  assert.equal(order.work.risks.length,2);
  assert.equal(order.work.entries.length,2);
  const rows = tasks({orders:[order],orderTasks:[todo(late.uid),todo(delivery.uid)]});
  assert.equal(rows.length,1);
  assert.equal(rows[0].label,"订单交付");
});
