import { tableMode } from "./workbench-table-values";
import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpRight, Columns3, RefreshCw, Search } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import type { SortState } from "./arc/sortable-data-table/sortable-data-table";
import { TableColumnFilter } from "./table-column-filter";
import { TableColumnSettings } from "./table-column-settings";
import type { CustomerBoardRow } from "./customer-board-data";
import { customerCell, customerFieldCatalog, customerFilterOptions, customerExtraOptions, customerSystemColumns,
  type CustomerBoardFilters, type CustomerColumns, type VisibleCustomerColumn } from "./customer-table-data";

const filterLabels = {
  name: "全部客户", type: "全部客户类型", priority: "全部客户标记", status: "全部状态", owner: "全部负责人",
};

type CustomerTableProps = {
  rows: CustomerBoardRow[];
  source: CustomerBoardRow[];
  columns: VisibleCustomerColumn[];
  config: CustomerColumns;
  filters: CustomerBoardFilters;
  sort: SortState;
  updating: boolean;
  customerHref: (id: string) => string;
  onFilters: (filters: CustomerBoardFilters) => void;
  onSort: (sort: SortState) => void;
  onColumns: (config: CustomerColumns) => void;
  onReset: () => void;
};

export function CustomerTable({ rows, source, columns, config, filters, sort, updating,
  customerHref, onFilters, onSort, onColumns, onReset }: CustomerTableProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const tableScroll = useRef<HTMLDivElement>(null);
  const showName = columns.some(column => column.key === "name");

  return <section className="customer-board-card customer-board-directory">
    <header className="customer-board-card-head">
      <h2>客户明细</h2><p role="status">{rows.length} / {source.length} 位</p>
    </header>
    <div className="customer-board-filters">
      <label className="customer-board-search"><Search size={15} aria-hidden="true" />
        <input type="search" aria-label="搜索客户名称、客户 ID 或联系人" placeholder="搜索客户名称 / 客户 ID / 联系人"
          value={filters.search} onChange={event => onFilters({ ...filters, search: event.target.value })} />
      </label>
      <Button size="sm" variant="secondary" className="customer-board-reset" aria-label="更新并恢复客户明细"
        title="更新并恢复客户明细" disabled={updating} onClick={() => {
          if (tableScroll.current) tableScroll.current.scrollLeft = 0;
          onReset();
        }}>
        <RefreshCw size={15} aria-hidden="true" />
      </Button>
    </div>
    <div ref={tableScroll} className="quote-report-scroll" role="region" aria-label="客户明细表" tabIndex={0}>
      <table data-workbench-table-managed="">
        <thead><tr>
          {columns.map(({ key, label }) => {
            if (Object.hasOwn(filterLabels, key)) {
              const field = key as keyof typeof filterLabels;
              return <th key={key} scope="col" className="customer-board-filter-column">
                <TableColumnFilter label={label} allLabel={filterLabels[field]} value={filters[field]}
                  options={customerFilterOptions(source, field)} onChange={value => onFilters({ ...filters, [field]: value })} />
              </th>;
            }
            if (key === "cents" || key === "orders" || key === "conversion" || tableMode(label) === "time") {
              const active = sort.key === key;
              const Icon = active ? sort.direction === "asc" ? ArrowUp : ArrowDown : ArrowUpDown;
              return <th key={key} scope="col" className="customer-board-filter-column"
                aria-sort={active ? sort.direction === "asc" ? "ascending" : "descending" : "none"}>
                <button type="button" className="customer-board-sort" aria-label={"排序" + label}
                  onClick={() => onSort({ key, direction: active && sort.direction === "desc" ? "asc" : "desc" })}>
                  {label}<Icon size={15} aria-hidden="true" />
                </button>
              </th>;
            }
            if (tableMode(label) === "filter") {
              const column = columns.find(item => item.key === key)!;
              return <th key={key} scope="col" className="customer-board-filter-column">
                <TableColumnFilter label={label} allLabel={"全部" + label} value={filters.columns?.[key] || ""}
                  options={customerExtraOptions(source, column, config)}
                  onChange={value => onFilters({ ...filters, columns: { ...filters.columns, [key]: value } })} />
              </th>;
            }
            return <th key={key} scope="col">{label}</th>;
          })}
          <th scope="col" className="customer-board-column-tools">
            <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
              <DialogTrigger asChild>
                <Button size="sm" variant="ghost" aria-label="客户明细列设置" title="列设置">
                  <Columns3 size={16} aria-hidden="true" />
                </Button>
              </DialogTrigger>
              <DialogContent className="arc-workbench-theme home-todo-column-dialog" title="客户明细列设置" closeLabel="关闭">
                <TableColumnSettings config={config} systemColumns={customerSystemColumns} catalog={customerFieldCatalog}
                  requireVisibleColumn onCancel={() => setSettingsOpen(false)} onApply={next => {
                    onColumns(next);
                    onFilters({ ...filters,
                      name: next.shown.includes("name") ? filters.name : "",
                      type: next.shown.includes("type") ? filters.type : "",
                      priority: next.shown.includes("priority") ? filters.priority : "",
                      status: next.shown.includes("status") ? filters.status : "",
                      owner: next.shown.includes("owner") ? filters.owner : "",
                    });
                    setSettingsOpen(false);
                  }} />
              </DialogContent>
            </Dialog>
          </th>
        </tr></thead>
        <tbody>{rows.length ? rows.map(row => <tr key={row.id} onClick={event => {
          if (event.target instanceof Element && !event.target.closest("a, button, input, select") && !window.getSelection()?.toString()) {
            event.currentTarget.querySelector("a")?.click();
          }
        }}>
          {columns.map(column => {
            if (column.key === "name") return <th key={column.key} scope="row">
              <a className="customer-board-name" href={customerHref(row.id)}>{row.name} <ArrowUpRight size={13} aria-hidden="true" /></a>
              {row.description && <small>{row.description}</small>}
            </th>;
            const value = customerCell(column, row, config);
            if (!column.source) return <td key={column.key}>
              <select className="customer-board-custom-value" aria-label={row.name + " · " + column.label} value={value}
                onChange={event => onColumns({ ...config, values: { ...config.values, [column.key + ":" + row.id]: event.target.value } })}>
                <option value="">—</option>
                {column.options.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            </td>;
            return <td key={column.key}>{value}
              {column.key === "conversion" && row.deals !== null && <small>{row.deals} / {row.sent} 张已发报价</small>}
            </td>;
          })}
          <td className="customer-board-column-tools">{!showName && <a className="customer-board-name"
            href={customerHref(row.id)} aria-label={"打开客户档案 " + row.name} title={row.name}><ArrowUpRight size={14} aria-hidden="true" /></a>}</td>
        </tr>) : <tr><td colSpan={columns.length + 1}>没有符合条件的客户。</td></tr>}</tbody>
      </table>
    </div>
  </section>;
}
