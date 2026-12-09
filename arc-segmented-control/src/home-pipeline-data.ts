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
  quantity: number | null;
  unitPrice: number | null;
  amountCents?: number;
  updated: string;
}

export interface ProductionOrder {
  id: string;
  salesOrderId?: string;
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

export function groupProductionByStep(openOrders: readonly ProductionOrder[]) {
  const groups = new Map<string, { step: string; position: number; orders: ProductionOrder[] }>();
  for (const order of openOrders) {
    const step = currentProductionStep(order);
    const group = groups.get(step) ?? { step, position: order.completed, orders: [] };
    group.position = Math.min(group.position, order.completed);
    group.orders.push(order);
    groups.set(step, group);
  }

  return [...groups.values()]
    .sort((a, b) => a.position - b.position || a.step.localeCompare(b.step, "zh-CN"))
    .map(({ step, orders }) => ({
      step,
      orders: orders.sort((a, b) => Number(!a.due) - Number(!b.due)
        || a.due.localeCompare(b.due) || a.id.localeCompare(b.id))
    }));
}

export function collectPipeline(projects: PipelineProject[], quotes: PipelineQuote[], orders: readonly ProductionOrder[] = []) {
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
      amount: quote.amountCents !== undefined ? quote.amountCents / 100
        : quote.unitPrice === null || quote.quantity === null ? null : Math.round(quote.unitPrice * quote.quantity * 100) / 100,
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
