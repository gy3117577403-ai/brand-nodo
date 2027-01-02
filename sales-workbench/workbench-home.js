"use strict";

// Records supplied to the workbench in addition to the project and sales modules.
const workbenchData = {
  projectTasks: [],
  salesOrders: null,
  productionOrders: null,
  contracts: null,
  orderFinance: null,
  orderComplaints: null,
  engineeringReviews: null,
  deliveryRisks: null,
  monthlySigningGoal: null
};

// Local order examples are shown in the ledger until a business order source is connected.
const demoSalesOrders = [
  {
    id: "DEMO-SO-04", name: "演示 · 电气安装板", customer: "本地演示客户 D", type: "演示订单",
    owner: "demo-sales-chen", ownerName: "陈宁", stage: "quality", currentNode: "质量检验",
    handoff: { technicalOwner: "engineering-supervisor" },
    confirmedOn: "2026-12-05T15:14:18.939+00:00", due: "2026-12-25", amount: 3120, contractNumber: "DEMO-HT-04",
    sourceQuote: { code: "S09854", version: "V1" }, isDemo: true,
    lines: [{ name: "电气安装板", specification: "500 × 650 × 2.0", unit: "件",
      quantity: 12, unitPrice: 260, amount: 3120, due: "2026-12-25" }],
  },
  {
    id: "DEMO-SO-03", name: "演示 · 配电柜组件", customer: "本地演示客户 C", type: "演示订单",
    owner: "demo-sales-chen", ownerName: "陈宁", stage: "production", currentNode: "折弯",
    handoff: { technicalOwner: "zhou" },
    confirmedOn: "2026-12-04T15:14:18.939+00:00", due: "2026-12-24", amount: 12300, contractNumber: "DEMO-HT-03",
    sourceQuote: { code: "S09853", version: "V1" }, isDemo: true,
    rectifications: [{
      id: "DEMO-RC-02", issue: "折弯方向与图纸不一致", action: "按已确认的图纸修正折弯方向，并同步更正工序说明。",
      source: "部门工作差错", department: "生产", issuedBy: "demo-sales-chen",
      issuedAt: "2026-12-10T11:30:00+08:00", visibleToTechnical: true
    }],
    lines: [{ name: "配电柜组件", specification: "1000 × 1600 × 400", unit: "台",
      quantity: 3, unitPrice: 4100, amount: 12300, due: "2026-12-24" }],
  },
  {
    id: "DEMO-SO-02", name: "演示 · 设备控制柜", customer: "本地演示客户 B", type: "演示订单",
    owner: "lin", ownerName: "林予安", stage: "technical", currentNode: "技术出图",
    handoff: { technicalOwner: "zhou" },
    confirmedOn: "2026-12-03T15:14:18.939+00:00", due: "2026-12-23", amount: 7800, contractNumber: "DEMO-HT-02",
    sourceQuote: { code: "S09852", version: "V1" }, isDemo: true,
    rectifications: [{
      id: "DEMO-RC-01", issue: "客户要求调整铭牌位置", action: "将铭牌调整到柜门右上方，并在技术图纸中标注新位置。",
      source: "客户新要求", department: "技术", issuedBy: "lin",
      issuedAt: "2026-12-10T09:30:00+08:00", visibleToTechnical: true
    }],
    lines: [{ name: "设备控制柜", specification: "JE 800 × 1200 × 350", unit: "台",
      quantity: 2, unitPrice: 3900, amount: 7800, due: "2026-12-23" }],
  },
  {
    id: "DEMO-SO-01", name: "演示 · 壁挂机箱", customer: "本地演示客户 A", type: "演示订单",
    owner: "lin", ownerName: "林予安", stage: "sales", currentNode: "销售确认",
    confirmedOn: "2026-12-02T15:14:18.939+00:00", due: "2026-12-22", amount: 7400, contractNumber: "DEMO-HT-01",
    sourceQuote: { code: "S09851", version: "V1" }, isDemo: true,
    lines: [{ name: "壁挂机箱", specification: "JA 600 × 800 × 210", unit: "台",
      quantity: 4, unitPrice: 1850, amount: 7400, due: "2026-12-22" }],
  },
];


function workbenchRecords(records) {
  return records.filter(record => !record.isExample);
}

const approvalStages = ["待提交审核", "待主管审核"];
const revisionStages = ["审核退回", "待修改", "重新提交审核"];
const drawingStages = ["分配中", "待接收", "出图中"];
const standardProductionStages = ["下料折弯", "焊接", "喷涂", "装配"];
const qualityStages = ["待接收", "质检中", "质检完成"];
const shipmentStages = ["质检完成", "待发货", "已发货"];
const complaintStages = ["待受理", "处理中", "待客户确认", "已结案"];

function todoFlow(steps, stage) {
  const current = steps.indexOf(stage);
  return current < 0 ? undefined : { steps, current, completed: current, showAll: true };
}

function getQuoteTask(quote, currentOwner) {
  const flow = getSalesQuoteFlow(quote.stage, quote);
  const review = quote.stage === "approval" && quote.teamRead && (quote.ownerId !== currentOwner || quote.selfReview) && quote.reviewHref;
  const sent = quote.stage === "sent";
  const documentType = "报价";
  const quoteAction = flow.current === 6 ? "已转订单" : flow.current === 5 ? "已生成合同"
    : sent ? "已发出" : quote.stage === "approved" ? "待发出" : quote.stage === "revision" ? "待修改"
    : flow.current === 2 ? "待核对报价单" : flow.current === 1 ? "待调价"
    : isEmptySalesDraft(quote) ? "待添加产品" : quote.stage === "costing" ? "待核算" : "待" + flow.steps[flow.current];
  const directlyFinalized = quote.approved?.approvalRequired === false;
  const quoteUrl = salesRecordUrl(quote);
  const revising = quote.stage === "revision";
  const reviewState = quote.selection?.review;
  const waitingSince = quote.stage === "approval" ? reviewState?.submittedAt ?? quote.updated
    : revising ? reviewState?.returnedAt ?? quote.updated
    : quote.stage === "approved" || sent ? quote.approved?.approvedAt ?? quote.lastPendingUpdate ?? (sent ? undefined : quote.updated)
    : quote.selection?.createdAt ?? quote.intake?.createdAt;
  const returnReason = revising ? quote.selection?.review?.reason : undefined;
  const quoteLabel = flow.current >= 5 ? quoteAction : quote.stage === "approval" ? "待主管审核"
    : quote.stage === "revision" ? "报价退回（需修改）"
    : quote.stage === "approved" ? (directlyFinalized ? "已定稿待发出" : "已批准待发出") : quoteAction;
  const notes = {
    selection: quote.intake ? "核对需求明细、数量和原图，确认选型。" : "核对柜体规格和原图，确认选型。",
    costing: "在「调价」页核对折扣和运费，再计算报价。",
    approval: review ? "核对本版报价，批准或退回修改。" : "等待销售主管审核报价。",
    revision: returnReason || "核对退回意见，修改后重新提交审核。",
    approved: "核对 " + quote.version + " 报价和" + (quote.drawing?.revision ? " " + quote.drawing.revision + " " : "") + "原图。发送后在原报价登记发出。",
    sent: "跟进客户对本版报价的反馈。"
  };
  return {
    id: quote.id, version: quote.version,
    quoteFamily: quote.selection?.quoteFamily ?? quote.approved?.quoteFamily ?? quote.quoteFamily,
    relatedQuotes: quote.selection?.relatedQuotes ?? quote.approved?.relatedQuotes ?? quote.relatedQuotes,
    title: [quote.subject || quote.customer, documentType + quoteAction].filter(Boolean).join(" · "),
    context: [quote.customer, quote.subject].filter(Boolean).join(" · "),
    requestId: quoteUrl.searchParams.get("rid"),
    notificationTitle: [quote.subject || quote.customer, quote.stage === "revision" ? quoteLabel : documentType + quoteLabel]
      .filter(Boolean).join(" · "),
    customer: quote.customer, category: documentType, activity: sent ? "approved" : quote.stage,
    flow,
    approvalStep: quote.stage === "approval" ? "review" : undefined,
    module: "销售报价", salesRecord: true, isExample: quote.isExample, previewOnly: Boolean(quote.previewRecord), label: quoteLabel,
    tone: quote.stage === "costing" ? "blue" : sent ? "green" : "amber",
    assignee: quote.stage === "approval" ? (review ? currentOwner : "approval")
      : quote.ownerId ?? quote.intake?.ownerId ?? currentOwner,
    updated: quote.updated, next: flow.current === 6 ? "查看关联销售订单及履约进度。"
      : flow.current === 5 ? "查看合同及签署进度。" : notes[quote.stage], waitingSince,
    handledAt: sent ? quote.issuedAt ?? quote.updated : undefined,
    lastPendingUpdate: sent ? quote.lastPendingUpdate : undefined,
    handoff: quote.stage === "approved" || sent ? (directlyFinalized ? "已定稿对客报价 " : "已批准对客报价 ") + quote.version : quoteLabel,
    from: quote.stage === "approved" || sent ? (directlyFinalized ? "销售主管" : "批准岗") : "销售",
    source: quote.version ? quote.id + " / " + quote.version : quote.id, sourceContext: quote.drawing?.file,
    href: review || quoteUrl.href, action: "打开原" + documentType, returnReason,
    revisionHref: revising && !quoteUrl.searchParams.has("quoteHistory") ? quoteUrl.href : undefined
  };
}

function mergeTechnicalCostingTodos(tasks, requests, currentOwner, accountName) {
  const byQuote = new Map(requests.map(request => [request.quoteId, request]));
  const labels = {
    pending: "技术协同 · 待分配",
    working: "技术协同 · 核算中",
    done: "技术协同 · 核算完成"
  };
  const covered = new Set();
  const quoteTasks = new Map();
  for (const task of tasks) {
    if (!task.salesRecord || !byQuote.has(task.requestId)) continue;
    if (!quoteTasks.has(task.requestId)) quoteTasks.set(task.requestId, []);
    quoteTasks.get(task.requestId).push(task);
  }
  const entries = tasks.flatMap(task => {
    const request = task.salesRecord && byQuote.get(task.requestId);
    if (!request || !labels[request.state]) return [task];
    const laterTask = quoteTasks.get(task.requestId).find(item =>
      item.approvalStep === "review" || item.activity === "revision" || item.activity === "approved");
    if (laterTask) {
      return task === laterTask && task.activity !== "approved"
        ? [{ ...task, technicalCostingLabel: labels[request.state] }] : [task];
    }
    if (covered.has(request.quoteId)) return [];
    covered.add(request.quoteId);
    return [technicalCostingTodo(request, labels[request.state], currentOwner, accountName, task)];
  });
  for (const [quoteId, request] of byQuote) {
    if (!quoteTasks.has(quoteId) && labels[request.state]) {
      entries.push(technicalCostingTodo(request, labels[request.state], currentOwner, accountName));
    }
  }
  return entries;
}

function technicalCostingTodo(request, label, currentOwner, accountName, task) {
  const href = workspaceDestination({ role: "sales", quote: request.code, rid: request.quoteId,
    task: "current", technicalCosting: "1" }, location.pathname);
  const finished = request.state === "done";
  const updated = (Date.parse(task?.updated) || 0) > (Date.parse(request.updated) || 0) ? task.updated : request.updated;
  return {
    id: task?.id ?? "technical-costing:" + request.id, docCode: request.code, customer: request.customer, requestId: request.quoteId,
    category: "报价", activity: "technical-costing", salesRecord: true, title: label, label,
    deskLines: task?.deskLines, deskCreated: task?.deskCreated,
    context: task?.context || "申请技术核算", tone: finished ? "blue" : "amber", alert: task?.alert,
    assignee: finished ? currentOwner : "technical", owner: finished ? accountName : request.assignee || "技术主管",
    updated, updatedAt: Date.parse(updated) || 0, date: updated ? formatQueueDate(updated) : "—",
    waitingSince: request.createdAt ?? (finished ? undefined : request.updated),
    handledAt: finished ? request.completedAt ?? request.updated : undefined,
    next: finished ? "查看柜体和附件的核算结果。" : "等待技术人员填写本次申请的核算信息。",
    href, stageHref: href
  };
}

function salesLineStageLabel(line) {
  if (line.quoteDisposition) return line.quoteDisposition === "later" ? "暂不报价" : "已取消报价";
  return { missing: "待补件", confirmed: "已选型", submitted: "待核算" }[line.status] || "待选型";
}

function studioFollowUps(quote, currentOwner) {
  const doc = quote.selection;
  if (!currentOwner || doc?.ownerId !== currentOwner || doc.hasOfficialVersion || doc.directFlow ||
      quote.versionId || quote.teamRead || quote.isExample || quote.previewRecord) return [];
  return doc.lines.flatMap(line => {
    const feedback = line.studioTodo;
    if (!feedback?.count || !Number.isFinite(feedback.time)) return [];
    const target = salesRecordUrl(quote, line.key);
    target.searchParams.set("quoteStep", "configuration");
    target.searchParams.set("studioTodo", line.key);
    const label = "展厅待跟进 · " + feedback.count + " 条";
    const updated = new Date(feedback.time).toISOString();
    return [{
      id: "studio:" + doc.id + ":" + line.key, docCode: quote.id, requestId: doc.id,
      lineKey: line.key, lineName: line.name, category: "报价", activity: "studio-feedback",
      customer: quote.customer, assignee: currentOwner, label, tone: "amber", title: label,
      context: [quote.id, quote.customer, line.name].filter(Boolean).join(" · "),
      next: "查看内部演示记录，跟进后标记解决。", updated, waitingSince: updated, href: target.href
    }];
  });
}

function quoteChangeTasks(quote, currentOwner) {
  const doc = quote.selection;
  if (!currentOwner || doc?.ownerId !== currentOwner || doc.hasOfficialVersion || doc.review ||
      quote.versionId || quote.teamRead || quote.isExample || quote.previewRecord) return [];
  return doc.lines.flatMap(line => {
    const task = line.engineering, change = task?.change;
    if (line.status !== "confirmed" || task?.state !== "working" || task.inputRevision !== line.revision ||
        change?.state !== "pending" || !change.id) return [];
    const target = salesRecordUrl(quote, line.key);
    target.searchParams.set("quoteStep", "configuration");
    target.searchParams.set("engineeringChange", change.id);
    const label = "工程变更待审批";
    return [{
      id: "quote-change:" + task.id + ":" + change.id, docCode: quote.id, requestId: doc.id,
      lineKey: line.key, lineName: line.name, category: "报价", activity: "approval", approvalStep: "review",
      quoteEngineeringChange: true, customer: quote.customer, assignee: currentOwner, label, tone: "amber",
      title: label, notificationTitle: label, context: [quote.id, quote.customer, line.name].filter(Boolean).join(" · "),
      next: change.reason, updated: change.created ?? task.updated, waitingSince: change.created ?? task.updated,
      href: target.href
    }];
  });
}

// The desk receives display fields only, from the same scoped version as the task.
// Keep repeated line names: a line, not a distinct product or cabinet quantity, is one decision.
function salesDeskLines(quote, ownerView = false) {
  const lines = quote.selection?.lines ?? quote.intake?.lines;
  if (!Array.isArray(lines)) return;
  return lines.map(line => {
    const files = Array.isArray(line.files) ? line.files.filter(file => typeof file?.name === "string" && file.name) : [];
    const basic = { name: line.name?.trim() || "", drawings: files.map(file => file.name),
      state: salesLineStageLabel(line), confirmed: line.status === "confirmed" };
    if (!ownerView || line.quoteDisposition) return basic;
    const f = line.fields ?? line.selectionFields ?? {};
    const engineering = line.engineering?.inputRevision === line.revision ? line.engineering : undefined;
    const change = engineering?.state === "working" && engineering.change?.state === "pending";
    const feedback = engineering?.state === "supplement";
    const status = line.status ?? "draft";
    const configured = Boolean(f.series || f.model || f.width || f.height || f.depth || f.extras?.length);
    const state = change ? "变更待审批" : feedback ? "技术待补充" : engineering?.state === "working" ? "技术核对中"
      : engineering?.state === "pending" ? "待技术核对" : status === "draft" && configured ? "已暂存" : basic.state;
    const dimensions = [f.width, f.height, f.depth];
    return { ...basic, key: line.key, status, state, updated: line.updated,
      revision: Number.isInteger(line.revision) ? line.revision : undefined,
      technical: change ? "change" : feedback ? "feedback" :
        ["pending", "working"].includes(engineering?.state) ? "working" : undefined,
      reason: change ? engineering.change.reason : feedback ? engineering.returnNote : status === "missing" ? line.reason : "",
      model: f.variantCode || f.drawingNo, series: f.series, door: f.frontDoor, cabinet: f.cabinetMaterial,
      grade: f.cabinetGrade, material: f.material || line.material, thickness: f.thickness || line.thickness,
      finish: f.finish, color: f.color, extras: f.extras?.filter(row => row.name?.trim()).length,
      quantity: f.quantity || line.quantity, unit: f.unit || line.unit,
      size: dimensions.every(value => Number(value) > 0) ? dimensions.join(" × ") + " mm" : undefined,
      ae: f.kind === "cabinet" && (!f.series || f.series === "AE") && ["AE_SINGLE", "AE_DOUBLE"].includes(f.model),
      originals: quote.selection ? files.filter(file => file.id).map(({ id, name, size, sha256, revisionLabel }) =>
        ({ id, name, size, sha256, revisionLabel })) : [], revisionLabel: line.revisionLabel };
  });
}

function quoteLineTasks(quote, currentOwner) {
  if (!["selection","costing"].includes(quote.stage)) return [getQuoteTask(quote,currentOwner)];
  // A confirmed line can still need a decision. Keep each such line out of
  // the grouped selection task and out of bulk quote operations.
  const changes = quoteChangeTasks(quote, currentOwner);
  const step = changes.length ? 0 : quoteDraftStep(quote);
  if (step) {
    const selected = quote.selection?.lines ?? [];
    const lastConfirmation = selected.map(line => line.updated).filter(Boolean).sort().at(-1);
    const task = getQuoteTask(quote, currentOwner);
    if (step === 1) return [{ ...task, activity: "selection", waitingSince: lastConfirmation ?? task.waitingSince,
      label: "待调价", next: "核对产品、折扣和项目运费，计算报价后查看报价单。" }];
    return [{ ...task, activity: "approval", approvalStep: "submit",
      waitingSince: quote.selection?.draftQuoteGenerated?.at ?? lastConfirmation,
      label: "待提交审核", next: "核对报价单后提交销售主管审核。" }];
  }
  if (quote.intake?.kind !== "quote") return changes.length ? changes : [getQuoteTask(quote,currentOwner)];
  const lines = quote.selection?.lines ?? quote.intake.lines;
  if (!lines.length) return [{
    ...getQuoteTask(quote, currentOwner), id: quote.intake.requestId, docCode: quote.id, quoteId: quote.id,
    requestId: quote.intake.requestId, next: "在产品列表中添加产品并填写名称。", href: salesRecordUrl(quote).href
  }];
  if (!changes.length && lines.every(line => line.quoteDisposition)) {
    return [{ ...getQuoteTask(quote, currentOwner), label: lines.some(line => line.quoteDisposition === "later")
      ? "暂不报价" : "已取消报价", next: "可在产品菜单恢复报价。", tone: "blue" }];
  }
  const pending = lines.filter(line => !line.quoteDisposition && line.status !== "confirmed").map(line => {
    const stage = line.status === "submitted" ? "costing" : "selection";
    const task = getQuoteTask({ ...quote, stage, subject:line.name, updated:line.updated ?? quote.updated },currentOwner);
    const label = salesLineStageLabel(line);
    return { ...task, id:quote.intake.requestId + "." + line.key, docCode:quote.id, quoteId:quote.id,
      requestId:quote.intake.requestId, lineKey:line.key, title:line.name, lineName:line.name, label,
      waitingSince: line.status === "submitted" ? line.updated : line.createdAt ?? task.waitingSince,
      next:line.status==="missing" ? line.reason : task.next, href:salesRecordUrl(quote, line.key).href };
  });
  if (pending.length < 2) return [...changes, ...pending];
  // Keep one work item per quote and owner, with direct links to each open line.
  const owners = new Map();
  for (const task of pending) {
    if (!owners.has(task.assignee)) owners.set(task.assignee, []);
    owners.get(task.assignee).push(task);
  }
  return changes.concat([...owners.values()].map(items => {
    const first = items.find(item => item.activity === "selection") ?? items[0];
    const byTime = (a, b) => Date.parse(a) - Date.parse(b);
    const since = items.map(item => item.waitingSince).filter(Boolean).sort(byTime)[0];
    return { ...first, id: quote.intake.requestId + ".pending." + first.assignee,
      waitingSince: since, updated: items.map(item => item.updated).filter(Boolean).sort(byTime).at(-1) ?? first.updated,
      productNames: items.map(item => item.lineName) };
  }));
}

// Business dates end at midnight in Beijing. A scheduled follow-up has an exact time.
const workbenchDayMs = 86_400_000;
function todoDeadline(value) {
  if (typeof value === "number") return value;
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T23:59:59.999+08:00" : value ?? "");
}

function todoDayStart(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day ?? "") ? day + "T00:00:00+08:00" : day;
}

function deliveryReminderStart(due) {
  const start = Date.parse(todoDayStart(due));
  return Number.isFinite(start) ? start - 3 * workbenchDayMs : undefined;
}

function stageEventAfter(start, candidates) {
  const since = Date.parse(start ?? "");
  if (!Number.isFinite(since)) return undefined;
  let first;
  let firstAt = Infinity;
  for (const time of candidates) {
    const at = Date.parse(time ?? "");
    if (at >= since && at < firstAt) {
      first = time;
      firstAt = at;
    }
  }
  return first;
}

const technicalHandoffEvents = ["技术主管接收任务", "分配技术任务", "接收任务", "完成技术处理"];

function orderHandoffAfterApproval(work, approvedAt) {
  const handoffs = (work.tasks ?? []).filter(task => task.type === "handoff");
  const handoffIds = new Set(handoffs.map(task => task.id));
  // Automatic routing creates a queue item. The first human receipt or handling moves it forward.
  const events = (work.events ?? []).filter(event => event.actor && handoffIds.has(event.task) &&
    technicalHandoffEvents.some(title => event.title === title + " · " + event.task));
  const production = work.production ?? {};
  return stageEventAfter(approvedAt, [
    ...handoffs.flatMap(task => [task.receivedBySupervisor, task.assignedAt, task.started, task.completed]),
    ...events.map(event => event.at),
    production.started, production.steps?.[0]?.started, production.finished, production.qualityStarted, production.qualified,
  ]);
}

function technicalTaskStart(work, task) {
  const transition = (...titles) => (work.events ?? []).find(event => event.task === task.id &&
    titles.some(title => event.title === title + " · " + task.id))?.at;
  const resumed = transition("补充资料并重提");
  const resumedSince = started => Date.parse(resumed) > Date.parse(started) ? resumed : started ?? resumed;
  switch (task.state) {
    case "awaitingSupervisor":
      return resumedSince(task.created);
    case "awaitingAssignment":
      return resumedSince(task.receivedBySupervisor ?? transition("技术主管接收任务") ?? task.created);
    case "waiting":
      return resumedSince(task.assignedAt ?? transition("分配技术任务") ?? task.created);
    case "active": {
      const returned = work.technicalApproval?.state === "returned" ? work.technicalApproval.at : undefined;
      const entered = [task.started, returned, transition("补充资料并重提", "接收任务")].filter(Boolean);
      return entered.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? task.created;
    }
    case "returned":
      return work.events?.find(event => event.task === task.id && event.title?.startsWith("退回补资料"))?.at
        ?? task.updated ?? task.created;
    default:
      return task.created;
  }
}

function orderTaskStart(order, key) {
  const work = order.work ?? {};
  if (key === "review") return work.change?.at ?? work.submittedAt ?? work.nodeStarted;
  if (key === "order") return work.phase === "returned" ? work.reviewed?.at ?? work.nodeStarted
    : work.nodeStarted ?? todoDayStart(order.confirmedOn);
  if (key === "assign") return todoDayStart(order.confirmedOn);
  if (key === "comments") return (work.comments ?? []).filter(item => work.unread?.includes(item.id)).at(-1)?.at;
  const task = work.tasks?.find(item => item.id === key);
  if (task) return task.type === "handoff" ? technicalTaskStart(work, task) : task.created;
  return order.activity?.find(event => event.label === order.currentNode && !event.completedAt && event.startedAt)?.startedAt;
}

function todoAlert(deadlineAt, now, exception = "", rule) {
  const lead = rule ? globalThis.WorkbenchArcScope?.salesWarningThreshold?.(rule)?.yellow ?? 3 : 3;
  const days = Math.floor((deadlineAt + 8 * 3600000) / workbenchDayMs) - Math.floor((now + 8 * 3600000) / workbenchDayMs);
  const overdue = deadlineAt < now;
  const bucket = overdue || (rule === "production" && days === 0) ? "overdue" : days <= lead ? "near" : null;
  if (!exception && !bucket) return undefined;
  const time = overdue ? (days < 0 ? "已逾期 " + -days + " 天" : "已逾期")
    : bucket ? (days === 0 ? "今日到期" : "还有 " + days + " 天") : "";
  return { bucket, label: [exception, time].filter(Boolean).join(" · "),
    priority: overdue || exception || (rule === "production" && days === 0) ? 0 : days === 0 ? 1 : 2 };
}

function salesAgeAlert(key, start, now) {
  const threshold = globalThis.WorkbenchArcScope?.salesWarningThreshold?.(key);
  const days = (now - Date.parse(todoDayStart(start) ?? "")) / workbenchDayMs;
  if (!threshold || !Number.isFinite(days) || days <= threshold.yellow) return undefined;
  if (key === "hold") return { bucket: "near", priority: 2, label: "搁置待复查" };
  const overdue = days > threshold.red;
  return { bucket: overdue ? "overdue" : "near", priority: overdue ? 0 : 2,
    label: (overdue ? "已逾期 · " : "") + "已停留 " + Math.floor(days) + " 天" };
}

function highestTodoAlert(existing, candidate) {
  return candidate && (!existing || candidate.priority < existing.priority) ? candidate : existing;
}

function salesSlaWarning(key, startedAt, now, recordedDeadline) {
  const rule = globalThis.WorkbenchArcScope?.salesWarningSla?.(key);
  const start = typeof startedAt === "number" ? startedAt : Date.parse(todoDayStart(startedAt) ?? "");
  const manual = todoDeadline(recordedDeadline);
  const deadlineAt = Math.min(Number.isFinite(manual) ? manual : Infinity,
    rule && Number.isFinite(start) ? start + rule.durationMs : Infinity);
  if (!Number.isFinite(deadlineAt)) return {};
  if (!rule) return { deadlineAt, alert: todoAlert(deadlineAt, now, "", key) };
  const overdue = now >= deadlineAt;
  if (!overdue && deadlineAt - now > rule.leadMs) return { deadlineAt };
  const label = key === "approval" ? "审批" : "客诉处理";
  return { deadlineAt, alert: { bucket: overdue ? "overdue" : "near", priority: overdue ? 0 : 2,
    label: key === "complaint" && overdue ? "逾期待结案" : label + (overdue ? "逾期" : "临期") } };
}

function withApprovalSla(task, now) {
  if (task.approvalStep !== "review" || task.handledAt) return task;
  const { deadlineAt, alert } = salesSlaWarning("approval", task.waitingSince, now);
  return deadlineAt === undefined ? task : {
    ...task, deadlineAt, alert: highestTodoAlert(alert, task.alert)
  };
}

function complaintWarning(record, now) {
  return salesSlaWarning("complaint", record.openedAt ?? record.waitingSince ?? record.openedOn, now, record.due);
}

function bidDeadlineAlert(bid, now) {
  if (!bid?.deadline || bid.submitted || bid.result) return undefined;
  const deadline = Date.parse(bid.deadline + ":00+08:00");
  const lead = globalThis.WorkbenchArcScope?.salesWarningThreshold?.("bid")?.yellow ?? 1;
  if (!Number.isFinite(deadline) || deadline - now > lead * workbenchDayMs) return undefined;
  const overdue = now >= deadline;
  return { bucket: overdue ? "overdue" : "near", priority: overdue ? 0 : 2,
    label: overdue ? "已截标 · 未提交" : "投标截标临期" };
}
// Compare the exact approved version, including quantities across split orders.
// A linked order alone cannot prove that all lines have been converted.
function fullyOrdered(lines, orders) {
  if (!lines?.length || !orders?.length) return false;
  // Some imported lines move the model from the name to the specification. Only
  // accept abbreviated names when revision, dimensions and unit also agree.
  const keyOf = line => JSON.stringify([line.name, line.specification || "", line.unit]);
  const quantities = new Map();
  for (const line of orders.flatMap(order => order.lines ?? [])) {
    if (!(line.quantity > 0)) continue;
    let key = keyOf(line);
    if (line.drawingVersion && line.name && line.specification && !lines.some(source => keyOf(source) === key)) {
      const matches = lines.filter(source => source.revision === line.drawingVersion && source.unit === line.unit &&
        source.name?.endsWith(line.name) && source.specification &&
        (line.specification === source.specification ||
          line.specification === source.name.slice(0, -line.name.length).trim() + " · " + source.specification.replace(/ mm$/, "")));
      if (matches.length === 1) key = keyOf(matches[0]);
    }
    quantities.set(key, (quantities.get(key) || 0) + line.quantity);
  }
  return lines.every(line => {
    const key = keyOf(line);
    const remaining = (quantities.get(key) || 0) - line.quantity;
    quantities.set(key, remaining);
    return line.quantity > 0 && remaining >= -Number.EPSILON * Math.max(1, line.quantity) * lines.length;
  });
}

function planningAlert(work, now) {
  const production = work.production;
  if (!production || !["planning", "waiting"].includes(production.state)) return undefined;
  const today = Math.floor((now + 8 * 3600000) / workbenchDayMs);
  const day = value => Math.floor((Date.parse(todoDayStart(value) ?? "") + 8 * 3600000) / workbenchDayMs);
  if (production.state === "planning") {
    if (day(production.latestStart) <= today) return { bucket: "overdue", priority: 0, label: "已到最晚开工日期 · 未排产" };
    const age = today - day(work.technicalApproval?.at);
    const threshold = globalThis.WorkbenchArcScope?.salesWarningThreshold?.("schedule")?.yellow ?? 2;
    if (age > threshold) return { bucket: "near", priority: 2, label: "设计完成后 " + age + " 天未排产" };
    return undefined;
  }
  if (production.materialVerifiedAt) return undefined;
  const start = day(production.start);
  const lag = day(production.materialReadyOn) - start;
  if (lag > 0 || (start <= today && production.missingMaterials?.length)) {
    return { bucket: "overdue", priority: 0, label: "齐套阻工" };
  }
  const threshold = globalThis.WorkbenchArcScope?.salesWarningThreshold?.("materials")?.yellow ?? 2;
  if (Number.isFinite(lag) && lag >= -threshold) return { bucket: "near", priority: 2, label: "齐套临期" };
  return undefined;
}
function signedSalesContracts(contracts, orders) {
  const signed = new Map();
  const knownContracts = new Set(contracts.map(contract => contract.id));
  const wonQuotes = new Map();
  const orderedQuotes = new Set();
  const addLinks = (quotes, source) => {
    if (source?.quoteId) quotes.add(source.quoteId);
    if (source?.versionId) quotes.add(source.versionId);
  };
  const noteWin = (source, signedOn) => {
    for (const key of [source?.quoteId, source?.versionId]) {
      if (!key) continue;
      const previous = wonQuotes.get(key);
      if (!previous || Date.parse(signedOn) < Date.parse(previous)) wonQuotes.set(key, signedOn);
    }
  };
  for (const contract of contracts) {
    const directSignedPending = contract.origin === "direct" && contract.signing && contract.review?.state === "pending";
    if (!contract.signedOn || contract.cancelled) continue;
    if (!directSignedPending && ["草稿", "待审核", "待提交审核", "审核中", "退回修改", "审核退回", "已退回", "作废", "已作废", "已撤销", "已取消"].includes(contract.status)) continue;
    signed.set(contract.id, { ...contract, updated: contract.signedOn });
    noteWin(contract.sourceQuote, contract.signedOn);
    for (const group of contract.orderGroups ?? []) noteWin(group.sourceQuote, contract.signedOn);
  }
  for (const order of orders) {
    if (!order.contractNumber || order.cancelled) continue;
    const signature = order.work?.signature;
    if (!knownContracts.has(order.contractNumber) && signature?.date &&
        (!signed.has(order.contractNumber) || Date.parse(signature.date) < Date.parse(signed.get(order.contractNumber).updated))) {
      signed.set(order.contractNumber, {
        id: order.contractNumber, customer: order.customer, project: order.name, owner: order.owner,
        updated: signature.date, orderId: order.id
      });
    }
  }
  for (const order of orders) {
    if (order.cancelled) continue;
    addLinks(orderedQuotes, order.sourceQuote);
    const contract = signed.get(order.contractNumber);
    if (contract) noteWin(order.sourceQuote, contract.updated);
  }
  return { signed, wonQuotes, orderedQuotes };
}

const salesQuoteStageLabels = { quote: "待报价", followup: "已报价", won: "赢单", ordered: "已转销售订单", lost: "输单", hold: "搁置" };

function salesQuoteStage(quote, { wonQuotes, orderedQuotes }) {
  const requestId = quote.requestId ?? quote.intake?.requestId;
  if (quote.approved?.salesOrderId || orderedQuotes.has(requestId) || orderedQuotes.has(quote.versionId)) return "ordered";
  if (quote.approved?.contractId || wonQuotes.has(requestId) || wonQuotes.has(quote.versionId)) return "won";
  if (quote.customerOutcome === "lost") return "lost";
  if (quote.approved?.customerHold) return "hold";
  return quote.approved?.dispatch || quote.stage === "sent" ? "followup" : "quote";
}

function firstSentQuotesByRequest(quotes) {
  const first = new Map();
  for (const quote of quotes) {
    const issuedAt = Date.parse(quote.issuedAt);
    if (!Number.isFinite(issuedAt)) continue;
    const key = quote.requestId ?? quote.intake?.requestId ?? quote.id;
    const previous = first.get(key);
    if (!previous || issuedAt < Date.parse(previous.issuedAt)) first.set(key, quote);
  }
  return first;
}

function latestSentQuotesByRequest(quotes) {
  const latest = new Map();
  for (const quote of quotes) {
    const key = quote.requestId ?? quote.intake?.requestId ?? quote.id;
    const previous = latest.get(key);
    if (!previous || Date.parse(quote.issuedAt || quote.updated) > Date.parse(previous.issuedAt || previous.updated)) {
      latest.set(key, quote);
    }
  }
  return latest;
}

function salesOrderInboxStatuses(tasks) {
  const statuses = new Map();
  const labels = { invoice: "待开票", shipment: "待发货", approval: "审批", revision: "审批" };
  const weight = { invoice: 3, shipment: 2, revision: 1, approval: 1 };
  for (const task of tasks) {
    const label = labels[task.activity];
    if (task.category !== "订单" || !task.docCode || !label) continue;
    const previous = statuses.get(task.docCode);
    if (!previous || weight[task.activity] > weight[previous.activity]) {
      statuses.set(task.docCode, { activity: task.activity, label, detail: task.label });
    }
  }
  return statuses;
}

function sentQuoteStatus(quote) {
  if ((quote.approved?.versionOutcome ?? quote.customerOutcome) === "won") return "signing";
  const outcome = quote.nextFollowup?.outcome;
  if (outcome === "drawing_change") return "drawing_change";
  if (outcome === "negotiating" || outcome === "price_change") return "negotiating";
  return "waiting";
}

function salesQuoteStages({ sentQuotes, contracts, orders, currentOwner, people, now = Date.now() }) {
  const relationships = signedSalesContracts(contracts, orders);
  function row(activity, data, href) {
    const { id, code, category, customer, subject, updated, assignee = currentOwner, next } = data;
    const label = data.label ?? salesQuoteStageLabels[activity];
    return {
      id: activity + ":" + id, activity, label, title: label, category, docCode: code, context: subject,
      quoteFamily: data.quoteFamily, relatedQuotes: data.relatedQuotes,
      wonStatus: data.wonStatus, followupStatus: data.followupStatus,
      requestId: data.requestId, version: data.version, customer, assignee, owner: people[assignee]?.name, next: next || "",
      quoteFollowupLocked: data.quoteFollowupLocked,
      updated, updatedAt: Date.parse(updated) || 0, date: updated ? formatQueueDate(updated) : "—",
      waitingSince: data.waitingSince, handledAt: data.handledAt, alert: data.alert,
      href, stageHref: href, tone: activity === "won" ? "green" : activity === "lost" ? "red" : "blue"
    };
  }
  const entered = new Map(relationships.signed);
  for (const contract of contracts) {
    if (contract.preorderView && !contract.preorderFinanceOnly && !contract.cancelled && contract.preorderView.node !== "已作废") {
      entered.set(contract.id, { ...contract, updated: contract.generatedOn || contract.signedOn || contract.review?.submittedAt || "" });
    }
  }
  const orderedContracts = new Set(orders.filter(order => !order.cancelled).map(order => order.contractNumber));
  const records = [];
  for (const contract of entered.values()) {
    const work = contract.preorderView;
    if (contract.orderId || contract.orderIds?.some(Boolean) || orderedContracts.has(contract.id) ||
        work?.node === "已生成销售订单") continue;
    const wonStatus = work?.hold ? "下单搁置" : "待下单";
    const next = work?.hold ? work.hold.note + " · 跟进 " + work.hold.nextOn
      : work?.node || "待生成销售订单";
    records.push(row("won", {
      id: contract.id, code: contract.id, category: "合同", customer: contract.customer, subject: contract.project,
      label: work?.node || wonStatus, wonStatus,
      updated: contract.updated, assignee: contract.owner, next, waitingSince: contract.updated,
      alert: work?.hold ? salesAgeAlert("hold", work.hold.nextOn, now) : salesAgeAlert("won", contract.updated, now)
    }, workspaceDestination({ view: "order-contracts", contract: contract.id }, location.pathname)));
  }

  const pending = [];
  const seen = new Set();
  for (const quote of sentQuotes) {
    if (!quote.versionId || quote.isExample) continue;
    const stage = salesQuoteStage(quote, relationships);
    if (stage === "won" || stage === "ordered" || stage === "quote") continue;
    const key = quote.requestId || quote.versionId;
    if (seen.has(key)) continue;
    seen.add(key);
    const { customerHold, customerOutcomeAt, customerOutcomeNote } = quote.approved ?? {};
    if (stage === "followup") pending.push(quote);
    records.push(row(stage, {
      id: stage === "followup" ? quote.versionId : key, code: quote.id, category: "报价",
      quoteFamily: quote.approved?.quoteFamily, relatedQuotes: quote.approved?.relatedQuotes,
      requestId: quote.requestId, version: quote.version, customer: quote.customer, subject: quote.subject, assignee: quote.ownerId,
      updated: (stage === "lost" ? customerOutcomeAt : customerHold?.recordedAt) || quote.updated,
      waitingSince: (stage === "followup" ? quote.nextFollowup?.recordedAt ?? customerOutcomeAt : undefined)
        ?? quote.approved?.dispatch?.occurredAt ?? quote.issuedAt,
      handledAt: stage === "lost" ? customerOutcomeAt ?? quote.updated : customerHold?.recordedAt,
      alert: stage === "followup" ? salesAgeAlert("sent", quote.approved?.dispatch?.occurredAt ?? quote.issuedAt, now)
        : stage === "hold" ? salesAgeAlert("hold", customerHold?.recordedAt, now) : undefined,
      followupStatus: stage === "followup" ? sentQuoteStatus(quote) : undefined,
      label: quote.nextFollowup?.outcome === "negotiating" ? "议价中"
        : quote.customerOutcome === "won" || quote.approved?.contractId ? "待签约" : "已发出报价",
      quoteFollowupLocked: Boolean(quote.approved?.contractId),
      next: stage === "lost" ? customerOutcomeNote : customerHold?.note
    }, salesRecordUrl(quote, undefined, true).href));
  }
  return { pending, records, relationships };
}

function salesFollowups(sentQuotes, orders, currentOwner, now, versionLines) {
  const linked = new Map();
  for (const order of orders) {
    const id = order.sourceQuote?.versionId;
    if (!id || order.cancelled) continue;
    if (!linked.has(id)) linked.set(id, []);
    linked.get(id).push(order);
  }
  return sentQuotes.flatMap(quote => {
    const { versionId, approved, nextFollowup: plan } = quote;
    const outcome = approved?.versionOutcome ?? quote.customerOutcome;
    if (!versionId || outcome === "lost") return [];
    const nextAt = todoDeadline(plan?.nextAt);
    const expiry = todoDeadline(quote.validUntil);
    const expiring = expiry >= now && todoAlert(expiry, now);
    const awaitingFeedback = quote.stage === "sent" && outcome !== "won";
    if (!awaitingFeedback && !expiring && !Number.isFinite(nextAt)) return [];
    const ordersForVersion = linked.get(versionId);
    const lines = approved?.lines ?? (approved?.lineCount === 1 && approved.firstLine ? [approved.firstLine]
      : ordersForVersion && (expiring || awaitingFeedback) && versionLines?.(versionId));
    const fulfilled = fullyOrdered(lines, ordersForVersion);
    const showExpiry = expiring && lines !== null && !fulfilled;
    if (!showExpiry && !Number.isFinite(nextAt) && (!awaitingFeedback || fulfilled)) return [];
    const follow = Number.isFinite(nextAt);
    const deadlineAt = follow && (!showExpiry || nextAt <= expiry) ? nextAt : showExpiry ? expiry : undefined;
    const label = follow ? "客户跟进" : showExpiry ? "报价到期" : "等待客户反馈";
    const alert = highestTodoAlert(todoAlert(deadlineAt, now),
      salesAgeAlert("sent", approved?.dispatch?.occurredAt ?? quote.issuedAt, now));
    return [{
      quoteFamily: approved?.quoteFamily, relatedQuotes: approved?.relatedQuotes,
      id: "followup:" + versionId, docCode: quote.id, version: quote.version, requestId: quote.requestId,
      title: quote.subject + " · " + label, context: quote.customer + " · " + quote.subject, customer: quote.customer,
      category: "报价", activity: "followup", module: "销售报价", salesRecord: true,
      quoteFollowupLocked: Boolean(approved?.contractId), followupStatus: sentQuoteStatus(quote),
      isExample: quote.isExample, previewOnly: Boolean(quote.previewRecord),
      label: follow && showExpiry ? "客户跟进 · 报价到期" : label, tone: "blue", deadlineAt, alert,
      flow: getSalesQuoteFlow(quote.stage, quote, undefined, Boolean(ordersForVersion?.length)),
      assignee: quote.ownerId ?? currentOwner, updated: plan?.recordedAt ?? quote.updated,
      waitingSince: plan?.recordedAt ?? quote.issuedAt ?? approved?.dispatch?.occurredAt,
      next: [plan?.note, follow && "约定跟进 " + formatQueueDate(plan.nextAt),
        showExpiry && "报价到期 " + formatQueueDate(quote.validUntil)].filter(Boolean).join(" · "),
      href: salesRecordUrl(quote, undefined, follow || awaitingFeedback).href
    }];
  });
}

// Limit the sales view only. Keep the source order and its audit history intact.
function salesInvoiceOrder(order) {
  const work = order.work;
  if (!work) return order;
  const hidden = new Set((work.risks ?? []).filter(r => r.kind === "回款逾期" && r.uid).map(r => r.uid));
  const customerPayments = (work.entries ?? []).filter(item => item.kind === "payment" && !item.reversal)
    .map(({ id, number, date, cents }) => ({ id, number, date, cents }));
  return { ...order, customerPayments, work: { ...work,
    ops: work.ops?.filter(op => op !== "payment" && op !== "installment"),
    entries: work.entries?.filter(item => item.kind === "invoice"),
    risks: (work.risks ?? []).filter(r => r.kind !== "回款逾期"),
    todos: work.todos?.filter(t => t.label !== "回款逾期" && !hidden.has(t.uid))
  } };
}

function shipmentTaskHref(order, target) {
  const route = order.shipmentAssignment ? {
    project: order.id, workQueue: "shipment", orderTask: target
  } : { project: order.id, orderTask: target };
  return "?" + new URLSearchParams(route);
}

function orderHasShipment(order) {
  const delivery = order?.delivery;
  return delivery?.hasShipped ?? Boolean(delivery?.shipments?.length || delivery?.complete || order?.work?.delivered);
}

// One projection is used by the sales inbox, notifications and the current step in the order timeline.
// Split drawings can be returned separately. A drawing review or sign-off is an order-wide event.
function salesTechnicalProgress(order, now = Date.now()) {
  const work = order.work;
  if (!work || !["working", "technicalReview", "done"].includes(work.phase) || work.change ||
      work.externalChanges?.length || work.active === false || order.cancelled || order.stage === "closed") return [];
  const handoffs = (work.tasks ?? []).filter(task => task.type === "handoff" && task.id);
  const review = work.technicalApproval;
  const labels = { awaitingSupervisor: "待技术主管接收", awaitingAssignment: "待技术主管分派",
    waiting: "待技术员接收", active: "出图中", returned: "待补技术资料" };
  const reviewing = review?.state === "pending" || work.phase === "technicalReview";
  const complete = !reviewing && work.phase === "done";
  const pending = handoffs.filter(task => labels[task.state]);
  const targets = reviewing || complete ? handoffs.slice(0, 1) : pending;
  const directory = [...(work.engineering ?? []), ...(work.sales ?? [])];
  const member = id => directory.find(person => person.id === id)?.name;
  const rows = [];
  for (const task of targets) {
    const returned = !reviewing && !complete && task.state === "returned";
    const canSupply = returned && work.actions?.includes("supplement");
    // A reply consumes the sales todo only. Technical confirmation ends that one issue.
    const open = (task.questions || []).filter(q => q.id && q.status !== "resolved")
      .sort((a,b) => Date.parse(b.updated || b.at)-Date.parse(a.updated || a.at));
    const salesIssue = open.find(q => q.status === "sales");
    const projects = task.state === "active" && !reviewing && !complete ? task.projects ?? [] : [];
    const approvals = work.actions?.includes("decideEngineering")
      ? projects.filter(p => p.change?.state === "pending" && p.change.canDecide !== false) : [];
    // The first approval uses the handoff row unless an open question needs it.
    const approval = !open.length && approvals.shift();
    const waiting = approval || projects.find(p => p.change?.state === "pending");
    for (const project of approvals) {
      const item = project.change, href = engineeringChangeHref(order,task,project);
      const label = item.stage === "supervisor" ? "工程变更待主管复核" : "工程变更待销售确认";
      const assignee = work.actor || work.assignee || order.owner;
      rows.push({id:"order:" + order.id + ":" + task.id + ":" + project.projectId,
        docCode:order.id, category:"订单", module:"技术交接", activity:"approval", approvalStep:"review",
        technicalProgress:"engineering-change", engineeringStage:item.stage || "sales", label, title:label, assignee,
        owner:member(assignee) || (item.stage === "supervisor" ? "销售主管" : "销售经办人"),
        lineName:project.name, context:order.name, customer:order.customer, updated:item.at, waitingSince:item.at,
        date:formatQueueDate(item.at), tone:"blue", next:[project.name,item.summary].filter(Boolean).join(" · "),
        href,stageHref:href});
    }
    const problem = projects.find(p => p.state === "failed");
    const current = problem || projects.find(p => !p.checked);
    const progressLabel = waiting ? (waiting.change.stage === "supervisor" ? "工程变更待主管复核" : "工程变更待销售确认") : problem ? "建模失败" :
      current?.change?.state === "approved" ? "变更待应用" : current?.change?.withdrawn ? "变更已撤回" : current?.change?.state === "returned" ? "变更已退回" :
      current?.drawings ? "待技术自检" : current?.holes ? "待出图" : current?.assembly ? "待核对孔位" :
      current?.stage || (task.canSubmit ? "待提交审图" : "");
    const question = salesIssue || open[0] || (!complete && !reviewing && task.questions?.filter(q => !q.id).at(-1));
    const response = question && !question.id && work.events?.find(event => event.task === task.id && event.title?.startsWith("补充资料并重提"));
    const unresolved = question && (question.id ? !!salesIssue : !response || Date.parse(question.at) > Date.parse(response.at));
    const label = !returned && salesIssue ? "待销售确认" : !returned && open.length ? "待技术复核"
      : complete ? "技术完成" : reviewing ? "待技术主管审图" : progressLabel || labels[task.state];
    const waitingSince = reviewing ? review?.submittedAt ?? work.nodeStarted
      : complete ? review?.submittedAt ?? task.started ?? task.created : approval?.change?.at ?? technicalTaskStart(work, task);
    const handledAt = complete ? review?.at ?? task.drawingApprovedAt ?? task.completed : undefined;
    const updated = handledAt ?? waitingSince ?? work.nodeStarted ?? order.confirmedOn;
    const supervisor = task.state === "awaitingSupervisor" || task.state === "awaitingAssignment";
    const sales = work.assignee || order.owner;
    const deciding = !open.length && waiting;
    const approver = deciding && waiting.change.stage === "supervisor" ? (approval && work.actor || "销售主管") : sales;
    const assignee = deciding ? approver : returned || salesIssue ? sales : complete ? "technical-complete"
      : reviewing ? (work.ops?.includes("approveDrawings") ? work.actor : "技术主管")
      : supervisor ? task.supervisor || "技术主管" : task.person || "技术员";
    const owner = deciding && waiting.change.stage === "supervisor" ? member(assignee) || "销售主管"
      : returned || salesIssue || deciding ? member(sales) || (sales === order.owner ? order.ownerName : "") || "销售经办人"
      : complete ? review?.reviewer || task.personName || "技术主管"
      : reviewing ? member(assignee) || "技术主管"
      : supervisor ? task.supervisorName || member(task.supervisor) || "技术主管"
      : task.personName || member(task.person) || "技术员";
    const line = (returned ? task.returnLine : null) ?? approval?.line ?? question?.line;
    const indices = (returned || unresolved || open.length || approval) && Number.isInteger(line) ? [line] : reviewing || complete ? [] : task.lines ?? [];
    const lineName = [...new Set(indices.map(index => order.lines?.[index]?.name).filter(Boolean))].join("、");
    const detail = [returned && task.reason, unresolved && (question.history?.at(-1)?.note || question.note)].filter((item, i, all) => item && all.indexOf(item) === i).join(" · ");
    const chat = question?.id && !canSupply && (sales === work.actor || work.assignee === work.actor);
    const href = approval ? engineeringChangeHref(order,task,approval) : "?" + new URLSearchParams({ project: order.id, orderTask: canSupply ? "supplement" : chat ? "order-question" : "technical-info", ref: task.id,
      ...(chat ? {question:question.id} : {}) });
    const due = !reviewing && !complete && (task.drawingDeadline || task.deadline);
    const deadline = due ? todoDeadline(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(due) ? due + ":00+08:00" : due) : NaN;
    rows.push({
      id: "order:" + order.id + ":" + (reviewing || complete ? "execution.drawings" : task.id),
      docCode: order.id, category: "订单", module: "技术交接", activity: returned ? "order" : "drawing",
      technicalProgress: approval ? "engineering-change" : canSupply ? "supplement" : complete ? "complete" : "progress",
      ...(approval ? {activity:"approval",approvalStep:"review",engineeringStage:approval.change.stage || "sales"} : {}),
      technicalQuestions: !!unresolved, questionAt: !returned && unresolved ? question.updated || question.at : undefined,
      label, title: label, assignee, owner, lineName,
      context: order.name, customer: order.customer, updated, waitingSince, handledAt,
      date: updated ? formatQueueDate(updated) : "—", tone: returned ? "amber" : complete ? "green" : "blue",
      next: [lineName, approval?.change?.summary || detail || label].filter(Boolean).join(" · "), href, stageHref: href,
      deadlineAt: Number.isFinite(deadline) ? deadline : undefined,
      alert: Number.isFinite(deadline) ? todoAlert(deadline, now, "", "drawing") : undefined
    });
  }
  return rows.sort((a, b) => Number(b.label === labels.returned) - Number(a.label === labels.returned) ||
    (Date.parse(a.waitingSince) || 0) - (Date.parse(b.waitingSince) || 0));
}

function salesOrderTodos({ orders, orderTasks, complaints, deliveryRisks, complaintVerifications, now }) {
  const rows = new Map();
  const cases = new Map(complaints.map(item => [item.id, item]));
  const tasks = new Map();
  for (const task of orderTasks) {
    if (!tasks.has(task.docCode)) tasks.set(task.docCode, []);
    tasks.get(task.docCode).push(task);
  }
  for (const order of orders) {
    const work = order.work ?? {};
    const prefix = "order:" + order.id + ":";
    const active = !order.cancelled && order.stage !== "closed" && work.active !== false;
    const risks = (work.risks ?? []).filter(risk => risk.kind !== "签收超期");
    const drawings = new Map((work.tasks ?? []).filter(task => task.type === "handoff" &&
      ["awaitingSupervisor", "awaitingAssignment", "waiting", "active"].includes(task.state)).map(task => [
        task.id, { awaitingSupervisor: "待技术主管接收", awaitingAssignment: "待技术主管分配", active: "出图中" }[task.state]
          ?? ((task.automatic || task.person) ? "待接收" : "分配中")
      ]));
    const productionState = work.production?.state;
    const productionStages = ["待接收", ...(work.production?.stepNames ?? standardProductionStages)];
    const productionPending = !work.delivered && (["planning", "waiting", "working"].includes(productionState) ||
      (!productionState && (order.stage === "technical" && work.phase === "done" && work.local ||
        order.stage === "production")));
    const waitingQuality = (productionState === "quality" || (productionState === "qualified" && work.production.processVersion === 2 &&
      !work.production.stockedOn) || (!productionState && order.stage === "quality"))
      && !work.change && !work.externalChanges?.length;
    const complaintTasks = new Set((work.tasks ?? []).filter(task => task.complaintId).map(task => task.id));
    const generated = new Set(risks.map(risk => risk.uid));
    const existing = new Map();
    for (const task of tasks.get(order.id) ?? []) {
      const key = task.orderTask ?? task.id.slice(prefix.length);
      if (["待签收", "签收超期", "订单签收"].includes(task.label.replace(/^超期 · /, "")) || key.startsWith("RC-") || (!active && key !== "comments") ||
          (work.delivered && key.startsWith("execution."))) continue;
      if (generated.has(key)) {
        existing.set(key, task);
        continue;
      }
      // Hand-off and production tasks already exist before the fulfillment service flags them.
      const date = Number.isFinite(task.deadlineAt) ? workbenchDay.format(task.deadlineAt) : null;
      const deadlineAt = date ? todoDeadline(date) : undefined;
      const approvalStep = key === "review" ? "review"
        : key === "order" && work.phase === "draft" && work.actions?.includes("submit") ? "submit" : undefined;
      const returned = key === "order" && work.phase === "returned";
      const revisionUrl = returned && work.actions?.includes("edit") ? new URL(task.href, location.href) : undefined;
      revisionUrl?.searchParams.set("orderTask", "edit-returned");
      const label = approvalStep === "review" ? "待主管审核" : approvalStep === "submit" ? "待提交审核"
        : returned ? "待修改" : drawings.get(key) ?? task.label.replace(/^超期 · /, "");
      rows.set(task.id, { ...task, deadlineAt, label, approvalStep,
        title: key === "review" && work.change ? "订单变更审批" : task.title,
        waitingSince: orderTaskStart(order, key),
        complaintRelated: complaintTasks.has(key),
        returnReason: returned ? work.reason || work.reviewed?.note : undefined,
        revisionHref: revisionUrl?.href,
        activity: approvalStep ? "approval" : returned ? "revision" : drawings.has(key) ? "drawing" : task.activity,
        flow: approvalStep ? todoFlow(approvalStages, label) : returned ? todoFlow(revisionStages, label)
          : todoFlow(drawingStages, drawings.get(key)) ?? task.flow,
        tone: returned ? "amber" : task.tone,
        alert: approvalStep === "review" ? undefined : todoAlert(deadlineAt, now, "", drawings.has(key) ? "drawing" : undefined) });
    }
    const technical = salesTechnicalProgress(order, now);
    for (const item of work.cases ?? []) {
      const opened = work.events?.find(event => event.title === "登记客诉 · " + item.id);
      const saved = cases.get(item.id);
      cases.set(item.id, { ...item, ...saved,
        openedAt: item.openedAt ?? saved?.openedAt ?? opened?.at });
    }
    const invoice = order.finance;
    const fullyShipped = order.stage === "closed" || order.delivery?.complete || work.delivered;
    const submitInvoice = work.settlementActions?.includes("submitInvoiceApproval");
    const reviewInvoice = work.settlementActions?.includes("approveInvoice");
    // Older office servers expose only invoice operations on fully delivered orders.
    const legacyInvoice = !("settlementActions" in work) && !("invoiceApproval" in work);
    const registerInvoice = (legacyInvoice ? fullyShipped : work.invoiceApproval?.state === "approved") && work.ops?.includes("invoice");
    if (!order.cancelled && invoice && invoice.total > invoice.billed && (legacyInvoice || orderHasShipment(order)) &&
        (submitInvoice || reviewInvoice || registerInvoice)) {
      const id = prefix + "invoice";
      const href = "?" + new URLSearchParams(registerInvoice ? { view: "order-finance", order: order.id }
        : { view: "dashboard", settlement: "invoice", settleOrder: order.id });
      const updated = order.updated ?? order.confirmedOn;
      const deliveredAt = (order.delivery?.shipments ?? []).map(item => item.sent || item.at).filter(Boolean).sort().at(legacyInvoice ? -1 : 0)
        ?? (typeof work.delivered === "string" ? work.delivered : undefined);
      const assignee = work.active === false ? order.owner : work.assignee ?? order.owner;
      rows.set(id, {
        id, docCode: order.id, context: order.name, customer: order.customer, module: "开票管理",
        category: "订单", activity: "invoice", tone: "blue", assignee,
        updated, date: updated ? formatQueueDate(updated) : "—",
        waitingSince: deliveredAt, alert: salesAgeAlert("invoice", deliveredAt, now),
        title: "待开票", label: "待开票", next: registerInvoice ? "办理剩余开票金额" : submitInvoice ? "提交开票审批" : "处理开票审批",
        href, stageHref: href
      });
    }
    if (!active) continue;
    if (!technical.length && work.technicalApproval?.state === "pending" && !work.change && !work.externalChanges?.length) {
      const id = prefix + "execution.drawings";
      const assigned = work.ops?.includes("approveDrawings");
      const href = "?" + new URLSearchParams(order.fulfillmentAssignment
        ? { project: order.id, workQueue: "production", orderTask: "execution.drawings" }
        : { project: order.id, orderTask: "execution.drawings" });
      const updated = work.technicalApproval.submittedAt ?? order.updated;
      rows.set(id, { id, docCode: order.id, context: order.name, customer: order.customer, module: "技术交接",
        category: "订单", tone: "blue", activity: "drawing", title: "待技术主管审核图纸", label: "待技术主管审核图纸",
        assignee: assigned ? work.actor ?? order.owner : "技术主管", updated, href, stageHref: href,
        waitingSince: work.technicalApproval.submittedAt,
        updatedAt: Date.parse(updated) || 0, date: updated ? formatQueueDate(updated) : "—" });
    }

    // A delivery date and several batches still lead to one delivery action on this order.
    // Keep unrelated steps (approval, production, receipt) independent.
    const reminders = new Map();
    function add(key, risk, target, label, exception = "") {
      const old = reminders.get(key);
      const at = todoDeadline(risk.due);
      const deadlineAt = Number.isFinite(at) ? at : undefined;
      if (!old || (deadlineAt ?? Infinity) < (old.deadlineAt ?? Infinity)) {
        reminders.set(key, { risk, target, label, deadlineAt, exception: exception || old?.exception });
      } else if (exception) old.exception = exception;
    }
    for (const risk of risks) {
      if (risk.kind === "整改延期" || risk.kind === "回款逾期") continue;
      if (risk.kind.includes("客诉")) {
        const item = cases.get(risk.ref);
        cases.set(risk.ref, { id: risk.ref, orderId: order.id, issue: risk.text, status: "待处理",
          owner: order.owner, customer: order.customer, ...item, due: item?.due || risk.due,
          severity: risk.kind === "高优先客诉" ? "高" : item?.severity });
        continue;
      }
      const target = risk.area + "." + risk.ref;
      if (risk.kind === "交付临期" || risk.kind === "交付逾期") {
        if (!work.delivered) add("execution.promise", risk, target, "订单交付");
      } else if (risk.kind === "交付异常") {
        // For anomalies 'due' is the incident date, not an overdue deadline.
        add(target, { ...risk, due: null }, target, "交付核实", risk.kind);
      } else {
        const labels = { 技术延期: "技术交接", 生产延期: "生产进度" };
        const label = labels[risk.kind];
        add(risk.kind === "技术延期" ? risk.ref : target, risk, target, label || "履约处理", label ? "" : risk.kind);
      }
    }
    if (productionPending) {
      const step = productionState === "working" ? productionStages[(work.production.steps?.length ?? 0) + 1]
        : productionStages.find(name => name !== "待接收" && order.currentNode?.startsWith(name));
      const label = productionState === "planning" ? "待安排生产计划" : step ?? "待接收";
      add("execution.production", { due: work.production?.processVersion === 2 ? order.due : work.production?.end }, "execution.production", label);
      const production = reminders.get("execution.production");
      production.label = label;
      production.activity = "production";
    }
    if (waitingQuality) {
      const key = "execution.production";
      const label = productionState === "qualified" ? "待入库" :
        work.production?.qualityStarted || order.currentNode === "质检中" ? "质检中" : "待接收";
      add(key, { due: work.production?.processVersion === 2 ? order.due : undefined }, key, label);
      const inspection = reminders.get(key);
      inspection.label = label;
      inspection.activity = "quality";
    }
    const overdueBatches = [];
    if (!fullyShipped) {
      const batches = order.delivery?.batches ?? [];
      for (const batch of batches) {
        if (batch.complete) continue;
        const timing = todoAlert(todoDeadline(batch.due), now);
        if (timing) add("execution.promise", batch, "execution." + batch.id, "订单交付");
        if (timing?.bucket === "overdue") overdueBatches.push(batch.id);
      }
      if ((!batches.length || order.delivery.items?.some(line => line.planned < line.ordered)) &&
          todoAlert(todoDeadline(order.due), now)) {
        add("execution.promise", order, "execution.promise", "订单交付");
      }
      for (const risk of deliveryRisks) {
        if ((risk.orderId ?? risk.id) === order.id) {
          add("execution.promise", risk, "execution.promise", "订单交付", risk.value || risk.status || "交付异常");
        }
      }
    }
    const waitingShipment = !work.delivered && !order.delivery?.complete && !work.change && !work.externalChanges?.length &&
      (productionState === "qualified" && (work.production?.processVersion !== 2 || work.production?.stockedOn)
        || work.ops?.includes("ship"));
    const pendingBatches = waitingShipment ? (order.delivery?.batches ?? [])
      .filter(batch => !batch.complete && Object.values(batch.items ?? {}).some(part => part.sent < part.planned))
      .sort((left, right) => (left.due || "9999").localeCompare(right.due || "9999")) : [];
    const readyBatch = pendingBatches[0];
    const unplanned = order.delivery?.items?.some(line => line.planned < line.ordered);
    const overdueBatchText = overdueBatches.length ? `逾期批次 ${overdueBatches.join("、")}` : "";
    const shipmentContext = [order.name, pendingBatches.length ? `${pendingBatches.length} 批待发货` : "待安排发货",
      overdueBatchText, readyBatch && unplanned ? "还有产品待排期" : ""].filter(Boolean).join(" · ");
    if (waitingShipment) {
      const key = "execution.promise";
      const delivery = reminders.get(key);
      const deadline = todoDeadline(readyBatch?.due ?? order.due);
      const deadlineAt = Math.min(delivery?.deadlineAt ?? Infinity, Number.isFinite(deadline) ? deadline : Infinity);
      reminders.set(key, { risk: delivery?.risk ?? readyBatch ?? order, target: readyBatch ? "execution." + readyBatch.id : key,
        label: "待发货", deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : undefined,
        exception: delivery?.exception, activity: "shipment" });
    }
    for (const [key, { risk, target, label: reminderLabel, deadlineAt, exception, activity: category }] of reminders) {
      const id = prefix + key;
      const task = rows.get(id);
      const original = task ?? existing.get(risk.uid);
      const drawing = drawings.get(key);
      const label = drawing ?? reminderLabel;
      const progressActivity = { 技术延期: "drawing", 生产延期: "production", 质检延期: "quality" }[risk.kind];
      const activity = category ?? (drawing ? "drawing" : progressActivity ?? original?.activity ?? "order");
      const steps = { drawing: drawingStages, production: productionStages, quality: qualityStages, shipment: shipmentStages }[activity];
      const dept = { shipment: "发货组", production: "生产组", quality: "质量组" }[activity];
      const assigneeFromQueue = work.automaticFulfillment && !order.currentOwner ? dept : undefined;
      const handler = order.fulfillmentAssignment ? order.owner : activity === "shipment"
        ? ((readyBatch || work.automaticFulfillment) ? work.operators?.dispatcher : undefined)
          || order.currentOwner || assigneeFromQueue || work.assignee || order.owner
        : activity === "production" ? work.operators?.factory || order.currentOwner || assigneeFromQueue
        : activity === "quality" ? work.operators?.inspector || order.currentOwner || "质量组"
        : undefined;
      const assignee = handler ?? original?.assignee ?? work.assignee ?? order.owner;
      const href = activity === "shipment" ? shipmentTaskHref(order, target) :
        "?" + new URLSearchParams(order.fulfillmentAssignment
          ? { project: order.id, workQueue: "production", orderTask: target }
          : { project: order.id, orderTask: target });
      const updated = original?.updated ?? order.updated ?? order.confirmedOn;
      const production = work.production ?? {};
      const waitingSince = activity === "shipment" ? todoDayStart(production.stockedOn) ?? production.stockedAt ?? production.qualified ?? todoDayStart(production.qualifiedOn)
        : activity === "production" ? production.stepStart ?? work.events?.filter(event => event.stage === "生产" && event.flow).at(-1)?.at
        : activity === "quality" ? production.qualityStarted ?? production.finished
        : key === "execution.promise" ? deliveryReminderStart(risk.due) : undefined;
      const deadline = activity === "quality" && progressActivity !== "quality" && production.processVersion !== 2
        ? undefined : deadlineAt ?? task?.deadlineAt;
      const context = task?.context ?? order.name;
      rows.set(id, {
        docCode: order.id, context: order.name, customer: order.customer, module: "订单管理",
        category: "订单", tone: "blue",
        updated, updatedAt: Date.parse(updated) || 0, date: updated ? formatQueueDate(updated) : "—",
        ...task, title: label, label, activity, assignee, id, href, stageHref: href, deadlineAt: deadline,
        waitingSince: waitingSince ?? original?.waitingSince ?? orderTaskStart(order, key),
        context: activity === "shipment" ? shipmentContext
          : key === "execution.promise" && overdueBatchText ? context + " · " + overdueBatchText : context,
        flow: steps ? todoFlow(steps, label) : task?.flow,
        owner: (activity === "shipment" ? (readyBatch ? work.operatorNames?.dispatcher : original?.assignee === assignee ? original?.owner : undefined)
          : activity === "production" ? work.operatorNames?.factory || (original?.assignee === assignee ? original?.owner : undefined)
          : activity === "quality" ? work.operatorNames?.inspector || (original?.assignee === assignee ? original?.owner : undefined)
          : original?.owner) ?? (assignee === order.owner ? order.ownerName : undefined),
        next: [activity === "shipment" && !readyBatch ? "填写计划发货日期、收货信息和本批发货数量" : task?.next,
          risk.text || label].filter(Boolean).join(" · "),
        alert: highestTodoAlert(todoAlert(deadline, now, exception, activity === "drawing" ? "drawing"
          : activity === "production" || (activity === "quality" && production.processVersion === 2) ? "production" : undefined),
          activity === "shipment" ? salesAgeAlert("shipment", production.stockedOn, now)
            : activity === "production" ? planningAlert(work, now) : undefined)
      });
    }
    if (technical.length) {
      // After the individual drawings finish, the review belongs to the whole order.
      for (const task of work.tasks ?? []) {
        if (task.type === "handoff" && task.state === "done") rows.delete(prefix + task.id);
      }
    }
    for (const item of technical) {
      // Replace the service todo and any deadline reminder for the very same handoff.
      const prior = rows.get(item.id);
      rows.set(item.id, { ...item, alert: highestTodoAlert(item.alert, prior?.alert),
        deadlineAt: item.deadlineAt ?? prior?.deadlineAt });
    }
  }
  const closed = new Set(["已处理", "已关闭", "已完成", "已解决", "已取消", "已撤销", "已结案"]);
  const assignedCases = new Set();
  for (const item of complaintVerifications) {
    assignedCases.add(item.id);
    const saved = cases.get(item.id);
    cases.set(item.id, { ...saved, ...item, openedAt: item.openedAt ?? saved?.openedAt });
  }
  for (const item of cases.values()) {
    if (!item.id || !item.status || closed.has(item.status)) continue;
    const id = "complaint:" + item.id;
    const warning = complaintWarning(item, now);
    const priority = item.severity === "高" ? "高优先客诉" : "";
    rows.set(id, {
      id, docCode: item.id, title: item.issue || "客诉处理", context: item.issue || item.orderId || "客诉处理",
      customer: item.customer || item.orderId, category: "客诉", activity: "complaint", module: "订单管理",
      label: item.status === "待验证" ? "待客户确认" : item.status, tone: "amber",
      flow: todoFlow(complaintStages, item.status === "待验证" ? "待客户确认" : item.status),
      verificationAction: assignedCases.has(item.id),
      isExample: item.isExample, assignee: item.verification?.person && item.status === "待验证" ? item.verification.person : item.owner,
      owner: item.status === "待验证" && item.verification ? item.verification.personName : item.ownerName,
      responsibility: item.status === "待验证" ? item.verification?.department : undefined,
      updated: item.updated ?? item.openedOn,
      waitingSince: item.openedAt ?? item.waitingSince ?? todoDayStart(item.openedOn),
      deadlineAt: warning.deadlineAt,
      alert: warning.alert ? {
        ...warning.alert, label: [priority, warning.alert.label].filter(Boolean).join(" · ")
      } : todoAlert(undefined, now, priority),
      next: item.issue, href: "?" + new URLSearchParams({ view: "order-complaints", complaint: item.id })
    });
  }
  return [...rows.values()];
}

function getHomeWorkbenchTasks({
  projects, people, currentOwner, quotes, sentQuotes = [], framePreview, projectTasks = workbenchData.projectTasks,
  complaints, orders, orderTasks = [], deliveryRisks, complaintVerifications = [], versionLines,
  sentRequests = new Set(), now = Date.now()
}) {
  const items = [
    ...quotes.flatMap(quote => {
      const previouslySent = quote.stage === "sent" || sentRequests.has(quote.requestId ?? quote.intake?.requestId ?? quote.id);
      const alert = highestTodoAlert(previouslySent ? undefined
        : salesAgeAlert("quote", quote.intake?.createdAt ?? quote.selection?.createdAt, now),
        bidDeadlineAlert(quote.selection?.bid ?? quote.intake?.bid, now));
      const ownerView = quote.intake?.kind === "quote" && currentOwner &&
        (quote.selection?.ownerId ?? quote.ownerId ?? quote.intake.ownerId) === currentOwner &&
        !quote.teamRead && !quote.isExample && !quote.previewRecord && !quote.versionId && !quote.approved &&
        !quote.selection?.hasOfficialVersion && !quote.selection?.review && !quote.selection?.directFlow &&
        ["selection", "costing"].includes(quote.stage) && !legacyAEQuote(quote);
      const scope = new Set(quote.selection?.draftQuoteGenerated?.lines?.map(item => item.key));
      const deskLines = salesDeskLines(quote, ownerView)?.filter((_, i) => !scope.size ||
        !quote.selection?.draftQuoteGenerated?.pendingLines || scope.has(quote.selection.lines[i].key));
      const deskCreated = quote.intake?.createdAt ?? quote.selection?.createdAt;
      return [...studioFollowUps(quote, currentOwner),
        ...quoteLineTasks(quote, currentOwner).map(task => ({
          ...task, deskLines, deskCreated, emptyQuote: isEmptySalesDraft(quote),
          deskSelection: Boolean(ownerView && !task.approvalStep && !task.quoteEngineeringChange),
          deskRefresh: Boolean(ownerView && quote.selection),
          deskCustomerHref: ownerView && quote.intake.customerId
            ? workspaceDestination({ role: "sales", view: "customers", customer: quote.intake.customerId }) : undefined,
          project: quote.intake?.project?.name ?? task.project,
          ...(alert && { alert })
        }))];
    }),
    ...salesFollowups(sentQuotes, orders ?? [], currentOwner, now, versionLines),
    ...salesOrderTodos({ orders: orders ?? [], orderTasks, complaints: complaints ?? [], deliveryRisks: deliveryRisks ?? [], complaintVerifications, now }),
    ...projectTasks.flatMap(task => {
      const project = projects.find(record => record.id === task.id);
      return project ? [{
        ...task, context: project.name, customer: project.customer, assignee: project.owner, source: project.id
      }] : [];
    })
  ];

  return [...new Map(items.map(item => [item.id, withApprovalSla(item, now)])).values()].map(item => {
    const target = new URL(item.href, location.href);
    if (framePreview) target.searchParams.set("layout", "frame");
    const stageTarget = new URL(target);
    if (item.activity !== "complaint" && item.category !== "订单") stageTarget.searchParams.set("task", "current");
    // A carry-over line can predate the batch that now owns it.
    const createdAt = item.quoteFamily ? Date.parse(item.deskCreated) : NaN;
    const updated = createdAt > (Date.parse(item.updated) || 0) ? item.deskCreated : item.updated;
    const updatedAt = Date.parse(updated);
    return {
      ...item, updated,
      // Hold a finishing row in place until it collapses. Compare instants across timestamp formats.
      updatedAt: Math.max(createdAt || 0, Date.parse(item.lastPendingUpdate ?? updated) || 0),
      owner: item.owner ?? people[item.assignee]?.name ?? ({ approval: "批准岗" })[item.assignee],
      date: item.date ?? (Number.isFinite(updatedAt) ? formatQueueDate(item.updated) : "—"),
      href: target.href, stageHref: stageTarget.href
    };
  });
}

function formatNotificationTime(updated, absoluteTime, now) {
  const minutes = Math.floor((now - Date.parse(updated)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes >= 1440) return absoluteTime;
  if (minutes === 0) return "刚刚";
  if (minutes < 60) return minutes + " 分钟前";
  return Math.floor(minutes / 60) + " 小时前";
}

function tenderNotifications(data, currentOwner, now) {
  const day = workbenchDay.format(now);
  const notices = [];
  function appendTender(source, dates, href) {
    const description = [source.code ?? source.id, source.customer, source.subject ?? source.project].filter(Boolean).join(" · ");
    const alert = bidDeadlineAlert({ deadline: dates.deadline }, now);
    if (alert) {
      const time = dates.deadline.replace("T", " ");
      notices.push({
        id: "tender:deadline:" + source.id + ":" + dates.deadline + ":" + alert.bucket,
        title: alert.label, description, time, updated: dates.deadline + ":00+08:00", tone: "warning",
        detail: "截标时间（北京时间） " + time + "。请核对投标提交状态。", href
      });
    }
    if (dates.opening?.startsWith(day + "T")) {
      const time = dates.opening.replace("T", " ");
      notices.push({
        id: "tender:opening:" + source.id + ":" + dates.opening,
        title: "开标提醒", description, time, updated: dates.opening + ":00+08:00", tone: "info",
        detail: "开标时间（北京时间） " + time + "。", href
      });
    }
  }
  for (const opportunity of data?.records ?? []) {
    if (opportunity.owner !== currentOwner || ["won", "lost"].includes(opportunity.stage) ||
        opportunity.quotes.some(quote => quote.inquiryType === "投标")) continue;
    const tender = opportunity.publicTender ?? opportunity.bid;
    if (!tender || tender.result) continue;
    appendTender(opportunity, { deadline: tender.submitted ? null : tender.deadline, opening: tender.opening },
      workspaceDestination({ view: "dashboard", opportunity: opportunity.id }, location.pathname));
  }
  // The quote list from the opportunities API is scoped to the signed-in owner.
  for (const quote of data?.quotes ?? []) {
    if (quote.inquiryType !== "投标") continue;
    appendTender(quote, { deadline: quote.pendingBidDeadline, opening: quote.pendingBidOpening },
      workspaceDestination({ role: "sales", quote: quote.code, rid: quote.id, task: "current" }, location.pathname));
  }
  return notices.sort((left, right) => left.updated.localeCompare(right.updated));
}

function engineeringChangeHref(order,task,project) {
  return "?" + new URLSearchParams({ project: order.id, orderTask: "engineering-change",
    ...(project.change.id ? {changeId:project.change.id,stage:project.change.stage} : {}),
    ref: task.id, projectId: project.projectId, draftVersion: String(project.change.version) });
}

function orderReviewNotifications(orders, currentOwner, now) {
  const notices = new Map();
  for (const order of orders) {
    const work = order.work;
    if (!currentOwner || !work || order.cancelled || order.isDemo || (work.actor && work.actor !== currentOwner)) continue;
    if (work.active !== false && order.stage !== "closed" && work.phase === "working" &&
        work.actions?.includes("decideEngineering")) {
      for (const task of work.tasks ?? []) {
        if (task.type !== "handoff" || task.state !== "active") continue;
        for (const project of task.projects ?? []) {
          const request = project.change;
          if (request?.state !== "pending" || !(request.canDecide ?? ((work.assignee || order.owner) === currentOwner))
            || !Number.isFinite(Date.parse(request.at))) continue;
          const id = ["engineering-change",order.id,project.projectId,request.id || request.version,request.stage,request.at].join(":");
          const title = request.stage === "supervisor" ? "工程变更待主管复核" : "工程变更待销售确认";
          notices.set(id, { id, orderId: order.id, approvalNotice: true, title, tone: "info",
            description: [order.id, order.customer, project.name].filter(Boolean).join(" · "),
            detail: request.summary || request.reason, updated: request.at,
            time: formatNotificationTime(request.at, formatQueueDate(request.at), now),
            href: new URL(engineeringChangeHref(order,task,project),location.href).href });
        }
      }
    }
    const change = work.change;
    const pending = change || work.phase === "review";
    const round = change ? "change:" + change.at : String(work.round || work.submittedAt || 1);
    const append = (event, title, tone, updated, detail, orderTask, cycle = round) => {
      if (!Number.isFinite(Date.parse(updated))) return;
      const id = "order:" + order.id + ":" + event + ":" + cycle;
      const href = new URL(location.pathname, location.href);
      href.searchParams.set("project", order.id);
      href.searchParams.set("orderTask", orderTask);
      href.searchParams.set("reviewRound", cycle);
      notices.set(id, { id, orderId: order.id, approvalNotice: true, title, tone, updated, detail,
        description: [order.id, order.customer, order.name].filter(Boolean).join(" · "),
        time: formatNotificationTime(updated, formatQueueDate(updated), now), href: href.href });
    };
    if (pending) {
      if (work.active !== false && order.stage !== "closed" && work.actions?.includes(change ? "decide" : "review")) {
        append("review", change ? "订单变更待审批" : "订单待审批", "info", change?.at || work.submittedAt,
          change?.note || "核对订单与交付要求，选择通过或退回。", "review");
      }
      continue;
    }
    const latest = work.changeHistory?.at(-1);
    const review = work.reviewed;
    const responsible = [order.owner, work.assignee].includes(currentOwner);
    if (latest && (!review || Date.parse(latest.at) >= Date.parse(review.at))) {
      if (!responsible && latest.by !== currentOwner) continue;
      const returned = latest.result === "变更退回";
      append("change-result", returned ? "订单变更已退回" : "订单变更已通过", returned ? "warning" : "success",
        latest.at, latest.reason || latest.result, "approval-result", latest.at);
    } else if (review && (responsible || work.submittedBy === currentOwner)) {
      const returned = !review.approved;
      const edit = returned && work.phase === "returned" && work.actions?.includes("edit");
      append("review-result", returned ? "订单评审已退回" : "订单评审已通过", returned ? "warning" : "success",
        review.at, review.note || work.reason || "查看订单评审结果与下一步安排。", edit ? "edit-returned" : "approval-result");
    }
  }
  return Array.from(notices.values()).sort((a,b) => Date.parse(b.updated) - Date.parse(a.updated));
}

function getWorkspaceNotifications(tasks, opportunities, currentOwner, now = Date.now(), orders = []) {
  const tones = { green: "success", blue: "info", amber: "warning" };
  const byOrder = new Map(orders.filter(order => order.work).map(order => [order.id, order]));
  const supplements = new Map();
  for (const task of tasks) {
    const returned = task.technicalProgress === "supplement";
    const order = byOrder.get(task.docCode);
    if (!order || !(returned || task.questionAt) || !currentOwner || order.isDemo || task.isExample || task.previewOnly ||
        (order.work.actor && order.work.actor !== currentOwner) || (order.work.assignee || order.owner) !== currentOwner) continue;
    const updated = returned ? task.updated : task.questionAt;
    const id = (returned ? "supplement:" : "question:") + task.id + ":" + updated;
    supplements.set(id, { id, orderId: task.docCode, approvalNotice: true, title: returned ? "技术退回 · 待补资料" : "技术提问",
      description: [task.docCode, task.customer, task.lineName || task.context].filter(Boolean).join(" · "),
      detail: task.next, href: task.href, updated, tone: returned ? "warning" : "info",
      time: formatNotificationTime(updated, formatQueueDate(updated), now) });
  }
  const ordinary = tasks.filter(task => !task.technicalProgress && (task.category !== "订单" || !byOrder.has(task.docCode) ||
    !(task.approvalStep === "review" || task.activity === "revision" || task.activity === "approval-passed")));
  return [...supplements.values(), ...orderReviewNotifications(orders, currentOwner, now),
    ...tenderNotifications(opportunities, currentOwner, now), ...ordinary.map(task => ({
    id: task.id + ":" + (task.approvalStep === "review" ? task.waitingSince ?? task.updated : task.updated),
    ...(task.activity === "approval" && task.approvalStep === "review" && currentOwner &&
      task.assignee === currentOwner && !task.previewOnly && !task.isExample ? {approvalNotice: true} : {}),
    title: task.notificationTitle ?? task.title,
    description: task.context,
    time: formatNotificationTime(task.updated, task.date, now),
    updated: task.updated,
    tone: tones[task.tone],
    detail: task.next,
    href: task.href
  }))];
}

const workbenchDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"
});

function hasOpenDueDate(record) {
  return record.stage !== "closed" && /^\d{4}-\d{2}-\d{2}$/.test(record.due ?? "");
}

function overdueWorkbenchMetric(rows, note, { available = true, emptyMessage = "暂无逾期事项" } = {}) {
  return {
    id: "overdue", title: "逾期", value: available ? String(rows.length) : "—", unit: available ? "项" : "",
    note, detailLabel: "逾期事项", emptyMessage, rows
  };
}

function getTechnicalOrderOverview(orders, now = Date.now()) {
  const near = workbenchDay.format(Number(now) + 3 * 86_400_000);
  return {
    pending: orders.filter(order => order.stage === "technical"),
    delivery: orders.filter(order => hasOpenDueDate(order) && order.due <= near)
      .sort((a, b) => a.due.localeCompare(b.due)),
    completed: orders.filter(order => order.stage === "closed")
  };
}

function getTechnicalOrderTodos(orders, people, orderHref) {
  return orders.map(order => {
    const confirmedAt = Date.parse(order.confirmedOn);
    const href = orderHref(order);
    return {
      id: order.id, title: order.name, context: order.name, customer: order.customer,
      category: "技术", label: order.currentNode || "技术处理中", tone: "blue", assignee: order.owner, owner: people[order.owner]?.name,
      activity: "technical-order", isExample: order.isDemo,
      updated: order.confirmedOn, updatedAt: Number.isFinite(confirmedAt) ? confirmedAt : 0,
      date: Number.isFinite(confirmedAt) ? formatQueueDate(order.confirmedOn) : "—",
      next: order.due ? "交货日期 " + order.due : "打开订单查看订货要求",
      href, stageHref: href
    };
  });
}

function getTechnicalProjectTodos(projects, people, owners, stages, projectHref) {
  return projects.filter(project => project.role === "eng" && owners.has(project.owner)
    && (project.stage === "claim" || project.stage === "technical")).map(project => {
    const updatedAt = Date.parse(project.updated);
    const date = Number.isFinite(updatedAt)
      ? (/^\d{4}-\d{2}-\d{2}$/.test(project.updated) ? project.updated : formatQueueDate(project.updated)) : "—";
    const href = projectHref(project);
    return {
      id: project.id, title: project.name, context: project.name, customer: project.customer,
      category: "技术", activity: "technical-task", label: stages[project.stage].label, tone: stages[project.stage].color,
      assignee: project.owner, owner: people[project.owner]?.name, isExample: project.isExample,
      updated: project.updated, updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0, date, due: project.due,
      next: project.summary, href, stageHref: href
    };
  });
}

function salesApprovalResults({ quotes, contracts, orders, currentOwner }) {
  const results = [];
  function add(category, code, { id, requestId, customer, context, decidedAt, waitingSince = decidedAt, handledAt, reviewer, href, version, note }) {
    const updatedAt = Date.parse(decidedAt);
    if (!Number.isFinite(updatedAt)) return;
    results.push({
      id: "approval-passed:" + category + ":" + id, docCode: code, category, requestId, version, customer, context,
      activity: "approval-passed", title: "审批通过", label: "审批通过", tone: "green",
      assignee: currentOwner, owner: reviewer, updated: decidedAt, updatedAt, date: formatQueueDate(decidedAt),
      waitingSince, handledAt,
      next: note || "查看已通过的原单。", stageHref: href
    });
  }
  for (const quote of quotes) {
    const approval = quote.approved;
    if (!approval || approval.approvalRequired === false || !approval.approvedBy ||
        approval.legacyAEQuote || quote.ownerId !== currentOwner) continue;
    add("报价", quote.id, {
      id: quote.versionId, requestId: quote.requestId, customer: quote.customer, context: quote.subject, version: quote.version,
      decidedAt: approval.approvedAt, reviewer: approval.approvedBy,
      handledAt: stageEventAfter(approval.approvedAt, [approval.dispatch?.occurredAt ?? quote.issuedAt ?? approval.dispatch?.recordedAt]),
      href: salesRecordUrl(quote, undefined, false, true).href
    });
  }
  for (const contract of contracts) {
    const review = contract.review;
    if (contract.owner !== currentOwner || review?.state !== "approved") continue;
    add("合同", contract.id, {
      id: contract.id, customer: contract.customer, context: contract.project,
      decidedAt: review.decidedAt, waitingSince: review.submittedAt, handledAt: review.decidedAt,
      reviewer: review.reviewer, note: review.reason ?? review.note,
      href: workspaceDestination({ view: "order-contracts", contract: contract.id }, location.pathname)
    });
  }
  for (const order of orders) {
    const work = order.work;
    const review = work?.reviewed;
    if (!review?.approved || ["returned", "review"].includes(work.phase) ||
        ![order.owner, work.assignee, work.submittedBy].includes(currentOwner)) continue;
    add("订单", order.id, {
      id: order.id, customer: order.customer, context: order.name, decidedAt: review.at,
      handledAt: orderHandoffAfterApproval(work, review.at),
      reviewer: review.name, note: review.note,
      href: workspaceDestination({ project: order.id, orderTask: "approval-result" }, location.pathname)
    });
  }
  return results;
}

function shipmentTodoFields(order) {
  if (!order) return {};
  const production = order.work?.production;
  const delivery = order.delivery;
  const lines = order.lines ?? [];
  const quantities = (valueFor) => {
    if (!lines.length) return undefined;
    const grouped = new Map();
    for (const [index, line] of lines.entries()) {
      const quantity = valueFor(line, delivery?.items?.[index]);
      if (!Number.isFinite(quantity) || !line.unit) return undefined;
      grouped.set(line.unit, (grouped.get(line.unit) ?? 0) + quantity);
    }
    return [...grouped].map(([unit, quantity]) => quantity.toLocaleString("zh-CN", { maximumFractionDigits: 4 }) + " " + unit).join(" / ");
  };
  const ordered = (line, item) => item && delivery.scale > 0 ? item.ordered / delivery.scale : line.quantity;
  const shipped = (line, item) => item && delivery.scale > 0 ? item.sent / delivery.scale : undefined;
  const qualityCompletedAt = production?.qualified || production?.qualifiedOn;
  return {
    productOrderRegisteredAt: order.confirmedOn,
    productionOrderedQuantity: quantities(ordered),
    qualityInspectedQuantity: qualityCompletedAt ? quantities(ordered) : undefined,
    unshippedQuantity: quantities((line, item) => Math.max(0, ordered(line, item) - shipped(line, item))),
    shippedQuantity: quantities(shipped),
    qualityCompletedAt,
  };
}

function salesPaymentHref(id, section = "reconcile") {
  return workspaceDestination({ view: "dashboard", settlement: section, settleOrder: id }, location.pathname);
}

// Follow-ups exist only in the authorized sales view, never in the task or notification store.
function salesCollectionReminders(orders, today) {
  return orders.flatMap(order => {
    if (order.cancelled || !order.finance || !order.work?.ops) return [];
    const plan = (order.finance.payments ?? []).filter(p => p.unpaid > 0 && p.due && p.due <= today)
      .sort((a,b) => a.due.localeCompare(b.due))[0];
    if (!plan) return [];
    const late = plan.due < today;
    const label = late ? "回款逾期" : "今日应收";
    const href = salesPaymentHref(order.id);
    const updated = plan.due + "T00:00:00+08:00";
    return [{ id: "collection:" + order.id, docCode: order.id, category: "订单", activity: "collection",
      title: label, label, deskReminder: true, previewOnly: true, context: order.name, customer: order.customer,
      updated, updatedAt: Date.parse(updated), waitingSince: updated, date: plan.due, assignee: order.owner,
      owner: order.ownerName, next: "核对 " + plan.due + " 到期的应收计划", tone: late ? "red" : "amber",
      alert: { bucket: late ? "overdue" : "near", label, priority: late ? 0 : 1 }, href, stageHref: href }];
  });
}

function salesTodoFields({ orders, contracts, quotes, sentQuotes, financeIds = new Set(), directory = {} }) {
  const orderByCode = new Map(orders.map(order => [order.id, order]));
  const contractByCode = new Map(contracts.map(contract => [contract.id, contract]));
  const requestOf = quote => quote.requestId ?? quote.intake?.requestId ?? quote.selection?.id;
  const quoteByRequest = new Map(quotes.map(quote => [requestOf(quote), quote]));
  const quoteByCode = new Map();
  const quoteByVersionId = new Map();
  const quoteByVersion = new Map();
  const versionByCode = new Map();
  // Older tasks without a request ID may use a display code only when it is unambiguous.
  function indexCode(map, key, quote) {
    const previous = map.get(key);
    if (!map.has(key) || previous === quote || (previous && requestOf(quote) && requestOf(previous) === requestOf(quote))) {
      map.set(key, quote);
    } else map.set(key, null);
  }
  for (const quote of quotes) indexCode(quoteByCode, quote.id, quote);
  for (const quote of [...sentQuotes, ...quotes]) {
    if (quote.versionId) quoteByVersionId.set(quote.versionId, quote);
    if (quote.version) {
      indexCode(versionByCode, quote.id + ":" + quote.version, quote);
      const requestId = requestOf(quote);
      if (requestId) quoteByVersion.set(requestId + ":" + quote.version, quote);
    }
  }

  const contractsForOrder = new Map();
  const contractsForVersion = new Map();
  const ordersForContract = new Map();
  function index(map, key, value) {
    if (key && value) {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(value);
    }
  }
  const unique = values => values?.size === 1 ? values.values().next().value : undefined;
  for (const contract of contracts) {
    for (const order of contract.relatedOrders ?? [contract.relatedOrder]) {
      if (!order?.id) continue;
      index(contractsForOrder, order.id, contract.id);
      index(ordersForContract, contract.id, order.id);
    }
    for (const source of contract.orderGroups?.map(group => group.sourceQuote) ?? [contract.sourceQuote]) {
      index(contractsForVersion, source?.versionId, contract.id);
    }
  }
  for (const order of orders) index(ordersForContract, order.contractNumber, order.id);

  return task => {
    const code = task.docCode ?? task.id;
    const isContract = task.category === "合同";
    const isQuote = task.category === "报价" || task.category === "询价" || task.salesRecord;
    const quote = isQuote ? (task.version
      ? (task.requestId ? quoteByVersion : versionByCode).get((task.requestId || code) + ":" + task.version)
      : task.requestId ? quoteByRequest.get(task.requestId) : quoteByCode.get(code)) : undefined;
    const directOrderId = task.category === "订单" ? task.docCode ?? orderByCode.get(code)?.id : quote?.approved?.salesOrderId;
    const directOrder = orderByCode.get(directOrderId);
    // Reuse the specific document linkage. A common customer or project can have several contracts.
    const contractNumber = isContract ? task.docCode ?? contractByCode.get(code)?.id
      : quote?.approved?.contractId || directOrder?.contractNumber
        || unique(contractsForOrder.get(directOrderId)) || unique(contractsForVersion.get(quote?.versionId));
    const contract = contractByCode.get(contractNumber);
    const linkedOrderIds = directOrderId ? [directOrderId] : [...(ordersForContract.get(contractNumber) ?? [])]
      .filter(id => !isQuote || (quote?.versionId && orderByCode.get(id)?.sourceQuote?.versionId === quote.versionId));
    const order = linkedOrderIds.length === 1 ? orderByCode.get(linkedOrderIds[0]) : undefined;
    const sources = quote ? [{ code: quote.id, versionId: quote.versionId }]
      : directOrder ? [directOrder.sourceQuote]
      : contract?.orderGroups?.map(group => group.sourceQuote) ?? [contract?.sourceQuote ?? order?.sourceQuote];
    const quoteCodes = [...new Set(sources.map(source => source?.code).filter(Boolean))];
    const versionIds = new Set(sources.map(source => source?.versionId).filter(Boolean));
    const linkedQuote = quote ?? quoteByVersionId.get(unique(versionIds));
    const quoteAmount = linkedQuote ? salesQuoteAmount(linkedQuote) ?? undefined : undefined;
    const contractDetails = order?.contract;
    const original = task.category === "订单" ? directOrder : isContract ? contract : undefined;
    const names = task.emptyQuote ? [] : task.deskLines?.length ? task.deskLines.map(line => line.name)
      : task.productNames?.length ? task.productNames : task.lineName ? [task.lineName]
      : directOrder?.lines ? directOrder.lines.map(line => line.name) : [quote?.lineName ?? quote?.product];
    const productNames = [...new Set(names.map(name => name?.trim()).filter(Boolean))];
    const businessOwner = order?.owner || contract?.owner || linkedQuote?.ownerId || linkedQuote?.intake?.ownerId;
    const relatedDocuments = [];
    if (linkedQuote?.id && requestOf(linkedQuote) && (linkedQuote.versionId || linkedQuote.intake)) {
      relatedDocuments.push({ label: "报价 " + linkedQuote.id, href: salesRecordUrl(linkedQuote, undefined, false, !!linkedQuote.versionId).href });
    }
    if (contract && !contract.preorderFinanceOnly) relatedDocuments.push({ label: "合同 " + contract.id,
      href: workspaceDestination({ view: "order-contracts", contract: contract.id }, location.pathname) });
    for (const id of linkedOrderIds) {
      if (!orderByCode.has(id)) continue;
      relatedDocuments.push({ label: "订单 " + id, href: workspaceDestination({ project: id }, location.pathname) });
      if (financeIds.has(id)) relatedDocuments.push({ label: "开票与回款" + (linkedOrderIds.length > 1 ? " " + id : ""),
        href: salesPaymentHref(id, "invoice") });
    }
    return {
      ...task, businessOwner, businessOwnerName: order?.ownerName || directory[businessOwner]?.name, relatedDocuments,
      // An empty draft can carry a provisional subject even though it has no product.
      // Only a linked project is authoritative there. Keep the subject searchable.
      project: original?.project ?? original?.name ?? quote?.intake?.project?.name ??
        task.project ?? (task.emptyQuote ? undefined : quote?.subject),
      deskSubject: quote?.subject,
      deskKeywords: directOrder?.lines?.flatMap(line => [line.code, line.specification, line.drawing, line.drawingNumber]
        .filter(value => typeof value === "string")),
      amount: original?.amount ?? (isQuote ? quoteAmount : task.amount),
      lineName: task.lineName || productNames.join("、"), productNames,
      drawingName: typeof quote?.drawing?.file === "string" ? quote.drawing.file : undefined,
      relatedFields: {
        ...(task.activity === "shipment" ? shipmentTodoFields(directOrder) : {}),
        contractNumber,
        customerContractNumber: contract?.customerReference || contractDetails?.customerReference,
        contractAmount: contract?.amount ?? (contractDetails?.amountCents == null ? undefined : contractDetails.amountCents / 100),
        signedOn: contract?.signedOn || order?.work?.signature?.date || contractDetails?.signedOn,
        orderNumber: linkedOrderIds.join("、"),
        orderAmount: order?.amount,
        deliveryDue: order?.due,
        orderedOn: order?.confirmedOn?.slice(0, 10),
        quoteNumber: quoteCodes.join("、"),
        quoteAmount,
        quoteValidUntil: linkedQuote?.validUntil,
      },
    };
  };
}

// Cards and category counts use the very same unfinished rows, including the current owner scope.
function getSalesTodoSummary({ available, todoTasks, todoExamples = [], currentOwner }) {
  const tasks = new Map();
  for (const task of [...todoTasks, ...todoExamples]) {
    if (!tasks.has(task.id)) tasks.set(task.id, task);
  }
  const groups = { all: [], mine: [], waiting: [] };
  for (const task of tasks.values()) {
    if (task.activity === "selection" || task.activity === "costing") continue;
    if (task.flow && task.flow.completed >= task.flow.steps.length) continue;
    groups.all.push(task);
    groups[task.assignee === currentOwner ? "mine" : "waiting"].push(task);
  }
  return { groups, known: available || groups.all.length > 0 };
}

function mountHomeTaskPanel(page, onClose) {
  const panel = page.querySelector("#home-task-panel");
  const scroll = page.querySelector("#home-workbench-scroll");
  const desktopSlot = page.querySelector("#home-task-desktop");
  const quoteFollowup = page.querySelector("#home-quote-followup");
  const view = panel.querySelector(".home-task-view");
  const title = panel.querySelector("#home-task-title");
  const code = panel.querySelector("#home-task-code");
  const status = panel.querySelector("#home-task-status");
  const meta = panel.querySelector("#home-task-meta");
  const owner = panel.querySelector("#home-task-owner");
  const updated = panel.querySelector("#home-task-updated");
  const body = panel.querySelector("#home-task-body");
  const wide = window.matchMedia("(min-width: 1100px)");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const easing = "cubic-bezier(.22,.61,.36,1)";
  let taskId = null;
  let disposeBody;
  let panelMotion;
  let viewMotion;
  let sizeMotion;

  function stopResize() {
    sizeMotion?.cancel();
    sizeMotion = undefined;
    delete panel.dataset.resizing;
  }

  function placePanel() {
    const inSidebar = wide.matches;
    page.toggleAttribute("data-home-sidebar", inSidebar);
    const host = inSidebar ? desktopSlot : page;
    if (panel.parentElement !== host) {
      stopResize();
      const focused = panel.contains(document.activeElement) ? document.activeElement : null;
      host.append(panel);
      focused?.focus({ preventScroll: true });
    }
    if (!panel.hidden) {
      for (const dialog of quoteFollowup.querySelectorAll("dialog[open]")) dialog.close();
    }
    quoteFollowup.hidden = inSidebar && !panel.hidden;
    scroll.inert = !inSidebar && !panel.hidden;
  }

  function flyoutPose() {
    return { opacity: 0, transform: wide.matches ? "translateX(12px)" : "translateY(12px)" };
  }

  function currentPose() {
    const { opacity, transform } = getComputedStyle(panel);
    return { opacity, transform };
  }

  function animatePanel(frames, duration, finished) {
    panelMotion?.cancel();
    panelMotion = undefined;
    if (reduced.matches || typeof panel.animate !== "function") {
      finished?.();
      return;
    }
    const motion = panel.animate(frames, { duration, easing, fill: "both" });
    panelMotion = motion;
    motion.onfinish = () => {
      if (panelMotion !== motion) return;
      panelMotion = undefined;
      finished?.();
      motion.cancel();
    };
  }

  const shownPose = { opacity: 1, transform: "none" };

  function show(stage, render, { animate = true } = {}) {
    const changed = taskId !== stage.id;
    const opening = taskId === null;
    const motionEnabled = animate && !reduced.matches && typeof panel.animate === "function";
    const previousHeight = changed && !opening && wide.matches && motionEnabled ? panel.offsetHeight : 0;
    code.textContent = stage.id;
    status.textContent = stage.label;
    status.className = "status " + stage.tone;
    title.textContent = stage.title;
    panel.toggleAttribute("data-project", Boolean(stage.project));
    meta.hidden = !stage.project;
    if (stage.project) {
      owner.textContent = stage.task.owner;
      updated.textContent = stage.task.date;
      updated.dateTime = stage.task.updated;
    }
    if (!changed) return;

    const start = opening && !panel.hidden ? currentPose() : flyoutPose();
    stopResize();
    taskId = stage.id;
    panel.hidden = false;
    panel.inert = false;
    placePanel();
    disposeBody?.();
    body.replaceChildren();
    disposeBody = render(body);
    body.scrollTop = 0;
    viewMotion?.cancel();
    if (motionEnabled && opening) {
      animatePanel([start, shownPose], 230);
      viewMotion = body.animate([{ opacity: .45 }, { opacity: 1 }], { duration: 190, delay: 35, easing, fill: "backwards" });
    } else if (motionEnabled) {
      viewMotion = view.animate([{ opacity: .55 }, { opacity: 1 }], { duration: 120, easing });
      const height = panel.offsetHeight;
      if (previousHeight && previousHeight !== height) {
        panel.dataset.resizing = "";
        const motion = panel.animate([{ height: previousHeight + "px" }, { height: height + "px" }], { duration: 120, easing });
        sizeMotion = motion;
        motion.onfinish = () => { if (sizeMotion === motion) stopResize(); };
      }
    } else if (opening) {
      panelMotion?.cancel();
      panelMotion = undefined;
    }
    title.focus({ preventScroll: true });
  }

  function close({ animate = true, afterClose } = {}) {
    taskId = null;
    const finish = () => {
      panel.hidden = true;
      panel.inert = true;
      disposeBody?.();
      disposeBody = undefined;
      body.replaceChildren();
      placePanel();
      afterClose?.();
    };
    viewMotion?.cancel();
    viewMotion = undefined;
    panel.inert = true;
    const size = sizeMotion ? { height: panel.offsetHeight + "px" } : {};
    stopResize();
    if (animate && !panel.hidden) {
      animatePanel([{ ...size, ...currentPose() }, { ...size, ...flyoutPose() }], 170, finish);
    } else {
      panelMotion?.cancel();
      panelMotion = undefined;
      finish();
    }
  }

  panel.addEventListener("click", event => {
    if (event.target.closest("[data-return-to-todos]")) onClose();
  });
  wide.addEventListener("change", placePanel);
  reduced.addEventListener("change", event => {
    if (!event.matches) return;
    panelMotion?.finish();
    viewMotion?.cancel();
    stopResize();
  });
  placePanel();

  return { get id() { return taskId; }, show, close };
}
