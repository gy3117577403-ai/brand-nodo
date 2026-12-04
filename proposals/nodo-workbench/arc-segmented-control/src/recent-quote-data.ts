export const quoteDayMs = 86_400_000;
const beijingOffset = 8 * 3_600_000;

export function quoteDayStart(timestamp: number) {
  return Math.floor((timestamp + beijingOffset) / quoteDayMs) * quoteDayMs - beijingOffset;
}

export function beijingQuoteDayKey(timestamp: number) {
  return chartDayKey(timestamp + beijingOffset);
}

export function parseQuoteSentRange(from: string | null, through: string | null) {
  if (!from || !through || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(through)) return null;
  const start = Date.parse(from + "T00:00:00+08:00");
  const last = Date.parse(through + "T00:00:00+08:00");
  if (!Number.isFinite(start) || !Number.isFinite(last) || last < start) return null;
  if (chartDayKey(start + beijingOffset) !== from || chartDayKey(last + beijingOffset) !== through) return null;
  return { from, through, start, end: last + quoteDayMs };
}

// Arc's brush axis uses UTC. Plot the Beijing calendar date at UTC midnight,
// then convert the selected calendar dates back to Beijing bounds for the list.
export function chartDayKey(date: number) {
  return new Date(date).toISOString().slice(0, 10);
}

export function formatQuoteDay(key: string) {
  return key.slice(5).replace("-", "/");
}

export function formatQuotePeriod(from: string, through: string) {
  if (from === through) return formatQuoteDay(from);
  if (from.slice(0, 4) !== through.slice(0, 4)) return from + " — " + through;
  return formatQuoteDay(from) + "–" + formatQuoteDay(through);
}

export interface SentQuoteRecord {
  id: string;
  version: string | null;
  customer: string;
  issuedAt: string;
  unitPrice: number;
  quantity: number;
  owner?: string | null;
}

export function quoteActivityByOwner(
  salespeople: readonly string[], quotes: readonly { owner?: string | null }[], orders: readonly { owner?: string | null }[]
) {
  const groups = new Map(salespeople.map(owner => [owner, { owner, quoteCount: 0, orderCount: 0 }]));
  for (const [records, count] of [[quotes, "quoteCount"], [orders, "orderCount"]] as const) {
    for (const record of records) {
      const owner = record.owner?.trim() || "归属待补录";
      let group = groups.get(owner);
      if (!group) {
        group = { owner, quoteCount: 0, orderCount: 0 };
        groups.set(owner, group);
      }
      group[count] += 1;
    }
  }
  return [...groups.values()];
}

function firstQuoteIssues<Quote extends SentQuoteRecord>(quotes: Quote[]) {
  const sentByVersion = new Map<string, { quote: Quote; time: number }>();
  for (const quote of quotes) {
    const time = Date.parse(quote.issuedAt);
    if (!Number.isFinite(time)) continue;
    const key = JSON.stringify([quote.id, quote.version]);
    const previous = sentByVersion.get(key);
    if (!previous || time < previous.time) sentByVersion.set(key, { quote, time });
  }
  return sentByVersion.values();
}

export function issuedQuotesThisMonth<Quote extends SentQuoteRecord>(quotes: Quote[], today: string) {
  return issuedQuotesInRange(quotes, today.slice(0, 7) + "-01", today);
}

export function issuedQuotesInRange<Quote extends SentQuoteRecord>(quotes: Quote[], from: string, through: string) {
  const range = parseQuoteSentRange(from, through);
  if (!range) return [];
  return Array.from(firstQuoteIssues(quotes)).filter(({ time }) => time >= range.start && time < range.end)
    .sort((a, b) => b.time - a.time).map(({ quote }) => quote);
}

export type QuoteActivityPeriod = "week" | "month" | "six-months";

export function quoteActivityWindows(today: string, period: QuoteActivityPeriod) {
  const end = Date.parse(`${today}T00:00:00Z`);
  const date = new Date(end);
  const byMonth = period === "six-months";
  const firstMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - (byMonth ? 5 : 0), 1);
  const start = period === "week" ? end - 6 * quoteDayMs : firstMonth;
  const windows: { from: string; through: string }[] = [];

  for (let at = start; at <= end;) {
    const current = new Date(at);
    const next = byMonth ? Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + 1, 1) : at + quoteDayMs;
    windows.push({ from: chartDayKey(at), through: chartDayKey(Math.min(next - quoteDayMs, end)) });
    at = next;
  }
  return windows;
}

interface CustomerCount {
  key: string;
  label: string;
  value: number;
  byDay: number[];
}

const totalDays = 7;

export function recentQuoteData(quotes: SentQuoteRecord[], today: number) {
  const start = today - (totalDays - 1) * quoteDayMs;
  const days = Array.from({ length: totalDays }, (_, index) => {
    const date = start + index * quoteDayMs + beijingOffset;
    const key = chartDayKey(date);
    return {
      date, key, axisLabel: formatQuoteDay(key),
      label: Number(key.slice(5, 7)) + "月" + Number(key.slice(8, 10)) + "日",
      value: 0
    };
  });
  const customers = new Map<string, CustomerCount>();
  let quantity = 0;
  let amountCents = 0;
  for (const { quote, time } of firstQuoteIssues(quotes)) {
    const index = Math.floor((time - start) / quoteDayMs);
    if (index < 0 || index >= totalDays) continue;
    days[index].value += 1;
    quantity += 1;
    amountCents += Math.round(quote.unitPrice * quote.quantity * 100);

    const label = quote.customer.trim() || "客户待补录";
    let customer = customers.get(label);
    if (!customer) {
      customer = { key: "customer:" + label, label, value: 0, byDay: Array<number>(totalDays).fill(0) };
      customers.set(label, customer);
    }
    customer.value += 1;
    customer.byDay[index] += 1;
  }

  const ranked = [...customers.values()].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "zh-CN"));
  const groups = ranked.slice(0, 4);
  const others = ranked.slice(4);
  if (others.length > 0) {
    groups.push({
      key: "other",
      label: "其他客户",
      value: others.reduce((total, group) => total + group.value, 0),
      byDay: days.map((_, index) => others.reduce((total, group) => total + group.byDay[index], 0))
    });
  }

  return { days, groups, quantity, amount: amountCents / 100 };
}
