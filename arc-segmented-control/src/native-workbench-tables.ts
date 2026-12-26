import { sortTableTime, tableMode, tableOptions, tableText, tableValues, type TableMode, type TableSort } from "./workbench-table-values";
import "./table-column-filter.css";
import "./workbench-table.css";

type Column = { key: string; label: string; index: number; head: HTMLTableCellElement; mode: TableMode };
type TableState = { filters: Map<string, string>; sort?: TableSort };
const mounted = new WeakMap<HTMLTableElement, TableState>();
const headers = new WeakMap<HTMLTableCellElement, HTMLButtonElement>();
const managed = "[data-workbench-table-managed], [data-workbench-table-off], .sr-only, [role=presentation], .fo-print, .document-template-preview";
const icons = {
  filter: "M10 20a1 1 0 0 0 .55.9l2 1A1 1 0 0 0 14 21v-7a1 1 0 0 1 .26-.67L21 6a1 1 0 0 0-.73-1.68H3.73A1 1 0 0 0 3 6l6.74 7.33a1 1 0 0 1 .26.67z",
  asc: "m5 12 7-7 7 7M12 19V5",
  desc: "m5 12 7 7 7-7M12 5v14",
  both: "m4 7 4-4 4 4M8 3v14m4 0 4 4 4-4m-4-14v18",
};

function glyph(name: keyof typeof icons) {
  const space = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(space, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(space, "path");
  path.setAttribute("d", icons[name]);
  svg.append(path);
  return svg;
}

function labelOf(head: HTMLTableCellElement) {
  const copy = head.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("svg,[aria-hidden=true],input,select,[data-workbench-control]").forEach(element => element.remove());
  return tableText(copy.textContent).replace(/[↕↑↓]+$/, "").trim();
}

function columnsOf(table: HTMLTableElement) {
  const row = table.tHead?.rows.item((table.tHead?.rows.length ?? 0) - 1);
  const columns: Column[] = [];
  let index = 0;
  for (const head of row?.cells ?? []) {
    const label = labelOf(head);
    const mode = tableMode(label);
    if (mode && head.colSpan === 1 && head.rowSpan === 1 && head.scope !== "row") {
      const legacyFilter = head.querySelector('[aria-label^="筛选"], [title^="筛选"], [data-ol-customer-filter], [data-ol-field-filter]');
      const legacySort = head.hasAttribute("aria-sort") && !headers.has(head);
      if (!(mode === "filter" ? legacyFilter && !headers.has(head) : legacySort)) {
        columns.push({ key: label + ":" + index, label, index, head, mode });
      }
    }
    index += head.colSpan;
  }
  return { columns, width: index };
}

function rowWidth(row: HTMLTableRowElement) {
  return [...row.cells].reduce((width, cell) => width + cell.colSpan, 0);
}

function cellOf(row: HTMLTableRowElement, index: number) {
  for (const cell of row.cells) {
    if (index < cell.colSpan) return cell;
    index -= cell.colSpan;
  }
}

function textOf(cell?: Element) {
  const copy = cell?.cloneNode(true) as Element | undefined;
  copy?.querySelectorAll('svg, [aria-hidden="true"], [data-workbench-control]').forEach(node => node.remove());
  return tableText(copy?.textContent);
}

function readCell(row: HTMLTableRowElement, column: Column) {
  const cell = cellOf(row, column.index);
  if (cell?.dataset.tableValue !== undefined) return cell.dataset.tableValue;
  const control = cell?.querySelector<HTMLInputElement | HTMLSelectElement>("input:not([type=checkbox]), select");
  if (control) return control.value;
  if (column.mode === "time") return cell?.querySelector("time")?.dateTime || textOf(cell);
  const parts = [...(cell?.querySelectorAll(":scope > a, :scope > small, :scope > strong, :scope > span") ?? [])].map(textOf);
  return [textOf(cell), ...parts];
}

function valuesOf(row: HTMLTableRowElement, column: Column) {
  const value = readCell(row, column);
  return tableValues(Array.isArray(value) ? value : [value]);
}

function dataRows(body: HTMLTableSectionElement, width: number) {
  return [...body.rows].filter(row => rowWidth(row) === width &&
    (row.cells.length === width || [...row.cells].every(cell => cell.rowSpan === 1 && cell.colSpan === 1)) &&
    !row.hasAttribute("data-workbench-empty"));
}

function draw(table: HTMLTableElement, columns: Column[], width: number, state: TableState) {
  const filters = columns.filter(column => state.filters.get(column.key));
  const sort = columns.find(column => column.key === state.sort?.key);
  let anyData = false;
  let anyVisible = false;
  for (const body of table.tBodies) {
    const rows = dataRows(body, width);
    anyData ||= rows.length > 0;
    for (const row of rows) {
      const visible = filters.every(column => valuesOf(row, column).includes(state.filters.get(column.key)!));
      row.classList.toggle("workbench-table-filtered", !visible);
      anyVisible ||= visible && !row.hidden;
    }
    if (sort && state.sort) {
      const direction = state.sort.direction;
      const data = new Set(rows);
      let block: HTMLTableRowElement[] = [];
      function reorder(anchor: Node | null) {
        const ordered = sortTableTime(block, row => readCell(row, sort!), direction);
        if (ordered.some((row, index) => row !== block[index])) for (const row of ordered) body.insertBefore(row, anchor);
        block = [];
      }
      for (const row of [...body.rows]) {
        if (data.has(row)) block.push(row);
        else if (block.length) reorder(row);
      }
      if (block.length) reorder(null);
    }
  }
  const empty = table.querySelector<HTMLTableRowElement>("tr[data-workbench-empty]");
  if (filters.length && anyData && !anyVisible) {
    if (!empty && table.tBodies.length) {
      const row = table.tBodies[0]!.insertRow();
      row.dataset.workbenchEmpty = "";
      const cell = row.insertCell();
      cell.colSpan = width;
      cell.textContent = "没有符合筛选条件的记录。";
    }
  } else empty?.remove();
}

let openMenu: HTMLElement | undefined;

function filtersMenu(table: HTMLTableElement, column: Column, width: number, button: HTMLButtonElement, state: TableState) {
  if (openMenu?.matches(":popover-open")) openMenu.hidePopover();
  const label = "筛选" + column.label;
  const menu = document.createElement("div");
  menu.className = "workbench-native-table-menu table-column-filter-menu arc-workbench-theme";
  menu.setAttribute("popover", "auto");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", label);
  menu.dataset.workbenchControl = "";
  const rows = [...table.tBodies].flatMap(body => dataRows(body, width));
  const options = [{ value: "", label: "全部" + column.label }, ...tableOptions(rows.flatMap(row => valuesOf(row, column)))];
  for (const option of options) {
    const item = document.createElement("button");
    item.type = "button";
    item.setAttribute("role", "menuitemradio");
    item.setAttribute("aria-checked", String(option.value === (state.filters.get(column.key) || "")));
    item.textContent = option.label;
    item.addEventListener("click", event => {
      event.stopPropagation();
      state.filters.set(column.key, option.value);
      refresh(table);
      menu.hidePopover();
      button.focus({ preventScroll: true });
    });
    menu.append(item);
  }
  menu.addEventListener("keydown", event => {
    const items = [...menu.querySelectorAll("button")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (index + 1) % items.length
      : event.key === "ArrowUp" ? (index - 1 + items.length) % items.length
      : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : undefined;
    if (next !== undefined) {
      event.preventDefault();
      items[next]?.focus();
    }
    if (event.key === "Escape") {
      event.stopPropagation();
      menu.hidePopover();
      button.focus({ preventScroll: true });
    }
  });
  menu.addEventListener("toggle", () => {
    if (!menu.matches(":popover-open")) {
      button.setAttribute("aria-expanded", "false");
      menu.remove();
    }
  });
  (table.closest("dialog") ?? document.body).append(menu);
  menu.showPopover();
  openMenu = menu;
  button.setAttribute("aria-expanded", "true");
  const bounds = button.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(bounds.left, window.innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = (bounds.bottom + menu.offsetHeight + 8 <= window.innerHeight
    ? bounds.bottom + 5 : Math.max(8, bounds.top - menu.offsetHeight - 5)) + "px";
  (menu.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu.querySelector("button"))?.focus({ preventScroll: true });
}

function refresh(table: HTMLTableElement) {
  if (!table.isConnected || table.closest(managed) || !table.tHead) return;
  const { columns, width } = columnsOf(table);
  if (!columns.length) return;
  let state = mounted.get(table);
  if (!state) {
    state = { filters: new Map() };
    mounted.set(table, state);
    table.addEventListener("click", event => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest("thead button:not([data-workbench-control])");
      const head = button?.closest<HTMLTableCellElement>("th[aria-sort]");
      const current = mounted.get(table);
      if (head && !headers.has(head) && current?.sort) {
        current.sort = undefined;
        refresh(table);
      }
    }, { capture: true });
  }
  const active = state;
  for (const column of columns) {
    const { key, head, label, mode } = column;
    const installed = headers.get(head);
    const existing = installed?.parentElement === head ? installed : undefined;
    const button = existing ?? document.createElement("button");
    if (!existing) {
      button.type = "button";
      button.dataset.workbenchControl = "";
      button.className = mode === "filter" ? "table-column-filter-trigger" : "workbench-table-sort";
      if (mode === "filter") {
        button.setAttribute("aria-haspopup", "menu");
        button.setAttribute("aria-expanded", "false");
      }
      head.append(button);
      headers.set(head, button);
    }
    const action = (mode === "time" ? "排序" : "筛选") + label;
    button.title = action;
    button.setAttribute("aria-label", action);
    const direction = active.sort?.key === key ? active.sort.direction : undefined;
    const icon = mode === "filter" ? "filter" : direction ?? "both";
    if (button.dataset.icon !== icon) {
      button.replaceChildren(glyph(icon));
      button.dataset.icon = icon;
    }
    if (mode === "filter") button.setAttribute("aria-pressed", String(Boolean(active.filters.get(key))));
    else head.setAttribute("aria-sort", direction ? direction === "asc" ? "ascending" : "descending" : "none");
    button.onclick = event => {
      event.stopPropagation();
      if (mode === "filter") filtersMenu(table, column, width, button, active);
      else {
        active.sort = { key, direction: active.sort?.key === key && active.sort.direction === "asc" ? "desc" : "asc" };
        refresh(table);
      }
    };
  }
  draw(table, columns, width, active);
}

export function mountNativeWorkbenchTables() {
  if (document.documentElement.hasAttribute("data-workbench-tables-ready")) return;
  document.documentElement.setAttribute("data-workbench-tables-ready", "");
  const queued = new Set<HTMLTableElement>();
  function collect(node: Node) {
    const element = node instanceof Element ? node : node.parentElement;
    if (!element || element.closest("[data-workbench-control]")) return;
    const parent = element.closest("table");
    if (parent) queued.add(parent);
    else if (node instanceof Element) element.querySelectorAll("table").forEach(table => queued.add(table));
  }
  let frame = 0;
  function schedule() {
    if (frame || !queued.size) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const batch = [...queued];
      queued.clear();
      batch.forEach(refresh);
    });
  }
  const start = () => {
    document.querySelectorAll("table").forEach(table => queued.add(table));
    schedule();
    new MutationObserver(mutations => {
      for (const mutation of mutations) {
        const parent = mutation.target instanceof Element ? mutation.target.closest("table") : mutation.target.parentElement?.closest("table");
        if (parent) queued.add(parent);
        for (const node of mutation.addedNodes) collect(node);
      }
      schedule();
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
}
