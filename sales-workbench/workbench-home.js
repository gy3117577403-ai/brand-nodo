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

function getQuoteTask(quote, currentOwner) {
  const flow = getSalesQuoteFlow(quote.stage);
  const sent = quote.stage === "sent";
  const documentType = quote.intake?.kind === "inquiry" ? "询价" : "报价";
  const quoteAction = (sent ? "已" : "待") + flow.steps[flow.current];
  const directlyFinalized = quote.approved?.approvalRequired === false;
  const quoteLabel = quote.stage === "approved" ? (directlyFinalized ? "已定稿待发出" : "已批准待发出") : quoteAction;
  const notes = {
    selection: quote.intake ? "核对需求明细、数量和原图，确认选型。" : "核对柜体规格和原图，确认选型。",
    costing: "在「报价」页签提交核算，计算报价。",
    approval: "等待批准岗核对本版报价。",
    revision: quote.selection?.review?.reason ?? "核对退回意见，修改后重新提交审核。",
    approved: "核对 " + quote.version + " 报价和" + (quote.drawing?.revision ? " " + quote.drawing.revision + " " : "") + "原图。发送后在原报价登记发出。",
    sent: "跟进客户对本版报价的反馈。"
  };
  return {
    id: quote.id, version: quote.version, title: quote.subject + " · " + documentType + quoteAction, context: quote.customer + " · " + quote.subject,
    notificationTitle: quote.subject + " · " + documentType + (quote.stage === "approved" ? quoteLabel : quoteAction),
    customer: quote.customer, category: quote.stage === "approval" ? "审批" : documentType, activity: sent ? "approved" : quote.stage, flow,
    module: "销售报价", salesRecord: true, isExample: quote.isExample, previewOnly: Boolean(quote.previewRecord), label: quoteLabel,
    tone: quote.stage === "costing" ? "blue" : sent ? "green" : "amber",
    assignee: quote.stage === "approval" ? (currentOwner === "sales-supervisor" ? currentOwner : "approval")
      : quote.ownerId ?? quote.intake?.ownerId ?? currentOwner,
    updated: quote.updated, next: notes[quote.stage],
    lastPendingUpdate: sent ? quote.lastPendingUpdate : undefined,
    handoff: quote.stage === "approved" || sent ? (directlyFinalized ? "已定稿对客报价 " : "已批准对客报价 ") + quote.version : quoteLabel,
    from: quote.stage === "approved" || sent ? (directlyFinalized ? "销售主管" : "批准岗") : "销售",
    source: quote.version ? quote.id + " / " + quote.version : quote.id, sourceContext: quote.drawing?.file,
    href: salesRecordUrl(quote).href, action: "打开原" + documentType
  };
}

function quoteLineTasks(quote, currentOwner) {
  if (quote.intake?.kind !== "quote" || !["selection","costing"].includes(quote.stage)) return [getQuoteTask(quote,currentOwner)];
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

function getHomeWorkbenchTasks({
  projects, people, currentOwner, quotes, sentQuotes = [], framePreview, projectTasks = workbenchData.projectTasks,
  complaints = null, now = Date.now()
}) {
  const today = workbenchDay.format(now);
  const followups = sentQuotes.flatMap(quote => {
    const plan = quote.nextFollowup;
    const nextAt = Date.parse(plan?.nextAt ?? "");
    if (!quote.versionId || !Number.isFinite(nextAt) || workbenchDay.format(nextAt) > today) return [];
    return [{
      id: "followup:" + quote.versionId, docCode: quote.id, version: quote.version,
      title: quote.subject + " · 跟进", context: quote.customer + " · " + quote.subject, customer: quote.customer,
      category: "报价", activity: "followup", module: "销售报价", salesRecord: true,
      isExample: quote.isExample, previewOnly: Boolean(quote.previewRecord),
      label: nextAt < now ? "跟进逾期" : "今日跟进", tone: nextAt < now ? "amber" : "green",
      deadlineAt: nextAt, urgency: nextAt < now ? "overdue" : "today",
      assignee: quote.ownerId ?? currentOwner, updated: plan.recordedAt,
      next: plan.note || "查看本版报价并记录客户反馈。",
      href: salesRecordUrl(quote, undefined, true).href
    }];
  });
  const items = [
    ...quotes.flatMap(quote => quoteLineTasks(quote, currentOwner)),
    ...followups,
    ...(complaints ?? []).filter(complaint => complaint.id && complaint.status &&
      !["已处理", "已关闭", "已完成", "已解决", "已取消", "已撤销", "已结案"].includes(complaint.status)).map(complaint => ({
      id: "complaint:" + complaint.id, docCode: complaint.id, title: complaint.issue || "客诉处理",
      context: complaint.issue || complaint.orderId || "客诉处理", customer: complaint.customer,
      category: "客诉", activity: "complaint", module: "订单管理", label: complaint.status, tone: "amber",
      isExample: complaint.isExample, assignee: complaint.owner, updated: complaint.updated ?? complaint.openedOn,
      next: complaint.issue,
      href: "?" + new URLSearchParams({ view: "order-complaints", complaint: complaint.id })
    })),
    ...projectTasks.flatMap(task => {
      const project = projects.find(record => record.id === task.id);
      return project ? [{
        ...task, context: project.name, customer: project.customer, assignee: project.owner, source: project.id
      }] : [];
    })
  ];

  return items.map(item => {
    const target = new URL(item.href, location.href);
    if (framePreview) target.searchParams.set("layout", "frame");
    const stageTarget = new URL(target);
    if (item.activity !== "complaint") stageTarget.searchParams.set("task", "current");
    const updatedAt = Date.parse(item.updated);
    return {
      ...item,
      // Hold a finishing row in place until it collapses. Compare instants across timestamp formats.
      updatedAt: Date.parse(item.lastPendingUpdate ?? item.updated) || 0,
      owner: people[item.assignee]?.name ?? ({ approval: "批准岗" })[item.assignee],
      date: Number.isFinite(updatedAt) ? formatQueueDate(item.updated) : "—",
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

function getSalesHomeMetrics({ sentQuotes, available, quoteHref, todoTasks, todoExamples,
  todoScope, currentOwner, now = Date.now() }) {
  const taskRows = tasks => tasks.filter(task => (!task.flow || task.flow.completed < task.flow.steps.length) &&
    (todoScope === "all" || (task.assignee === currentOwner) === (todoScope === "mine"))
  ).map(task => ({
    id: task.id, title: task.title, description: [task.isExample ? "本地演示" : "", task.docCode ?? task.id, task.customer].filter(Boolean).join(" · "),
    value: task.label, href: task.stageHref, mine: task.assignee === currentOwner,
    owner: task.owner, updatedAt: task.updatedAt
  }));
  const rows = taskRows(todoTasks);
  const exampleRows = taskRows(todoExamples);
  const pendingCount = rows.length + exampleRows.length;
  const mine = [...rows, ...exampleRows].filter(row => row.mine).length;
  for (const group of [rows, exampleRows]) {
    group.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const row of group) row.description += " · " + (row.mine ? "待我处理" : row.owner || "等待协作");
  }
  const followups = available ? sentQuotes.filter(quote => Date.parse(quote.nextFollowup?.nextAt ?? "") < now)
    .map(quote => ({
      id: "followup:" + (quote.versionId ?? quote.requestId ?? quote.id), title: quote.subject,
      description: [quote.id, quote.customer, formatQueueDate(quote.nextFollowup.nextAt)].filter(Boolean).join(" · "),
      value: "跟进逾期", href: quoteHref(quote, true)
    })) : [];
  return [{
    id: "pending", title: "待办", value: available || pendingCount ? String(pendingCount) : "—",
    unit: available || pendingCount ? "项" : "",
    context: pendingCount ? (mine ? "本人 " + mine : "协作 " + pendingCount) : "",
    note: [pendingCount ? "待我处理 " + mine + " 项，等待协作 " + (pendingCount - mine) + " 项" : "",
      available ? "" : "报价记录暂不可用"].filter(Boolean).join(" · "),
    detailLabel: "待办事项", emptyMessage: available ? "暂无待办" : "报价记录暂不可用", rows, exampleRows
  }, {
    id: "overdue-followup", title: "逾期跟进", value: available ? String(followups.length) : "—",
    unit: available ? "项" : "", note: available ? "已超过约定跟进时间，可能与待办重复。" : "报价记录暂不可用",
    detailLabel: "逾期跟进", emptyMessage: available ? "暂无逾期跟进" : "报价记录暂不可用", rows: followups
  }];
}

function getSalesDeliveryAlerts({ orders, deliveryRisks, orderHref, now = Date.now() }) {
  const today = workbenchDay.format(now);
  const near = workbenchDay.format(now + 3 * 86_400_000);
  const exceptions = new Map();
  for (const risk of deliveryRisks ?? []) {
    const id = risk.orderId ?? risk.id;
    const order = orders?.find(item => item.id === id);
    exceptions.set(id, {
      id, title: risk.title ?? risk.name ?? order?.name ?? id,
      description: [risk.customer ?? order?.customer, risk.due ?? order?.due].filter(Boolean).join(" · "),
      value: risk.value || risk.status || "交付异常", href: order ? orderHref(order) : undefined
    });
  }
  for (const order of orders ?? []) {
    if (!hasOpenDueDate(order) || order.due > near || exceptions.has(order.id)) continue;
    exceptions.set(order.id, {
      id: order.id, title: order.name, description: [order.customer, order.due].filter(Boolean).join(" · "),
      urgent: order.due < today, value: order.due < today ? "交付逾期" : "3 天内到期", href: orderHref(order)
    });
  }
  return { available: orders !== null || deliveryRisks !== null, rows: [...exceptions.values()] };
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
