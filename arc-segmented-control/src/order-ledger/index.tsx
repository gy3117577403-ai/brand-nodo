import { createRoot } from "react-dom/client";
import { Tools, type Preferences, type ToolsProps } from "./controls";
import { Preview } from "./preview";
import { activeOwner, deadline, deliveryInfo, emptyFilters, matches, sortOrders, statusKnown, type Order, type Selection } from "./data";
import { density, exportRows, renderRows, type TableContext } from "./table";
import "./ledger.css";

export { activeOwner, deadline, deliveryInfo, emptyFilters, matches, sortOrders, statusKnown };

interface Context extends TableContext {
  tools: HTMLElement;
  account: string;
  open: (id: string, index: number, preview: boolean) => void;
  change: (next: Selection) => void;
}
type Render = Pick<ToolsProps, "selection" | "source" | "statuses"> & { orders: Order[]; today: string; empty: string };

function load(key: string, ctx: Context): Preferences {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "null") as Preferences;
    if (data && typeof data.layouts === "object" && data.layouts && Array.isArray(data.views)) {
      const views = data.views.filter(v => v && typeof v.name === "string" && v.selection &&
        typeof v.selection.query === "string" && (v.selection.status === "all" || Object.hasOwn(ctx.stages, v.selection.status)) &&
        (v.selection.fields === "all" || Object.hasOwn(ctx.groups, v.selection.fields)) &&
        Object.keys(emptyFilters).every(k => typeof v.selection.filters?.[k as keyof typeof emptyFilters] === "string") &&
        (!v.selection.sort || typeof v.selection.sort.key === "string" && [1,-1].includes(v.selection.sort.direction)));
      return { views, layouts: data.layouts };
    }
  } catch { /* Browsers may block storage. Keep the ledger usable. */ }
  return { views: [], layouts: {} };
}

export function mount(ctx: Context) {
  const root = createRoot(ctx.tools);
  const key = "brand-nodo.order-ledger.v1." + ctx.account;
  let prefs = load(key, ctx);
  let current: Render;
  let preview = "";
  let selected = "";
  let lastLine = 0;
  let returnFocus = false;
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
    const order = current.orders[index];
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
    const { selection, statuses, source, orders, today } = current;
    const index = orders.findIndex(order => order.id === preview);
    const item = index >= 0 ? { index, order: orders[index], count: orders.length, today } : null;
    const animateDismissal = returnFocus && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    root.render(<>
      <Tools {...{ preferences: prefs, selection, statuses, source, save, change: ctx.change, context: ctx }}/>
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
    const { selection, orders, today, empty } = current;
    if (!orders.some(row => row.id === selected)) selected = preview = "";
    const layout = prefs.layouts[selection.fields] ?? [];
    renderRows(ctx, orders, selection, layout, today, empty, selected);
    controls();
  }
  const scroller = ctx.table.parentElement!;
  new ResizeObserver(() => {
    if (!current || !scroller.clientWidth || !ctx.table.classList.contains("order-ledger") ||
        current.selection.fields !== "overview" || prefs.layouts.overview?.length ||
        ctx.table.dataset.density === density(scroller.clientWidth)) return;
    const target = document.activeElement;
    const row = target?.closest<HTMLTableRowElement>("tr[data-line-index]");
    render(current);
    if (row?.dataset.project) focus(row.dataset.project, 0, !!target?.classList.contains("ol-preview"));
  }).observe(scroller);
  function show(row: HTMLTableRowElement) {
    lastLine = Number(row.dataset.lineIndex);
    returnFocus = true;
    move(current.orders.findIndex(order => order.id === row.dataset.project));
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
    const { orders, selection } = current;
    return exportRows(ctx, orders, selection.fields, prefs.layouts[selection.fields] ?? []);
  }

  return { render, focus, exportData, close: () => { returnFocus = false; if (preview) close(); } };
}
