import { Children, Fragment, cloneElement, isValidElement, useState } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { TableColumnFilter } from "./table-column-filter";
import { sortTableTime, tableMode, tableOptions, tableValues, type TableMode, type TableSort } from "./workbench-table-values";
import "./workbench-table.css";

export type TableField<Row> = {
  key: string;
  label: string;
  mode: TableMode;
  value: (row: Row) => unknown;
};

export function tableFieldValues(value: unknown) {
  return tableValues(Array.isArray(value) ? value : [value]);
}

export function useTableView(initialSort?: TableSort) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState(initialSort);
  return { filters, sort, filter(key: string, value: string) {
    setFilters(values => ({ ...values, [key]: value }));
  }, toggle(key: string) {
    setSort(previous => ({ key, direction: previous?.key === key && previous.direction === "asc" ? "desc" : "asc" }));
  } };
}

export function workbenchTableRows<Row>(rows: Row[], fields: TableField<Row>[], view: ReturnType<typeof useTableView>) {
  const active = fields.filter(field => field.mode === "filter" && view.filters[field.key]);
  const filtered = active.length ? rows.filter(row => active.every(field =>
    tableFieldValues(field.value(row)).includes(view.filters[field.key]!))) : rows;
  const sorted = fields.find(field => field.mode === "time" && field.key === view.sort?.key);
  return sorted && view.sort ? sortTableTime(filtered, sorted.value, view.sort.direction) : filtered;
}

export function WorkbenchTableHeader<Row>({ field, rows, view }: {
  field: TableField<Row>; rows: Row[]; view: ReturnType<typeof useTableView>;
}) {
  if (field.mode === "filter") return <TableColumnFilter label={field.label} allLabel={"全部" + field.label}
    value={view.filters[field.key] || ""} options={tableOptions(rows.flatMap(row => tableFieldValues(field.value(row))))}
    onChange={value => view.filter(field.key, value)} />;
  const direction = view.sort?.key === field.key ? view.sort.direction : undefined;
  const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ArrowUpDown;
  return <button type="button" className="workbench-table-sort" aria-label={"排序" + field.label} onClick={() => view.toggle(field.key)}>
    <span>{field.label}</span><Icon size={15} strokeWidth={1.8} aria-hidden="true" />
  </button>;
}

export function workbenchTableAriaSort<Row>(field: TableField<Row> | undefined, sort?: TableSort) {
  if (field?.mode !== "time") return undefined;
  return sort?.key === field.key ? sort.direction === "asc" ? "ascending" as const : "descending" as const : "none" as const;
}

type ElementProps = {
  children?: ReactNode;
  colSpan?: number;
  rowSpan?: number;
  scope?: string;
  dateTime?: string;
  value?: unknown;
  "aria-hidden"?: boolean | string;
  "aria-sort"?: ComponentProps<"th">["aria-sort"];
  "data-table-value"?: unknown;
};
type ElementNode = ReactElement<ElementProps>;
const nodes = (children: ReactNode): ReactNode[] => Children.toArray(children).flatMap(node =>
  isValidElement<ElementProps>(node) && node.type === Fragment ? nodes(node.props.children) : [node]);
const tag = (node: ReactNode, name: string): node is ElementNode => isValidElement<ElementProps>(node) && node.type === name;
const cells = (row: ElementNode) => nodes(row.props.children).filter((node): node is ElementNode => tag(node, "th") || tag(node, "td"));

function visibleText(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(visibleText).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!isValidElement<ElementProps>(node) || node.props["aria-hidden"] === true || node.props["aria-hidden"] === "true" || node.type === "svg") return "";
  if (node.type === "select" || node.type === "input") return String(node.props.value ?? "");
  return visibleText(node.props.children);
}

export function tableContentValues(content: ReactNode) {
  const parts = nodes(content).filter(node =>
    tag(node, "a") || tag(node, "small") || tag(node, "strong") || tag(node, "span") || tag(node, "div"));
  return [visibleText(content), ...parts.map(visibleText)].filter(value => value.trim());
}

function cellValue(cell: ElementNode | undefined, mode: TableMode) {
  if (!cell) return undefined;
  if (cell.props["data-table-value"] !== undefined) return cell.props["data-table-value"];
  if (mode === "time") {
    const time = nodes(cell.props.children).find(node => tag(node, "time"));
    return tag(time, "time") && time.props.dateTime ? time.props.dateTime : visibleText(cell.props.children);
  }
  return tableContentValues(cell.props.children);
}

/** Keeps the caller's table styling, row elements and actions while React owns visibility and row order. */
export function WorkbenchTable({ children, ...props }: ComponentProps<"table">) {
  const view = useTableView();
  const sections = nodes(children);
  const head = sections.find((node): node is ElementNode => tag(node, "thead"));
  const headers = head && nodes(head.props.children).filter((node): node is ElementNode => tag(node, "tr"));
  const headingRow = headers?.at(-1);
  const headingCells = headingRow ? cells(headingRow) : [];
  const columns: (TableField<ElementNode> | undefined)[] = [];
  let offset = 0;
  for (const heading of headingCells) {
    const label = visibleText(heading.props.children).trim();
    const mode = tableMode(label);
    const index = offset;
    const span = heading.props.colSpan || 1;
    offset += span;
    columns.push(mode && span === 1 && !heading.props.rowSpan && heading.props["aria-sort"] === undefined
      ? { key: label + ":" + index, label, mode, value: row => cellValue(cells(row)[index], mode) } : undefined);
  }
  const fields = columns.filter((column): column is TableField<ElementNode> => Boolean(column));
  if (!fields.length) return <table {...props} data-workbench-table-managed="">{children}</table>;
  const dataRow = (node: ReactNode): node is ElementNode => tag(node, "tr") && cells(node).length === offset
    && cells(node).every(cell => !cell.props.colSpan || cell.props.colSpan === 1);
  const source = sections.flatMap(section => tag(section, "tbody") ? nodes(section.props.children).filter(dataRow) : []);
  const filtered = fields.some(field => view.filters[field.key]);
  const sorting = fields.some(field => field.mode === "time" && field.key === view.sort?.key);
  let visibleRows = 0;
  function bodyRows(original: ReactNode[]) {
    const result: ReactNode[] = [];
    let headings: ReactNode[] = [];
    let group: ElementNode[] = [];
    function flush() {
      const visible = workbenchTableRows(group, fields, view);
      visibleRows += visible.length;
      const structural = visible.length || !group.length || !filtered ? headings
        : headings.filter(node => !tag(node, "tr") || !cells(node).some(cell => cell.props.scope === "rowgroup"));
      result.push(...structural, ...visible);
      headings = [];
      group = [];
    }
    for (const node of original) {
      if (dataRow(node)) group.push(node);
      else {
        if (group.length) flush();
        headings.push(node);
      }
    }
    flush();
    return result;
  }

  const display = sections.map(section => {
    if (section === head && headingRow && tag(section, "thead")) {
      return cloneElement(section, {}, nodes(section.props.children).map(row => row !== headingRow && !tag(row, "tr") ? row
        : tag(row, "tr") && cells(row).length === headingCells.length && row.key === headingRow.key
          ? cloneElement(row, {}, headingCells.map((cell, index) => {
            const field = columns[index];
            return field ? cloneElement(cell, { "aria-sort": workbenchTableAriaSort(field, view.sort) },
              <WorkbenchTableHeader field={field} rows={source} view={view} />) : cell;
          })) : row));
    }
    return tag(section, "tbody") && (filtered || sorting)
      ? cloneElement(section, {}, bodyRows(nodes(section.props.children)))
      : section;
  });
  return <table {...props} data-workbench-table-managed="">
    {display}
    {filtered && source.length > 0 && visibleRows === 0 &&
      <tbody><tr><td colSpan={offset}>没有符合筛选条件的记录。</td></tr></tbody>}
  </table>;
}
