import { useRef, type RefObject } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Search, SearchX, X } from "lucide-react";
import { Drawer, DrawerContent, useDrawerItem } from "../arc/drawer/drawer";
import SegmentedControl from "../arc/segmented-control/segmented-control";
import SortableDataTable, { type DataColumn, type SortState } from "../arc/sortable-data-table/sortable-data-table";
import { detailFilters, filters, matchingRows, pageRows, stats, viewTitles, type Entry, type Filter, type Totals, type View } from "./data";
import type { SentQuote } from "../home-quote-followup";
import "./drawer.css";

export interface Detail {
  view: View;
  filter: Filter;
  search: string;
  sort: SortState;
  page: number;
}
export function initialDetail(view: View): Detail {
  return { view, filter: "all", search: "", page: 1, sort: { key: "day", direction: "desc" } };
}

interface Props {
  detail: Detail | null;
  setDetail: (next: Detail | null) => void;
  totals: Totals;
  scope: string;
  period: { from: string; through: string };
  trigger: RefObject<HTMLButtonElement | null>;
  away: boolean;
  unavailable: boolean;
  orderData: boolean;
  contractData: boolean;
  quoteHref: (quote: SentQuote) => string;
  orderHref?: (id: string) => string;
  formatAmount: (amount: number) => string;
}

function resultLabel(row: Entry, contracts: boolean) {
  if (row.partial) return "部分转单";
  if (row.orders.length) return "已转订单";
  if (contracts && row.signed) return "已签合同";
  if (row.feedback === "won") return "已中标";
  return filters[row.feedback];
}

function Summary({ totals, view }: { totals: Totals; view: View }) {
  const { numerator, denominator, percent } = stats(totals, view);
  const win = view === "win";
  const partial = totals.partial.length;
  const stage = view === "conversion" ? "converted" : win ? "won" : view;
  return <div className="sf-summary">
    <strong>{view === "sent" ? numerator + " 份" : percent}</strong>
    <div>
      <p>{view === "sent" ? "首次正式发出的报价" :
        win && !denominator ? "暂无已登记的中标或失标结果" :
        viewTitles[stage] + " " + numerator + " 份 / " + (win ? "已登记中标或失标" : "已发出") + " " + denominator + " 份"}</p>
      <small>{win ? "待反馈的报价不计入中标率" :
        stage === "converted" && partial ? "其中 " + partial + " 份可核实为部分转单，报价转订单率按报价份数计算" :
        "按报价去重，同一报价的多个版本只计一份"}</small>
    </div>
  </div>;
}

export function FunnelDrawer(props: Props) {
  const { detail, setDetail, totals, trigger, away, scope, period, orderData, contractData, formatAmount, quoteHref, orderHref } = props;
  const saved = useDrawerItem(detail);
  const list = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const returning = useRef<{ href: string; top: number; left: number } | null>(null);
  if (!saved) return null;

  const { view, sort, page, search } = saved;
  const missing = props.unavailable ? "报价发出记录暂不可用" :
    (view === "conversion" || view === "converted") && !orderData ? "订单记录待接入" :
      view === "signed" && !contractData ? "合同记录待接入" : "";
  const base = view === "conversion" || view === "win" ? totals.sent : totals[view];
  const choices = detailFilters(view, base);
  const filter = choices.includes(saved.filter) ? saved.filter : "all";
  const matches = matchingRows(base, filter, search);
  const { current, pages, items } = pageRows(matches, sort, page);
  const crossesYear = period.from.slice(0, 4) !== period.through.slice(0, 4);

  function reset(overrides: Partial<Detail>) {
    if (!detail) return;
    if (list.current) list.current.scrollTop = 0;
    setDetail({ ...detail, filter, page: 1, ...overrides });
  }
  function clearSearch() {
    reset({ search: "" });
    searchInput.current?.focus();
  }
  const columns: DataColumn<Entry>[] = [
    { key: "code", label: "报价 / 客户", width: "28%", sortable: true, render: (_, row) =>
      <div className="sf-document">
        <a aria-label={"查看原报价 " + row.code} href={quoteHref(row.quote)}>
          {row.quote.id} {row.quote.version && <small>{row.quote.version}</small>}<ArrowUpRight size={13} aria-hidden="true" />
        </a>
        <span title={row.customer}>{row.customer}</span>
      </div> },
    { key: "day", label: "发出日期", width: "15%", sortable: true, render: (_, row) =>
      <time dateTime={row.day} title={row.day}>{crossesYear ? row.day : row.day.slice(5)}</time> },
    { key: "amount", label: "报价金额", width: "20%", numeric: true, sortable: true, render: (_, row) =>
      <span className="sf-money">{row.amount == null ? "—" : formatAmount(row.amount)}</span> },
    { key: "owner", label: "报价负责人", width: "13%", sortable: false },
    { key: "progress", label: "进度 / 订单", width: "24%", sortable: false, render: (_, row) =>
      <div className="sf-progress">
        <span data-tone={row.partial ? "partial" : row.orders.length ? "order" : row.feedback}>
          {resultLabel(row, contractData)}
        </span>
        {view === "win" && (row.orders.length > 0 || (contractData && row.signed)) &&
          <small>投标结果 · {filters[row.feedback]}</small>}
        {contractData && row.signed && <small>签约 {row.signed.slice(0, 10)}</small>}
        {row.orders.map(({ id, version }) => {
          const label = version ? id + " · " + version : id;
          return orderHref
            ? <a key={id} href={orderHref(id)} aria-label={"查看订单 " + label}>{label}<ArrowUpRight size={12} aria-hidden="true" /></a>
            : <small key={id}>{label}</small>;
        })}
      </div> },
  ];
  return <Drawer open={!!detail && !away} onOpenChange={open => {
    if (!open) { returning.current = null; setDetail(null); }
  }}>
    <DrawerContent className="arc-workbench-theme sf-drawer" title={viewTitles[view]}
      description={scope + " · " + period.from + " 至 " + period.through + " 首次发出"}
      onOpenAutoFocus={event => {
        const target = returning.current;
        if (!target) {
          if (searchInput.current) {
            event.preventDefault();
            searchInput.current.focus({ preventScroll: true });
          }
          return;
        }
        event.preventDefault();
        const scroller = list.current;
        const link = scroller && Array.from(scroller.querySelectorAll("a")).find(el => el.href === target.href);
        if (scroller) {
          scroller.scrollTop = target.top;
          scroller.scrollLeft = target.left;
        }
        (link || searchInput.current)?.focus({ preventScroll: true });
        returning.current = null;
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        const button = trigger.current;
        if (button?.getClientRects().length) {
          button.setAttribute("data-restoring-focus", "");
          try { button.focus({ preventScroll: true }); }
          finally { button.removeAttribute("data-restoring-focus"); }
        }
      }}>
      {missing ? <p role="status">{missing}</p> : <div className="sf-detail">
        <Summary totals={totals} view={view} />
        {choices.length > 1 && <SegmentedControl variant="workbench" label="报价状态" value={filter}
          options={choices.map(value => ({ value, label: filters[value],
            accessory: <span className="nodo-segment-count">{matchingRows(base, value, "").length}</span> }))}
          onValueChange={value => reset({ filter: value as Filter })} />}
        <div className="sf-detail-search">
          <label>
            <Search size={15} aria-hidden="true" />
            <input type="search" aria-label="搜索报价" placeholder="搜索报价编号、客户、负责人或订单编号" autoComplete="off"
              ref={searchInput} value={search} onChange={event => reset({ search: event.target.value })} />
            {search && <button type="button" aria-label="清空搜索" onClick={clearSearch}><X size={15} aria-hidden="true" /></button>}
          </label>
          <span role="status">{matches.length === base.length ? "共 " + base.length + " 份" : "找到 " + matches.length + " / " + base.length + " 份"}</span>
        </div>
        {items.length ? <div className="sf-list" ref={list} onClickCapture={event => {
          const anchor = event.target instanceof Element && event.target.closest("a");
          if (anchor && list.current && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
            returning.current = { href: anchor.href, top: list.current.scrollTop, left: list.current.scrollLeft };
          }
        }}>
          <SortableDataTable rows={items} columns={columns} rowKey="key" caption={viewTitles[view] + "明细"}
            defaultSort={sort} onSortChange={next => reset({ sort: next })} />
        </div> : <div className="sf-no-match" role="status">
          <SearchX size={24} aria-hidden="true" />
          {search ? "未找到匹配的报价" : filter !== "all" ? "当前状态下没有报价" : "该阶段暂无报价"}
          {search ? <button type="button" onClick={clearSearch}>清空搜索</button> :
            filter !== "all" && <button type="button" onClick={() => reset({ filter: "all" })}>查看全部</button>}
        </div>}
        {pages > 1 && <nav className="sf-pagination" aria-label="报价明细分页">
          <button type="button" disabled={current === 1} onClick={() => reset({ page: current - 1 })}>
            <ChevronLeft size={15} aria-hidden="true" />上一页
          </button>
          <span aria-live="polite" aria-label={"第 " + current + " 页，共 " + pages + " 页"}>{current} / {pages}</span>
          <button type="button" disabled={current === pages} onClick={() => reset({ page: current + 1 })}>
            下一页<ChevronRight size={15} aria-hidden="true" />
          </button>
        </nav>}
      </div>}
    </DrawerContent>
  </Drawer>;
}
