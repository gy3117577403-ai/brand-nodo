"use strict";

// Records supplied to the workbench in addition to the project and sales modules.
const workbenchData = {
  projectTasks: [],
  productionOrders: null,
  salesOrders: null,
  contracts: null,
  engineeringReviews: null,
  deliveryRisks: null,
  monthlySigningGoal: null
};

function workbenchRecords(records) {
  return records.filter(record => !record.isExample);
}

function getQuoteTask(quote, currentOwner) {
  const flow = getSalesQuoteFlow(quote.stage);
  const sent = quote.stage === "sent";
  const documentType = quote.intake?.kind === "inquiry" ? "询价" : "报价";
  const quoteAction = (sent ? "已" : "待") + flow.steps[flow.current];
  const quoteLabel = quote.stage === "approved" ? "已批准待发出" : quoteAction;
  const internal = quote.stage === "approval" || quote.stage === "costing";
  const notes = {
    selection: quote.intake ? "核对需求明细、数量和原图，确认选型。" : "核对柜体规格和原图，确认选型。",
    costing: "等待核算岗核对成本和拟报价。",
    approval: "等待批准岗核对本版报价。",
    revision: "查看退回意见，修改报价后重新提交。",
    approved: "核对 " + quote.version + " 报价和" + (quote.drawing?.revision ? " " + quote.drawing.revision + " " : "") + "原图。发送后在原报价登记发出。",
    sent: "跟进客户对本版报价的反馈。"
  };
  return {
    id: quote.id, version: quote.version, title: quote.subject + " · " + documentType + quoteAction, context: quote.customer + " · " + quote.subject,
    notificationTitle: quote.subject + " · " + documentType + (quote.stage === "approved" ? "已批准" : quoteAction),
    customer: quote.customer, category: quote.stage === "approval" ? "审批" : documentType, activity: sent ? "approved" : quote.stage, flow,
    module: "销售报价", salesRecord: true, label: quoteLabel, tone: internal ? "blue" : "green",
    assignee: internal ? quote.stage : currentOwner, updated: quote.updated, next: notes[quote.stage],
    lastPendingUpdate: sent ? quote.lastPendingUpdate : undefined,
    handoff: quote.stage === "approved" || sent ? "已批准对客报价 " + quote.version : quoteLabel,
    from: quote.stage === "approved" || sent ? "批准岗" : "销售",
    source: quote.version ? quote.id + " / " + quote.version : quote.id, sourceContext: quote.drawing?.file,
    href: quote.versionId ? salesRecordUrl(quote).href : "?role=sales&quote=" + quote.id, action: "打开原" + documentType
  };
}

function quoteLineTasks(quote, currentOwner) {
  if (quote.intake?.kind !== "quote" || !["selection","costing"].includes(quote.stage)) return [getQuoteTask(quote,currentOwner)];
  const lines = quote.selection?.lines ?? quote.intake.lines;
  return lines.map(line => {
    const stage = line.status === "submitted" ? "costing" : "selection";
    const task = getQuoteTask({ ...quote, stage, subject:line.name, updated:line.updated ?? quote.updated },currentOwner);
    const review = line.engineering;
    let label = {missing:"待补件",confirmed:"已确认待提交",submitted:"待核算"}[line.status] || "待选型";
    let next = line.status === "missing" ? line.reason : task.next;
    let todoAction;
    if (review) {
      const { state } = review;
      const current = stage === "costing" || state === "done" ? 2 : state === "superseded" ? 0 : 1;
      task.flow = { steps: ["选型", "技术核对", "核算", "批准", "发出"], completed: current, current };
      if (stage !== "costing") {
        label = review.resubmitted ? "补件待复核" : {
          pending: "待技术接收", working: "技术核对中", supplement: "技术退回补资料",
          done: "技术已核对", superseded: "待重新送技术核对"
        }[state];
        const waiting = state === "pending" || state === "working";
        task.assignee = waiting ? "engineering" : currentOwner;
        task.owner = waiting ? review.assignee || "技术岗" : undefined;
        task.tone = state === "supplement" ? "amber" : waiting ? "blue" : "green";
        next = {
          pending: review.resubmitted ? "资料已重提，等待技术复核。" : "等待技术接单。",
          working: "技术正在核对本版图纸与选型。", supplement: review.returnNote,
          done: review.conclusion, superseded: "请核对新版资料并重新交接。"
        }[state];
        if (state === "supplement") todoAction = "去补资料";
        if (review.change?.state === "pending") {
          label = "待销售审批";
          task.assignee = currentOwner;
          task.owner = undefined;
          task.tone = "amber";
          task.activity = "approval";
          task.updated = review.change.created;
          next = review.change.reason;
          todoAction = "审批变更";
        }
      }
      task.version = review.drawingRevision;
    }
    return { ...task, id:quote.intake.requestId + "." + line.key, docCode:quote.id, quoteId:quote.id,
      requestId:quote.intake.requestId, lineKey:line.key, title:line.name, lineName:line.name, label,
      next, todoAction, href:salesRecordUrl(quote, line.key).href };
  });
}

function getHomeWorkbenchTasks({
  projects, people, currentOwner, quotes, sentQuotes = [], framePreview, projectTasks = workbenchData.projectTasks,
  now = Date.now()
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
      label: nextAt < now ? "跟进逾期" : "今日跟进", tone: nextAt < now ? "amber" : "green",
      assignee: currentOwner, updated: plan.recordedAt, dueAt: nextAt,
      next: plan.note || "查看本版报价并记录客户反馈。",
      href: salesRecordUrl(quote, undefined, true).href
    }];
  });
  const items = [
    ...quotes.flatMap(quote => quoteLineTasks(quote, currentOwner)),
    ...followups,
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
    stageTarget.searchParams.set("task", "current");
    return {
      ...item,
      // Hold a finishing row in place until it collapses. Compare instants across timestamp formats.
      updatedAt: Date.parse(item.lastPendingUpdate ?? item.updated),
      owner: item.owner ?? people[item.assignee]?.name ?? ({ approval: "批准岗", costing: "核算岗" })[item.assignee],
      date: formatQueueDate(item.updated),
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

function getHomeWorkbenchMetrics({ quotes, tasks = [], quotesAvailable = false, orderHref, formatAmount,
  now = new Date(), data = workbenchData }) {
  const today = workbenchDay.format(now);
  const inquiries = quotes.filter(quote => quote.inquiryReceivedAt && quote.stage === "selection");
  const receivedDay = quote => workbenchDay.format(new Date(quote.inquiryReceivedAt));
  const newCount = inquiries.filter(quote => receivedDay(quote) === today).length;
  const warnings = inquiries.filter(quote => quote.slaWarning).length;
  const contracts = (data.contracts ?? []).filter(item => item.signedOn?.slice(0, 7) === today.slice(0, 7) && Number.isFinite(item.amount));
  const signedAmount = contracts.reduce((sum, item) => sum + item.amount, 0);
  const signingGoal = data.monthlySigningGoal;
  const tenThousands = amount => (amount / 10000).toLocaleString("zh-CN", { maximumFractionDigits: 1 });
  const reviews = data.engineeringReviews ?? [];
  const measuredWaits = reviews.map(row => row.minutes).filter(minutes => Number.isFinite(minutes) && minutes >= 0);
  const averageHours = measuredWaits.length ? measuredWaits.reduce((sum, minutes) => sum + minutes, 0) / measuredWaits.length / 60 : null;
  const deliveries = data.deliveryRisks ?? [];
  const coatingDelays = deliveries.filter(row => row.coatingDelay).length;
  const activeTasks = quotesAvailable ? workbenchRecords(tasks).filter(task => !task.previewOnly) : [];
  const followups = activeTasks.filter(task => task.activity === "followup");
  const taskRow = task => ({
    id: task.id, title: task.title, description: task.context, value: task.label,
    tone: task.activity === "revision" ? "warning" : task.dueAt < now ? "danger" : "info",
    href: task.activity === "followup" ? task.href : task.stageHref ?? task.href
  });
  const ordersAvailable = Array.isArray(data.salesOrders);
  const overdue = [
    ...followups.filter(task => task.dueAt < now).map(taskRow),
    ...(data.salesOrders ?? []).filter(order => /^\d{4}-\d{2}-\d{2}$/.test(order.due ?? "") &&
      order.due < today && order.stage !== "closed").map(order => ({
      id: "order:" + order.id, title: order.name, description: [order.customer, order.due].filter(Boolean).join(" · "),
      value: "交付逾期", tone: "danger", href: orderHref?.(order)
    }))
  ];
  const taskMetric = (id, title, rows, available, note) => ({
    id, title, value: available ? String(rows.length) : "—", unit: available ? "项" : "",
    note, detailLabel: title + "明细", rows,
    emptyMessage: available ? "暂无" + title + "事项" : note
  });
  const quoteNote = quotesAvailable ? "" : "报价记录待接入";
  const overdueNote = quotesAvailable && ordersAvailable ? "报价跟进和订单交付"
    : quotesAvailable ? "订单记录待接入" : ordersAvailable ? quoteNote : "报价和订单记录待接入";

  return [
    {
      id: "inquiries", title: "待响应询价", value: String(inquiries.length), unit: "笔",
      note: newCount ? "今日新增 " + newCount + " 笔" : "",
      badge: warnings ? { text: warnings + " 笔 SLA 预警", tone: "danger", dot: true } : undefined,
      detailLabel: "待响应询价记录",
      rows: inquiries.map(quote => ({
        id: quote.id, title: quote.subject, description: quote.customer + " · " + receivedDay(quote) + " 收到",
        value: quote.slaWarning ? "SLA 预警" : "待响应", tone: quote.slaWarning ? "danger" : "neutral",
        href: salesRecordUrl(quote).href
      }))
    },
    {
      id: "signing", title: "本月签单额", value: data.contracts ? tenThousands(signedAmount) : "—",
      currency: data.contracts ? "¥" : undefined, unit: data.contracts ? "万" : "",
      note: !data.contracts ? "签约记录待接入" : signingGoal > 0 ? "目标 ¥" + tenThousands(signingGoal) + " 万" : "",
      emptyMessage: data.contracts ? "本月暂无签约记录" : "签约记录待接入",
      progress: data.contracts && signingGoal > 0 ? { value: signedAmount, target: signingGoal } : undefined,
      detailLabel: "本月签单明细",
      rows: contracts.map(item => ({
        id: item.id, title: item.title, description: item.customer + " · " + item.signedOn + " 签署",
        value: formatAmount(item.amount)
      }))
    },
    {
      id: "engineering", title: "待工程 DFM 评审", value: data.engineeringReviews ? String(reviews.length) : "—", unit: data.engineeringReviews ? "笔" : "",
      emptyMessage: data.engineeringReviews ? "暂无待评审任务" : "工程评审记录待接入",
      note: !data.engineeringReviews ? "工程评审记录待接入" : averageHours === null ? "" : "平均等待 " + averageHours.toFixed(1) + " 小时",
      detailLabel: "待工程评审任务", rows: reviews
    },
    {
      id: "delivery", title: "临期/异常交付", value: data.deliveryRisks ? String(deliveries.length) : "—", unit: data.deliveryRisks ? "单" : "",
      emptyMessage: data.deliveryRisks ? "暂无临期或异常交付" : "交付记录待接入",
      note: !data.deliveryRisks ? "交付记录待接入" : coatingDelays ? "外协喷涂延期 " + coatingDelays + " 单" : "",
      detailLabel: "临期及异常交付清单", rows: deliveries
    },
    taskMetric("revise", "待修改", activeTasks.filter(task => task.activity === "revision").map(taskRow),
      quotesAvailable, quoteNote),
    taskMetric("followup", "待跟进", followups.map(taskRow), quotesAvailable, quoteNote),
    taskMetric("overdue", "已逾期", overdue, quotesAvailable || ordersAvailable, overdueNote)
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
