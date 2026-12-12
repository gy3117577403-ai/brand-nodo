/* Layout and labels used by the office sales build. No writes or data selection here. */
export const noteWidths = { minimum: 150, initial: 192, maximum: 300 };
export const ownerColumnWidth = 112;
// Four characters, an arrow, a gap, button padding and the two table cell insets.
export const actionColumnWidth = 120;

interface TodoLayout {
  tableWidth: number;
  technical: boolean;
  hasCollaborator: boolean;
  notesOpen: boolean;
  noteWidth: number;
}

export function todoColumnLayout({ tableWidth, technical, hasCollaborator, notesOpen, noteWidth }: TodoLayout) {
  const dateColumnWidth = technical ? 126 : 118;
  const minFlowWidth = technical ? 238 : 140;
  const side = dateColumnWidth + (technical ? 0 : actionColumnWidth);
  const available = tableWidth - minFlowWidth - side;
  const preferredTitle = technical ? Math.min(244, Math.max(164, Math.round(tableWidth * .27)))
    : Math.min(264, Math.max(144, Math.round(tableWidth * .34)));

  // On sales rows let the title shrink a little before dropping a column.
  const minTitle = technical ? preferredTitle : Math.min(preferredTitle, 174);
  const reservedNotes = notesOpen && tableWidth > 620 && available >= minTitle + noteWidths.minimum
    ? noteWidths.minimum : 0;
  const showOwnerColumn = (technical || hasCollaborator) &&
    available >= minTitle + ownerColumnWidth + (technical && notesOpen ? noteWidths.minimum : reservedNotes);
  const owner = showOwnerColumn ? ownerColumnWidth : 0;
  const titleSpace = reservedNotes ? Math.max(minTitle, available - owner - noteWidths.initial) : available - owner;
  const titleWidth = technical ? preferredTitle : Math.max(144, Math.min(preferredTitle, titleSpace));
  const maximumNoteWidth = Math.max(0, Math.min(noteWidths.maximum, available - owner - titleWidth));
  const showNoteColumn = reservedNotes > 0;
  const visibleNoteWidth = showNoteColumn ? Math.min(noteWidth, maximumNoteWidth) : 0;
  const flowWidth = Math.max(minFlowWidth, tableWidth - side - owner - titleWidth - visibleNoteWidth);
  return { dateColumnWidth, titleWidth, flowWidth, showOwnerColumn, maximumNoteWidth, showNoteColumn, visibleNoteWidth };
}

const clock = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

export function expiryLabel(days: number, timestamp: number, fullDate: string) {
  if (days === 0) return "今天 " + clock.format(timestamp) + " 到期";
  if (days === 1) return "明天 " + clock.format(timestamp) + " 到期";
  return fullDate + " 到期";
}

interface OrderStage {
  lane: string;
  label: string;
  production?: { completed: number; steps: readonly string[] };
}

export function orderTableRow<T extends OrderStage>(card: T) {
  const { lane, production } = card;
  const stage = lane === "sales" ? "销售" : lane === "technical" ? "技术" : lane === "quality" ? "质量" : lane;
  return {
    ...card,
    step: card.label || stage,
    progress: production?.steps.length ? production.completed / production.steps.length : null,
  };
}

export const taskSortOptions = [
  { value: "recent", label: "最近更新" },
  { value: "mine", label: "待我处理优先" },
  { value: "due", label: "最早到期" },
  { value: "oldest", label: "最久未更新" },
] as const;

export type TaskSort = typeof taskSortOptions[number]["value"];
interface TimedTask { assignee: string; updatedAt?: number; deadlineAt?: number }

// Neither an update time nor a quote validity date is a deadline for processing the task.
export function orderedTasks<T extends TimedTask>(tasks: readonly T[], mode: TaskSort, owner: string) {
  const deadline = (task: T) => Number.isFinite(task.deadlineAt) ? task.deadlineAt! : Infinity;
  const updated = (task: T) => Number.isFinite(task.updatedAt) && task.updatedAt ? task.updatedAt : null;
  return [...tasks].sort((a, b) => {
    if (mode === "mine" && (a.assignee === owner) !== (b.assignee === owner)) return a.assignee === owner ? -1 : 1;
    if (mode === "due" && deadline(a) !== deadline(b)) return deadline(a) - deadline(b);
    const x = updated(a), y = updated(b);
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return mode === "oldest" ? x - y : y - x;
  });
}

const taskDate = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function taskDeadline(timestamp?: number) {
  return Number.isFinite(timestamp) ? taskDate.format(timestamp) : "";
}

interface SaleLine {
  name: string;
  specification?: string;
  unit?: string;
  quantity?: number;
}
interface LinkedOrder {
  id: string;
  sourceQuote?: { versionId?: string };
  lines?: readonly SaleLine[];
}

// The summary API only guarantees the first approved line. A shortfall on that line
// is conclusive when all corresponding quantities are known. Never use price/amount.
export function quoteOrderLink(quote: {
  versionId?: string;
  approved?: { firstLine?: SaleLine; lineCount?: number };
}, orders: readonly LinkedOrder[] | null) {
  const linked = orders?.filter(order => quote.versionId && order.sourceQuote?.versionId === quote.versionId) ?? [];
  const ids = linked.map(order => order.id);
  const association = { ids, label: ids.length ? "已关联订单" : "", partial: false };
  const first = quote.approved?.firstLine;
  if (!first?.name || !first.unit || !(first.quantity && first.quantity > 0) ||
      !linked.length || linked.some(order => !order.lines?.length)) return association;
  const lines = linked.flatMap(order => order.lines!);
  if (lines.some(line => !line.unit || !line.name || !Number.isFinite(line.quantity) || !(line.quantity! > 0))) return association;
  const matches = lines.filter(line => line.name === first.name && line.unit === first.unit &&
    (line.specification ?? "") === (first.specification ?? ""));
  if (!matches.length || (quote.approved?.lineCount === 1 && matches.length !== lines.length)) return association;
  if (lines.some(line => line.name === first.name &&
      (line.unit !== first.unit || (first.specification && !line.specification)))) return association;
  const converted = matches.reduce((sum, line) => sum + line.quantity!, 0);
  if (converted + Number.EPSILON * Math.max(converted, first.quantity) * lines.length >= first.quantity) return association;
  return { ids, label: "已关联订单 · 部分转单", partial: true };
}

export function missingDueLabel(cards: readonly { due?: string }[]) {
  const missing = cards.filter(card => !card.due).length;
  return missing ? "另有 " + missing + " 单未填交期，未计入筛选" : "";
}

export function deliveryLabel(due: string, now = Date.now()) {
  const midnight = Date.parse(due + "T00:00:00+08:00");
  const days = Math.ceil((midnight - now) / 86_400_000);
  if (days < 0) return "已逾期";
  if (days === 0) return "今天到期";
  if (days > 0 && days <= 3) return days + " 天后到期";
  return "";
}
