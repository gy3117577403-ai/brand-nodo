import type { BadgeTone } from "./arc/badge/badge";

export const pipelineStages = [
  { value: "inquiry", label: "新询价" },
  { value: "engineering", label: "工程评审" },
  { value: "quoted", label: "已报价跟进" },
  { value: "production", label: "打样 / 量产" },
  { value: "payment", label: "待回款" }
] as const;

export type PipelineStage = typeof pipelineStages[number]["value"];
export type PipelineSource = "project" | "quote" | "production";

export interface PipelineProject {
  id: string;
  name: string;
  customer?: string;
  process?: string;
  stage: string;
  statusLabel: string;
  amount: number | null;
  updated: string;
}

export interface PipelineQuote {
  id: string;
  subject: string;
  customer: string;
  stage: "selection" | "costing" | "approval" | "approved" | "sent";
  statusLabel: string;
  statusTone: "amber" | "blue" | "green";
  material?: string;
  process?: string;
  quantity: number;
  unitPrice: number | null;
  updated: string;
}

export interface ProductionOrder {
  id: string;
  customer: string;
  subject: string;
  material: string;
  process: string;
  quantity: number;
  due: string;
  amount: number;
  updated: string;
  steps: readonly string[];
  completed: number;
}

export interface PipelineRow extends Record<string, unknown> {
  id: string;
  source: PipelineSource;
  customer?: string;
  subject: string;
  process: string;
  amount: number | null;
  updated: string;
  stage: PipelineStage;
  status: string;
  tone: BadgeTone;
}

// The workbench preview has read-only manufacturing orders with their own source records.
export const productionOrders: readonly ProductionOrder[] = [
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
];

const projectGroups: Partial<Record<string, { stage: PipelineStage; tone: BadgeTone }>> = {
  quote: { stage: "inquiry", tone: "neutral" },
  review: { stage: "inquiry", tone: "warning" },
  claim: { stage: "engineering", tone: "info" },
  technical: { stage: "engineering", tone: "info" }
};
const quoteTones = { amber: "warning", blue: "info", green: "success" } as const;

export function currentProductionStep(order: ProductionOrder) {
  return order.steps[order.completed] ?? "已完工";
}

export function collectPipeline(projects: PipelineProject[], quotes: PipelineQuote[], orders = productionOrders) {
  const rows: PipelineRow[] = [];
  for (const project of projects) {
    if (!Object.hasOwn(projectGroups, project.stage)) continue;
    const group = projectGroups[project.stage]!;
    rows.push({
      id: project.id, source: "project", customer: project.customer, subject: project.name,
      process: project.process || "—", amount: project.amount, updated: project.updated,
      ...group, status: project.statusLabel
    });
  }
  for (const quote of quotes) {
    rows.push({
      id: quote.id, source: "quote", customer: quote.customer, subject: quote.subject,
      process: [quote.material, quote.process].filter(Boolean).join(" · ") || "—",
      amount: quote.unitPrice === null ? null : Math.round(quote.unitPrice * quote.quantity * 100) / 100,
      updated: quote.updated, status: quote.statusLabel, tone: quoteTones[quote.statusTone],
      stage: quote.stage === "sent" ? "quoted" : "inquiry"
    });
  }
  const openOrders = orders.filter(order => order.completed < order.steps.length);
  for (const order of openOrders) {
    rows.push({
      id: order.id, source: "production", customer: order.customer, subject: order.subject,
      process: order.material + " · " + order.process, amount: order.amount,
      updated: order.updated, status: currentProductionStep(order), tone: "info", stage: "production"
    });
  }

  rows.sort((a, b) => b.updated.localeCompare(a.updated));
  const counts = { inquiry: 0, engineering: 0, quoted: 0, production: 0, payment: 0 };
  let cents = 0;
  for (const row of rows) {
    counts[row.stage] += 1;
    if (row.amount !== null) cents += Math.round(row.amount * 100);
  }
  return { rows, counts, total: cents / 100, openOrders };
}
