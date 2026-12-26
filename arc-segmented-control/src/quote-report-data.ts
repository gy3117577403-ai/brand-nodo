import { beijingQuoteDayKey, quoteDayMs } from "./recent-quote-data";
import { confirmedOrderDay, type WorkbenchOrder } from "./home-order-data";
import { catalogProductSeries } from "./price-experience-series";
import { quoteRecordStatus, type QuoteRecordFields } from "./quote-record-fields";

export type ReportQuote = QuoteRecordFields & {
  key: string; code: string; customer: string; subject: string; owner: string; ownerId: string; projectType: string;
  customerId?: string | null; customerIndustry?: string; productSeries?: string; productModel?: string;
  createdAt: string; sentAt?: string; sentAmountCents?: number; stage: string; amountCents: number | null; href?: string;
  dispositionAt?: string | null;
  signedAt?: string | null;
  outcome?: "won" | "lost"; outcomeNote?: string | null; firstFeedbackAt?: string | null; approvedVersions?: number;
};

export function reportQuoteStatus(row: ReportQuote, now: number) {
  return quoteRecordStatus(row.stage, Boolean(row.sentAt), row.validUntil, now);
}
export type ReportTable = {
  title: string; columns: string[]; rows: { key: string; cells: (string | number)[]; href?: string }[]; note?: string;
};
export type ReportChart = {
  title: string; rows: { key: string; label: string; value: number | null }[];
  format: (value: number) => string;
  scale?: number; monthly?: boolean;
};
export type ReportSection = {
  lead: ReportTable; tables?: ReportTable[]; charts?: ReportChart[]; metrics?: [string, number | string][];
};
export type ReportPeriod = "month" | "week" | "year" | "all";

const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
export const amount = (cents: number | null) => cents === null ? "—" : currency.format(cents / 100);
export const rate = (part: number, total: number) => total ? (part / total * 100).toFixed(1) + "%" : "—";
export const dateKey = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? beijingQuoteDayKey(Date.parse(value)) : "";
export const quoteDay = (quote: ReportQuote) => dateKey(quote.sentAt ?? quote.createdAt);
export const quoteCents = (rows: ReportQuote[]) => {
  const priced = rows.flatMap(row => row.amountCents === null ? [] : [row.amountCents]);
  return priced.length || !rows.length ? priced.reduce((total, cents) => total + cents, 0) : null;
};
const orderCents = (orders: WorkbenchOrder[] | null) => orders &&
  orders.every(order => typeof order.amount === "number" && Number.isFinite(order.amount))
  ? orders.reduce((total, order) => total + Math.round(order.amount! * 100), 0) : null;
const average = (total: number | null, count: number) => total === null || !count ? null : Math.round(total / count);
const show = (value: number | null) => value ?? "—";

function group<T>(rows: readonly T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const name = key(row);
    const bucket = groups.get(name);
    if (bucket) bucket.push(row);
    else groups.set(name, [row]);
  }
  return groups;
}

export function monthKeys(today: string, length: number) {
  const [year, month] = today.split("-").map(Number);
  return Array.from({ length }, (_, index) => new Date(Date.UTC(year, month - length + index, 1)).toISOString().slice(0, 7));
}

function customerKey(row: ReportQuote) {
  return row.customerId || "name:" + row.customer;
}

export function quoteOrders(quotes: ReportQuote[], orders: WorkbenchOrder[] | null) {
  if (!orders) return null;
  const byId = new Map(quotes.map(row => [row.key, row]));
  const byCode = group(quotes, row => JSON.stringify([row.ownerId, row.code]));
  return orders.flatMap(order => {
    const source = order.sourceQuote;
    const matches = byCode.get(JSON.stringify([order.owner, source.code]));
    const quote = source.quoteId ? byId.get(source.quoteId) : matches?.length === 1 ? matches[0] : undefined;
    return quote?.ownerId && quote.ownerId === order.owner ? [{ order, quote }] : [];
  });
}

export function summarizeQuotes(rows: ReportQuote[], converted: ReadonlySet<string> | null) {
  const sent = rows.filter(row => row.sentAt).length;
  const won = rows.filter(row => row.outcome === "won").length;
  const lost = rows.filter(row => row.outcome === "lost").length;
  const orderCount = converted ? rows.filter(row => row.sentAt && converted.has(row.key)).length : null;
  return { sent, won, lost, orderCount, winRate: rate(won, won + lost),
    conversion: orderCount === null ? "—" : rate(orderCount, sent) };
}

export function averageDays(rows: ReportQuote[], start: "createdAt" | "sentAt", end: "sentAt" | "firstFeedbackAt") {
  const intervals = rows.flatMap(row => {
    const from = Date.parse(row[start] ?? "");
    const to = Date.parse(row[end] ?? "");
    return Number.isFinite(from) && Number.isFinite(to) && to >= from ? [(to - from) / quoteDayMs] : [];
  });
  return intervals.length ? (intervals.reduce((total, days) => total + days, 0) / intervals.length).toFixed(1) + " 天" : "—";
}

function monthChange(current: number | null, previous: number | null) {
  if (current === null || previous === null || previous === 0) return "—";
  const percent = ((current - previous) / previous * 100).toFixed(1);
  return (current > previous ? "+" : "") + percent + "%";
}

export function reportSections(eligible: ReportQuote[], scoped: ReportQuote[], orders: WorkbenchOrder[] | null,
  since: string, today: string, team: boolean) {
  const linked = quoteOrders(eligible, orders);
  const hasOrders = linked !== null;
  const inRange = linked?.filter(({ order }) => {
    const day = confirmedOrderDay(order);
    return day >= since && day <= today;
  }) ?? [];
  const confirmed = hasOrders ? inRange.map(({ order }) => order) : null;
  const converted = linked && new Set(linked.map(({ quote }) => quote.key));
  const stats = summarizeQuotes(scoped, converted);
  const monthly = monthKeys(today, 7).map(month => {
    const orders = linked?.filter(({ order }) => {
      const date = confirmedOrderDay(order);
      return date.startsWith(month) && date <= today;
    }).map(({ order }) => order) ?? null;
    return { month, count: orders?.length ?? null, value: orderCents(orders) };
  });
  const current = monthly.at(-1)!;
  const previous = monthly.at(-2)!;
  const operating: ReportSection = {
    metrics: [["已发出报价", stats.sent], ["已确认订单", show(confirmed?.length ?? null)], ["订单金额", amount(orderCents(confirmed))],
      ["报价转订单率", stats.conversion], ["中标率", stats.winRate]],
    lead: {
      title: "近 6 个月经营明细", columns: ["月份", "订单数", "订单金额", "平均订单金额", "订单金额环比"],
      rows: monthly.slice(1).map(({ month, count, value }, index) => ({ key: month,
        cells: [month, show(count), amount(value), amount(average(value, count ?? 0)), monthChange(value, monthly[index].value)] })),
      note: hasOrders ? "按实际订单确认日期统计。月份比较采用自然月，本月累计至今天。" : "实际销售订单尚未接入，订单金额及相关指标显示「—」。",
    },
    charts: [{ title: "近 6 个月订单金额", rows: monthly.slice(1).map(({ month, value }) => ({ key: month, label: month, value })),
      format: amount, monthly: true }],
    tables: [{
      title: "本月环比", columns: ["指标", "本月", "上月", "环比"],
      rows: [
        { key: "orders", cells: ["订单数", show(current.count), show(previous.count), monthChange(current.count, previous.count)] },
        { key: "amount", cells: ["订单金额", amount(current.value), amount(previous.value), monthChange(current.value, previous.value)] },
        { key: "average", cells: ["平均订单金额", amount(average(current.value, current.count ?? 0)), amount(average(previous.value, previous.count ?? 0)),
          monthChange(average(current.value, current.count ?? 0), average(previous.value, previous.count ?? 0))] },
      ],
    }, {
      title: "报价转化", columns: ["已发出报价", "已转订单报价", "中标", "失标", "报价转订单率", "中标率"],
      rows: [{ key: "funnel", cells: [stats.sent, show(stats.orderCount), stats.won, stats.lost, stats.conversion, stats.winRate] }],
      note: "报价转订单率按已发出报价计算，中标率按已登记中标或失标的报价计算。",
    }],
  };

  const groupBy = (dimension: (row: ReportQuote) => string) => {
    const entries = group(scoped, dimension);
    const placed = group(inRange, ({ quote }) => dimension(quote));
    return [...new Set([...entries.keys(), ...placed.keys()])].map(key => {
      const quotes = entries.get(key) ?? [];
      const transactions = hasOrders ? (placed.get(key) ?? []).map(({ order }) => order) : null;
      const value = orderCents(transactions);
      return { key, quotes, transactions, value, stats: summarizeQuotes(quotes, converted) };
    }).sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || b.quotes.length - a.quotes.length);
  };

  const ownerNames = new Map(eligible.map(row => [row.ownerId, row.owner]));
  const personnel = groupBy(row => row.ownerId);
  const people: ReportSection = {
    lead: {
      title: team ? "团队业绩明细" : "我的业绩明细",
      columns: ["报价负责人", "已发出报价", "已转订单报价", "报价转订单率", "中标", "失标", "中标率", "订单金额"],
      rows: personnel.map(({ key, stats, value }) => ({ key, cells: [ownerNames.get(key) ?? key, stats.sent, show(stats.orderCount),
        stats.conversion, stats.won, stats.lost, stats.winRate, amount(value)] })),
    },
    charts: [{
      title: team ? "人员中标率对比" : "个人中标率",
      rows: personnel.map(({ key, stats }) => ({ key, label: ownerNames.get(key) ?? key,
        value: stats.won + stats.lost ? stats.won / (stats.won + stats.lost) * 100 : null })),
      format: value => value.toFixed(1) + "%", scale: 100,
    }],
    tables: [{
      title: "人员执行效率与目标达成",
      columns: ["报价负责人", "平均建单到首次发送", "平均首轮反馈时长", "平均批准版修订次数", "订单金额目标", "达成率"],
      rows: personnel.map(({ key, quotes }) => {
        const approved = quotes.flatMap(row => row.approvedVersions ? [row.approvedVersions - 1] : []);
        return { key, cells: [ownerNames.get(key) ?? key, averageDays(quotes, "createdAt", "sentAt"),
          averageDays(quotes, "sentAt", "firstFeedbackAt"),
          approved.length ? (approved.reduce((sum, value) => sum + value, 0) / approved.length).toFixed(1) + " 次" : "—", "—", "—"] };
      }),
      note: "效率按已登记时间计算，修订按批准版本统计。当前工作区尚未配置人员成交目标。",
    }],
  };

  const productGroups = groupBy(row => catalogProductSeries(row.productSeries, row.productModel));
  const products = productGroups.filter(group => group.key);
  const unmatched = productGroups.find(group => !group.key);
  const unmatchedOrders = unmatched?.transactions?.length ?? 0;
  const turnover = orderCents(hasOrders ? products.flatMap(({ transactions }) => transactions ?? []) : null);
  const product: ReportSection = {
    lead: {
      title: "产品线分析",
      columns: ["产品系列", "已发出报价", "已转订单报价", "报价转订单率", "中标", "中标率", "订单金额", "平均订单金额", "金额占比"],
      rows: products.map(({ key, stats, transactions, value }) => ({ key, cells: [key, stats.sent, show(stats.orderCount),
        stats.conversion, stats.won, stats.winRate, amount(value), amount(average(value, transactions?.length ?? 0)),
        value !== null && turnover !== null ? rate(value, turnover) : "—"] })),
      note: unmatchedOrders
        ? "另有 " + unmatchedOrders + " 张订单未匹配面价库，订单金额 " + amount(unmatched?.value ?? null)
          + "。图表占比按已匹配的系列计算。"
        : undefined,
    },
    charts: [{
      title: "产品线订单金额占比", rows: products.map(({ key, value }) => ({ key, label: key,
        value: value !== null && turnover ? value / turnover * 100 : null })), format: value => value.toFixed(1) + "%", scale: 100,
    }],
  };

  const clients = groupBy(customerKey);
  const clientNames = new Map(eligible.map(row => [customerKey(row), row.customer]));
  const customerHistory = group(linked ?? [], ({ quote }) => customerKey(quote));
  const clientTypes = new Map(clients.map(({ key, quotes }) => {
    const start = since === "0000-01-01" ? quotes.map(quoteDay).filter(Boolean).sort()[0] || today : since;
    const lookback = String(Number(start.slice(0, 4)) - 1) + start.slice(4);
    const existing = customerHistory.get(key)?.some(({ order }) => {
      const day = confirmedOrderDay(order);
      return day >= lookback && day < start;
    });
    return [key, !linked ? "—" : existing ? "老客户" : "新客户"];
  }));
  const industryRows = [...group(scoped, row => row.customerIndustry?.trim() || "行业未登记")].map(([key, quotes]) =>
    ({ key, label: key, value: quotes.length })).sort((a, b) => b.value - a.value);
  const customer: ReportSection = {
    lead: {
      title: "客户维度分析", columns: ["客户", "类型", "已发出报价", "中标", "中标率", "订单金额", "最近报价"],
      rows: clients.map(({ key, stats, quotes, value }) => ({ key, cells: [clientNames.get(key) || "客户待补录",
        clientTypes.get(key) ?? "—", stats.sent, stats.won, stats.winRate, amount(value),
        quotes.map(quoteDay).sort().at(-1) || "—"] })),
      note: "同一客户档案合并统计。老客户指期初前 12 个月有成交的客户。选择全部时间时，以该客户首条报价日期为起点。",
    },
    charts: [{
      title: "客户行业分布", rows: industryRows, format: value => value + " 份",
    }, {
      title: "新老客户报价分布", rows: ["老客户", "新客户"].map(key => ({ key, label: key,
        value: hasOrders ? scoped.filter(row => clientTypes.get(customerKey(row)) === key && row.sentAt).length : null })),
      format: value => value + " 份",
    }],
  };
  return { operating, people, product, customer, converted };
}
