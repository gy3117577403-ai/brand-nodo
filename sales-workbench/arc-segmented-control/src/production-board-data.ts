import type { WorkbenchOrder } from "./home-order-data";
import { salesWarningThreshold } from "./sales-warning-rules.ts";

export const productionSteps = ["下料折弯", "焊接", "喷涂", "装配"] as const;
type ProductionStep = typeof productionSteps[number];
const stepLanes = new Map<string, ProductionStep>([
  ...productionSteps.map(step => [step, step] as const),
  ["下料", "下料折弯"], ["折弯", "下料折弯"], ["备料", "下料折弯"], ["激光切割", "下料折弯"], ["切割", "下料折弯"], ["冲孔", "下料折弯"],
  ["喷粉", "喷涂"], ["喷塑", "喷涂"], ["防腐处理", "喷涂"],
]);
export const productionStepLane = (step = "") => stepLanes.get(step.trim().replace(/中$/, ""));

export const productionBoardStages = [
  { value: "order", label: "下单" },
  { value: "design", label: "设计" },
  { value: "schedule", label: "排产" },
  { value: "production", label: "生产" },
  { value: "stock", label: "入库" },
] as const;

type Stage = typeof productionBoardStages[number]["value"];
type Fact = { label: string; value: string; date?: string };
type Alert = { tone: "late" | "soon"; text: string };
type ProductionRecord = {
  state?: string;
  steps?: readonly unknown[];
  stepNames?: readonly string[];
  start?: string;
  latestStart?: string;
  priority?: string;
  materialReadyOn?: string;
  materialVerifiedAt?: string;
  missingMaterials?: string[];
  qualifiedOn?: string;
  stockedOn?: string;
  inspections?: { result?: string; note?: string }[];
};
export type BoardOrder = WorkbenchOrder & {
  cancelled?: boolean;
  contractNumber?: string;
  handoff?: { drawingDue?: string; drawingStatus?: string };
  technicalProcessing?: { completedAt?: string };
  contract?: { signedOn?: string; urgency?: string };
  work?: {
    phase?: string;
    drawingDeadline?: string;
    signature?: { date?: string };
    productionOrder?: { status: string; signedOn?: string; blocker?: string };
    technicalApproval?: { state?: string; at?: string };
    production?: ProductionRecord;
    tasks?: { type?: string; state?: string; deadline?: string; drawingDeadline?: string; completed?: string }[];
  };
  ledgerFacts?: { actor?: string };
};
export type BoardContract = {
  id: string;
  project?: string;
  customer?: string;
  ownerName?: string;
  signedOn: string;
  due?: string;
  href: string;
};

export type ProductionCard = {
  id: string;
  stage: Stage;
  step?: ProductionStep;
  label: string;
  subject?: string;
  customer?: string;
  actor?: string;
  href?: string;
  facts: Fact[];
  alerts: Alert[];
};
const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"
});
export const productionBoardDay = (now = Date.now()) => dayFormatter.format(now);
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
function dateLabel(date?: string) {
  const time = Date.parse(date ?? "");
  return !Number.isFinite(time) ? undefined : isoDay.test(date!) ? date : productionBoardDay(time);
}
const dayNumber = (date?: string) => Date.parse(dateLabel(date) ?? "") / 86_400_000;
const daysUntil = (date: string | undefined, today: string) => dayNumber(date) - dayNumber(today);

function dateFact(label: string, date?: string): Fact {
  const value = dateLabel(date);
  return { label, value: value || "未登记", date: value ? date : undefined };
}

function alertDays(alerts: Alert[], diff: number, label: string, threshold: number, inclusive = false) {
  if (!Number.isFinite(diff)) return;
  if (diff < 0 || (inclusive && diff === 0)) {
    alerts.push({ tone: "late", text: diff === 0 ? label + " · 今日到期" : label + " · 超期 " + -diff + " 天" });
  } else if (diff <= threshold) {
    alerts.push({ tone: "soon", text: diff === 0 ? label + " · 今日到期" : label + " · 还有 " + diff + " 天" });
  }
}

function orderDelay(signedOn: string, today: string): Alert[] {
  const days = -daysUntil(signedOn, today);
  const { yellow, red } = salesWarningThreshold("won")!;
  if (days <= yellow || !Number.isFinite(days)) return [];
  return [{ tone: days > red! ? "late" : "soon", text: "签订后 " + days + " 天仍待下单" }];
}

function productionCard(order: BoardOrder, today: string): ProductionCard | undefined {
  if (order.cancelled) return;
  const work = order.work;
  const production = work?.production;
  const state = production?.state;
  const signedOn = work?.productionOrder?.signedOn || work?.signature?.date || order.contract?.signedOn;
  const base = { id: order.id, subject: order.name, customer: order.customer, actor: order.ledgerFacts?.actor };
  const alerts: Alert[] = [];
  const inDelivery = ["delivery", "closed"].includes(order.stage);
  if (state === "qualified" || inDelivery || production?.stockedOn) {
    const inspection = production?.inspections?.at(-1);
    const label = production?.stockedOn ? "已入库" : inDelivery ? "入库记录待补" : "待入库";
    if (state === "qualified" && !production?.stockedOn && !inDelivery) {
      alertDays(alerts, daysUntil(order.due, today), "交货日期", salesWarningThreshold("production")!.yellow, true);
    }
    return { ...base, stage: "stock", label, alerts,
      facts: [dateFact("实际入库日期", production?.stockedOn),
        { label: "检验结论", value: inspection?.result || (state === "qualified" ? "通过" : "未登记") },
        ...(inDelivery ? [{ label: "交付", value: order.currentNode || (order.stage === "closed" ? "全部发货" : "待发货") }] : [])] };
  }
  if (order.stage === "quality" || state === "working" || state === "quality" ||
      (order.stage === "production" && !state && order.currentNode &&
        !/待生产接收|待[安排]*排期|待排产|待安排生产计划|已排产/.test(order.currentNode))) {
    const activeStep = state === "working" && production?.steps && production.stepNames?.[production.steps.length];
    const inspecting = order.stage === "quality" || state === "quality";
    const step = inspecting ? undefined : productionStepLane(activeStep || order.currentNode);
    const node = step || order.currentNode;
    alertDays(alerts, daysUntil(order.due, today), "交货日期", salesWarningThreshold("production")!.yellow, true);
    return { ...base, stage: "production", step, label: node || (inspecting ? "待质检" : "生产中"), alerts,
      facts: [dateFact("交货日期", order.due), { label: "开工齐套复核", value: production?.materialVerifiedAt ? "物料已到位" : "未登记" }] };
  }
  if (state === "planning" || state === "waiting" || order.stage === "production" || work?.technicalApproval?.state === "approved") {
    const designAge = -daysUntil(work?.technicalApproval?.at, today);
    const startLimit = daysUntil(production?.latestStart, today);
    if (!production?.start && startLimit <= 0) alerts.push({ tone: "late", text: "已到最晚开工日期" });
    else if (!production?.start && designAge > salesWarningThreshold("schedule")!.yellow) {
      alerts.push({ tone: "soon", text: "设计完成后 " + designAge + " 天未排产" });
    }
    const materialLag = daysUntil(production?.materialReadyOn, production?.start ?? "");
    if (materialLag > 0) {
      alerts.push({ tone: "late", text: "缺料风险" });
    } else if (!production?.materialVerifiedAt && production?.start && production.start <= today && production.missingMaterials?.length) {
      alerts.push({ tone: "late", text: "缺料阻工" });
    } else if (Number.isFinite(materialLag) && materialLag >= -salesWarningThreshold("materials")!.yellow && !production?.materialVerifiedAt) {
      alerts.push({ tone: "soon", text: "齐套临期" });
    }
    return { ...base, stage: "schedule", label: production?.start ? "已排产 · 待开工" : "待排产", alerts,
      facts: [dateFact("计划开工日期", production?.start),
        { label: "优先级", value: production?.priority || order.contract?.urgency || "未登记" },
        dateFact("预计齐套日期", production?.materialReadyOn),
        { label: "齐套状态", value: production?.materialVerifiedAt ? "已齐套" : production?.missingMaterials?.join("、") || "待确认" }] };
  }
  if (order.stage === "technical" || ["working", "technicalReview", "done"].includes(work?.phase ?? "")) {
    const drawings = work?.tasks?.filter(task => task.type === "handoff") ?? [];
    const target = drawings.map(task => task.drawingDeadline || task.deadline).filter((date): date is string => Boolean(date)).sort()[0];
    const due = order.handoff?.drawingDue || work?.drawingDeadline || target;
    const completed = drawings.length && drawings.every(task => task.state === "done" && task.completed)
      ? drawings.map(task => task.completed!).sort().at(-1) : undefined;
    const finished = ["已出图", "已发布", "已交付", "已完成", "completed", "done"].includes(order.handoff?.drawingStatus ?? "");
    if (!finished && !completed) alertDays(alerts, daysUntil(due, today), "出图", salesWarningThreshold("drawing")!.yellow);
    const reviewLabels: Record<string, string> = { approved: "已通过", pending: "待审核", returned: "已退回" };
    const review = reviewLabels[work?.technicalApproval?.state ?? ""];
    return { ...base, stage: "design", label: order.currentNode || "设计中", alerts,
      facts: [dateFact("计划出图日期", due),
        dateFact("实际出图日期", drawings.length ? completed : order.technicalProcessing?.completedAt),
        { label: "技术评审", value: review || "未登记" }] };
  }
  if (!signedOn && !(work?.phase === "approved" && work.productionOrder?.status === "未下单")) return;
  return { ...base, stage: "order", label: order.currentNode || "待确认技术交接",
    alerts: [],
    facts: [...(order.contractNumber ? [{ label: "合同号", value: order.contractNumber }] : []),
      ...(signedOn ? [dateFact("合同签订", signedOn)] : []),
      { label: "交接条件", value: work?.productionOrder?.blocker || "预付款或授信待核对" }] };
}

export function productionBoardCards(orders: readonly BoardOrder[], contracts: readonly BoardContract[], today: string) {
  const cards = [
    ...orders.flatMap(order => {
      const card = productionCard(order, today);
      return card ? [card] : [];
    }),
    ...contracts.map(contract => ({
      id: contract.id, stage: "order" as const, label: "未下单", subject: contract.project, customer: contract.customer,
      actor: contract.ownerName, href: contract.href, alerts: orderDelay(contract.signedOn, today),
      facts: [dateFact("合同签订", contract.signedOn), { label: "交接条件", value: "预付款或授信待核对" }],
    })),
  ];
  const priority = (card: ProductionCard) => card.alerts.some(alert => alert.tone === "late") ? 0 : card.alerts.length ? 1 : 2;
  return cards.sort((left, right) => priority(left) - priority(right));
}
