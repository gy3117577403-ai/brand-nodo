import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { tableMode, tableOptions, tableTime, sortTableTime } from "../workbench-table-values";
import { tableFieldValues } from "../workbench-table";
import { TableColumnFilter } from "../table-column-filter";
import { ColumnSettings, CustomerFilter, Tools, type Preferences, type ToolsProps } from "./controls";
import { Preview } from "./preview";
import { activeOwner, arrange, clampColumnWidth, deadline, deliveryInfo, emptyFilters, matches, progressOrderTypes, sortOrders, statusKnown,
  type Order, type Selection } from "./data";
import { columnsFor, exportRows, ledgerColumns, ledgerValue, renderRows, type TableContext } from "./table";
import "./ledger.css";

export { activeOwner, deadline, deliveryInfo, emptyFilters, matches, sortOrders, statusKnown };
export { progressOrders } from "./data";
export { orderProgressStage, progressStages } from "./progress";

interface Context extends TableContext {
  tools: HTMLElement;
  account: string;
  open: (id: string, index: number, preview: boolean) => void;
  change: (next: Selection) => void;
}
type Render = Pick<ToolsProps, "selection" | "source" | "statuses" | "salesView"> & { orders: Order[]; today: string; empty: string };

function load(key: string): Preferences {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "null") as Preferences;
    if (data?.layouts && typeof data.layouts === "object") {
      return { ...data, layouts: Object.fromEntries(Object.entries(data.layouts).filter(([, columns]) => Array.isArray(columns))) };
    }
  } catch { /* Browsers may block storage. Keep the ledger usable. */ }
  return { layouts: {} };
}

export function mount(ctx: Context) {
  ctx.table.dataset.workbenchTableManaged = "";
  const root = createRoot(ctx.tools);
  const key = "brand-nodo.order-ledger.v1." + ctx.account;
  let prefs: Preferences = ctx.fixedColumns ? { layouts: {} } : load(key);
  let current: Render;
  let shownOrders: Order[] = [];
  const headerFilters = new Map<string, string>();
  let preview = "";
  let selected = "";
  let lastLine = 0;
  let returnFocus = false;
  let renderedWidth = 0;
  const scroller = ctx.table.parentElement!;
  type ResizeColumn = { key: string; width: number; col: HTMLTableColElement };
  type Resize = { id: number; start: number; index: number; columns: ResizeColumn[];
    settingsWidth: number; handle: HTMLElement; original: number };
  let resize: Resize | undefined;
  const rowOf = (id: string, index: number) => {
    const selector = '[data-project="' + CSS.escape(id) + '"]';
    return ctx.rows.querySelector<HTMLTableRowElement>(selector + '[data-line-index="' + index + '"]') ??
      ctx.rows.querySelector<HTMLTableRowElement>(selector);
  };
  function highlight(id: string) {
    selected = id;
    for (const row of ctx.rows.querySelectorAll<HTMLTableRowElement>("tr[data-project]")) {
      row.classList.toggle("is-selected", row.dataset.project === id);
    }
  }
  function focus(id: string, index: number, button: boolean, reveal = false) {
    highlight(id);
    const row = rowOf(id, index);
    const trigger = row?.querySelector<HTMLElement>(button ? ".ol-preview" : ".project-trigger");
    if (!trigger) return false;
    if (reveal) row?.scrollIntoView({ block: "nearest", inline: "nearest" });
    trigger.focus({ preventScroll: true });
    return true;
  }
  function save(next: Preferences) {
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { return false; }
    prefs = next;
    render(current);
    return true;
  }
  function move(index: number) {
    const order = shownOrders[index];
    if (!order) return;
    if (preview) lastLine = 0;
    preview = order.id;
    highlight(preview);
    controls();
  }
  function close() {
    preview = "";
    controls();
  }
  function controls() {
    const { selection, statuses, source, orders, today, salesView } = current;
    const columns = ledgerColumns(ctx, selection.fields, prefs.layouts[selection.fields] ?? []);
    const index = shownOrders.findIndex(order => order.id === preview);
    const item = index >= 0 ? { index, order: shownOrders[index], count: shownOrders.length, today } : null;
    const animateDismissal = returnFocus && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const props = { preferences: prefs, selection, statuses, source, save, change: ctx.change, context: ctx, salesView };
    const customer = ctx.head.querySelector("[data-ol-customer-filter]");
    const settings = ctx.head.querySelector("[data-ol-column-settings]");
    root.render(<>
      <Tools {...props}/>
      {customer && createPortal(<CustomerFilter source={source} value={selection.filters.customer} apply={value => {
        if (value === selection.filters.customer) return;
        ctx.change({ ...selection, filters: { ...selection.filters, customer: value } });
        requestAnimationFrame(() => ctx.head.querySelector<HTMLButtonElement>(".ol-customer-heading button")?.focus({ preventScroll: true }));
      }}/>, customer)}
      {settings && createPortal(<ColumnSettings {...props}/>, settings)}
      {[...ctx.head.querySelectorAll<HTMLElement>("[data-ol-field-filter]")].map(host => {
        const column = columns.find(item => item.key === host.dataset.olFieldFilter);
        if (!column) return null;
        const key = selection.fields + ":" + column.key;
        const values = orders.flatMap(order => tableFieldValues(ledgerValue(ctx, order, column)));
        if (selection.fields === "progress" && column.key === "type") values.push(...progressOrderTypes);
        return createPortal(<TableColumnFilter label={column.label} showLabel={false} allLabel={"全部" + column.label}
          options={tableOptions(values)}
          value={headerFilters.get(key) || ""} onChange={value => {
            headerFilters.set(key, value);
            render(current);
            requestAnimationFrame(() => ctx.head.querySelector<HTMLElement>(
              '[data-ol-field-filter="' + CSS.escape(column.key) + '"] button')?.focus({ preventScroll: true }));
          }} />, host, key);
      })}
      {/* Release the modal immediately during navigation and when motion is disabled. */}
      {(item || animateDismissal) && <Preview context={ctx} centered={ctx.directDetails} {...{ item, move, close }}
        restore={() => {
          if (returnFocus) focus(selected, lastLine, true, true);
          returnFocus = false;
        }}
        open={id => {
          returnFocus = false;
          close();
          ctx.open(id, lastLine, true);
        }}/>}
    </>);
  }

  function render(input: Render) {
    current = input;
    resize = undefined;
    ctx.table.removeAttribute("data-resizing");
    renderedWidth = scroller.clientWidth;
    const { selection, orders, today, empty } = current;
    const layout = prefs.layouts[selection.fields] ?? [];
    const columns = ledgerColumns(ctx, selection.fields, layout);
    const active = columns.filter(column => tableMode(column.label) === "filter" && headerFilters.get(selection.fields + ":" + column.key));
    shownOrders = active.length ? orders.filter(order => active.every(column =>
      tableFieldValues(ledgerValue(ctx, order, column)).includes(headerFilters.get(selection.fields + ":" + column.key)!))) : orders;
    const dateColumn = columns.find(column => column.key === selection.sort?.key && tableMode(column.label) === "time");
    if (dateColumn && selection.sort) {
      const direction = selection.sort.direction;
      shownOrders = sortTableTime(shownOrders, order => {
        const value = ledgerValue(ctx, order, dateColumn);
        if (!Array.isArray(value)) return value;
        const timestamps = value.map(tableTime).filter((time): time is number => time !== undefined);
        return timestamps.length ? direction === 1 ? Math.min(...timestamps) : Math.max(...timestamps) : undefined;
      }, direction === 1 ? "asc" : "desc");
    }
    if (selection.fields === "progress" && shownOrders.some(order => order.parentOrder)) {
      if (!selection.sort) shownOrders = sortTableTime(shownOrders, order => order.due, "asc");
      shownOrders = [...shownOrders].sort((a, b) => Number(!!a.commitmentPending) - Number(!!b.commitmentPending));
    }
    if (!shownOrders.some(row => row.id === selected)) selected = preview = "";
    renderRows(ctx, shownOrders, selection, layout, today,
      active.length && orders.length ? "没有符合筛选条件的订单。" : empty, selected);
    controls();
  }
  new ResizeObserver(() => {
    if (!current || !scroller.clientWidth || !ctx.table.classList.contains("order-ledger") ||
        resize || ctx.table.hasAttribute("data-custom-widths") || renderedWidth === scroller.clientWidth) return;
    const target = document.activeElement;
    const row = target?.closest<HTMLTableRowElement>("tr[data-line-index]");
    render(current);
    if (row?.dataset.project) focus(row.dataset.project, 0, !!target?.classList.contains("ol-preview"));
  }).observe(scroller);
  function measureColumns() {
    const handles = Array.from(ctx.head.querySelectorAll<HTMLElement>("[data-ol-resize]"));
    const cols = Array.from(ctx.table.querySelectorAll<HTMLTableColElement>("colgroup.ol-widths col"));
    return handles.map((handle, index) => ({
      key: handle.dataset.olResize!, width: Math.round(handle.parentElement!.getBoundingClientRect().width), col: cols[index]
    }));
  }
  function changeWidth(columns: ResizeColumn[], index: number, width: number, settingsWidth: number) {
    const total = columns.reduce((sum, col) => sum + col.width, settingsWidth);
    const column = columns[index];
    ctx.table.style.setProperty("--ledger-total", total + width - column.width + "px");
    ctx.table.style.setProperty("--ledger-code-width", (columns[0] === column ? width : columns[0].width) + "px");
    ctx.table.style.setProperty("--ledger-customer-width", (columns[1] === column ? width : columns[1].width) + "px");
    column.col.style.width = width + "px";
  }
  function commitWidth(columns: ResizeColumn[], index: number, width: number) {
    const group = current.selection.fields;
    const additions = new Map(columns.map((col, i) => [col.key, i === index ? width : clampColumnWidth(col.width)]));
    const layout = arrange(columnsFor(ctx, group), prefs.layouts[group]);
    const next = [
      ...columns.slice(0, 2).map(col => ({ key: col.key, width: additions.get(col.key)! })),
      ...layout.map(col => ({ key: col.key, hidden: col.hidden, width: additions.get(col.key) ?? col.width })),
    ];
    const updated = { ...prefs, layouts: { ...prefs.layouts, [group]: next } };
    if (!save(updated)) {
      prefs = updated;
      render(current);
    }
    const moved = columns[index].key;
    ctx.head.querySelector<HTMLElement>('[data-ol-resize="' + CSS.escape(moved) + '"]')?.focus({ preventScroll: true });
  }
  ctx.head.addEventListener("pointerdown", event => {
    const handle = (event.target as Element).closest<HTMLElement>("[data-ol-resize]");
    if (!handle || event.button !== 0 || resize) return;
    event.preventDefault();
    const columns = measureColumns();
    const index = columns.findIndex(col => col.key === handle.dataset.olResize);
    const settingsWidth = ctx.head.querySelector(".ol-settings-cell")!.getBoundingClientRect().width;
    resize = { id: event.pointerId, start: event.clientX, index, columns, settingsWidth, handle, original: columns[index].width };
    handle.setPointerCapture(event.pointerId);
    ctx.table.setAttribute("data-resizing", "");
    for (const col of columns) col.col.style.width = col.width + "px";
    changeWidth(columns, index, resize.original, settingsWidth);
  });
  ctx.head.addEventListener("pointermove", event => {
    if (resize?.id !== event.pointerId) return;
    const width = clampColumnWidth(resize.original + event.clientX - resize.start);
    changeWidth(resize.columns, resize.index, width, resize.settingsWidth);
    resize.handle.setAttribute("aria-valuenow", String(width));
  });
  ctx.head.addEventListener("pointerup", event => {
    if (resize?.id !== event.pointerId) return;
    const { columns, index, original, start } = resize;
    const width = clampColumnWidth(original + event.clientX - start);
    if (width === original) render(current);
    else commitWidth(columns, index, width);
  });
  ctx.head.addEventListener("pointercancel", event => {
    if (resize?.id === event.pointerId) render(current);
  });
  ctx.head.addEventListener("keydown", event => {
    const handle = (event.target as Element).closest<HTMLElement>("[data-ol-resize]");
    if (!handle || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    const columns = measureColumns();
    const index = columns.findIndex(col => col.key === handle.dataset.olResize);
    const width = clampColumnWidth(columns[index].width + (event.key === "ArrowRight" ? 10 : -10));
    if (columns[index].width !== width) commitWidth(columns, index, width);
  });
  function show(row: HTMLTableRowElement) {
    lastLine = Number(row.dataset.lineIndex);
    returnFocus = true;
    move(shownOrders.findIndex(order => order.id === row.dataset.project));
  }
  ctx.head.addEventListener("click", event => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-ol-sort]");
    const key = button?.dataset.olSort;
    if (!key) return;
    const { selection } = current;
    const direction = selection.sort?.key === key ? selection.sort.direction : 0;
    ctx.change({ ...selection, sort: direction === -1 ? null : { key, direction: direction ? -1 : 1 } });
    ctx.head.querySelector<HTMLElement>('[data-ol-sort="' + CSS.escape(key) + '"]')?.focus({ preventScroll: true });
  });
  ctx.rows.addEventListener("click", event => {
    const target = event.target as Element;
    const row = target.closest<HTMLTableRowElement>("tr[data-line-index]");
    if (!row || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button ||
      target.closest("a,button:not(.ol-preview)") || !target.closest(".ol-preview") && window.getSelection()?.isCollapsed === false) return;
    event.stopImmediatePropagation();
    if (ctx.directDetails && !target.closest(".ol-preview") && row.dataset.project) {
      ctx.open(row.dataset.project, Number(row.dataset.lineIndex), false);
      return;
    }
    show(row);
  });
  ctx.rows.addEventListener("keydown", event => {
    const target = event.target as Element;
    const row = target.closest<HTMLTableRowElement>("tr[data-line-index]");
    if (event.key === " " && row && target.closest(".project-trigger")) {
      event.preventDefault();
      show(row);
    }
  });
  function exportData() {
    if (!current) return null;
    const { selection } = current;
    return exportRows(ctx, shownOrders, selection.fields, prefs.layouts[selection.fields] ?? []);
  }

  return { render, focus, exportData, displayed: () => shownOrders, close: () => { returnFocus = false; if (preview) close(); } };
}
