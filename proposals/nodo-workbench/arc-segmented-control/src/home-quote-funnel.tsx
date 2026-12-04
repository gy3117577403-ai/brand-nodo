import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type UIEvent } from "react";
import {
  funnelExamples, funnelPercent, funnelRate, funnelRateLabels, funnelStages,
  type FunnelExample, type FunnelQuote, type FunnelRate, type FunnelStage
} from "./quote-funnel-data";
import "./home-quote-funnel.css";

type DetailView = FunnelRate | FunnelStage;
type RecordFilter = "all" | "converted" | "unconverted" | "won" | "lost" | "pending" | "signed-pending";

const filterLabels: Record<RecordFilter, string> = {
  all: "全部", converted: "已转订单", unconverted: "未转订单", won: "中标", lost: "失标",
  pending: "待反馈", "signed-pending": "已签合同待转订单"
};
const detailFilters: Record<FunnelRate, RecordFilter[]> = {
  conversion: ["all", "converted", "unconverted"],
  win: ["all", "won", "lost", "pending", "signed-pending"]
};
const detailPageSize = 10;
const chartLevels = [15, 78, 141, 204, 273];
const chartWidths = [1, .77, .52, .27, 0];
const chartCenter = 220;
const chartHalfWidth = 190;

function matchesFilter(quote: FunnelQuote, filter: RecordFilter) {
  switch (filter) {
    case "all": return true;
    case "converted": return Boolean(quote.order);
    case "unconverted": return !quote.order;
    case "signed-pending": return Boolean(quote.signed) && !quote.order;
    default: return quote.feedback === filter;
  }
}

function FunnelDetails({ example, view, onClose, formatAmount }: {
  example: FunnelExample; view: DetailView; onClose: () => void; formatAmount: (amount: number) => string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [filter, setFilter] = useState<RecordFilter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  useLayoutEffect(() => { dialogRef.current?.showModal(); }, []);

  const rate = view === "conversion" || view === "win" ? view : null;
  const stage = funnelStages.find(item => item.id === view);
  const source = stage ? example.byStage[stage.id] : example.byStage.sent;
  const summary = rate ? funnelRate(example, rate) : { numerator: source.length, denominator: example.byStage.sent.length, basis: "已发送" };
  const title = `${example.owner} · ${rate ? funnelRateLabels[rate] : stage?.label}`;
  const terms = search.trim().toLowerCase();
  const matches = source.filter(quote => matchesFilter(quote, filter) &&
    [quote.id, quote.customer, quote.owner, quote.order].some(value => value.toLowerCase().includes(terms)))
    .sort((a, b) => b.sent.localeCompare(a.sent) || a.id.localeCompare(b.id));
  const pageCount = Math.max(1, Math.ceil(matches.length / detailPageSize));
  const rows = matches.slice((page - 1) * detailPageSize, page * detailPageSize);

  return <dialog ref={dialogRef} className="home-funnel-dialog" aria-labelledby="home-funnel-detail-title" onClose={onClose}>
    <header className="form-heading">
      <h2 id="home-funnel-detail-title">{title}</h2>
      <button type="button" className="button ghost icon-button" aria-label="关闭漏斗明细" onClick={() => dialogRef.current?.close()}>
        <X size={17} aria-hidden="true" />
      </button>
    </header>
    <div className="home-funnel-detail-body">
      <p className="home-funnel-formula tabular">{summary.numerator} / {summary.denominator} {summary.basis} · {funnelPercent(summary.numerator, summary.denominator)}</p>
      <div className="home-funnel-detail-controls">
        <label className="field"><span>搜索报价</span><input type="search" value={search}
          onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="报价编号、客户或订单号" /></label>
        {rate && <label className="field"><span>报价状态</span><select value={filter}
          onChange={event => { setFilter(event.target.value as RecordFilter); setPage(1); }}>
          {detailFilters[rate].map(value => <option key={value} value={value}>{filterLabels[value]}</option>)}
        </select></label>}
      </div>
      {rows.length > 0 ? <div className="home-funnel-detail-table">
        <table><thead><tr><th scope="col">报价编号 / 客户</th><th scope="col">正式发送</th><th scope="col">当前结果</th><th scope="col">负责人</th></tr></thead>
          <tbody>{rows.map(quote => <tr key={quote.id}>
            <td><details><summary>{quote.id}<span>{quote.customer}</span></summary>
              <span>{formatAmount(quote.amount)}</span>
              {quote.signed && <span>签订日期 {quote.signed}</span>}
              {quote.order && <span>示例订单 {quote.order}</span>}
            </details></td>
            <td><time dateTime={quote.sent}>{quote.sent.slice(5)}</time></td>
            <td>{quote.order ? "已转订单" : quote.signed ? "已签合同待转订单" : quote.feedback === "won" ? "中标待签" : filterLabels[quote.feedback]}</td>
            <td>{quote.owner}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="home-funnel-detail-period" role="status">没有符合条件的示例报价。</p>}
      {pageCount > 1 && <nav className="home-funnel-detail-pages" aria-label="报价明细分页">
        <button className="button ghost" type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button>
        <span className="tabular" aria-live="polite">{page} / {pageCount}</span>
        <button className="button ghost" type="button" disabled={page === pageCount} onClick={() => setPage(page + 1)}>下一页</button>
      </nav>}
    </div>
  </dialog>;
}

function FunnelChart({ example, active, selected, onStage }: {
  example: FunnelExample; active: boolean; selected?: FunnelStage; onStage: (stage: FunnelStage) => void;
}) {
  const sent = example.byStage.sent.length;
  if (!sent) return <p className="home-funnel-chart-empty">本期暂无正式发送报价</p>;

  return <svg className="home-funnel-chart" viewBox="20 10 400 270" role="group"
    aria-label={`${example.owner}报价转化流程，图形示意层级，比例以标注为准`}>
    {funnelStages.map(({ id, label }, index) => {
      const top = chartLevels[index] + 3;
      const bottom = chartLevels[index + 1] - 3;
      const topWidth = chartHalfWidth * chartWidths[index];
      const bottomWidth = chartHalfWidth * chartWidths[index + 1];
      const left = chartCenter - topWidth;
      const right = chartCenter + topWidth;
      const lowerLeft = chartCenter - bottomWidth;
      const lowerRight = chartCenter + bottomWidth;
      const path = `M ${left} ${top} H ${right} C ${right - 5} ${top + 18} ${lowerRight + 4} ${bottom - 18} ${lowerRight} ${bottom} H ${lowerLeft} C ${lowerLeft - 4} ${bottom - 18} ${left + 5} ${top + 18} ${left} ${top} Z`;
      const count = example.byStage[id].length;
      const share = funnelPercent(count, sent);
      return <g key={id} role="button" tabIndex={active ? 0 : -1} data-stage={id} aria-pressed={selected === id}
        data-muted={Boolean(selected && selected !== id) || undefined}
        aria-label={`${label} ${count} 份，占本批正式发送 ${share}`}
        onClick={() => onStage(id)} onKeyDown={event => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onStage(id);
        }}>
        <path className="home-funnel-band-edge" d={path} />
        <path className="home-funnel-band" d={path} />
        <rect x={chartCenter - 47} y={top + 10} width="94" height="28" rx="14" />
        <text x={chartCenter} y={top + 31} textAnchor="middle">{share}</text>
      </g>;
    })}
  </svg>;
}

export function HomeQuoteFunnel({ formatAmount }: { formatAmount: (amount: number) => string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; x: number; left: number; moved: boolean } | null>(null);
  const scrollTarget = useRef<number | null>(null);
  const [current, setCurrent] = useState(0);
  const [selection, setSelection] = useState<{ slide: number; stage: FunnelStage }>();
  const [detail, setDetail] = useState<{ slide: number; view: DetailView }>();
  const stage = selection?.slide === current ? funnelStages.find(item => item.id === selection.stage) : undefined;
  const currentExample = funnelExamples[current];

  function navigate(index: number) {
    const next = Math.max(0, Math.min(funnelExamples.length - 1, index));
    const track = trackRef.current;
    const card = track?.children[next] as HTMLElement | undefined;
    const first = track?.firstElementChild as HTMLElement | null;
    if (!track || !card || !first) return;
    if (next !== current) setSelection(undefined);
    const left = card.offsetLeft - first.offsetLeft;
    if (Math.abs(left - track.scrollLeft) <= 1) {
      scrollTarget.current = null;
      setCurrent(next);
    } else {
      scrollTarget.current = next;
    }
    track.scrollTo({ left });
  }

  function step(direction: number) {
    navigate((scrollTarget.current ?? current) + direction);
  }

  function nearest(track: HTMLDivElement) {
    const first = track.firstElementChild as HTMLElement | null;
    if (!first) return 0;
    const offset = track.scrollLeft + first.offsetLeft;
    return Array.from(track.children).reduce((closest, child, index) => {
      const distance = Math.abs((child as HTMLElement).offsetLeft - offset);
      return distance < Math.abs((track.children[closest] as HTMLElement).offsetLeft - offset) ? index : closest;
    }, 0);
  }

  function syncCurrent(track: HTMLDivElement) {
    const next = nearest(track);
    if (next !== current) {
      const target = scrollTarget.current;
      setSelection(previous => previous?.slide === next || previous?.slide === target ? previous : undefined);
      setCurrent(next);
    }
  }

  function handleScrollEnd(event: UIEvent<HTMLDivElement>) {
    if (drag.current?.moved) return;
    scrollTarget.current = null;
    syncCurrent(event.currentTarget);
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case "ArrowLeft": step(-1); break;
      case "ArrowRight": step(1); break;
      case "Home": navigate(0); break;
      case "End": navigate(funnelExamples.length - 1); break;
      default: return;
    }
    event.preventDefault();
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    scrollTarget.current = null;
    if (event.pointerType !== "mouse" || event.button !== 0 || !event.isPrimary ||
        (event.target as Element).closest("button, a, [role=button]")) return;
    drag.current = { pointerId: event.pointerId, x: event.clientX, left: event.currentTarget.scrollLeft, moved: false };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (event.buttons !== 1) { finishDrag(event); return; }
    const distance = event.clientX - active.x;
    const track = event.currentTarget;
    if (!active.moved) {
      if (Math.abs(distance) < 8) return;
      active.moved = true;
      track.setPointerCapture(event.pointerId);
      track.dataset.dragging = "";
    }
    track.scrollLeft = active.left - distance;
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    drag.current = null;
    if (!active.moved) return;
    const track = event.currentTarget;
    const next = nearest(track);
    navigate(next);
    delete track.dataset.dragging;
  }

  function selectStage(slide: number, next: FunnelStage) {
    navigate(slide);
    setSelection(selection?.slide === slide && selection.stage === next ? undefined : { slide, stage: next });
  }

  return <section className="home-quote-card home-quote-funnel" aria-labelledby="home-quote-funnel-title">
    <header className="home-quote-heading home-funnel-heading">
      <h2 id="home-quote-funnel-title">报价转化漏斗</h2>
    </header>
    <div className="home-funnel-carousel" role="group" aria-roledescription="轮播" aria-label="团队与销售人员转化漏斗">
      <div className="home-funnel-bar">
        <strong className="home-funnel-owner" aria-live="polite">{currentExample.owner}</strong>
        <div className="home-funnel-controls">
          <span className="tabular" aria-label={`第 ${current + 1} 张，共 ${funnelExamples.length} 张`}>{current + 1} / {funnelExamples.length}</span>
          <button type="button" aria-controls="home-funnel-track" aria-label="查看上一个转化漏斗" aria-disabled={current === 0}
            onClick={() => step(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
          <button type="button" aria-controls="home-funnel-track" aria-label="查看下一个转化漏斗" aria-disabled={current === funnelExamples.length - 1}
            onClick={() => step(1)}><ChevronRight size={16} aria-hidden="true" /></button>
        </div>
      </div>
      <div id="home-funnel-track" className="home-funnel-track" role="group" aria-label="使用方向键或横向滚动切换漏斗" tabIndex={0} ref={trackRef}
        onScroll={event => syncCurrent(event.currentTarget)} onScrollEnd={handleScrollEnd}
        onWheel={event => { if (event.deltaX || event.shiftKey) scrollTarget.current = null; }}
        onKeyDown={handleKeys} onPointerDown={startDrag} onPointerMove={moveDrag}
        onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}
        onPointerLeave={event => { if (!drag.current?.moved) finishDrag(event); }}>
        {funnelExamples.map((example, index) => {
          const active = index === current;
          const selected = active ? stage?.id : undefined;
          return <article key={example.owner} className="home-funnel-card" data-current={active || undefined}
            role="group" aria-roledescription="幻灯片" aria-label={`${example.owner}转化漏斗，第 ${index + 1} 张，共 ${funnelExamples.length} 张`}>
            <FunnelChart example={example} active={active} selected={selected} onStage={next => selectStage(index, next)} />
            <div className="home-funnel-stages" role="group" aria-label="转化阶段">
              {funnelStages.map(({ id, label }) => <button key={id} data-stage={id} type="button" tabIndex={active ? 0 : -1}
                aria-pressed={selected === id} onClick={() => selectStage(index, id)}>
                <span className="home-funnel-dot" aria-hidden="true" />{label}<strong className="tabular">{example.byStage[id].length}</strong>
              </button>)}
            </div>
            <div className="home-funnel-rates">
              {(["conversion", "win"] as const).map(rate => {
                const { numerator, denominator, basis } = funnelRate(example, rate);
                return <button key={rate} type="button" data-rate={rate} tabIndex={active ? 0 : -1}
                  onClick={() => { navigate(index); setDetail({ slide: index, view: rate }); }}>
                  <span>{funnelRateLabels[rate]}</span><strong className="tabular">{funnelPercent(numerator, denominator)}</strong>
                  <small className="tabular">{numerator} / {denominator} {basis}</small>
                </button>;
              })}
            </div>
          </article>;
        })}
      </div>
    </div>
    {stage && <div className="home-funnel-stage-summary">
      <div><strong>{currentExample.owner} · {stage.label}</strong>
        <p role="status">{currentExample.byStage[stage.id].length} / {currentExample.byStage.sent.length} 份 · {funnelPercent(currentExample.byStage[stage.id].length, currentExample.byStage.sent.length)}</p></div>
      <button type="button" className="button ghost" onClick={() => setDetail({ slide: current, view: stage.id })}>查看明细</button>
      <button type="button" className="button ghost icon-button" aria-label="收起阶段摘要" onClick={() => setSelection(undefined)}><X size={15} aria-hidden="true" /></button>
    </div>}
    {detail && <FunnelDetails example={funnelExamples[detail.slide]} view={detail.view} formatAmount={formatAmount} onClose={() => setDetail(undefined)} />}
  </section>;
}
