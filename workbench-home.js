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
