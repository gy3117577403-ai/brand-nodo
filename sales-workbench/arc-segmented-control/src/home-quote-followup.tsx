import type { SentQuoteRecord } from "./recent-quote-data";
import type { QuoteFollowup } from "./quote-flow-api";

export interface SentQuote extends SentQuoteRecord {
  versionId?: string;
  approved?: { lineCount?: number; firstLine?: { name: string; specification?: string; unit?: string; quantity?: number } };
  requestId?: string;
  unit?: string;
  subject: string;
  specification: string;
  material?: string;
  process?: string;
  validUntil?: string | null;
  nextFollowup?: QuoteFollowup | null;
  customerOutcome?: "won" | "lost" | null;
  ownerId?: string;
}
