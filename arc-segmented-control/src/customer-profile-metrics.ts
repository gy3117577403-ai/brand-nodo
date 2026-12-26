import { confirmedOrderDay } from "./home-order-data";
import { beijingQuoteDayKey } from "./recent-quote-data";
import { signedQuoteCounts } from "./signed-quote-rate";
import type { WorkDocument, WorkOrder } from "./customer-profile";

const money = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
export const amountText = (amount?: number | null) =>
  typeof amount === "number" && Number.isFinite(amount) ? money.format(amount) : "—";
const inPeriod = (day: string, start: string, end: string) => day >= start && day <= end;
const signedNumber = (value: number) => (value > 0 ? "+" : "") + value;
const growth = (value: number | null, previous: number | null) => value === null || !previous
  ? "同比 —"
  : "同比 " + signedNumber(Number(((value / previous - 1) * 100).toFixed(1))) + "%";
const orderAmount = (orders: WorkOrder[] | null) => orders?.every(order => Number.isFinite(order.amount))
  ? orders.reduce((sum, order) => sum + Math.round(order.amount! * 100), 0) : null;

export function customerProfileMetrics(orders: WorkOrder[] | null, documents: WorkDocument[] | null,
  today = beijingQuoteDayKey(Date.now())) {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const firstMonth = today.slice(0, 7) + "-01";
  const lastMonthEnd = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  const lastYearEnd = (year - 1) + today.slice(4, 8) +
    String(Math.min(Number(today.slice(8)), new Date(Date.UTC(year - 1, month, 0)).getUTCDate())).padStart(2, "0");

  const confirmed = orders?.filter(order => !order.cancelled).map(order => ({ order, day: confirmedOrderDay(order) }));
  const ordersBetween = (start: string, end: string) =>
    confirmed?.filter(({ day }) => inPeriod(day, start, end)).map(({ order }) => order) ?? null;
  const conversionBetween = (start: string, end: string) => documents && signedQuoteCounts(documents, start, end);

  const firstYear = year + "-01-01";
  const firstLastYear = (year - 1) + "-01-01";
  const yearOrders = ordersBetween(firstYear, today);
  const lastYearOrders = ordersBetween(firstLastYear, lastYearEnd);
  const monthOrders = ordersBetween(firstMonth, today);
  const lastMonthOrders = ordersBetween(lastMonthEnd.slice(0, 7) + "-01", lastMonthEnd);
  const yearTotal = orderAmount(yearOrders);
  const yearRate = conversionBetween(firstYear, today);
  const lastYearRate = conversionBetween(firstLastYear, lastYearEnd);
  const monthRate = conversionBetween(firstMonth, today);
  const count = (list: WorkOrder[] | null) => list ? list.length + " 单" : "—";
  const percent = (data: typeof yearRate) => data?.sent ? (data.won / data.sent * 100).toFixed(1) + "%" : "—";
  const yearRateDelta = yearRate?.sent && lastYearRate?.sent
    ? "同比 " + signedNumber(Number(((yearRate.won / yearRate.sent - lastYearRate.won / lastYearRate.sent) * 100).toFixed(1))) + " 个百分点 · "
    : "";
  return [
    { label: "本年订单额", value: amountText(yearTotal === null ? null : yearTotal / 100), detail: growth(yearTotal, orderAmount(lastYearOrders)) },
    { label: "本年订单数", value: count(yearOrders), detail: growth(yearOrders?.length ?? null, lastYearOrders?.length ?? null) },
    { label: "本月订单数", value: count(monthOrders), detail: monthOrders && lastMonthOrders && yearOrders
      ? "环比 " + signedNumber(monthOrders.length - lastMonthOrders.length) + " 单 · 月均 " + (yearOrders.length / month).toFixed(1)
      : undefined },
    { label: "本年签章成交率", value: percent(yearRate), detail: yearRate
      ? yearRateDelta + yearRate.won + " / " + yearRate.sent + " 张已发报价" : undefined },
    { label: "本月签章成交率", value: percent(monthRate), detail: monthRate
      ? monthRate.won + " / " + monthRate.sent + " 张有效已发报价" : undefined },
  ];
}
