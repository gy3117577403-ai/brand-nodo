import { contractCode, contractExportCode } from "../contract-code";
import { normalizeProgressTime, progressColumns, progressTimeText } from "./progress";
import { tableMode } from "../workbench-table-values";
import { badge } from "../portrait";
import { activeOwner, arrange, columnWidth, deadline, deliveryInfo, orderProducts, overview, type Column, type Field, type Labels, type Layout,
  type Order, type Person, type Selection } from "./data";

export interface TableContext {
  directDetails?: boolean;
  progressSummary?: () => Column[] | undefined;
  hideOverviewAmount?: boolean;
  fixedColumns?: boolean;
  stages: Labels;
  person: Person;
  groups: Record<string, { label: string; columns: Field[] }>;
  money: (amount: number | null) => string;
  field: (order: Order, column: Field, line?: unknown) => string;
  exportField?: (order: Order, column: Field, line?: unknown) => string | number;
  stage: (key: string) => string;
  url: (id: string, parent?: string) => URL;
  escape: (value: unknown) => string;
  head: HTMLTableSectionElement;
  rows: HTMLTableSectionElement;
  table: HTMLTableElement;
}

export function columnsFor(ctx: TableContext, fields: string) {
  if (fields === "progress") return ctx.progressSummary?.() ?? progressColumns;
  if (fields === "overview") {
    const columns = ctx.hideOverviewAmount ? overview.filter(column => column.key !== "amount") : overview;
    return ctx.fixedColumns ? columns.map(column => ["contractNumber", "confirmedOn"].includes(column.key)
      ? { ...column, hidden: false } : column) : columns;
  }
  return (ctx.groups[fields]?.columns ?? []).map<Column>(field => ({
    key: field[1], label: field[0], width: Math.max(118, field[0].length * 14 + 52), field,
  }));
}

export function ledgerColumns(ctx: TableContext, fields: string, layout: Layout) {
  return [{ key: "id", label: "订单编号", width: 168 }, ...columnGroups(ctx, fields, layout)
    .flatMap(group => group.columns)];
}

export function ledgerValue(ctx: TableContext, order: Order, column: Column) {
  if (column.value) {
    const value = column.value(order, ctx.person);
    return tableMode(column.label) === "time" && typeof value === "string" ? normalizeProgressTime(value) : value;
  }
  if (column.field && ctx.exportField) {
    if (column.key.startsWith("line.")) return (order.lines ?? []).map(line => ctx.exportField!(order, column.field!, line));
    return ctx.exportField(order, column.field);
  }
  if (column.key === "name") return order.lines?.map(item => item.name || item.code) ?? [order.name];
  if (column.key === "stage") return [order.businessStatus?.label || ctx.stages[order.stage]?.label, order.currentNode];
  if (column.key === "actor") {
    const actor = activeOwner(order, ctx.stages);
    return ctx.person(actor, actor === order.owner ? order.ownerName : undefined);
  }
  if (column.key === "owner") return ctx.person(order.owner, order.ownerName);
  return column.key.split(".").reduce<unknown>((value, key) => value && typeof value === "object"
    ? (value as Record<string, unknown>)[key] : undefined, order);
}

function displayCell(order: Order, key: string, today: string, ctx: TableContext) {
  const { escape: esc, stage, money, person, stages } = ctx;
  const secondary = (value?: string) => value ? `<small title="${esc(value)}">${esc(value)}</small>` : "";
  const primary = (value: string) => `<span class="ol-main" title="${esc(value)}">${esc(value)}</span>`;
  const profile = (id: string | undefined, name: string) =>
    `<span class="np-person">${badge(id||"",name,22)}${primary(name)}</span>`;
  switch (key) {
    case "name":
      return primary(orderProducts(order) || "—");
    case "stage":
      return order.businessStatus ? primary(order.businessStatus.label) +
        secondary(order.businessStatus.detail !== order.businessStatus.label ? order.businessStatus.detail : "")
        : stage(order.stage) + secondary(order.currentNode !== stages[order.stage]?.label ? order.currentNode : "");
    case "actor": {
      const id = activeOwner(order, stages);
      const name = person(id, id === order.owner ? order.ownerName : undefined);
      return name ? profile(id,name) : secondary(order.stage === "closed" ? "已结束" : "未记录");
    }
    case "due": {
      const { tone, text } = deadline(order, today);
      return `<span class="ol-date" data-tone="${tone}">${order.due ? primary(order.due) : ""}${secondary(text || (!order.due ? "未记录" : ""))}</span>`;
    }
    case "delivery": {
      const info = deliveryInfo(order);
      if (order.delivery?.items?.length && order.delivery.batches?.length) {
        return primary(info.label) + (info.detail ? secondary(info.detail) : "") + (info.signed ? secondary(info.signed) : "");
      }
      return info.percent == null ? secondary(info.label) :
        `<span class="ol-shipped" title="${esc(info.detail || info.label)}">${esc(info.label)}</span><progress aria-label="已发货比例" value="${info.percent}" max="100"></progress>`;
    }
    case "amount": return `<span class="ol-money">${money(order.amount ?? null)}</span>`;
    case "owner": return profile(order.owner,person(order.owner, order.ownerName) || "未记录");
    case "confirmedOn": return ctx.field(order, ["", "confirmedOn", "date"]);
    case "contractNumber": return primary(contractCode(order.contractNumber) || "—");
    case "type": return primary(order[key] || "—");
    default: return "";
  }
}

const quickViewIcon = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
const previewIcon = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M14 4v16M6 9l3 3-3 3"/></svg>';
// Use the space left by the navigation rail, not the width of the entire window.
export function density(width: number) {
  return width < 736 ? "split" : width < 982 ? "laptop" : "full";
}
const settingsWidth = 36;
function columnGroups(ctx: TableContext, fields: string, layout: Layout) {
  if (fields === "progress") return [{ label: "订单进度", columns: columnsFor(ctx, fields) }];
  if (fields !== "all") return [{
    label: ctx.groups[fields].label, columns: arrange(columnsFor(ctx, fields), layout).filter(column => !column.hidden)
  }];
  return Object.values(ctx.groups).map(group => ({
    label: group.label,
    columns: group.columns.map<Column>(field => ({
      key: field[1], label: field[0], width: Math.max(125, field[0].length * 14 + 50), field
    }))
  }));
}

export function exportRows(ctx: TableContext, orders: Order[], fields: string, layout: Layout) {
  const fieldValue = ctx.exportField;
  if (!fieldValue || !orders.length) return null;
  const columns = fields === "progress" ? progressColumns : columnGroups(ctx, fields, layout).flatMap(group => group.columns);
  if (fields === "progress") {
    return { headers: ["客户", "订单编号", ...columns.map(column => column.label)],
      rows: orders.map(order => [order.customer ?? "", order.id, ...columns.map(column => {
        const value = ledgerValue(ctx, order, column);
        if (Array.isArray(value)) return value.map(part => part || "—").join(" / ");
        if (typeof value !== "string") return "";
        return tableMode(column.label) === "time" ? progressTimeText(value) : value;
      })]) };
  }
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");
  const headers = ["订单编号", "客户", ...columns.map(column => column.label)];
  const rows = orders.flatMap(order => {
    const actor = activeOwner(order, ctx.stages);
    const stage = order.businessStatus?.label ?? ctx.stages[order.stage]?.label;
    const detail = order.businessStatus?.detail ?? order.currentNode;
    const delivery = deliveryInfo(order);
    const overviewValues: Record<string, string | number> = {
      name: orderProducts(order),
      stage: join(stage, detail !== stage ? detail : ""),
      actor: ctx.person(actor, actor === order.owner ? order.ownerName : undefined),
      due: order.due ?? "",
      delivery: join(delivery.label, delivery.detail, delivery.signed),
      amount: order.amount ?? "",
      owner: ctx.person(order.owner, order.ownerName),
      confirmedOn: fieldValue(order, ["", "confirmedOn", "date"]),
      contractNumber: contractExportCode(order.contractNumber),
      type: order.type ?? ""
    };
    const lines = (fields === "all" || fields === "lines") && order.lines?.length ? order.lines : [undefined];
    return lines.map(line => [order.id, order.customer ?? "", ...columns.map(column =>
      column.field ? fieldValue(order, column.field, line) : overviewValues[column.key] ?? "")]);
  });
  return { headers, rows };
}

export function renderRows(ctx: TableContext, orders: Order[], selection: Selection, layout: Layout, today: string, empty: string, selected: string) {
  const { fields, sort } = selection;
  const { rows, head, table, escape: esc } = ctx;
  const progress = fields === "progress";
  const compact = fields === "overview";
  const all = fields === "all";
  const showSettings = !ctx.fixedColumns;
  const toolsWidth = showSettings ? settingsWidth : 0;
  const grouped = columnGroups(ctx, fields, layout);
  const viewportWidth = table.parentElement!.clientWidth;
  const size = (compact || progress) && !layout.length ? density(viewportWidth || 1000) : "full";
  table.dataset.density = size;
  const narrow = size !== "full";
  const widthsByKey: Record<string, number> = { name: 132, stage: 108, actor: 101, due: 106, delivery: 117, amount: 122 };
  const allColumns = grouped.flatMap(group => group.columns)
    .map(col => narrow && !progress ? { ...col, width: widthsByKey[col.key] ?? col.width } : col);
  const fixedDue = progress ? allColumns.find(column => column.key === "due") : undefined;
  const columns = fixedDue ? allColumns.filter(column => column !== fixedDue) : allColumns;
  const smallProgress = progress && viewportWidth > 0 && viewportWidth < 440;
  const byLine = all || fields === "lines";
  const pinned = [
    { key: "id", label: "订单编号", width: smallProgress ? Math.min(104, Math.floor(viewportWidth * 0.31)) : narrow ? 152 : 168 },
    { key: "customer", label: "客户", width: smallProgress ? Math.min(80, Math.floor(viewportWidth * 0.24)) : narrow ? 112 : compact ? 126 : 150 },
  ].map(col => arrange([col], layout)[0]);
  if (progress) pinned.reverse();
  if (fixedDue) pinned.push({ ...fixedDue, width: smallProgress ? 88 : fixedDue.width });
  const widths = [...pinned, ...columns].map(col => col.width);
  const custom = layout.some(col => col?.key === "id" || col?.key === "customer");
  if (!custom && columns.length) {
    const available = viewportWidth - toolsWidth;
    const spare = Math.max(0, available - widths.reduce((total, width) => total + width, 0));
    widths[pinned.length] += spare;
  }
  table.dataset.layout = fields;
  table.toggleAttribute("data-custom-widths", custom);
  table.style.setProperty("--ledger-code-width", widths[progress ? 1 : 0] + "px");
  table.style.setProperty("--ledger-customer-width", widths[progress ? 0 : 1] + "px");
  table.style.setProperty("--ledger-total", (widths.reduce((total, width) => total + width, 0) + toolsWidth) + "px");
  const header = (label: string, key: string, width: number, cls = "") => {
    const active = sort?.key === key;
    const direction = active ? (sort.direction === 1 ? "ascending" : "descending") : "none";
    const sortable = progress ? tableMode(label) === "time"
      : key !== "customer" && (!ctx.fixedColumns || !["actor", "id", "stage"].includes(key))
      && (!key.startsWith("line.") || tableMode(label) === "time");
    const arrow = active ? (sort.direction === 1 ? "↑" : "↓") : "↕";
    const content = key === "customer" && !(progress && ctx.progressSummary) ? `<span class="ol-customer-heading">${esc(label)}<span data-ol-customer-filter></span></span>` :
      sortable ? `<button type="button" data-ol-sort="${esc(key)}" title="按${esc(label)}排序">${esc(label)}<span aria-hidden="true">${arrow}</span></button>` : esc(label);
    const resize = all || !showSettings ? "" : `<span class="ol-resize" role="separator" tabindex="0" aria-orientation="vertical"
      aria-label="调整${esc(label)}列宽" aria-valuemin="${columnWidth.min}" aria-valuemax="${columnWidth.max}"
      aria-valuenow="${width}" data-ol-resize="${esc(key)}"></span>`;
    const filter = !(progress && ctx.progressSummary && ["id", "name", "specification", "trackNode", "trackLast", "trackProducts", "trackInfo", "trackBill"].includes(key)) && key !== "customer" && tableMode(label) === "filter"
      ? `<span data-ol-field-filter="${esc(key)}"></span>` : "";
    return `<th scope="col" class="${cls}"${sortable ? ' aria-sort="' + direction + '"' : ""}>
      <span class="ol-column-header">${content}${filter}</span>${resize}</th>`;
  };
  const pinClasses: Record<string, string> = { id: "order-ledger-code", customer: "order-ledger-customer", due: "order-ledger-due" };
  const pins = pinned.map((column, index) => header(column.label, column.key, widths[index],
    "order-ledger-pin " + pinClasses[column.key])).join("");
  const aligned = (col: Column) => col.key === "amount" || col.field?.[2] === "money" ? "ol-end" : "";
  function cell(order: Order, column: Column, line: unknown) {
    if (column.value) {
      const value = ledgerValue(ctx, order, column);
      if (column.key === "trackNode") {
        return '<button type="button" class="flow-open" data-track="' + esc(order.id) +
          '" aria-haspopup="dialog" title="查看订单进度 · ' + esc(value) + '">' + esc(value) + ' ›</button>';
      }
      if (column.stacked && Array.isArray(value) && value.length) {
        return value.map(part => '<span class="ol-main" title="' + esc(part) + '">' + esc(part || "—") + '</span>').join("");
      }
      if (typeof value === "string" && tableMode(column.label) === "time") {
        const display = progressTimeText(value);
        return display ? '<time class="tabular" datetime="' + esc(value) + '">' + esc(display) + '</time>' : "—";
      }
      return esc(Array.isArray(value) ? value.join("、") || "—" : value || "—");
    }
    return column.field ? ctx.field(order, column.field, line) : displayCell(order, column.key, today, ctx);
  }
  // A real colgroup keeps sticky cells aligned with the header even in the multi-row view.
  let colgroup = table.querySelector<HTMLTableColElement>("colgroup.ol-widths");
  if (!colgroup) {
    colgroup = document.createElement("colgroup");
    colgroup.className = "ol-widths";
    table.insertBefore(colgroup, head);
  }
  colgroup.innerHTML = (showSettings ? [...widths, settingsWidth] : widths)
    .map(width => `<col style="width:${width}px">`).join("");
  head.innerHTML = (all ? `<tr><th colspan="2" class="order-ledger-pin">订单</th>${grouped.map(group =>
    `<th scope="colgroup" colspan="${group.columns.length}">${esc(group.label)}</th>`).join("")}${showSettings ? "<th></th>" : ""}</tr>` : "") +
    `<tr>${pins}${columns.map((col, index) => header(col.label, col.key, widths[pinned.length+index], aligned(col))).join("")}
      ${showSettings ? '<th scope="col" class="ol-settings-cell"><span data-ol-column-settings></span></th>' : ""}</tr>`;
  if (!orders.length) {
    rows.innerHTML = `<tr><td class="empty-table" colspan="${columns.length + pinned.length + Number(showSettings)}">${empty}</td></tr>`;
    return;
  }
  const markup = orders.flatMap(order => {
    const lines = byLine && order.lines?.length ? order.lines : [undefined];
    const id = esc(order.id);
    const customer = esc(order.customer || "未记录客户");
    const link = esc(ctx.url(order.id, order.parentOrder).href);
    const dueTone = progress ? deadline(order, today).tone : "";
    return lines.map((line, index) => {
      const codeCell = `<td class="order-ledger-pin order-ledger-code"><div class="ol-identity">
        <div><a class="project-trigger" href="${link}" title="打开订单 ${id}">${id}</a>
        ${order.parentOrder ? `<small>总单 ${esc(order.parentOrder)}</small>` : line ? `<small>第 ${index+1} 行</small>` : ""}</div>
        <button class="ol-preview" type="button" aria-haspopup="dialog" aria-label="快速预览 ${id}" title="快速预览（空格）">${ctx.directDetails ? quickViewIcon : previewIcon}</button>
      </div></td>`;
      const customerCell = `<td class="order-ledger-pin order-ledger-customer" title="${customer}">${customer}</td>`;
      return `<tr class="data-row${order.id === selected ? " is-selected" : ""}" data-project="${id}" data-line-index="${index}"${order.parentOrder ? ' data-parent-order="' + esc(order.parentOrder) + '"' : ""}${dueTone ? ' data-due-tone="' + dueTone + '"' : ""}>
        ${progress ? customerCell + codeCell : codeCell + customerCell}
        ${fixedDue ? '<td class="order-ledger-pin order-ledger-due">' + cell(order, fixedDue, line) + '</td>' : ""}
        ${columns.map(col => `<td class="${col.stacked ? "ol-line-facts" : aligned(col)}">${cell(order, col, line)}</td>`).join("")}
      ${showSettings ? '<td class="ol-settings-cell" aria-hidden="true"></td>' : ""}
    </tr>`;
    });
  });
  if (!progress || !ctx.progressSummary) {
    rows.innerHTML = markup.join("");
    return;
  }
  // Keep the viewport, keyboard focus and unaffected rows when an order advances.
  const existing = new Map(Array.from(rows.rows, row => [row.dataset.project, row]));
  const buffer = document.createElement("tbody");
  let cursor = rows.firstElementChild;
  markup.forEach((html, i) => {
    let row = existing.get(orders[i].id);
    if (!row || renderedRows.get(row) !== html) {
      buffer.innerHTML = html;
      const next = buffer.rows[0];
      if (row) {
        const active = row.contains(document.activeElement) ? document.activeElement : null;
        if (cursor === row) cursor = next;
        row.replaceWith(next);
        if (active) next.querySelector<HTMLElement>(active.matches("a") ? "a" : active.matches("[data-track]") ? "[data-track]" : ".ol-preview")?.focus({ preventScroll: true });
      }
      renderedRows.set(next, html);
      row = next;
    }
    if (cursor !== row) rows.insertBefore(row, cursor);
    cursor = row.nextElementSibling;
  });
  while (rows.rows.length > markup.length) rows.deleteRow(-1);
}

const renderedRows = new WeakMap<HTMLTableRowElement, string>();
