const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const home = vm.createContext({
  URL, URLSearchParams,
  getSalesQuoteFlow: () => ({ current: 2, completed: 2, steps: ["选型配置", "核算", "批准", "发出"] }),
  location: { href: "http://127.0.0.1/" },
  salesRecordUrl: (quote, line, follow) => new URL("?quote=" + quote.id + (line ? "&line=" + line : "") + (follow ? "#customer-followup" : ""), "http://127.0.0.1/"),
  workspaceDestination: entries => "http://127.0.0.1/?" + new URLSearchParams(entries),
  formatQueueDate: value => value,
  salesQuoteAmount: quote => quote.amountCents / 100,
});
const sales = vm.createContext({ URL, document: { getElementById: () => ({ addEventListener() {} }) }, location: new URL("http://127.0.0.1/") });
vm.runInContext(readFileSync(join(__dirname, "../sales-workbench/workbench-sales.js"), "utf8"), sales);
home.quoteDraftStep = sales.quoteDraftStep;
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

test("投标预警进入负责人的通知，达到截标时间重新提醒，开标按北京时间当天提示", () => {
  const lead = { id: "SJ-BID", owner: "lin", stage: "intent", customer: "测试招标单位", project: "柜体项目", quotes: [],
    publicTender: { deadline: "2026-12-11T09:00", opening: "2026-12-11T10:00" } };
  const notify = time => Array.from(home.getWorkspaceNotifications([], {
    records: [lead, { ...lead, id: "SJ-OTHER", owner: "chen" }, { ...lead, id: "SJ-CLOSED", stage: "lost" }],
    quotes: []
  }, "lin", Date.parse(time + "+08:00")));
  assert.equal(notify("2026-12-10T08:59").length, 0);
  const [near] = notify("2026-12-10T09:00");
  assert.equal(near.title, "投标截标临期");
  assert.equal(new URL(near.href).searchParams.get("opportunity"), lead.id);
  const [overdue, opening] = notify("2026-12-11T09:00");
  assert.equal(overdue.title, "已截标 · 未提交");
  assert.notEqual(overdue.id, near.id);
  assert.equal(opening.title, "开标提醒");
  assert.match(opening.detail, /北京时间.*2026-12-11 10:00/);
  assert.equal(notify("2026-12-12T00:00").some(item => item.title === "开标提醒"), false);
});

test("线索关联投标询单后通知只指向原单，提交后保留开标提醒", () => {
  const bid = { id: "bid-uuid", code: "S00012", customer: "测试招标单位", subject: "柜体项目", inquiryType: "投标",
    pendingBidDeadline: "2026-12-11T09:00", pendingBidOpening: "2026-12-11T10:00" };
  const data = { records: [{ id: "SJ-1", owner: "lin", stage: "intent", publicTender: { deadline: bid.pendingBidDeadline },
    quotes: [bid] }], quotes: [bid] };
  const instant = Date.parse("2026-12-11T08:00:00+08:00");
  const items = home.getWorkspaceNotifications([], data, "lin", instant);
  assert.deepEqual(Array.from(items, item => item.title), ["投标截标临期", "开标提醒"]);
  assert.ok(items.every(item => new URL(item.href).searchParams.get("rid") === bid.id));
  const submitted = { ...bid, pendingBidDeadline: null };
  assert.deepEqual(Array.from(home.getWorkspaceNotifications([], { ...data, quotes: [submitted] }, "lin", instant),
    item => item.title), ["开标提醒"]);
});

test("销售待办指标随处理人范围变化，并排除已办结事项", () => {
  const todoTasks = [ownTask, otherTask, { ...ownTask, id: "Q3", flow: { completed: 1, steps: ["批准"] } }];
  for (const [todoScope, count] of [["all", "2"], ["mine", "1"], ["waiting", "1"]]) {
    const rows = home.getSalesTodoSummary({ ...seed, todoTasks }).groups[todoScope];
    assert.equal(String(rows.length), count);
    assert.equal(rows[0].stageHref, todoScope === "waiting" ? "?quote=Q2" : "?quote=Q1");
  }
});

test("待办关联字段按真实单据和值取数，报价历史版本不会串用合同", () => {
  const oldQuote = { id: "S001", requestId: "quote", version: "V1", versionId: "v1", amountCents: 37500 };
  const newQuote = { ...oldQuote, version: "V2", versionId: "v2", amountCents: 48200,
    approved: { salesOrderId: "PO-1" } };
  const order = { id: "PO-1", contractNumber: "HT-1", due: "2026-12-29", amount: 520,
    sourceQuote: { code: "S001", versionId: "v2" } };
  const contract = { id: "HT-1", signedOn: "2026-12-16", amount: 518, relatedOrder: { id: "PO-1" } };
  const addFields = home.salesTodoFields({ orders: [order], contracts: [contract], quotes: [newQuote], sentQuotes: [oldQuote] });
  const fields = (category, docCode, version) => addFields({ category, docCode, version }).relatedFields;
  assert.equal(fields("订单", "PO-1").contractNumber, "HT-1");
  assert.equal(fields("订单", "PO-1").quoteNumber, "S001");
  assert.equal(fields("合同", "HT-1").orderAmount, 520);
  assert.equal(fields("合同", "HT-1").contractAmount, 518);
  assert.equal(fields("报价", "S001", "V2").deliveryDue, "2026-12-29");
  assert.equal(fields("报价", "S001", "V2").contractNumber, "HT-1");
  assert.equal(fields("报价", "S001", "V1").quoteAmount, 375);
  assert.equal(fields("报价", "S001", "V1").contractNumber, undefined);
  assert.equal(fields("报价", "S001", "V3").quoteAmount, undefined);
  assert.equal(fields("客诉", "PO-1").orderNumber, "");
});

test("多产品待办保留独立产品名，具体明细待办只用该明细的产品", () => {
  const order = { id: "PO-PRODUCT", lines: [{ name: "安装板" }, { name: "柜门、侧板组件" },
    { name: "安装板" }, { name: "  " }] };
  const addFields = home.salesTodoFields({ orders: [order], contracts: [], quotes: [], sentQuotes: [] });
  const task = { category: "订单", docCode: order.id };
  const orderTask = addFields(task);
  assert.deepEqual(Array.from(orderTask.productNames), ["安装板", "柜门、侧板组件"]);
  assert.equal(orderTask.lineName, "安装板、柜门、侧板组件");
  assert.deepEqual(Array.from(addFields({ ...task, lineName: "单独明细" }).productNames), ["单独明细"]);
});

test("待办用关联记录填合同编号，遇到多份合同记录保留空值", () => {
  const orders = [{ id: "PO-1" }, { id: "PO-2" }, { id: "PO-3", contractNumber: "HT-3" }];
  const contracts = [
    { id: "HT-1", relatedOrder: { id: "PO-1" } },
    { id: "HT-2", relatedOrders: [{ id: "PO-2" }, { id: "PO-3" }] },
    { id: "HT-3", relatedOrders: [{ id: "PO-2" }, { id: "PO-3" }] },
  ];
  const addFields = home.salesTodoFields({ orders, contracts, quotes: [], sentQuotes: [] });
  const fields = (category, docCode) => addFields({ category, docCode }).relatedFields;
  assert.equal(fields("订单", "PO-1").contractNumber, "HT-1");
  assert.equal(fields("订单", "PO-2").contractNumber, undefined);
  assert.equal(fields("订单", "PO-3").contractNumber, "HT-3");
  assert.equal(fields("合同", "HT-3").orderNumber, "PO-2、PO-3");
  assert.equal(fields("合同", "HT-3").orderAmount, undefined);
});

function tasks(options) {
  return home.getHomeWorkbenchTasks({ now, projects: [], quotes: [], people: {}, currentOwner: "lin", ...options });
}

test("工程变更直达本人报价的对应产品，不合并其他待选型项或重复生成待调价", () => {
  const line = i => ({ key: "L" + i, name: "产品" + i, status: "confirmed", revision: 4,
    engineering: { id: "T" + i, state: "working", inputRevision: 4,
      change: { id: "C" + i, state: "pending", created: "2026-12-10T17:00:00Z" } } });
  const list = (lines, extra = {}) => tasks({ quotes: [{
    id: "Q", stage: "selection", ownerId: "lin", intake: { kind: "quote", requestId: "R" },
    selection: { id: "R", ownerId: "lin", lines }, ...extra
  }] });
  const mixed = list([line(1), { key: "L2", name: "第二项", status: "draft" }]);
  assert.equal(mixed.length, 2);
  const [review, draft] = mixed;
  assert.equal(review.approvalStep, "review");
  assert.equal(review.assignee, "lin");
  assert.equal(review.quoteEngineeringChange, true);
  assert.equal(review.salesRecord, undefined);
  const params = new URL(review.stageHref).searchParams;
  assert.equal(params.get("line"), "L1");
  assert.equal(params.get("engineeringChange"), "C1");
  assert.equal(params.get("quoteStep"), "configuration");
  assert.equal(new URL(draft.stageHref).searchParams.get("line"), "L2");
  assert.equal(draft.label, "待选型");
  const both = list([line(1), line(2)]);
  assert.deepEqual(Array.from(both, task => task.lineKey), ["L1", "L2"]);
  assert.equal(new Set(both.map(task => task.id)).size, 2);
  for (const override of [{ teamRead: true }, { versionId: "V01" },
    { selection: { ownerId: "other", lines: [line(1)] } }]) {
    assert.ok(!list([line(1)], override).some(task => task.quoteEngineeringChange));
  }
  const inactive = line(1);
  inactive.engineering.change.state = "returned";
  assert.equal(list([inactive])[0].label, "待调价");
  assert.ok(!list([{ ...line(1), revision: 5 }]).some(task => task.quoteEngineeringChange));
});

test("已报价、赢单、输单和搁置按真实单据状态归类", () => {
  const quote = (id, fields = {}) => ({ id, requestId: id, versionId: id + "-v2", stage: "sent", updated: "2026-12-08",
    approved: {}, ...fields });
  const sentQuotes = [
    quote("signed"),
    quote("confirmed", { customerOutcome: "won" }),
    quote("lost", { customerOutcome: "lost", approved: { customerOutcomeNote: "交期不符合" } }),
    quote("held", { approved: { customerHold: { note: "项目暂停", recordedAt: "2026-12-09" } } }),
    quote("held", { versionId: "held-v1" }),
    quote("unsigned")
  ];
  const contracts = [
    { id: "HT-1", signedOn: "2026-12-10", sourceQuote: { quoteId: "signed" } },
    { id: "HT-2", review: { state: "approved" }, sourceQuote: { quoteId: "unsigned" } },
    { id: "HT-3", signedOn: "2026-12-10" },
    { id: "HT-4", signedOn: "2026-12-10" },
    { id: "HT-5", preorderView: { hold: { note: "等待客户计划", nextOn: "2026-12-12" } } },
    { id: "HT-6", orderIds: ["PO-owned-elsewhere"], preorderView: { node: "已生成销售订单" } }
  ];
  const orders = [
    { id: "PO-1", contractNumber: "HT-2", sourceQuote: { quoteId: "unsigned" } },
    { id: "PO-2", contractNumber: "HT-3", work: { productionOrder: { status: "未下单" } } },
    { id: "PO-3", contractNumber: "HT-4", work: { productionOrder: { status: "已下单" } } }
  ];
  const { pending, records, relationships } = home.salesQuoteStages({ sentQuotes, contracts, orders, currentOwner: "lin",
    people: {}, now });
  assert.equal(pending.map(item => item.id).join(","), "confirmed");
  assert.equal(records.map(item => item.activity + ":" + item.docCode).join(","),
    "won:HT-1,won:HT-5,followup:confirmed,lost:lost,hold:held");
  assert.deepEqual(Array.from(records.filter(item => item.activity === "won"), item => item.wonStatus),
    ["待下单", "下单搁置"]);
  assert.equal(home.salesQuoteStage(quote("unsigned"), relationships), "ordered");
  assert.equal(home.salesQuoteStage(quote("link-returned"), home.signedSalesContracts([], [
    { id: "PO-4", cancelled: true, sourceQuote: { quoteId: "link-returned" } }
  ])), "followup");
  assert.equal(new URL(records.find(item => item.docCode === "confirmed").href).searchParams.get("quote"), "confirmed");
  assert.equal(records.find(item => item.activity === "hold").next, "项目暂停");
  assert.equal(records.find(item => item.activity === "lost").next, "交期不符合");
  assert.equal(records.find(item => item.docCode === "confirmed").label, "待签约");
});
test("已报价合并重复反馈状态，跟进任务与普通列表记录一致", () => {
  const cases = [
    [null, "waiting"], ["received", "waiting"], ["negotiating", "negotiating"],
    ["drawing_change", "drawing_change"], ["price_change", "negotiating"],
    ["other", "waiting"], ["resume", "waiting"], ["won", "signing"]
  ];
  const sentQuotes = cases.map(([outcome], index) => ({
    id: "S" + index, requestId: "Q" + index, versionId: "V" + index, stage: "sent",
    approved: { versionOutcome: outcome === "won" ? "won" : null, dispatch: { occurredAt: "2026-12-09" } },
    nextFollowup: outcome ? { outcome, nextAt: "2026-12-13" } : null
  }));
  const params = { sentQuotes, contracts: [], orders: [], currentOwner: "lin", people: {}, now };
  const { records } = home.salesQuoteStages(params);
  const statuses = cases.map(([, status]) => status);
  assert.deepEqual(Array.from(records, item => item.followupStatus), statuses);
  assert.deepEqual(Array.from(home.salesFollowups(sentQuotes, [], "lin", now), item => item.followupStatus), statuses);
});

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

test("报价整单选型后先核对数据，生成报价单后待提交审核，提交后沿用同一待办标识", () => {
  const quote = { id: "Q1", stage: "selection", ownerId: "lin", intake: { kind: "quote", requestId: "R" } };
  const quoteItems = statuses => tasks({ quotes: [{ ...quote,
    selection: { lines: statuses.map((status, i) => ({ key: "L" + i, status })) } }] });
  assert.equal(home.getSalesTodoSummary({ ...seed, todoTasks: quoteItems(["confirmed", "draft"]) }).groups.all.length, 0);
  const [checking] = quoteItems(["confirmed", "confirmed"]);
  assert.equal(checking.label, "待调价");
  assert.equal(checking.activity, "selection");
  const [ready] = tasks({ quotes: [{ ...quote, selection: {
    lines: ["L0", "L1"].map(key => ({ key, status: "confirmed", revision: 1 })),
    draftQuoteGenerated: { lines: ["L0", "L1"].map(key => ({ key, revision: 1 })) },
  } }] });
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

test("分批发货后可同时待开票和待发货，发齐后只保留开票待办", () => {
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
  const partial = { ...order, work: { ...order.work, ops: ["ship"], settlementActions: ["submitInvoiceApproval"] },
    delivery: { complete: false, batches: [{ ...batch, items: { 0: { planned: 2, sent: 1 } } }],
    shipments: [{ id: "FH-1" }] } };
  const after = tasks({ orders: [partial] });
  assert.deepEqual(Array.from(after, task => task.activity).sort(), ["invoice", "shipment"]);
  assert.equal(after.find(task => task.activity === "invoice").next, "提交开票审批");
  const approved = { ops: ["invoice"], invoiceApproval: { state: "approved" } };
  const shipped = { ...order, work: approved, delivery: { complete: true, batches: [{ ...batch, items: { 0: { planned: 2, sent: 2 } } }],
    shipments: [{ id: "FH-1" }, { id: "FH-2" }] } };
  const invoices = tasks({ orders: [shipped] });
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].activity, "invoice");
  assert.equal(new URL(invoices[0].stageHref).searchParams.get("view"), "order-finance");
  assert.equal(tasks({ orders: [{ ...shipped, finance: { total: 12000, billed: 12000 } }] })
    .some(task => task.activity === "invoice"), false);
  const fullyShipped = { ...shipped, work: { ...approved, delivered: true }, delivery: { shipments: [] } };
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
  assert.equal(rows.find(task => task.docCode === "C").label, "下料折弯");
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

test("审批时效按本次送审时间计算，满八小时逾期", t => {
  const hour = 3600000;
  home.WorkbenchArcScope = { salesWarningSla: () => ({ durationMs: 8 * hour, leadMs: 2 * hour }) };
  t.after(() => { delete home.WorkbenchArcScope; });
  const started = Date.parse("2026-12-10T10:00:00Z");
  const submittedAt = new Date(started).toISOString();
  const quote = { id: "Q1", stage: "approval", ownerId: "lin", updated: "2026-12-10T17:55:00Z",
    selection: { review: { submittedAt } } };
  const order = { id: "A", owner: "lin", work: { phase: "review", submittedAt } };
  const rowsAt = time => tasks({ now: time, quotes: [quote], orders: [order], orderTasks: [todo("review")] });
  assert.ok(rowsAt(started + 6 * hour - 1).every(row => row.alert === undefined));
  assert.ok(rowsAt(started + 6 * hour).every(row => row.alert?.bucket === "near"));
  assert.ok(rowsAt(started + 8 * hour).every(row => row.alert?.label === "审批逾期"));
  assert.ok(rowsAt(started + 8 * hour).every(row => row.deadlineAt === started + 8 * hour));

  const contract = { category: "合同", activity: "approval", approvalStep: "review", waitingSince: now - 6 * hour };
  assert.equal(home.withApprovalSla(contract, now).alert.bucket, "near");
  assert.equal(home.withApprovalSla({ ...contract, approvalStep: "submit" }, now).alert, undefined);
  assert.equal(home.withApprovalSla({ ...contract, handledAt: now }, now).alert, undefined);
  assert.equal(home.withApprovalSla({ ...contract, waitingSince: now - hour }, now).alert, undefined);
});

test("客诉按登记起算两天，保留较早的单据处理期限并在结案后解除", t => {
  const day = 86400000;
  home.WorkbenchArcScope = { salesWarningSla: () => ({ durationMs: 2 * day, leadMs: day }) };
  t.after(() => { delete home.WorkbenchArcScope; });
  const opened = Date.parse("2026-12-08T10:00:00Z");
  const item = { id: "KS-1", owner: "lin", issue: "客诉", status: "处理中",
    openedAt: new Date(opened).toISOString(), updated: new Date(opened + day).toISOString() };
  const at = (time, record = item) => tasks({ now: time, complaints: [record] })[0];
  assert.equal(at(opened + day - 1).alert, undefined);
  assert.equal(at(opened + day).alert.bucket, "near");
  assert.equal(at(opened + 2 * day).alert.bucket, "overdue");
  assert.equal(at(opened + 2 * day).deadlineAt, opened + 2 * day);
  assert.equal(at(opened + day, { ...item, due: "2026-12-08" }).alert.bucket, "overdue");
  assert.equal(at(opened + 2 * day, { ...item, status: "已关闭" }), undefined);
});

test("工作台等待计时使用待办产生时间，更新和补充资料不重置", () => {
  const createdAt = "2026-12-08T01:00:00Z";
  const submittedAt = "2026-12-08T03:00:00Z";
  const updated = "2026-12-09T03:00:00Z";
  const quote = { id: "Q9", ownerId: "lin", stage: "selection", updated,
    intake: { kind: "quote", requestId: "R9" },
    selection: { lines: [{ key: "L1", status: "draft", createdAt, updated }] } };
  const [draft] = tasks({ quotes: [quote] });
  assert.equal(draft.waitingSince, createdAt);
  const [order] = tasks({ orders: [{ id: "A", owner: "lin", work: { phase: "review", submittedAt } }],
    orderTasks: [{ ...todo("review"), updated }] });
  assert.equal(order.waitingSince, submittedAt);
  const [finished] = home.mergeTechnicalCostingTodos([], [{ id: "tech", quoteId: "R9", code: "Q9",
    state: "done", createdAt, completedAt: submittedAt, updated }], "lin", "销售");
  assert.equal(finished.waitingSince, createdAt);
  assert.equal(finished.handledAt, submittedAt);
});

test("报价审批回执从收到反馈计时，到该版本实际发出后结束", () => {
  const approvedAt = "2026-12-08T01:00:00Z";
  const sentAt = "2026-12-08T03:00:00Z";
  const updated = "2026-12-09T03:00:00Z";
  const quote = { id: "Q9", requestId: "R9", versionId: "V9", ownerId: "lin", stage: "approved", updated,
    approved: { approvedAt, approvedBy: "主管" } };
  const result = quote => home.salesApprovalResults({ quotes: [quote], orders: [], contracts: [], currentOwner: "lin" })[0];
  const pending = result(quote);
  assert.equal(pending.waitingSince, approvedAt);
  assert.equal(pending.handledAt, undefined);
  const sent = { ...quote, stage: "sent", issuedAt: sentAt,
    approved: { ...quote.approved, dispatch: { occurredAt: sentAt, recordedAt: updated } } };
  const completed = result(sent);
  assert.equal(completed.waitingSince, approvedAt);
  assert.equal(completed.handledAt, sentAt);
  assert.equal(tasks({ sentQuotes: [sent] })[0].waitingSince, sentAt);
});

test("订单自动转入技术队列时继续计时，人工接收后按分配和处理环节重新计时", () => {
  const approvedAt = "2026-12-08T01:00:00Z";
  const received = "2026-12-08T02:00:00Z";
  const assigned = "2026-12-08T03:00:00Z";
  const started = "2026-12-08T04:00:00Z";
  const updated = "2026-12-09T03:00:00Z";
  const oldHandoff = { id: "TH-OLD", type: "handoff", started: "2026-12-07T03:00:00Z" };
  const handoff = { id: "TH-1", type: "handoff", state: "awaitingSupervisor", created: approvedAt, updated };
  const order = { id: "A", owner: "lin", updated, work: { phase: "working", reviewed: { approved: true, at: approvedAt },
    tasks: [oldHandoff, handoff], events: [{ at: approvedAt, title: "自动转入技术主管待办 · TH-1", actor: "", task: "TH-1" }] } };
  const result = () => home.salesApprovalResults({ quotes: [], orders: [order], contracts: [], currentOwner: "lin" })[0];
  const nextStage = () => tasks({ orders: [order], orderTasks: [todo("TH-1")] })[0];
  assert.equal(result().waitingSince, approvedAt);
  assert.equal(result().handledAt, undefined);
  assert.equal(nextStage().waitingSince, approvedAt);
  Object.assign(handoff, { state: "awaitingAssignment", receivedBySupervisor: received });
  assert.equal(result().handledAt, received);
  assert.equal(nextStage().waitingSince, received);
  Object.assign(handoff, { state: "waiting", assignedAt: assigned, person: "designer" });
  assert.equal(result().handledAt, received);
  assert.equal(nextStage().waitingSince, assigned);
  Object.assign(handoff, { state: "active", started });
  order.work.events.unshift({ at: updated, title: "上传技术资料 · TH-1", actor: "designer", task: "TH-1" });
  assert.equal(result().handledAt, received);
  assert.equal(nextStage().waitingSince, started);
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

test("多产品报价合并待办，保留检索和办理入口，不列产品项", () => {
  const [item, extra] = tasks({ quotes: [{ id: "Q7", stage: "selection", ownerId: "lin",
    intake: { kind: "quote", requestId: "R7" }, selection: { lines: [
      { key: "A", name: "一号柜", status: "draft" },
      { key: "B", name: "二号柜", status: "confirmed" },
      { key: "C", name: "三号柜", status: "draft" },
    ] } }] });
  assert.equal(extra, undefined);
  assert.equal(item.pendingProducts, undefined);
  assert.deepEqual([...item.productNames], ["一号柜", "三号柜"]);
  assert.equal(new URL(item.href).searchParams.get("line"), "A");
});

test("销售报价仅调整柜体规格显示，折扣系数保留原有含义", () => {
  const { cabinetSpecification, discountLabel } = require("../sales-workbench/arc-segmented-control/src/quote-presentation.ts");
  assert.equal(cabinetSpecification("300 × 210 × 400 mm", "cabinet"), "300 × 400 × 210 mm");
  assert.equal(cabinetSpecification("300 × 210 × 400", "accessory"), "300 × 210 × 400");
  assert.equal(cabinetSpecification("自定义 300 × 210 × 400"), "自定义 300 × 210 × 400");
  assert.deepEqual([1, 0.9, 0.85, 0, "", -1, 2].map(discountLabel), ["1", "0.9", "0.85", "0", "", "", ""]);
});
