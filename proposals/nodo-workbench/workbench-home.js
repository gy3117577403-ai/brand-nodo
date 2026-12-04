"use strict";

const quoteReplyWaitMs = 3 * 24 * 60 * 60 * 1000;
const workbenchDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
const orderPhases = ["technical", "purchasing", "production", "dispatch", "shipped", "signed"];
const orderPhaseLabels = { technical: "技术", purchasing: "采购", production: "生产", dispatch: "出库", shipped: "已发货", signed: "已签收" };

function getQuoteTask(quote, currentOwner, now = Date.now()) {
  const flow = getSalesQuoteFlow(quote.stage);
  const sent = quote.stage === "sent";
  const issuedAt = Date.parse(quote.issuedAt ?? quote.updated);
  const followup = sent && quote.customerFeedback === "pending" && now - issuedAt >= quoteReplyWaitMs;
  const quoteAction = (sent ? "已" : "待") + flow.steps[flow.current];
  const quoteLabel = followup ? "逾期待回复" : quote.stage === "approved" ? "已批准待发出" : quoteAction;
  const internal = quote.stage === "approval" || quote.stage === "costing";
  const notes = {
    selection: "核对柜体规格和原图，确认选型。",
    costing: "等待核算岗核对成本和拟报价。",
    approval: "等待销售主管审核本版报价。",
    approved: "核对 " + quote.version + " 报价和" + (quote.drawing?.revision ? " " + quote.drawing.revision + " " : "") + "原图。发送后在原报价登记发出。",
    sent: followup ? "报价正式发出已满 3 天，尚未记录客户回复。请跟进本版报价。" : "跟进客户对本版报价的反馈。"
  };
  const progress = flow?.steps.map((name, index) => ({
    name, state: index < flow.completed ? "done" : index === flow.current ? "current" : "next",
    ...(index === flow.current ? { date: formatQueueDate(quote.updated), updated: quote.updated, note: notes[quote.stage] } : {})
  })) ?? [];
  return {
    id: quote.id, title: "AE-202 报价" + quoteAction, context: quote.customer + " · " + quote.subject,
    notificationTitle: "AE-202 报价" + (quote.stage === "approved" ? "已批准" : quoteAction),
    customer: quote.customer, category: quote.stage === "approval" ? "审批" : "报价", flow: followup ? null : flow, progress,
    todoKinds: quote.stage === "approval" ? ["approval"] : followup ? ["followup"] : [],
    module: "销售报价", label: quoteLabel, tone: internal ? "blue" : "green",
    assignee: internal ? quote.stage : currentOwner, updated: quote.updated, next: notes[quote.stage],
    lastPendingUpdate: sent && !followup ? quote.lastPendingUpdate : undefined,
    handoff: quote.stage === "approved" || sent ? "已批准对客报价 " + quote.version : quoteLabel,
    from: quote.stage === "approved" || sent ? "销售主管" : "销售",
    source: quote.version ? quote.id + " / " + quote.version : quote.id, sourceContext: quote.drawing?.file,
    href: "?role=sales&quote=" + quote.id, action: "打开原报价"
  };
}

function getProjectTodoIssues(project, now, today) {
  const order = project.orderWorkflow ?? {};
  const currentPhase = orderPhases.indexOf(order.currentPhase);
  const plannedPhase = orderPhases.indexOf(order.plannedPhase);
  const issues = [];

  if (project.stage !== "closed" && !order.shippedAt && !order.signedAt && currentPhase >= 0 &&
      currentPhase < plannedPhase && Date.parse(order.plannedAt) <= now) {
    issues.push({ kind: "followup", label: "流转滞后", note: `按计划已应进入${orderPhaseLabels[order.plannedPhase]}，当前仍在${orderPhaseLabels[order.currentPhase]}环节。` });
  }

  // In the local project queue, these two stages occur after the order has been placed.
  const stillInternal = currentPhase >= 0 ? currentPhase < orderPhases.indexOf("shipped") : ["order", "follow"].includes(project.stage);
  if (project.stage !== "closed" && stillInternal && !order.shippedAt && !order.signedAt &&
      /^\d{4}-\d{2}-\d{2}$/.test(project.due ?? "") && today > project.due) {
    issues.push({ kind: "delivery", label: "交付逾期", note: `约定交付日 ${project.due} 已过，订单仍在公司内部流转。` });
  }

  if (Date.parse(order.signedAt) <= now && order.fulfillmentComplete === true && order.invoiceStatus === "pending") {
    issues.push({ kind: "invoice", label: "待开票", note: "客户已签收，合同已履约，待开具发票。" });
  }

  if (order.productIssue?.status === "open" && order.productIssue.description?.trim()) {
    issues.push({ kind: "after-sales", label: "售后处理", note: order.productIssue.description });
  }
  return issues;
}

function getProjectProgress(project, task) {
  const workflow = project.orderWorkflow ?? {};
  const current = workflow.currentPhase ?? ({
    quote: "sales", claim: "technical", technical: "technical", order: "purchasing", follow: "purchasing"
  })[project.stage];
  const route = ["sales", ...orderPhases.flatMap(phase => phase === "production" ? [phase, "quality"] : [phase])];
  const labels = { ...orderPhaseLabels, sales: "销售", quality: "质量", shipped: "发货", signed: "客户签收" };
  const currentIndex = route.indexOf(current);
  if (currentIndex < 0) return [];

  const routeThroughCurrent = current === "signed" ? ["signed"] : route;
  const steps = routeThroughCurrent.map(phase => {
    const active = phase === current && current !== "signed";
    const signed = phase === "signed" && Boolean(workflow.signedAt);
    return {
      name: labels[phase], state: active ? "current" : route.indexOf(phase) <= currentIndex ? "done" : "next",
      ...(signed ? { date: formatQueueDate(workflow.signedAt), updated: workflow.signedAt } : {}),
      ...(active ? { status: task.label, note: task.next, date: formatQueueDate(task.updated), updated: task.updated } : {}),
      ...(phase === "production" && route.indexOf(phase) >= currentIndex ? { stages: ["下料", "折弯", "焊接", "装配"] } : {})
    };
  });
  if (current === "signed" && task.todoKinds.some(kind => kind === "invoice" || kind === "after-sales")) {
    steps.push({ name: task.label, state: "current", note: task.next, date: formatQueueDate(task.updated), updated: task.updated });
  }
  return steps;
}

function getHomeWorkbenchTasks({ projects, people, currentOwner, quotes, framePreview, now = Date.now() }) {
  const claimProject = projects.find(project => project.id === "PRJ-0025");
  const returnedProject = projects.find(project => project.id === "PRJ-0012");
  const items = [
    ...quotes.map(quote => getQuoteTask(quote, currentOwner, now)),
    ...(claimProject ? [{
      id: claimProject.id, title: "柜体图纸待技术接收", context: claimProject.name,
      customer: claimProject.customer, category: "技术",
      taskStage: { title: "技术接收", instructions: "接收要求", handoff: "上次交接" },
      module: "技术任务", label: "待技术接收", tone: "blue",
      assignee: claimProject.owner, updated: "2026-12-03T10:26:00",
      next: "等待技术岗接收柜体图纸，并核对安装空间和接线要求。",
      handoff: "已提交柜体图纸及现场尺寸", from: people[currentOwner].name + " · 销售",
      source: claimProject.id,
      href: "?role=eng&project=" + claimProject.id, action: "打开技术任务"
    }] : []),
    ...(returnedProject ? [{
      id: returnedProject.id, title: "交接退回补件", context: returnedProject.name,
      customer: returnedProject.customer, category: "补件", todoKinds: ["followup"],
      taskStage: { title: "退回补件", instructions: "需补资料", handoff: "退回原因" },
      module: "销售报价", label: "待补件", tone: "amber",
      assignee: returnedProject.owner, updated: "2026-12-03T10:08:00",
      next: "补齐最新版柜体原图和现场接线说明，再交给技术复核。",
      handoff: "图纸版本与接线说明缺失，已退回", from: people.xu.name + " · 技术",
      source: returnedProject.id,
      href: "?project=" + returnedProject.id, action: "打开原项目"
    }] : [])
  ];

  const today = workbenchDay.format(now);
  for (const project of projects) {
    const issues = getProjectTodoIssues(project, now, today);
    if (!issues.length) continue;
    const existing = items.find(item => item.id === project.id && item.taskStage);
    const todoKinds = [...new Set([...(existing?.todoKinds ?? []), ...issues.map(issue => issue.kind)])];
    const next = [existing?.next, ...issues.map(issue => issue.note)].filter(Boolean).join(" ");
    if (existing) {
      Object.assign(existing, { todoKinds, next, plannedDue: project.due });
      continue;
    }
    const labels = issues.map(issue => issue.label).join(" / ");
    items.push({
      id: project.id, title: project.name, context: project.name, customer: project.customer,
      category: "订单", todoKinds, label: labels, module: "项目列表", tone: "amber",
      taskStage: { title: labels, instructions: "处理要求", handoff: "订单现状" },
      assignee: project.owner, updated: project.orderWorkflow?.updated ?? project.updated ?? today,
      next, plannedDue: project.due, handoff: project.summary, from: people[project.owner]?.name ?? "项目负责人", source: project.id,
      href: `?project=${project.id}`, action: "打开原项目"
    });
  }

  return items.map(item => {
    const target = new URL(item.href, location.href);
    if (framePreview) target.searchParams.set("layout", "frame");
    const stageTarget = new URL(target);
    stageTarget.searchParams.set("task", "current");
    const actionTarget = new URL(target);
    actionTarget.searchParams.set("tab", "task");
    const project = item.taskStage && projects.find(project => project.id === item.id);
    return {
      ...item,
      todoKinds: item.todoKinds ?? [],
      // Hold a finishing row in place until it collapses. Compare instants across timestamp formats.
      updatedAt: Date.parse(item.lastPendingUpdate ?? item.updated),
      owner: people[item.assignee]?.name ?? ({ approval: "销售主管", costing: "核算岗" })[item.assignee],
      date: formatQueueDate(item.updated),
      progress: project ? getProjectProgress(project, item) : item.progress,
      href: target.href, stageHref: stageTarget.href, actionHref: actionTarget.href
    };
  });
}

function getHomeWorkbenchAlerts(tasks, now = Date.now()) {
  const today = workbenchDay.format(now);
  const daysAfter = due => (Date.parse(today) - Date.parse(due)) / 86_400_000;
  const business = [];
  for (const task of [...tasks].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const record = { id: task.id, subject: task.context, href: task.stageHref };
    if (task.todoKinds.includes("delivery")) {
      const overdueDays = daysAfter(task.plannedDue);
      if (overdueDays > 0) business.push({ ...record, kind: "delivery", due: task.plannedDue, overdueDays });
    }
    if (task.todoKinds.includes("followup")) {
      if (task.category === "报价") {
        business.push({ ...record, kind: "quote-reply", customer: task.customer, note: "正式发出满 72 小时" });
      } else {
        business.push({ ...record, kind: "workflow", note: task.category === "补件" ? task.handoff : task.next });
      }
    }
  }

  const receivableExample = {
    id: "AR-DEMO-001", name: "示例客户 A", due: "2026-11-27", amount: 28600, order: "SO-AR-DEMO-001"
  };
  const overdueDays = daysAfter(receivableExample.due);
  const customers = overdueDays > 0 ? [{ ...receivableExample, overdueDays }] : [];
  return { business, customers };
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

function getHomeWorkbenchMetrics({ projects, destination, formatAmount }) {
  const contracts = [
    { id: "HT-1203", title: "光伏汇流配电成套", customer: "青汀成套", signed: "12-03", amount: 218000 },
    { id: "HT-1202", title: "园区动力柜供货", customer: "桐岚电气", signed: "12-02", amount: 166000 },
    { id: "HT-1201", title: "工位控制柜成套", customer: "云泊设备", signed: "12-01", amount: 102000 }
  ];
  const signingGoal = 600000;
  const formatTenThousands = amount => (amount / 10000).toLocaleString("zh-CN", { maximumFractionDigits: 1 });
  const unclassified = contracts.filter(contract => !["internal", "external"].includes(contract.category));
  const unclassifiedAmount = unclassified.reduce((total, contract) => total + contract.amount, 0);
  const signingMetrics = [["internal", "内部"], ["external", "外部"]].map(([category, label]) => {
    const classified = contracts.filter(contract => contract.category === category);
    const hasSubtotal = classified.length > 0 || unclassified.length === 0;
    const subtotal = classified.reduce((total, contract) => total + contract.amount, 0);
    return {
      id: `signing-${category}`, title: `本月${label}签单额`,
      value: hasSubtotal ? formatTenThousands(subtotal) : "—",
      currency: hasSubtotal ? "¥" : "", unit: hasSubtotal ? "万" : "",
      note: unclassified.length ? `${unclassified.length} 笔签单待分类` : `${classified.length} 笔本月签单`,
      detailLabel: unclassified.length ? `本月${label}签单及待分类明细` : `本月${label}签单明细`,
      detailsNote: unclassified.length ? `待分类合计 ${formatAmount(unclassifiedAmount)}，本月总目标 ${formatAmount(signingGoal)}。` : "",
      emptyMessage: `本月暂无${label}签单。`,
      rows: [...classified, ...unclassified].map(item => ({
        id: item.id, title: item.title,
        description: [item.category === category ? null : "待分类", item.customer, `${item.signed} 签署`].filter(Boolean).join(" · "),
        value: formatAmount(item.amount)
      }))
    };
  });

  function projectRows(plans, role, describe) {
    return plans.flatMap(plan => {
      const project = projects.find(item => item.id === plan.id && item.role === role);
      if (!project) return [];
      return [{
        ...describe(project, plan),
        id: project.id,
        title: project.name,
        href: destination({ role, project: project.id })
      }];
    });
  }

  const deliveryRows = projectRows([
    { id: "PRJ-0020", coatingDelay: true },
    { id: "PRJ-0026", coatingDelay: false }
  ], "buy", (project, plan) => ({
    description: (plan.coatingDelay ? "安装件外协喷涂延期" : "按计划日期确认到货") + " · " + project.due.slice(5),
    value: plan.coatingDelay ? "延期" : "临期",
    tone: plan.coatingDelay ? "danger" : "warning",
    coatingDelay: plan.coatingDelay
  }));
  const coatingDelays = deliveryRows.filter(item => item.coatingDelay).length;

  return [
    {
      id: "delivery", title: "临期/异常交付", value: String(deliveryRows.length), unit: "单",
      note: coatingDelays ? "外协喷涂延期 " + coatingDelays + " 单" : "",
      detailLabel: "临期及异常交付清单", rows: deliveryRows
    },
    {
      id: "after-sales", title: "售后处理", value: "—", unit: "", note: "售后数据待接入",
      detailLabel: "待处理售后工单", rows: [], emptyMessage: "接入售后工单后，可在这里查看待处理记录。"
    },
    ...signingMetrics
  ];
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
  const wide = window.matchMedia("(min-width: 1280px)");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const easing = "cubic-bezier(.22,.61,.36,1)";
  let taskId = null;
  let panelMotion;
  let viewMotion;
  let sizeMotion;

  function stopResize() {
    sizeMotion?.cancel();
    sizeMotion = undefined;
    delete panel.dataset.resizing;
  }

  function placePanel() {
    const host = wide.matches ? desktopSlot : page;
    if (panel.parentElement !== host) {
      stopResize();
      const focused = panel.contains(document.activeElement) ? document.activeElement : null;
      host.append(panel);
      focused?.focus({ preventScroll: true });
    }
    if (!panel.hidden) {
      for (const dialog of quoteFollowup.querySelectorAll("dialog[open]")) dialog.close();
    }
    quoteFollowup.hidden = wide.matches && !panel.hidden;
    scroll.inert = !wide.matches && !panel.hidden;
  }

  function flyoutPose() {
    return { opacity: 0, transform: wide.matches ? "translateX(-12px)" : "translateY(12px)" };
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
    body.replaceChildren();
    render(body);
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
