import type { WorkbenchOrder } from "./home-order-data";
import type { QuoteVersion } from "./quote-flow-api";

type Spec = { kind?: string; series?: string; width?: string; height?: string; depth?: string; model?: string };
type OrderLine = NonNullable<WorkbenchOrder["lines"]>[number] & Spec & {
  sourceQuoteLineId?: string;
};
type HistoryOrder = WorkbenchOrder & { customerId?: string; cancelled?: boolean; isDemo?: boolean };
type Target = Spec & { customerId?: string | null; customer: string; quoteId: string };
const clean = (v?: string) => String(v ?? "").normalize("NFKC").trim().toUpperCase();
const seriesKey = (v?: string) => clean(v).replace(/_(SINGLE|DOUBLE)$/, "");

export function specificationKey(spec: Spec) {
  const dims = [spec.width, spec.height, spec.depth];
  if (!dims.some(Boolean)) return orderSpec(spec.model);
  return dims.every(v => Number.isFinite(Number(v)) && Number(v) > 0) ? dims.map(Number).join(" × ") : "";
}

function orderSpec(value?: string) {
  const match = clean(value).match(/^(\d+(?:\.\d+)?)\s*[×X*]\s*(\d+(?:\.\d+)?)\s*[×X*]\s*(\d+(?:\.\d+)?)\s*(?:MM|毫米)?$/);
  return match ? match.slice(1).map(Number).join(" × ") : clean(value);
}

export async function matchOrder(target: Target, orders: HistoryOrder[],
  load: (id: string) => Promise<Pick<QuoteVersion, "selection">>, signal: AbortSignal) {
  const series = seriesKey(target.series), spec = specificationKey(target);
  if (!series || !spec) return;
  const candidates = orders.filter(o => !o.cancelled && !o.isDemo && o.sourceQuote?.quoteId !== target.quoteId &&
    Number.isFinite(Date.parse(o.confirmedOn ?? "")) &&
    (target.customerId && o.customerId ? target.customerId === o.customerId
      : Boolean(clean(target.customer)) && clean(target.customer) === clean(o.customer)))
    .sort((a, b) => Date.parse(b.confirmedOn!) - Date.parse(a.confirmedOn!) || b.id.localeCompare(a.id));
  const cache = new Map<string, Pick<QuoteVersion, "selection">>();
  for (const order of candidates) {
    signal.throwIfAborted();
    for (const row of order.lines ?? []) {
      const line: OrderLine = row;
      let fields: Spec | undefined = line;
      const version = order.sourceQuote?.versionId;
      if (!line.series && version && line.sourceQuoteLineId) {
        if (!cache.has(version)) cache.set(version, await load(version));
        fields = cache.get(version)?.selection?.find(item => item.key === line.sourceQuoteLineId)?.fields;
      }
      if (!fields || seriesKey(fields.series || (fields.kind === "cabinet" ? fields.model : "")) !== series) continue;
      const dimensioned = fields.width || fields.height || fields.depth;
      const actual = dimensioned ? specificationKey(fields) : orderSpec(line.specification || fields.model);
      if (actual === spec) return { order, line };
    }
  }
}
