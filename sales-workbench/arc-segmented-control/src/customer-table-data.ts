import { sortTableTime, tableMode, tableOptions, tableValues } from "./workbench-table-values";
import { normalizedName } from "./customers-api";
import { amount, rate } from "./quote-report-data";
import { sortDataTableRows, type SortState } from "./arc/sortable-data-table/sortable-data-table";
import type { CustomerBoardRow } from "./customer-board-data";
import type { ColumnSettingsConfig, CustomColumn } from "./table-column-settings";

export const customerSystemColumns = [
  ["name", "客户名称", "客户全称"],
  ["type", "客户类别", "客户类型"],
  ["priority", "重点客户", "客户标记"],
  ["status", "跟进状态", "状态"],
  ["owner", "客户负责人", "负责人", "业务员"],
  ["cents", "本年订单额", "订单金额"],
  ["orders", "本年订单数", "订单数"],
  ["conversion", "本年签章成交率", "本年成交率", "成交率"],
  ["nextAt", "下次跟进日期", "下次跟进", "下次联系"],
  ["deals", "签章报价单数", "成交报价数"],
  ["sent", "有效已发报价单数", "已发报价数"],
  ["code", "客户 ID", "客户编号", "客户代码"],
  ["alias", "客户简称", "简称"],
  ["region", "地区", "区域"],
  ["industry", "主营业务", "行业"],
  ["since", "合作起始日期", "合作起始", "开始合作日期"],
  ["contact", "主联系人", "联系人"],
] as const;
type CustomerColumnKey = typeof customerSystemColumns[number][0];
export const customerFieldCatalog = customerSystemColumns.map(([key, label, ...aliases]) => ({ key, label, area: "客户", aliases }));
type CustomerCustomColumn = CustomColumn<CustomerColumnKey>;
export type CustomerColumns = ColumnSettingsConfig<CustomerColumnKey>;
export const defaultCustomerColumns: CustomerColumns = {
  shown: customerSystemColumns.slice(0, 9).map(([key]) => key), custom: [], removedSystemColumns: [], values: {}, widths: {},
};
export const defaultCustomerSort = { key: "cents", direction: "desc" } satisfies SortState;
type FilterField = "name" | "type" | "priority" | "status" | "owner";
export type CustomerBoardFilters = Record<FilterField | "search", string> & { columns?: Record<string, string> };
export const initialCustomerFilters: CustomerBoardFilters = { search: "", name: "", type: "", priority: "", status: "", owner: "" };
const labels = new Map<string, string>(customerSystemColumns.map(([key, label]) => [key, label]));
const priorityOptions = [{ value: "priority", label: "重点客户" }, { value: "regular", label: "未标记" }];
const optionValue = (value: string) => "field:" + value;

export function customerFilterOptions(rows: CustomerBoardRow[], key: FilterField) {
  if (key === "priority") return priorityOptions;
  const seen = new Map<string, string>();
  const counts = new Map<string, number>();
  if (key === "name") for (const row of rows) counts.set(row.name, (counts.get(row.name) ?? 0) + 1);
  for (const row of rows) {
    const value = key === "name" ? row.id : row[key];
    const label = row[key] || (key === "owner" ? "暂无负责人" : "未登记");
    seen.set(optionValue(value), key === "name" && (counts.get(row.name) ?? 0) > 1 && row.code
      ? label + " · " + row.code : label);
  }
  return [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
}

export function loadCustomerColumns(key?: string): CustomerColumns {
  if (!key) return defaultCustomerColumns;
  try {
    const stored = JSON.parse(localStorage.getItem(key) || "null") as Partial<CustomerColumns> | null;
    if (!stored || !Array.isArray(stored.custom) || !Array.isArray(stored.shown)) return defaultCustomerColumns;
    const custom = stored.custom.filter(column => column && typeof column.id === "string"
      && typeof column.label === "string" && (column.source ? labels.has(column.source) : Array.isArray(column.options)));
    const ids = new Set(custom.map(column => column.id));
    const shown = stored.shown.filter(id => labels.has(id) || ids.has(id));
    return { ...defaultCustomerColumns, custom, shown: shown.length ? shown : defaultCustomerColumns.shown,
      removedSystemColumns: Array.isArray(stored.removedSystemColumns) ? stored.removedSystemColumns.filter(id => labels.has(id)) : [],
      values: stored.values && typeof stored.values === "object" ? stored.values : {} };
  } catch { return defaultCustomerColumns; }
}

export function visibleCustomerColumns(config: CustomerColumns) {
  const fields = [
    ...customerSystemColumns.map(([key, label]) => ({ key, label, source: key, options: [] as string[] })),
    ...config.custom.map(column => ({
      key: column.id,
      label: column.source === "code" && ["客户编号", "客户代码"].includes(column.label) ? "客户 ID" : column.label,
      source: column.source,
      options: column.options,
    })),
  ];
  return fields.filter(field => config.shown.includes(field.key));
}
export type VisibleCustomerColumn = ReturnType<typeof visibleCustomerColumns>[number];

export function customerCell(column: VisibleCustomerColumn, row: CustomerBoardRow, config: CustomerColumns) {
  switch (column.source) {
    case "cents": return amount(row.cents);
    case "conversion": return row.deals === null ? "—" : rate(row.deals, row.sent);
    case "priority": return row.priority ? "重点客户" : "—";
    case undefined: {
      const value = config.values[column.key + ":" + row.id];
      return column.options.includes(value) ? value : "";
    }
    default: return row[column.source] === "" ? "—" : row[column.source] ?? "—";
  }
}

export function customerExtraOptions(rows: CustomerBoardRow[], column: VisibleCustomerColumn, config: CustomerColumns) {
  return tableOptions(rows.flatMap(row => tableValues([customerCell(column, row, config)])));
}

export function filterAndSortCustomers(rows: CustomerBoardRow[], filters: CustomerBoardFilters, sort: SortState,
  config: CustomerColumns = defaultCustomerColumns) {
  const columns = visibleCustomerColumns(config);
  const extras = columns.filter(column => filters.columns?.[column.key]);
  const time = columns.find(column => column.key === sort.key && tableMode(column.label) === "time");
  const search = normalizedName(filters.search);
  const included = rows.filter(row => (!search || row.search.includes(search))
    && (!filters.name || filters.name === optionValue(row.id))
    && (!filters.type || filters.type === optionValue(row.type))
    && (!filters.priority || row.priority === (filters.priority === "priority"))
    && (!filters.status || filters.status === optionValue(row.status))
    && (!filters.owner || filters.owner === optionValue(row.owner))
    && extras.every(column => tableValues([customerCell(column, row, config)]).includes(filters.columns![column.key]!)));
  if (time) return sortTableTime(included, row => customerCell(time, row, config), sort.direction);
  return sortDataTableRows(included, sort, row => sort.key === "conversion"
    ? row.deals !== null && row.sent ? row.deals / row.sent : null
    : sort.key === "orders" ? row.orders : row.cents);
}
