import type { Customer } from "./customers-api";
import { assignedStatus, defaultContact, normalizedName, searchTerms } from "./customers-api";
import { confirmedOrderDay, type WorkbenchOrder } from "./home-order-data";
import { amount, dateKey, quoteOrders, rate, type ReportQuote } from "./quote-report-data";
import { signedQuoteCounts } from "./signed-quote-rate";

export type CustomerBoardOrder = WorkbenchOrder & { customerId?: string; cancelled?: boolean };
export type CustomerBoardQuote = ReportQuote & { nextFollowupAt?: string | null };
type Transaction = { id: string; day: string; cents: number | null };
export type CustomerBoardRow = {
  id: string;
  name: string;
  description: string;
  type: string;
  status: string;
  owner: string;
  priority: boolean;
  search: string;
  orders: number | null;
  cents: number | null;
  sent: number;
  deals: number | null;
  nextAt: string;
  code: string;
  alias: string;
  region: string;
  industry: string;
  since: string;
  contact: string;
};
const sum = (rows: Transaction[]) => rows.every(row => row.cents !== null)
  ? rows.reduce((value, row) => value + row.cents!, 0) : null;
const inside = (day: string, start: string, end: string) => day >= start && day <= end;
const growth = (value: number | null, previous: number | null) =>
  value === null || !previous ? "—" : (value > previous ? "+" : "") + ((value / previous - 1) * 100).toFixed(1) + "%";

export function buildCustomerBoard(customers: Customer[], quotes: CustomerBoardQuote[], orders: CustomerBoardOrder[] | null,
  today: string, since: string, ownerName: (id: string) => string, contractsReady: boolean) {
  const year = Number(today.slice(0, 4));
  const firstYear = year + "-01-01";
  const firstMonth = today.slice(0, 7) + "-01";
  const priorYear = year - 1 + "-01-01";
  const month = Number(today.slice(5, 7));
  const day = Number(today.slice(8));
  const lastMonthEnd = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  const lastMonthStart = lastMonthEnd.slice(0, 7) + "-01";
  const comparablePrior = (year - 1) + today.slice(4, 8)
    + String(Math.min(day, new Date(Date.UTC(year - 1, month, 0)).getUTCDate())).padStart(2, "0");

  const ids = new Set(customers.map(customer => customer.id));
  const names = new Map<string, string | null>();
  for (const customer of customers) {
    const key = normalizedName(customer.name);
    names.set(key, names.has(key) ? null : customer.id);
  }
  // Legacy documents without an ID match only an unambiguous name in the visible directory.
  function customerId(id?: string | null, name?: string) {
    return id ? ids.has(id) ? id : undefined : name ? names.get(normalizedName(name)) ?? undefined : undefined;
  }

  const quotesByCustomer = new Map<string, CustomerBoardQuote[]>();
  const scopedQuotes = quotes.filter(quote => {
    const id = customerId(quote.customerId, quote.customer);
    if (!id) return false;
    const records = quotesByCustomer.get(id) ?? [];
    records.push(quote);
    quotesByCustomer.set(id, records);
    return true;
  });
  const linked = new Map(quoteOrders(scopedQuotes, orders)?.map(({ order, quote }) => [order.id, quote]));
  const transactions = new Map<string, Transaction[]>();
  const countable = orders?.filter(order => !order.cancelled) ?? [];
  for (const order of countable) {
    const linkedQuote = linked.get(order.id);
    const id = customerId(order.customerId || linkedQuote?.customerId, order.customer || linkedQuote?.customer);
    const date = confirmedOrderDay(order);
    if (!id || !date || date > today) continue;
    const bucket = transactions.get(id) ?? [];
    bucket.push({ id: order.id, day: date, cents: typeof order.amount === "number" && Number.isFinite(order.amount) ? Math.round(order.amount * 100) : null });
    transactions.set(id, bucket);
  }
  const allTransactions = [...transactions.values()].flat();
  const between = (start: string, end: string) => allTransactions.filter(order => inside(order.day, start, end));
  const sentBetween = (input: CustomerBoardQuote[], start: string, end: string) =>
    input.filter(quote => inside(dateKey(quote.sentAt), start, end));
  const annualOrders = between(firstYear, today);
  const monthlyOrders = between(firstMonth, today);
  const annualCents = orders ? sum(annualOrders) : null;
  const annualQuotes = signedQuoteCounts(scopedQuotes, firstYear, today);
  const monthlyQuotes = signedQuoteCounts(scopedQuotes, firstMonth, today);
  const monthlyChange = monthlyOrders.length - between(lastMonthStart, lastMonthEnd).length;
  const metrics = [
    { label: "本年订单额", value: amount(annualCents),
      detail: "同比 " + growth(annualCents, orders ? sum(between(priorYear, comparablePrior)) : null) },
    { label: "本年订单数", value: orders ? annualOrders.length + " 单" : "—" },
    { label: "本月订单数", value: orders ? monthlyOrders.length + " 单" : "—",
      detail: orders ? "较上月 " + (monthlyChange >= 0 ? "+" : "") + monthlyChange + " 单" : undefined },
    ...([["本年签章成交率", annualQuotes], ["本月签章成交率", monthlyQuotes]] as const).map(([label, counts]) => {
      return { label, value: contractsReady ? rate(counts.won, counts.sent) : "—",
        detail: contractsReady ? counts.won + " / " + counts.sent + " 张有效已发报价" : undefined };
    }),
  ];

  const rows = customers.map(customer => {
    const customerQuotes = quotesByCustomer.get(customer.id) ?? [];
    const customerOrders = (transactions.get(customer.id) ?? []).filter(order => order.day >= firstYear);
    const yearQuotes = signedQuoteCounts(customerQuotes, firstYear, today);
    const followups = customerQuotes.filter(quote => quote.stage === "已报价").map(quote => dateKey(quote.nextFollowupAt));
    return { id: customer.id, name: customer.name,
      description: [customer.alias !== customer.name ? customer.alias : "", customer.region].filter(Boolean).join(" · "),
      type: customer.category ?? "", status: assignedStatus(customer), priority: customer.priority,
      owner: customer.ownerName || ownerName(customer.ownerId),
      search: normalizedName(searchTerms(customer).join(" ")),
      code: customer.code, alias: customer.alias, region: customer.region, industry: customer.profile?.industry || "",
      since: customer.profile?.since || "", contact: defaultContact(customer)?.name || "",
      orders: orders ? customerOrders.length : null, cents: orders ? sum(customerOrders) : null,
      sent: yearQuotes.sent, deals: contractsReady ? yearQuotes.won : null, nextAt: followups.filter(Boolean).sort()[0] ?? "" };
  }).sort((left, right) => (right.cents ?? -1) - (left.cents ?? -1) || left.name.localeCompare(right.name, "zh-CN"));

  const arrivals: { row: CustomerBoardRow; day: string; cents: number | null; kind: "新增" | "回流" }[] = [];
  for (const row of rows) {
    const history = (transactions.get(row.id) ?? []).sort((a, b) => a.day.localeCompare(b.day));
    const index = history.findIndex(order => order.day >= since);
    if (index < 0) continue;
    const first = history[index];
    const duration = index ? (Date.parse(first.day) - Date.parse(history[index - 1].day)) / 86_400_000 : 0;
    if (index === 0 || duration >= 90) arrivals.push({ row, day: first.day, cents: first.cents, kind: index ? "回流" : "新增" });
  }
  arrivals.sort((a, b) => b.day.localeCompare(a.day));
  const directoryCount = customers.filter(customer => !customer.paused).length;
  const periodCounts = signedQuoteCounts(scopedQuotes, since, today);
  const lost = sentBetween(scopedQuotes, since, today).filter(quote => quote.stage === "输单");
  const reasons = new Map<string, CustomerBoardQuote[]>();
  for (const quote of lost) {
    const reason = quote.lossReason?.trim() || "原因未登记";
    const records = reasons.get(reason) ?? [];
    records.push(quote);
    reasons.set(reason, records);
  }

  function trend(grain: "month" | "quarter") {
    const span = grain === "month" ? 1 : 3;
    return Array.from({ length: 12 / span }, (_, index) => {
      const startMonth = String(index * span + 1).padStart(2, "0");
      const endMonth = String((index + 1) * span).padStart(2, "0");
      const values = (y: number, limit: string) => sum(allTransactions.filter(item =>
        item.day >= y + "-" + startMonth + "-01" && item.day.slice(0, 7) <= y + "-" + endMonth && item.day <= limit));
      return { label: grain === "month" ? index + 1 + " 月" : "第 " + (index + 1) + " 季",
        current: orders && today >= year + "-" + startMonth + "-01" ? values(year, today) : null,
        prior: orders ? values(year - 1, (year - 1) + "-12-31") : null };
    });
  }
  const retention = new Map(customers.map(customer => [customer.id, customer.retention]));
  const retentionReminders = rows.filter(row => retention.get(row.id)?.state === "review");
  const confirmedLosses = rows.filter(row => retention.get(row.id)?.losses.some(day => inside(day, since, today))).length;
  const orderRanking = orders ? rows.flatMap(({ id, name }) => {
    const records = (transactions.get(id) ?? []).filter(item => inside(item.day, since, today));
    return records.length ? [{ id, name, count: records.length, cents: sum(records) }] : [];
  }) : [];
  function compare(start: string, previousStart: string, previousEnd: string) {
    if (!orders) return [];
    return rows.flatMap(({ id, name }) => {
      const history = transactions.get(id) ?? [];
      const current = history.filter(item => inside(item.day, start, today));
      const prior = history.filter(item => inside(item.day, previousStart, previousEnd));
      return current.length || prior.length ? [{ id, name, current: { count: current.length, cents: sum(current) },
        prior: { count: prior.length, cents: sum(prior) } }] : [];
    }).sort((a, b) => (b.current.cents ?? -1) - (a.current.cents ?? -1)
      || b.current.count - a.current.count || a.name.localeCompare(b.name, "zh-CN"));
  }
  const priorMonthComparable = lastMonthStart.slice(0, 8) + String(Math.min(day, Number(lastMonthEnd.slice(8)))).padStart(2, "0");
  const orderComparisons = {
    year: { label: `${firstYear} 至 ${today} 对比 ${priorYear} 至 ${comparablePrior}`,
      currentLabel: "本年", priorLabel: "上年同期", rows: compare(firstYear, priorYear, comparablePrior) },
    month: { label: `${firstMonth} 至 ${today} 对比 ${lastMonthStart} 至 ${priorMonthComparable}`,
      currentLabel: "本月", priorLabel: "上月同期", rows: compare(firstMonth, lastMonthStart, priorMonthComparable) },
  };
  return {
    orderRanking, orderComparisons, orderComparisonReady: orders !== null, retentionReminders, confirmedLosses, metrics, rows, arrivals, directoryCount, trend, year,
    counts: { new: orders ? arrivals.filter(item => item.kind === "新增").length : null,
      returned: orders ? arrivals.filter(item => item.kind === "回流").length : null },
    funnel: { periodSent: periodCounts.sent,
      periodSigned: contractsReady ? periodCounts.won : null,
      periodOrders: orders ? new Set(between(since, today).map(order => order.id)).size : null },
    lost, reasons: [...reasons].sort((a, b) => b[1].length - a[1].length),
  };
}
export type CustomerBoard = ReturnType<typeof buildCustomerBoard>;
