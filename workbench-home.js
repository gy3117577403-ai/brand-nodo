"use strict";

function getHomeWorkbenchTasks({ projects, people, currentOwner, quote, framePreview }) {
  const claimProject = projects.find(project => project.id === "PRJ-0025");
  const returnedProject = projects.find(project => project.id === "PRJ-0012");
  const items = [
    {
      id: quote.id, title: "AE-202 报价待发出", context: quote.customer + " · " + quote.subject,
      notificationTitle: "AE-202 报价已批准",
      module: "销售报价", label: "已批准待发出", tone: "green", assignee: currentOwner, updated: quote.updated,
      next: "核对 " + quote.version + " 报价和 " + quote.drawing.revision + " 原图。发送后在原报价登记发出。",
      handoff: "已批准对客报价 " + quote.version, from: "批准岗",
      source: quote.id + " / " + quote.version, sourceContext: quote.drawing.file,
      href: "?role=sales&quote=" + quote.id, action: "打开原报价"
    },
    {
      id: claimProject.id, title: "柜体图纸待技术接收", context: claimProject.name,
      module: "技术任务", label: "待技术接收", tone: "blue",
      assignee: claimProject.owner, updated: "2026-12-03T10:26:00",
      next: "等待技术岗接收柜体图纸，并核对安装空间和接线要求。",
      handoff: "已提交柜体图纸及现场尺寸", from: people[currentOwner].name + " · 销售",
      source: claimProject.id,
      href: "?role=eng&project=" + claimProject.id, action: "打开技术任务"
    },
    {
      id: returnedProject.id, title: "交接退回补件", context: returnedProject.name,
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
    return {
      ...item,
      owner: people[item.assignee].name,
      date: formatQueueDate(item.updated),
      href: target.href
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
  const inquiries = [
    { id: "S00041", title: "AE-202 园区配电柜询价", customer: "栖岚集成", received: "12-02", warning: true,
      href: destination({ role: "sales", quote: "S00041" }) },
    { id: "PRJ-0012", title: "东区配电柜扩容", customer: "雾汀机电", received: inquiryDay, warning: true,
      href: destination({ role: "sales", project: "PRJ-0012" }) },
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
      note: "今日新增 " + newCount + " 笔",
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
