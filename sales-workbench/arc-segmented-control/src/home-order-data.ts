import { beijingQuoteDayKey } from "./recent-quote-data";

export interface QuoteReference {
  quoteId?: string;
  code: string;
  version?: string;
  versionId?: string;
}

export function linksToQuote(source: QuoteReference | undefined, quote: QuoteReference) {
  if (!source) return false;
  if (source.quoteId && quote.quoteId) return source.quoteId === quote.quoteId;
  if (source.versionId && quote.versionId) return source.versionId === quote.versionId;
  return source.code === quote.code && (!source.version || !quote.version || source.version === quote.version);
}

export interface WorkbenchOrder {
  id: string;
  name: string;
  customer?: string;
  owner?: string;
  stage: string;
  due?: string;
  amount?: number | null;
  quantity?: number;
  currentNode?: string;
  confirmedOn?: string;
  sourceQuote: QuoteReference;
  lines?: { name: string; specification?: string; unit?: string; quantity?: number }[];
  contract?: { signedOn?: string };
}

export interface WorkbenchContract {
  signedOn?: string;
  sourceQuote?: QuoteReference;
}

export function confirmedOrderDay(order: Pick<WorkbenchOrder, "confirmedOn">) {
  const value = order.confirmedOn;
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = Date.parse(value);
  return Number.isFinite(date) ? beijingQuoteDayKey(date) : "";
}
