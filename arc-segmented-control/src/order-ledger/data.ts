import type { WorkbenchOrder } from "../home-order-data";

export interface Order extends WorkbenchOrder {
  work?: { actor: string; version: string; actions: string[]; reason?: string; phase?: string;
    files?: {id: string; name: string; current: boolean}[];
    tasks?: { type?: string; person?: string; personName?: string; state?: string; completed?: string; lines?: number[] }[];
    production?: { start?: string; end?: string; materialVerifiedAt?: string; coatingDispatchedAt?: string;
      steps?: { label: string; at?: string }[]; qualified?: string; qualifiedOn?: string };
  };
  ownerName?: string;
  currentOwner?: string;
  contractNumber?: string;
  businessStatus?: { label: string; detail?: string };
  type?: string;
  handoff?: { technicalOwner?: string; drawingDue?: string; drawingStatus?: string };
  lines?: { code?: string; name: string; specification?: string; quantity?: number; unit?: string; amount?: number }[];
  activity?: { label: string; owner?: string; startedAt?: string; completedAt?: string; note?: string }[];
  delivery?: { shipped?: number; received?: number; batches?: unknown[]; status?: string; complete?: boolean;
    items?: { ordered: number; sent: number; accepted: number }[];
    shipments?: { sent?: string }[];
  };
  batches?: unknown[];
  parentOrder?: string;
  commitmentPending?: boolean;
  productionQuantities?: number[];
  deliveryCommitments?: { rows: { id: string; due: string; parts: Record<string, number>;
    productionParts?: Record<string, number>;
    items?: Record<string, { ordered: number; sent: number; accepted: number }>; shipmentDates?: string[] }[] };
  changes?: unknown[];
  finance?: { invoiceStatus?: string; invoicedAmount?: number; settledAmount?: number };
}

export const emptyFilters = { customer: "", type: "", owner: "", actor: "", technicalOwner: "", node: "",
  progressStage: "", commitment: "", from: "", through: "" };
export type Filters = typeof emptyFilters;
export const progressOrderTypes = ["内部", "外部"] as const;
export function progressOrderType(order: Order) {
  return progressOrderTypes.find(type => type === order.type);
}
export type Sort = { key: string; direction: 1 | -1 } | null;
export interface Selection {
  query: string;
  status: string;
  orderStatus: string;
  fields: string;
  filters: Filters;
  sort: Sort;
}
export type Labels = Record<string, { label: string }>;
export type Person = (id?: string, name?: string) => string;
export type Field = [label: string, path: string, type?: string];
export interface Column {
  key: string; label: string; width: number; hidden?: boolean; field?: Field;
  value?: (order: Order, person: Person) => string | readonly string[] | undefined;
  stacked?: boolean;
}
export type Layout = Pick<Column, "key" | "width" | "hidden">[];
export const columnWidth = { min: 100, max: 380 };
export function clampColumnWidth(width: number) {
  return Math.max(columnWidth.min, Math.min(columnWidth.max, Math.round(width)));
}
export const overview: Column[] = [
  { key: "name", label: "产品", width: 166 },
  { key: "stage", label: "业务阶段", width: 122 },
  { key: "actor", label: "当前负责人", width: 115 },
  { key: "due", label: "交货日期", width: 115 },
  { key: "delivery", label: "交付进度", width: 134 },
  { key: "amount", label: "订单金额", width: 132 },
  { key: "contractNumber", label: "合同编号", width: 155, hidden: true },
  { key: "confirmedOn", label: "订单确认日期", width: 146, hidden: true },
  { key: "owner", label: "订单负责人", width: 116, hidden: true },
  { key: "type", label: "订单类型", width: 104, hidden: true },
];

export function arrange(columns: Column[], saved?: Layout): Column[] {
  if (!Array.isArray(saved)) return columns;
  const left = new Map(columns.map(c => [c.key, c]));
  const result: Column[] = [];
  for (const item of saved) {
    const column = left.get(item?.key);
    if (!column) continue;
    left.delete(column.key);
    result.push({ ...column, width: Number.isInteger(item.width) ? clampColumnWidth(item.width) : column.width,
      hidden: typeof item.hidden === "boolean" ? item.hidden : column.hidden });
  }
  return [...result, ...left.values()];
}

export function activeOwner(order: Order, stages: Labels) {
  if (order.stage === "closed") return "";
  const node = order.currentNode || stages[order.stage]?.label;
  const active = order.activity?.filter(entry => entry.label === node && entry.startedAt && !entry.completedAt)
    .sort((a, b) => Date.parse(b.startedAt!) - Date.parse(a.startedAt!))[0];
  return active?.owner || order.currentOwner ||
    (order.stage === "technical" ? order.handoff?.technicalOwner : "") || "";
}

export function orderTechnicalOwners(order: Order): { id: string; name?: string }[] {
  const assigned = order.handoff?.technicalOwner;
  if (assigned) return [{ id: assigned }];
  return (order.work?.tasks ?? []).flatMap(task =>
    task.type === "handoff" && task.person ? [{ id: task.person, name: task.personName }] : []);
}

const oneDay = 86400000;
export function daysLeft(order: Order, today: string) {
  if (!order.due || order.stage === "closed") return null;
  const days = (Date.parse(order.due) - Date.parse(today)) / oneDay;
  return Number.isInteger(days) ? days : null;
}
export function deadline(order: Order, today: string) {
  if (order.commitmentPending) return { tone: "pending", text: "交期待定" };
  const days = daysLeft(order, today);
  if (days == null) return { tone: "", text: !order.due && order.stage !== "closed" ? "交货日期待确认" : "" };
  if (days < 0) return { tone: "late", text: "逾期 " + -days + " 天" };
  return { tone: days <= 6 ? "soon" : "", text: days ? "剩 " + days + " 天" : "今天到期" };
}
export function matches(order: Order, { filters: f, query, fields }: Selection, stages: Labels, person: Person, today: string) {
  const actor = activeOwner(order, stages);
  if (f.owner && f.owner !== order.owner || f.actor && f.actor !== actor ||
    f.technicalOwner && !orderTechnicalOwners(order).some(owner => owner.id === f.technicalOwner) ||
    f.customer && f.customer !== order.customer || f.type && f.type !== (fields === "progress" ? progressOrderType(order) : order.type) ||
    f.node && f.node !== order.currentNode ||
    fields === "progress" && (f.commitment === "pending" && !order.commitmentPending ||
      f.commitment === "confirmed" && !order.due ||
      (f.commitment === "late" || f.commitment === "soon") && deadline(order, today).tone !== f.commitment) ||
    f.from && (!order.due || order.due < f.from) ||
    f.through && (!order.due || order.due > f.through)) return false;
  if (!query.trim()) return true;
  const values = [order.id, order.parentOrder, order.name, order.customer, order.contractNumber, order.sourceQuote?.code, order.type,
    order.sourceQuote?.version, order.currentNode, order.businessStatus?.label, stages[order.stage]?.label, person(order.owner, order.ownerName),
    person(actor, actor === order.owner ? order.ownerName : undefined),
    ...(order.lines ?? []).flatMap(line => {
      const drawings = line as { drawing?: string; drawingNumber?: string };
      return [line.code,line.name,line.specification,...(fields === "progress" ?
        [drawings.drawing, drawings.drawingNumber].filter(item=>typeof item==="string") : [])];
    })].join("\n").normalize("NFKC").toLowerCase();
  return query.trim().normalize("NFKC").toLowerCase().split(/\s+/).every(token => values.includes(token));
}

export function statusKnown(order: Order, status: string, finance?: Order["finance"]) {
  if (status === "invoice") return [finance, order.finance].some(item => item?.invoiceStatus ||
    Number.isFinite(item?.invoicedAmount) && Number.isFinite(item?.settledAmount));
  if (order.stage === "closed") return false;
  const delivery = order.delivery;
  if (status === "change") return Array.isArray(order.changes) || delivery?.status === "变更处理中";
  if (["plan", "ship", "partial"].includes(status)) {
    const batches = delivery?.batches ?? order.batches;
    return !!delivery?.status || (delivery?.shipped ?? 0) > 0 ||
      Array.isArray(batches) && (!batches.length || Number.isFinite(delivery?.shipped));
  }
  if (status === "drawing-overdue") return !!order.handoff?.drawingDue;
  if (status === "delivery-overdue" || status === "soon") return !!order.due;
  return true;
}

export function deliveryInfo(order: Order) {
  const { shipped, received, status, complete } = order.delivery ?? {};
  const progress = complete ? "全部发货" : /^(?:待|已|全部)签收$/.test(status ?? "") ? "已发货" : status ?? "";
  const lines = order.lines ?? [];
  // Never sum incompatible units or substitute a missing shipment count with zero.
  const unit = lines[0]?.unit;
  const total = lines.length && unit && lines.every(line => line.unit === unit && Number.isFinite(line.quantity))
    ? lines.reduce((sum, line) => sum + line.quantity!, 0) : 0;
  const items = order.delivery?.items?.filter(row => row.ordered > 0);
  if (!total && items?.length && order.delivery?.batches?.length) {
    return { label: "发齐 " + items.filter(row => row.sent >= row.ordered).length + " / " + items.length + " 项",
      detail: progress, percent: null, signed: items.some(row => row.accepted > 0)
        ? "签齐 " + items.filter(row => row.accepted >= row.ordered).length + " / " + items.length + " 项" : "" };
  }
  const valid = Number.isFinite(shipped) && shipped! >= 0 && total > 0 && shipped! <= total;
  const label = Number.isFinite(shipped) ? "已发 " + shipped + (valid ? " / " + total + " " + unit : "") :
    progress || "暂无发货记录";
  return { label, percent: valid ? shipped! / total * 100 : null, detail: label === progress ? "" : progress,
    signed: received != null && received > 0 ? "已签收 " + received + (total ? " " + unit : "") : "" };
}

const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
export function orderProducts(order: Order) {
  return [...new Set((order.lines ?? []).map(line => line.name?.trim() || line.code?.trim()).filter(Boolean))].join("、");
}

export function progressOrders(order: Order): Order[] {
  const rows = order.deliveryCommitments?.rows;
  if (!rows?.length) return [order];
  return rows.map(batch => {
    const parts = Object.entries(batch.parts);
    const pending = !batch.due;
    const work = order.work;
    const items = Object.values(batch.items ?? {});
    const complete = items.length > 0 && items.every(item => item.sent >= item.ordered);
    return {
      ...order, id: batch.id, parentOrder: order.id, commitmentPending: pending, due: batch.due,
      stage: complete ? "closed" : order.stage,
      productionQuantities: parts.map(([index]) => (batch.productionParts?.[index] ?? 0) / 1_000_000),
      lines: parts.flatMap(([index, amount]) => {
        const line = order.lines?.[Number(index)];
        return line ? [{ ...line, quantity: amount / 1_000_000 }] : [];
      }),
      work: work && { ...work, production: pending ? undefined : work.production,
        tasks: pending ? [] : work.tasks?.filter(task => task.lines?.some(index => Object.hasOwn(batch.parts, index))) },
      delivery: { ...order.delivery, complete, shipments: batch.shipmentDates?.map(sent => ({ sent })),
        items, shipped: undefined, received: undefined },
      handoff: undefined,
    };
  });
}
export function sortOrders(rows: Order[], sort: Sort, stages: Labels, person: Person, fields?: string) {
  if (!sort) return rows;
  const { key, direction } = sort;
  const hasBusinessStatus = key === "stage" && fields === "overview" && rows.some(order => order.businessStatus);
  const value = (order: Order) => {
    if (key === "actor") {
      const id = activeOwner(order, stages);
      return person(id, id === order.owner ? order.ownerName : undefined);
    }
    if (key === "owner") return person(order.owner, order.ownerName);
    if (key === "name" && fields === "overview") return orderProducts(order);
    if (key === "delivery") return deliveryInfo(order).percent;
    if (key === "stage") return hasBusinessStatus ? order.businessStatus?.label ?? stages[order.stage]?.label
      : Object.keys(stages).indexOf(order.stage);
    if (key === "confirmedOn") return order.confirmedOn ? Date.parse(order.confirmedOn) : null;
    return key.split(".").reduce<unknown>((part, name) => part && typeof part === "object" && Object.hasOwn(part, name)
      ? (part as Record<string, unknown>)[name] : undefined, order);
  };
  const missing = (v: unknown) => v == null || v === "" || Number.isNaN(v);
  return rows.map(order => ({ order, key: value(order) })).sort((a, b) => {
    if (missing(a.key) || missing(b.key)) return Number(missing(a.key)) - Number(missing(b.key));
    return direction * (typeof a.key === "number" && typeof b.key === "number"
      ? a.key - b.key : collator.compare(String(a.key), String(b.key)));
  }).map(row => row.order);
}
