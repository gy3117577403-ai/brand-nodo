"use strict";

function getQuoteTask(quote, currentOwner) {
  const flow = getSalesQuoteFlow(quote.stage);
  const sent = quote.stage === "sent";
  const quoteAction = (sent ? "已" : "待") + flow.steps[flow.current];
  const quoteLabel = quote.stage === "approved" ? "已批准待发出" : quoteAction;
  const internal = quote.stage === "approval" || quote.stage === "costing";
  const notes = {
    selection: "核对柜体规格和原图，确认选型。",
    costing: "等待核算岗核对成本和拟报价。",
    approval: "等待批准岗核对本版报价。",
    approved: "核对 " + quote.version + " 报价和" + (quote.drawing?.revision ? " " + quote.drawing.revision + " " : "") + "原图。发送后在原报价登记发出。",
    sent: "跟进客户对本版报价的反馈。"
  };
  return {
    id: quote.id, title: "AE-202 报价" + quoteAction, context: quote.customer + " · " + quote.subject,
    notificationTitle: "AE-202 报价" + (quote.stage === "approved" ? "已批准" : quoteAction),
    customer: quote.customer, category: quote.stage === "approval" ? "审批" : "报价", flow,
    module: "销售报价", label: quoteLabel, tone: internal ? "blue" : "green",
    assignee: internal ? quote.stage : currentOwner, updated: quote.updated, next: notes[quote.stage],
    lastPendingUpdate: sent ? quote.lastPendingUpdate : undefined,
    handoff: quote.stage === "approved" || sent ? "已批准对客报价 " + quote.version : quoteLabel,
    from: quote.stage === "approved" || sent ? "批准岗" : "销售",
    source: quote.version ? quote.id + " / " + quote.version : quote.id, sourceContext: quote.drawing?.file,
    href: "?role=sales&quote=" + quote.id, action: "打开原报价"
  };
}

function getHomeWorkbenchTasks({ projects, people, currentOwner, quotes, framePreview }) {
  const claimProject = projects.find(project => project.id === "PRJ-0025");
  const returnedProject = projects.find(project => project.id === "PRJ-0012");
  const items = [
    ...quotes.map(quote => getQuoteTask(quote, currentOwner)),
    {
      id: claimProject.id, title: "柜体图纸待技术接收", context: claimProject.name,
      customer: claimProject.customer, category: "技术",
      taskStage: { title: "技术接收", instructions: "接收要求", handoff: "上次交接" },
      module: "技术任务", label: "待技术接收", tone: "blue",
      assignee: claimProject.owner, updated: "2026-12-03T10:26:00",
      next: "等待技术岗接收柜体图纸，并核对安装空间和接线要求。",
      handoff: "已提交柜体图纸及现场尺寸", from: people[currentOwner].name + " · 销售",
      source: claimProject.id,
      href: "?role=eng&project=" + claimProject.id, action: "打开技术任务"
    },
    {
      id: returnedProject.id, title: "交接退回补件", context: returnedProject.name,
      customer: returnedProject.customer, category: "补件",
      taskStage: { title: "退回补件", instructions: "需补资料", handoff: "退回原因" },
      module: "销售报价", label: "待补件", tone: "amber",
      assignee: returnedProject.owner, updated: "2026-12-03T10:08:00",
      next: "补齐最新版柜体原图和现场接线说明，再交给技术复核。",
      handoff: "图纸版本与接线说明缺失，已退回", from: people.xu.name + " · 技术",
      source: returnedProject.id,
      href: "?project=" + returnedProject.id, action: "打开原项目"
    }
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
      owner: people[item.assignee]?.name ?? ({ approval: "批准岗", costing: "核算岗" })[item.assignee],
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

function getHomeWorkbenchMetrics({ projects, people, destination, formatAmount }) {
  const inquiryDay = "12-03";
  const returnedInquiry = projects.find(project => project.id === "PRJ-0012");
  const inquiries = [
    { id: "S00041", title: "AE-202 园区配电柜询价", customer: "栖岚集成", received: "12-02", warning: true,
      href: destination({ role: "sales", quote: "S00041" }) },
    ...(returnedInquiry ? [{ id: returnedInquiry.id, title: returnedInquiry.name, customer: returnedInquiry.customer,
      received: inquiryDay, warning: true, href: destination({ role: "sales", project: returnedInquiry.id }) }] : []),
    { id: "INQ-1203", title: "储能柜低压接线询价", customer: "苇湾成套", received: inquiryDay },
    { id: "INQ-1204", title: "出线柜增补询价", customer: "沅汀设备", received: inquiryDay },
    { id: "INQ-1205", title: "动力箱配套询价", customer: "砚屿机电", received: "12-02" }
  ];
  const flaggedInquiries = inquiries.filter(item => item.warning);
  const orderedInquiries = flaggedInquiries.concat(inquiries.filter(item => !item.warning));
  const newCount = inquiries.filter(item => item.received === inquiryDay).length;

  const contracts = [
    { id: "HT-1203", title: "光伏汇流配电成套", customer: "青汀成套", signed: "12-03", amount: 218000 },
    { id: "HT-1202", title: "园区动力柜供货", customer: "桐岚电气", signed: "12-02", amount: 166000 },
    { id: "HT-1201", title: "工位控制柜成套", customer: "云泊设备", signed: "12-01", amount: 102000 }
  ];
  const signedAmount = contracts.reduce((total, item) => total + item.amount, 0);
  const signingGoal = 600000;
  const formatTenThousands = amount => (amount / 10000).toLocaleString("zh-CN", { maximumFractionDigits: 1 });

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

  const reviews = [
    { id: "PRJ-0025", minutes: 120 },
    { id: "PRJ-0013", minutes: 84 },
    { id: "PRJ-0018", minutes: 48 }
  ];
  const reviewRows = projectRows(reviews, "eng", (project, plan) => ({
    description: people[project.owner].name + " · 等待 " + plan.minutes + " 分钟",
    value: "待评审",
    tone: "info",
    minutes: plan.minutes
  }));
  const averageHours = reviewRows.length
    ? reviewRows.reduce((total, item) => total + item.minutes, 0) / reviewRows.length / 60
    : 0;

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
      id: "inquiries", title: "待响应询价", value: String(inquiries.length), unit: "笔",
      note: inquiryDay.replace("-", "/") + " 新增 " + newCount + " 笔",
      badge: { text: flaggedInquiries.length + " 笔 SLA 预警", tone: "danger", dot: true },
      detailLabel: "待响应询价记录",
      rows: orderedInquiries.map(item => ({
        id: item.id, title: item.title, description: item.customer + " · " + item.received + " 收到",
        value: item.warning ? "SLA 预警" : "待响应", tone: item.warning ? "danger" : "neutral", href: item.href
      }))
    },
    {
      id: "signing", title: "本月签单额", value: formatTenThousands(signedAmount), currency: "¥", unit: "万",
      note: "目标 ¥" + formatTenThousands(signingGoal) + " 万",
      progress: { value: signedAmount, target: signingGoal },
      detailLabel: "本月签单明细",
      rows: contracts.map(item => ({
        id: item.id, title: item.title, description: item.customer + " · " + item.signed + " 签署",
        value: formatAmount(item.amount)
      }))
    },
    {
      id: "engineering", title: "待工程 DFM 评审", value: String(reviewRows.length), unit: "笔",
      note: "平均等待 " + averageHours.toFixed(1) + " 小时",
      detailLabel: "待工程评审任务", rows: reviewRows
    },
    {
      id: "delivery", title: "临期/异常交付", value: String(deliveryRows.length), unit: "单",
      note: coatingDelays ? "外协喷涂延期 " + coatingDelays + " 单" : "请核对交付计划",
      badge: { text: "需介入", tone: "warning", dot: true },
      detailLabel: "临期及异常交付清单", rows: deliveryRows
    }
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
