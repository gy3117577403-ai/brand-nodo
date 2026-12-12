import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Combobox } from "../arc/combobox/combobox";
import SegmentedControl from "../arc/segmented-control/segmented-control";
import { FunnelChart } from "./chart";
import { funnelEntries, funnelPeriod, summarize, type Person, type View } from "./data";
import { FunnelDrawer, initialDetail, type Detail } from "./drawer";
import type { WorkbenchContract, WorkbenchOrder } from "../home-order-data";
import type { SentQuote } from "../home-quote-followup";
import "./funnel.css";

interface Props {
  quotes: SentQuote[];
  orders: readonly WorkbenchOrder[] | null;
  contracts: readonly WorkbenchContract[] | null;
  salespeople: readonly Person[];
  person: Person;
  team: boolean;
  unavailable: boolean;
  now: number;
  host: HTMLElement;
  quoteHref: (quote: SentQuote) => string;
  orderHref?: (id: string) => string;
  formatAmount: (amount: number) => string;
}

export function SalesFunnel({ quotes, orders, contracts, salespeople, person, team, unavailable, now, host, ...links }: Props) {
  const [selected, setSelected] = useState("");
  const lastPerson = useRef("");
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [away, setAway] = useState(false);
  // Keep the quote / order join independent of typing, paging and hovering inside the drawer.
  const entries = useMemo(() => unavailable ? [] : funnelEntries(quotes, orders, contracts, now, person),
    [unavailable, quotes, orders, contracts, now, person]);
  const sellers = new Map(salespeople.map(seller => [seller.id, seller.name]));
  const issued = new Set(entries.map(entry => entry.ownerId));
  for (const row of entries) if (!sellers.has(row.ownerId)) sellers.set(row.ownerId, row.owner);
  const options = [...sellers].map(([value, label]) => ({ value, label }))
    .filter(item => item.value)
    .sort((a, b) => Number(issued.has(b.value)) - Number(issued.has(a.value)) ||
      a.label.localeCompare(b.label, "zh-CN", { numeric: true }));
  const owner = team && sellers.has(selected) ? selected : "";
  const totals = summarize(owner ? entries.filter(row => row.ownerId === owner) : entries);
  const scope = team ? sellers.get(owner) ?? "团队" : person.name;
  const period = funnelPeriod(now);
  const empty = unavailable ? "报价发出记录暂不可用" :
    !totals.sent.length ? "近 30 天暂无首次发出的报价" : "";
  const choose = (value: string) => {
    if (value) lastPerson.current = value;
    setSelected(value);
  };

  // The Arc drawer portals to body. Suspend it on navigation without throwing
  // away the search, sort or page. Only a return from this drawer can reopen it.
  useLayoutEffect(() => {
    const change = (event: Event) => {
      const mode = (event as CustomEvent<string>).detail;
      if (mode === "reset") setDetail(null);
      setAway(mode === "away");
    };
    host.addEventListener("nodo:funnel-view", change);
    return () => host.removeEventListener("nodo:funnel-view", change);
  }, [host]);

  function open(view: View, button: HTMLButtonElement) {
    trigger.current = button;
    setDetail(initialDetail(view));
  }

  return <section className="home-quote-card sales-funnel" aria-label="报价转化漏斗">
    <header className="sf-heading">
      <h2>报价转化漏斗</h2>
      <span title={period.from + " 至 " + period.through + "，同一报价只计一次"}>近 30 天首次发出</span>
    </header>
    <div className="sf-content">
      {team && !unavailable && options.length > 0 && <div className="sf-controls">
        <SegmentedControl className="arc-workbench-theme" variant="workbench" label="转化统计范围"
          options={[{ value: "team", label: "团队" }, { value: "personal", label: "个人" }]}
          value={owner ? "personal" : "team"} onValueChange={value => choose(value === "team" ? "" :
            sellers.has(lastPerson.current) ? lastPerson.current : issued.has(person.id) ? person.id : options[0].value)} />
        <div className="sf-seller arc-workbench-theme">
          <Combobox options={options} label="销售人员" placeholder="选择销售人员" value={owner}
            onValueChange={choose} emptyMessage="未找到销售人员" autoComplete="off" />
        </div>
      </div>}
      <span className="sr-only" aria-live="polite">{scope}，{empty || "已发出 " + totals.sent.length + " 份报价"}</span>
      {empty ? <div className="sf-empty">
        <span>{empty}</span>
        {owner && !unavailable && <button type="button" onClick={() => choose("")}>查看团队</button>}
      </div> :
        <FunnelChart totals={totals} orderData={orders !== null} contractData={contracts !== null} open={open} />}
    </div>
    <FunnelDrawer {...links} detail={detail} setDetail={setDetail} totals={totals} scope={scope} period={period}
      trigger={trigger} away={away} unavailable={unavailable} orderData={orders !== null} contractData={contracts !== null} />
  </section>;
}
