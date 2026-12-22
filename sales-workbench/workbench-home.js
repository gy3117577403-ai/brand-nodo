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
const feedbackStages = ["报价核算", "主管审核", "发出报价", "客户反馈"];
const drawingStages = ["分配中", "待接收", "出图中"];
const productionStages = ["待接收", "下料", "折弯", "焊接", "装配"];
const qualityStages = ["待接收", "质检中", "质检完成"];
const shipmentStages = ["质检完成", "待发货", "已发货"];
const complaintStages = ["待受理", "处理中", "待客户确认", "完成"];

function todoFlow(steps, stage) {
  const current = steps.indexOf(stage);
  return current < 0 ? undefined : { steps, current, completed: current, showAll: true };
}

function getQuoteTask(quote, currentOwner) {
  const flow = getSalesQuoteFlow(quote.stage);
  const review = quote.stage === "approval" && quote.teamRead && quote.ownerId !== currentOwner && quote.reviewHref;
  const sent = quote.stage === "sent";
  const documentType = quote.intake?.kind === "inquiry" ? "询价" : "报价";
  const quoteAction = (sent ? "已" : "待") + flow.steps[flow.current];
  const directlyFinalized = quote.approved?.approvalRequired === false;
  const quoteUrl = salesRecordUrl(quote);
  const revising = quote.stage === "revision";
  const returnReason = revising ? quote.selection?.review?.reason : undefined;
  const quoteLabel = quote.stage === "approval" ? "待主管审核"
    : quote.stage === "revision" ? "报价退回（需修改）"
    : quote.stage === "approved" ? (directlyFinalized ? "已定稿待发出" : "已批准待发出") : quoteAction;
  const notes = {
    selection: quote.intake ? "核对需求明细、数量和原图，确认选型。" : "核对柜体规格和原图，确认选型。",
    costing: "在「报价」页签提交核算，计算报价。",
    approval: review ? "核对本版报价，批准或退回修改。" : "等待销售主管审核报价。",
    revision: returnReason || "核对退回意见，修改后重新提交审核。",
    approved: "核对 " + quote.version + " 报价和" + (quote.drawing?.revision ? " " + quote.drawing.revision + " " : "") + "原图。发送后在原报价登记发出。",
    sent: "跟进客户对本版报价的反馈。"
  };
  return {
    id: quote.id, version: quote.version, title: quote.subject + " · " + documentType + quoteAction, context: quote.customer + " · " + quote.subject,
    requestId: quoteUrl.searchParams.get("rid"),
    notificationTitle: quote.subject + " · " + (quote.stage === "revision" ? quoteLabel : documentType + quoteLabel),
    customer: quote.customer, category: quote.stage === "approval" ? "审批" : documentType, activity: sent ? "approved" : quote.stage,
    flow: quote.stage === "approval" ? todoFlow(feedbackStages, "主管审核")
      : quote.stage === "revision" ? todoFlow(revisionStages, "待修改") : flow,
    approvalStep: quote.stage === "approval" ? "review" : undefined,
    module: "销售报价", salesRecord: true, isExample: quote.isExample, previewOnly: Boolean(quote.previewRecord), label: quoteLabel,
    tone: quote.stage === "costing" ? "blue" : sent ? "green" : "amber",
    assignee: quote.stage === "approval" ? (review ? currentOwner : "approval")
      : quote.ownerId ?? quote.intake?.ownerId ?? currentOwner,
    updated: quote.updated, next: notes[quote.stage],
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
    id: task?.id ?? "technical-costing:" + request.id, docCode: request.code, customer: request.customer,
    category: "报价", activity: "technical-costing", salesRecord: true, title: label, label,
    context: task?.context || "申请技术核算", tone: finished ? "blue" : "amber",
    assignee: finished ? currentOwner : "technical", owner: finished ? accountName : request.assignee || "技术主管",
    updated, updatedAt: Date.parse(updated) || 0, date: updated ? formatQueueDate(updated) : "—",
    next: finished ? "查看柜体和附件的核算结果。" : "等待技术人员填写本次申请的核算信息。",
    href, stageHref: href
  };
}

function quoteLineTasks(quote, currentOwner) {
  if (!["selection","costing"].includes(quote.stage)) return [getQuoteTask(quote,currentOwner)];
  const selected = quote.selection?.lines ?? [];
  if (quote.selection?.draftQuoteGenerated || (selected.length > 0 && selected.every(line => line.status === "confirmed"))) {
    return [{ ...getQuoteTask(quote, currentOwner), activity: "approval", approvalStep: "submit",
      label: "待提交审核", flow: todoFlow(approvalStages, "待提交审核"), next: "核对报价单后提交销售主管审核。" }];
  }
  if (quote.intake?.kind !== "quote") return [getQuoteTask(quote,currentOwner)];
  const lines = quote.selection?.lines ?? quote.intake.lines;
  if (!lines.length) return [{
    ...getQuoteTask(quote, currentOwner), id: quote.intake.requestId, docCode: quote.id, quoteId: quote.id,
    requestId: quote.intake.requestId, label: "待补资料", next: "打开报价补录产品和原图。", href: salesRecordUrl(quote).href
  }];
  return lines.map(line => {
    const stage = line.status === "submitted" ? "costing" : "selection";
    const task = getQuoteTask({ ...quote, stage, subject:line.name, updated:line.updated ?? quote.updated },currentOwner);
    const label = {missing:"待补件",confirmed:"已确认待提交",submitted:"待核算"}[line.status] || "待选型";
    return { ...task, id:quote.intake.requestId + "." + line.key, docCode:quote.id, quoteId:quote.id,
      requestId:quote.intake.requestId, lineKey:line.key, title:line.name, lineName:line.name, label,
      next:line.status==="missing" ? line.reason : task.next, href:salesRecordUrl(quote, line.key).href };
  });
}

// Business dates end at midnight in Beijing. A scheduled follow-up has an exact time.
const workbenchDayMs = 86_400_000;
function todoDeadline(value) {
  if (typeof value === "number") return value;
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T23:59:59.999+08:00" : value ?? "");
}

function todoAlert(deadlineAt, now, exception = "") {
  const days = Math.floor((deadlineAt + 8 * 3600000) / workbenchDayMs) - Math.floor((now + 8 * 3600000) / workbenchDayMs);
  const overdue = deadlineAt < now;
  const bucket = overdue ? "overdue" : days <= 3 ? "near" : null;
  if (!exception && !bucket) return undefined;
  const time = overdue ? (days < 0 ? "已逾期 " + -days + " 天" : "已逾期")
    : bucket ? (days === 0 ? "今日到期" : "还有 " + days + " 天") : "";
  return { bucket, label: [exception, time].filter(Boolean).join(" · "),
    priority: overdue || exception ? 0 : days === 0 ? 1 : 2 };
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
    const alert = todoAlert(deadlineAt, now);
    return [{
      id: "followup:" + versionId, docCode: quote.id, version: quote.version,
      title: quote.subject + " · " + label, context: quote.customer + " · " + quote.subject, customer: quote.customer,
      category: "报价", activity: "followup", module: "销售报价", salesRecord: true,
      isExample: quote.isExample, previewOnly: Boolean(quote.previewRecord),
      label: follow && showExpiry ? "客户跟进 · 报价到期" : label, tone: "blue", deadlineAt, alert,
      flow: todoFlow(feedbackStages, "客户反馈"),
      assignee: quote.ownerId ?? currentOwner, updated: plan?.recordedAt ?? quote.updated,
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
  return { ...order, work: { ...work,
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
    const productionPending = !work.delivered && (["planning", "waiting", "working"].includes(productionState) ||
      (!productionState && (order.stage === "technical" && work.phase === "done" && work.local ||
        order.stage === "production")));
    const waitingQuality = (productionState === "quality" || (!productionState && order.stage === "quality"))
      && !work.change && !work.externalChanges?.length;
    const complaintTasks = new Set((work.tasks ?? []).filter(task => task.complaintId).map(task => task.id));
    const generated = new Set(risks.map(risk => risk.uid));
    const existing = new Map();
    for (const task of tasks.get(order.id) ?? []) {
      const key = task.id.slice(prefix.length);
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
        complaintRelated: complaintTasks.has(key),
        returnReason: returned ? work.reason || work.reviewed?.note : undefined,
        revisionHref: revisionUrl?.href,
        activity: approvalStep ? "approval" : returned ? "revision" : drawings.has(key) ? "drawing" : task.activity,
        flow: approvalStep ? todoFlow(approvalStages, label) : returned ? todoFlow(revisionStages, label)
          : todoFlow(drawingStages, drawings.get(key)) ?? task.flow,
        tone: returned ? "amber" : task.tone,
        alert: todoAlert(deadlineAt, now) });
    }
    for (const item of work.cases ?? []) {
      if (!cases.has(item.id)) cases.set(item.id, item);
    }
    const invoice = order.finance;
    const fullyShipped = order.stage === "closed" || order.delivery?.complete || work.delivered;
    if (!order.cancelled && fullyShipped && work.ops?.includes("invoice") && invoice?.total > invoice.billed) {
      const id = prefix + "invoice";
      const href = "?" + new URLSearchParams({ view: "order-finance", order: order.id });
      const updated = order.updated ?? order.confirmedOn;
      const assignee = work.active === false ? order.owner : work.assignee ?? order.owner;
      rows.set(id, {
        id, docCode: order.id, context: order.name, customer: order.customer, module: "开票管理",
        category: "订单", activity: "invoice", tone: "blue", assignee,
        updated, date: updated ? formatQueueDate(updated) : "—",
        title: "待开票", label: "待开票", next: "办理剩余开票金额", href, stageHref: href
      });
    }
    if (!active) continue;
    if (work.technicalApproval?.state === "pending" && !work.change && !work.externalChanges?.length) {
      const id = prefix + "execution.drawings";
      const assigned = work.ops?.includes("approveDrawings");
      const href = "?" + new URLSearchParams(order.fulfillmentAssignment
        ? { project: order.id, workQueue: "production", orderTask: "execution.drawings" }
        : { project: order.id, orderTask: "execution.drawings" });
      const updated = work.technicalApproval.submittedAt ?? order.updated;
      rows.set(id, { id, docCode: order.id, context: order.name, customer: order.customer, module: "技术交接",
        category: "订单", tone: "blue", activity: "drawing", title: "待技术主管审核图纸", label: "待技术主管审核图纸",
        assignee: assigned ? work.actor ?? order.owner : "技术主管", updated, href, stageHref: href,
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
      add("execution.production", { due: work.production?.end }, "execution.production", label);
      const production = reminders.get("execution.production");
      production.label = label;
      production.activity = "production";
    }
    if (waitingQuality) {
      const key = "execution.production";
      const label = work.production?.qualityStarted || order.currentNode === "质检中" ? "质检中" : "待接收";
      add(key, {}, key, label);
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
      (productionState === "qualified" || work.ops?.includes("ship"));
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
      const deadline = activity === "quality" && progressActivity !== "quality" ? undefined : deadlineAt ?? task?.deadlineAt;
      const context = task?.context ?? order.name;
      rows.set(id, {
        docCode: order.id, context: order.name, customer: order.customer, module: "订单管理",
        category: "订单", tone: "blue",
        updated, updatedAt: Date.parse(updated) || 0, date: updated ? formatQueueDate(updated) : "—",
        ...task, title: label, label, activity, assignee, id, href, stageHref: href, deadlineAt: deadline,
        context: activity === "shipment" ? shipmentContext
          : key === "execution.promise" && overdueBatchText ? context + " · " + overdueBatchText : context,
        flow: steps ? todoFlow(steps, label) : task?.flow,
        owner: (activity === "shipment" ? (readyBatch ? work.operatorNames?.dispatcher : original?.assignee === assignee ? original?.owner : undefined)
          : activity === "production" ? work.operatorNames?.factory || (original?.assignee === assignee ? original?.owner : undefined)
          : activity === "quality" ? work.operatorNames?.inspector || (original?.assignee === assignee ? original?.owner : undefined)
          : original?.owner) ?? (assignee === order.owner ? order.ownerName : undefined),
        next: [activity === "shipment" && !readyBatch ? "填写计划发货日期、收货信息和本批发货数量" : task?.next,
          risk.text || label].filter(Boolean).join(" · "), alert: todoAlert(deadline, now, exception)
      });
    }
  }
  const closed = new Set(["已处理", "已关闭", "已完成", "已解决", "已取消", "已撤销", "已结案"]);
  const assignedCases = new Set();
  for (const item of complaintVerifications) {
    assignedCases.add(item.id);
    cases.set(item.id, { ...cases.get(item.id), ...item });
  }
  for (const item of cases.values()) {
    if (!item.id || !item.status || closed.has(item.status)) continue;
    const id = "complaint:" + item.id;
    const deadlineAt = todoDeadline(item.due);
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
      deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : undefined,
      alert: todoAlert(deadlineAt, now, item.severity === "高" ? "高优先客诉" : ""),
      next: item.issue, href: "?" + new URLSearchParams({ view: "order-complaints", complaint: item.id })
    });
  }
  return [...rows.values()];
}

function getHomeWorkbenchTasks({
  projects, people, currentOwner, quotes, sentQuotes = [], framePreview, projectTasks = workbenchData.projectTasks,
  complaints, orders, orderTasks = [], deliveryRisks, complaintVerifications = [], versionLines, now = Date.now()
}) {
  const items = [
    ...quotes.flatMap(quote => quoteLineTasks(quote, currentOwner)),
    ...salesFollowups(sentQuotes, orders ?? [], currentOwner, now, versionLines),
    ...salesOrderTodos({ orders: orders ?? [], orderTasks, complaints: complaints ?? [], deliveryRisks: deliveryRisks ?? [], complaintVerifications, now }),
    ...projectTasks.flatMap(task => {
      const project = projects.find(record => record.id === task.id);
      return project ? [{
        ...task, context: project.name, customer: project.customer, assignee: project.owner, source: project.id
      }] : [];
    })
  ];

  return [...new Map(items.map(item => [item.id, item])).values()].map(item => {
    const target = new URL(item.href, location.href);
    if (framePreview) target.searchParams.set("layout", "frame");
    const stageTarget = new URL(target);
    if (item.activity !== "complaint" && item.category !== "订单") stageTarget.searchParams.set("task", "current");
    const updatedAt = Date.parse(item.updated);
    return {
      ...item,
      // Hold a finishing row in place until it collapses. Compare instants across timestamp formats.
      updatedAt: Date.parse(item.lastPendingUpdate ?? item.updated) || 0,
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

function getWorkspaceNotifications(tasks) {
  const now = Date.now();
  const tones = { green: "success", blue: "info", amber: "warning" };
  return tasks.map(task => ({
    id: task.id + ":" + task.updated,
    title: task.notificationTitle ?? task.title,
    description: task.context,
    time: formatNotificationTime(task.updated, task.date, now),
    updated: task.updated,
    tone: tones[task.tone],
    detail: task.next,
    href: task.href
  }));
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
      next: order.due ? "承诺交货日期 " + order.due : "打开订单查看订货要求",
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
  function add(category, code, { id, customer, context, decidedAt, reviewer, href, version, note }) {
    const updatedAt = Date.parse(decidedAt);
    if (!Number.isFinite(updatedAt)) return;
    results.push({
      id: "approval-passed:" + category + ":" + id, docCode: code, category, version, customer, context,
      activity: "approval-passed", title: "审批通过", label: "审批通过", tone: "green",
      assignee: currentOwner, owner: reviewer, updated: decidedAt, updatedAt, date: formatQueueDate(decidedAt),
      next: note || "查看已通过的原单。", stageHref: href
    });
  }
  for (const quote of quotes) {
    const approval = quote.approved;
    if (!approval || approval.approvalRequired === false || !approval.approvedBy ||
        approval.legacyAEQuote || quote.ownerId !== currentOwner) continue;
    add("报价", quote.id, {
      id: quote.versionId, customer: quote.customer, context: quote.subject, version: quote.version,
      decidedAt: approval.approvedAt, reviewer: approval.approvedBy,
      href: salesRecordUrl(quote, undefined, false, true).href
    });
  }
  for (const contract of contracts) {
    const review = contract.review;
    if (contract.owner !== currentOwner || review?.state !== "approved") continue;
    add("合同", contract.id, {
      id: contract.id, customer: contract.customer, context: contract.project,
      decidedAt: review.decidedAt, reviewer: review.reviewer, note: review.reason ?? review.note,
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
      reviewer: review.name, note: review.note,
      href: workspaceDestination({ project: order.id, orderTask: "approval-result" }, location.pathname)
    });
  }
  return results;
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
