"use strict";

// Explicit inputs for the populated-state tests. The application starts empty.
const workbenchFixture = {
  projectTasks: [
    {
      id: "PRJ-0025", title: "柜体图纸待技术接收", category: "技术", module: "技术任务", label: "待技术接收", tone: "blue",
      taskStage: { title: "技术接收", instructions: "接收要求", handoff: "上次交接" }, updated: "2026-12-03T10:26:00",
      next: "等待技术岗接收柜体图纸，并核对安装空间和接线要求。", handoff: "已提交柜体图纸及现场尺寸", from: "林予安 · 销售",
      href: "?role=eng&project=PRJ-0025", action: "打开技术任务"
    },
    {
      id: "PRJ-0012", title: "交接退回补件", category: "补件", module: "销售报价", label: "待补件", tone: "amber",
      taskStage: { title: "退回补件", instructions: "需补资料", handoff: "退回原因" }, updated: "2026-12-03T10:08:00",
      next: "补齐最新版柜体原图和现场接线说明，再交给技术复核。", handoff: "图纸版本与接线说明缺失，已退回", from: "许棠 · 技术",
      href: "?project=PRJ-0012", action: "打开原项目"
    }
  ],
  productionOrders: [
  {
    id: "MO-261203-001", customer: "泊汀成套", subject: "储能汇流箱体", material: "SUS304 · 2.0 mm",
    process: "激光切割 / 折弯 / 焊接", quantity: 18, due: "2026-12-08", amount: 86400,
    updated: "2026-12-03T10:35:00+08:00",
    steps: ["备料", "激光切割", "折弯", "焊接", "终检"], completed: 2
  },
  {
    id: "MO-261202-002", customer: "岚泊工控", subject: "户外控制柜打样", material: "SGCC · 1.5 mm",
    process: "折弯 / 喷粉 / 装配", quantity: 5, due: "2026-12-05", amount: 12400,
    updated: "2026-12-03T09:58:00+08:00",
    steps: ["备料", "折弯", "喷粉", "装配", "终检"], completed: 3
  },
  {
    id: "MO-261202-003", customer: "砚栖机电", subject: "变频柜门板", material: "SPCC · 1.5 mm",
    process: "冲孔 / 折弯 / 喷粉", quantity: 42, due: "2026-12-12", amount: 75600,
    updated: "2026-12-02T16:44:00+08:00",
    steps: ["备料", "冲孔", "折弯", "喷粉", "终检"], completed: 1
  },
  {
    id: "MO-261201-004", customer: "屿澜电控", subject: "光伏并网柜底座", material: "Q235B · 3.0 mm",
    process: "激光切割 / 焊接 / 防腐处理", quantity: 24, due: "2026-12-09", amount: 56320,
    updated: "2026-12-02T11:38:00+08:00",
    steps: ["备料", "激光切割", "焊接", "防腐处理", "终检"], completed: 4
  }
],
  contracts: [], engineeringReviews: [], deliveryRisks: [], monthlySigningGoal: null
};

if (typeof module !== "undefined") {
  module.exports = workbenchFixture;
} else {
  // The capture listener runs after the data functions load and before the page initializes.
  document.addEventListener("load", event => {
    if (!(event.target instanceof HTMLScriptElement) || !event.target.src) return;
    if (new URL(event.target.src).pathname !== "/workbench-home.js") return;
    Object.assign(workbenchData, workbenchFixture);
    workbenchRecords = records => records;
  }, true);
}
