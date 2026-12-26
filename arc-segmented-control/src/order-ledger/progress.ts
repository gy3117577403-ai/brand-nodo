import { tableTime } from "../workbench-table-values";
import { beijingQuoteDayKey } from "../recent-quote-data";
import { orderTechnicalOwners, progressOrderType, type Column, type Order } from "./data";

const localMoment = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
const toTimestamp = (value?: string) => tableTime(normalizeProgressTime(value));

export function normalizeProgressTime(value?: string) {
  return value && localMoment.test(value) ? value + "+08:00" : value;
}

export function progressTimeText(value?: string) {
  const timestamp = toTimestamp(value);
  return timestamp === undefined ? "" : beijingQuoteDayKey(timestamp);
}

function boundary(values: (string | undefined)[], which: "earliest" | "latest") {
  return values.reduce<string | undefined>((result, value) => {
    const time = toTimestamp(value);
    const previous = toTimestamp(result);
    return time !== undefined && (previous === undefined || (which === "latest" ? time > previous : time < previous))
      ? value : result;
  }, undefined);
}

const handoffs = (order: Order) => (order.work?.tasks ?? []).filter(task => task.type === "handoff");

function drawingCompleted(order: Order) {
  const tasks = handoffs(order);
  if (order.work?.phase === "working" || !tasks.length ||
      tasks.some(task => task.state !== "done" || !task.completed)) return undefined;
  return boundary(tasks.map(task => task.completed), "latest");
}

function completedStep(order: Order, labels: string[]) {
  return boundary((order.work?.production?.steps ?? [])
    .filter(step => labels.includes(step.label)).map(step => step.at), "latest");
}

function quantity(value?: number, unit?: string) {
  return typeof value === "number" && Number.isFinite(value) ? [value, unit].filter(part => part !== undefined && part !== "").join(" ") : "";
}

const orderColumns: Column[] = [
  { key: "due", label: "交货日期", width: 121 },
  { key: "type", label: "订单类型", width: 104, value: progressOrderType },
  { key: "name", label: "产品名称", width: 176, stacked: true,
    value: order => order.lines?.length ? order.lines.map(line => line.name || "") : undefined },
  { key: "specification", label: "规格型号", width: 174, stacked: true,
    value: order => order.lines?.map(line => line.specification || line.code || "") },
  { key: "quantity", label: "订单数量", width: 105, stacked: true,
    value: order => order.lines?.length ? order.lines.map(line => quantity(line.quantity, line.unit)) : quantity(order.quantity) },
  { key: "owner", label: "商务负责人", width: 128, value: (order, person) => person(order.owner, order.ownerName) },
  { key: "confirmedOn", label: "下单时间", width: 157, value: order => order.confirmedOn },
  { key: "technicalOwner", label: "技术负责人", width: 136,
    value: (order, person) => [...new Set(orderTechnicalOwners(order).map(owner => person(owner.id, owner.name)).filter(Boolean))] },
];

const drawingMilestone: Column = { key: "drawingCompleted", label: "出图完成时间", width: 157, value: drawingCompleted };

const productionPlan: Column = {
  key: "productionPlan", label: "排产数量", width: 116, stacked: true,
  value: order => order.productionQuantities?.some(count => count > 0)
    ? order.productionQuantities.map((count, index) => count > 0 ? quantity(count, order.lines?.[index]?.unit) : "")
    : undefined,
};

const productionMilestones: Column[] = [
  { key: "materialsVerifiedAt", label: "齐套复核完成时间", width: 165, value: order => order.work?.production?.materialVerifiedAt },
  { key: "cuttingBendingAt", label: "下料折弯完成时间", width: 174, value: order => completedStep(order, ["下料折弯", "折弯"]) },
  { key: "weldingAt", label: "焊接完成时间", width: 157, value: order => completedStep(order, ["焊接"]) },
  { key: "coatingDispatchedAt", label: "喷涂送出时间", width: 157, value: order => order.work?.production?.coatingDispatchedAt },
  { key: "coatingAt", label: "喷涂完成时间", width: 157, value: order => completedStep(order, ["喷涂", "喷粉", "喷塑"]) },
  { key: "assemblyAt", label: "装配完成时间", width: 157, value: order => completedStep(order, ["装配"]) },
  { key: "inspectionAt", label: "检验完成时间", width: 157,
    value: order => order.work?.production?.qualified || order.work?.production?.qualifiedOn },
  { key: "shippedAt", label: "发货时间", width: 142,
    value: order => boundary((order.delivery?.shipments ?? []).map(shipment => shipment.sent), "latest") },
];

const milestones = [drawingMilestone, ...productionMilestones];

export const progressColumns = [...orderColumns, drawingMilestone, productionPlan, ...productionMilestones];

export const progressStages = new Map([
  ["unrecorded", "未记录工序"],
  ...milestones.map(({ key, label }) => [key, label.replace(/时间$/, "")] as const),
]);

export function orderProgressStage(order: Order) {
  let latest = "unrecorded";
  for (const milestone of milestones) {
    const moment = milestone.value?.(order, () => "");
    if (typeof moment === "string" && toTimestamp(moment) !== undefined) latest = milestone.key;
  }
  return latest;
}
