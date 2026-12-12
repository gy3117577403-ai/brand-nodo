import { ChevronRight, FileSignature } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useId, type ReactNode } from "react";
import Tooltip from "../arc/tooltip/tooltip";
import { bandPath, stats, viewTitles, type Totals, type View } from "./data";

const stages = ["sent", "won", "converted"] as const;
const rates = ["conversion", "win"] as const;

export function Figure({ value }: { value: string | number }) {
  const reduced = useReducedMotion();
  return <motion.span className="sf-figure" key={value}
    initial={reduced ? false : { opacity: .45, y: 3 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: .24, ease: "easeOut" }}>{value}</motion.span>;
}

function partialNote(view: View, totals: Totals) {
  return (view === "converted" || view === "conversion") && totals.partial.length
    ? "含 " + totals.partial.length + " 份部分转单" : "";
}

function formula(view: View, totals: Totals) {
  const { numerator, denominator, percent } = stats(totals, view);
  if (view === "sent") return "近 30 天首次正式发出的报价，同一报价的不同版本只计一份";
  if (view === "win" && !denominator) return "暂无中标或失标记录，待反馈的报价不计入分母";
  const base = view === "win" ? "已登记中标或失标" : "已发出";
  const label = view === "win" ? "已中标" : view === "conversion" ? "已转订单" : viewTitles[view];
  const equation = label + " " + numerator + " 份 ÷ " + base + " " + denominator + " 份 = " + percent;
  const note = partialNote(view, totals);
  return note ? equation + "，" + note : equation;
}

type OpenDetail = (view: View, trigger: HTMLButtonElement) => void;
function Target({ view, totals, unavailable, open, children }: {
  view: View; totals: Totals; unavailable?: string; open: OpenDetail; children: ReactNode;
}) {
  const data = stats(totals, view);
  const className = "sf-target sf-" + view;
  const value = view === "conversion" || view === "win" ? data.percent : data.numerator + " 份";
  const label = [viewTitles[view], ...(unavailable ? [unavailable] : [value, partialNote(view, totals), "查看明细"])]
    .filter(Boolean).join("，");
  return <Tooltip content={<span className="sf-tip">{unavailable || formula(view, totals)}</span>}>
    {unavailable
      ? <div className={className} data-unavailable="" tabIndex={0} aria-label={label}>{children}</div>
      : <button className={className} type="button" onClick={event => open(view, event.currentTarget)}
          onFocus={event => {
            // Returning from the drawer should not re-open a tooltip over the chart.
            if (event.currentTarget.hasAttribute("data-restoring-focus")) event.preventDefault();
          }}
          aria-haspopup="dialog" aria-label={label}>{children}<ChevronRight className="sf-next" size={15} aria-hidden="true" /></button>}
  </Tooltip>;
}

export function FunnelChart({ totals, orderData, contractData, open }: {
  totals: Totals; orderData: boolean; contractData: boolean; open: OpenDetail;
}) {
  const reduced = useReducedMotion();
  const id = useId();
  const unavailable = {
    sent: "", won: totals.reviewed ? "" : "暂无中标或失标记录",
    converted: orderData ? "" : "订单记录待接入",
  };
  const bands = stages.map(view => unavailable[view] ? null : stats(totals, view).ratio);
  return <>
    <div className="sf-stages" role="group" aria-label="各阶段占首次发出报价的比例">
      {stages.map((view, index) => {
        const { numerator, percent } = stats(totals, view);
        const ratio = bands[index];
        return <Target key={view} view={view} totals={totals} unavailable={unavailable[view]} open={open}>
          <span className="sf-band" aria-hidden="true">
            {ratio ? <svg width="100%" height="100%" viewBox="0 0 200 40" preserveAspectRatio="none">
              <defs>
                <linearGradient id={id + view} x2="1" y2="1">
                  <stop stopColor="color-mix(in srgb, currentColor 87%, white)" />
                  <stop offset="1" stopColor="currentColor" />
                </linearGradient>
              </defs>
              <motion.path fill={"url(#" + id + view + ")"} initial={false} animate={{ d: bandPath(bands[index - 1], ratio, bands[index + 1]) }}
                transition={{ duration: reduced ? 0 : .34, ease: [.22, .68, .3, 1] }} />
            </svg> : <span className="sf-empty-band" />}
          </span>
          <span className="sf-name">{viewTitles[view]}</span>
          {unavailable[view] ? <span className="sf-missing">{view === "won" ? "暂无结果" : "未接入"}</span> : <>
            <span className="sf-count"><Figure value={numerator} /><small>份</small></span>
            <span className="sf-pct"><Figure value={percent} /></span>
            {view === "converted" && totals.partial.length > 0 && <span className="sf-partial">{partialNote(view, totals)}</span>}
          </>}
        </Target>;
      })}
    </div>
    <Target view="signed" totals={totals} unavailable={contractData ? "" : "合同记录待接入，签约与转单可分开办理"} open={open}>
      <FileSignature size={15} aria-hidden="true" />
      <span>已签合同</span>
      <span>{contractData ? totals.signed.length + " 份" : "合同记录未接入"}</span>
    </Target>
    <div className="sf-rates">
      {rates.map(view => {
        const missing = view === "conversion" && !orderData;
        const { numerator, denominator, percent } = stats(totals, view);
        return <Target key={view} view={view} totals={totals} open={open} unavailable={missing ? "订单记录待接入" : undefined}>
          <span>{viewTitles[view]}</span>
          <span className="sf-result">
            <strong><Figure value={missing ? "—" : percent} /></strong>
            <small>{missing ? "未接入" : denominator ? numerator + " / " + denominator : "暂无结果"}</small>
          </span>
        </Target>;
      })}
    </div>
  </>;
}
