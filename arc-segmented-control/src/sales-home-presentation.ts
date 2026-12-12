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
