import { badge } from "../portrait";
import { activeOwner, arrange, columnWidth, deadline, deliveryInfo, orderProducts, overview, type Column, type Field, type Labels, type Layout,
  type Order, type Person, type Selection } from "./data";

export interface TableContext {
  directDetails?: boolean;
  stages: Labels;
  person: Person;
  groups: Record<string, { label: string; columns: Field[] }>;
  money: (amount: number | null) => string;
  field: (order: Order, column: Field, line?: unknown) => string;
  exportField?: (order: Order, column: Field, line?: unknown) => string | number;
  stage: (key: string) => string;
  url: (id: string) => URL;
  escape: (value: unknown) => string;
  head: HTMLTableSectionElement;
  rows: HTMLTableSectionElement;
  table: HTMLTableElement;
}

export function columnsFor(ctx: TableContext, fields: string) {
  if (fields === "overview") return overview;
  return (ctx.groups[fields]?.columns ?? []).map<Column>(field => ({
    key: field[1], label: field[0], width: Math.max(118, field[0].length * 14 + 52), field,
  }));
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
      return stage(order.stage) + secondary(order.currentNode !== stages[order.stage]?.label ? order.currentNode : "");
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
    case "contractNumber": case "type": return primary(order[key] || "—");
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
  const columns = columnGroups(ctx, fields, layout).flatMap(group => group.columns);
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");
  const headers = ["订单编号", "客户", ...columns.map(column => column.label)];
  const rows = orders.flatMap(order => {
    const actor = activeOwner(order, ctx.stages);
    const stage = ctx.stages[order.stage]?.label;
    const delivery = deliveryInfo(order);
    const overviewValues: Record<string, string | number> = {
      name: orderProducts(order),
      stage: join(stage, order.currentNode !== stage ? order.currentNode : ""),
      actor: ctx.person(actor, actor === order.owner ? order.ownerName : undefined),
      due: order.due ?? "",
      delivery: join(delivery.label, delivery.detail, delivery.signed),
      amount: order.amount ?? "",
      owner: ctx.person(order.owner, order.ownerName),
      confirmedOn: fieldValue(order, ["", "confirmedOn", "date"]),
      contractNumber: order.contractNumber ?? "",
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
  const compact = fields === "overview";
  const all = fields === "all";
  const grouped = columnGroups(ctx, fields, layout);
  const size = compact && !layout.length ? density(table.parentElement!.clientWidth || 1000) : "full";
  table.dataset.density = size;
  const narrow = size !== "full";
  const widthsByKey: Record<string, number> = { name: 132, stage: 108, actor: 101, due: 106, delivery: 117, amount: 122 };
  const columns = grouped.flatMap(group => group.columns)
    .map(col => narrow ? { ...col, width: widthsByKey[col.key] ?? col.width } : col);
  const byLine = all || fields === "lines";
  const pinned = [
    { key: "id", label: "订单编号", width: narrow ? 152 : 168 },
    { key: "customer", label: "客户", width: narrow ? 112 : compact ? 126 : 150 },
  ].map(col => arrange([col], layout)[0]);
  const widths = [...pinned, ...columns].map(col => col.width);
  const custom = layout.some(col => col?.key === "id" || col?.key === "customer");
  if (!custom && columns.length) {
    const available = table.parentElement!.clientWidth - settingsWidth;
    const spare = Math.max(0, available - widths.reduce((total, width) => total + width, 0));
    widths[pinned.length] += spare;
  }
  table.dataset.layout = fields;
  table.toggleAttribute("data-custom-widths", custom);
  table.style.setProperty("--ledger-code-width", widths[0] + "px");
  table.style.setProperty("--ledger-customer-width", widths[1] + "px");
  table.style.setProperty("--ledger-total", (widths.reduce((total, width) => total + width, 0) + settingsWidth) + "px");
  const header = (label: string, key: string, width: number, cls = "") => {
    const active = sort?.key === key;
    const direction = active ? (sort.direction === 1 ? "ascending" : "descending") : "none";
    const sortable = key !== "customer" && !key.startsWith("line.");
    const arrow = active ? (sort.direction === 1 ? "↑" : "↓") : "↕";
    const content = key === "customer" ? `<span class="ol-customer-heading">${esc(label)}<span data-ol-customer-filter></span></span>` :
      sortable ? `<button type="button" data-ol-sort="${esc(key)}" title="按${esc(label)}排序">${esc(label)}<span aria-hidden="true">${arrow}</span></button>` : esc(label);
    const resize = all ? "" : `<span class="ol-resize" role="separator" tabindex="0" aria-orientation="vertical"
      aria-label="调整${esc(label)}列宽" aria-valuemin="${columnWidth.min}" aria-valuemax="${columnWidth.max}"
      aria-valuenow="${width}" data-ol-resize="${esc(key)}"></span>`;
    return `<th scope="col" class="${cls}"${sortable ? ' aria-sort="' + direction + '"' : ""}>${content}${resize}</th>`;
  };
  const pins = header("订单编号", "id", widths[0], "order-ledger-pin order-ledger-code") +
    header("客户", "customer", widths[1], "order-ledger-pin order-ledger-customer");
  const aligned = (col: Column) => col.key === "amount" || col.field?.[2] === "money" ? "ol-end" : "";
  // A real colgroup keeps sticky cells aligned with the header even in the multi-row view.
  let colgroup = table.querySelector<HTMLTableColElement>("colgroup.ol-widths");
  if (!colgroup) {
    colgroup = document.createElement("colgroup");
    colgroup.className = "ol-widths";
    table.insertBefore(colgroup, head);
  }
  colgroup.innerHTML = [...widths, settingsWidth]
    .map(width => `<col style="width:${width}px">`).join("");
  head.innerHTML = (all ? `<tr><th colspan="2" class="order-ledger-pin">订单</th>${grouped.map(group =>
    `<th scope="colgroup" colspan="${group.columns.length}">${esc(group.label)}</th>`).join("")}<th></th></tr>` : "") +
    `<tr>${pins}${columns.map((col, index) => header(col.label, col.key, widths[pinned.length+index], aligned(col))).join("")}
      <th scope="col" class="ol-settings-cell"><span data-ol-column-settings></span></th></tr>`;
  if (!orders.length) {
    rows.innerHTML = `<tr><td class="empty-table" colspan="${columns.length + pinned.length + 1}">${empty}</td></tr>`;
    return;
  }
  rows.innerHTML = orders.flatMap(order => {
    const lines = byLine && order.lines?.length ? order.lines : [undefined];
    const id = esc(order.id);
    const customer = esc(order.customer || "未记录客户");
    const link = esc(ctx.url(order.id).href);
    return lines.map((line, index) => `<tr class="data-row${order.id === selected ? " is-selected" : ""}" data-project="${id}" data-line-index="${index}">
      <td class="order-ledger-pin order-ledger-code"><div class="ol-identity">
        <div><a class="project-trigger" href="${link}" title="打开订单 ${id}">${id}</a>
        ${line ? `<small>第 ${index+1} 行</small>` : ""}</div>
        <button class="ol-preview" type="button" aria-haspopup="dialog" aria-label="快速预览 ${id}" title="快速预览（空格）">${ctx.directDetails ? quickViewIcon : previewIcon}</button>
      </div></td>
      <td class="order-ledger-pin order-ledger-customer" title="${customer}">${customer}</td>
      ${columns.map(col => `<td class="${aligned(col)}">${col.field ? ctx.field(order, col.field, line) : displayCell(order, col.key, today, ctx)}</td>`).join("")}
      <td class="ol-settings-cell" aria-hidden="true"></td>
    </tr>`);
  }).join("");
}
