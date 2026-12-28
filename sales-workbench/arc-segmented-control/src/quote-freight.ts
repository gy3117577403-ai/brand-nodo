import type { SelectionLine } from "./selection-api";

// Match quote_flow.allocate_project_freight, including quote order on equal remainders.
export function previewFreight(cents: number, items: SelectionLine[]) {
  const shares: Record<string, number> = {};
  if (!cents) return shares;
  const weights = items.map(item => ({
    key: item.key, count: Number(item.fields.quantity || item.quantity),
  }));
  if (!weights.length || weights.some(w => !Number.isSafeInteger(w.count) || w.count <= 0)) return;
  const units = weights.reduce((sum, w) => sum + BigInt(w.count), BigInt(0));
  let left = cents;
  const ranked = weights.map(({ key, count }) => {
    const numerator = BigInt(cents) * BigInt(count);
    shares[key] = Number(numerator / units);
    left -= shares[key];
    return { key, remainder: numerator % units };
  });
  ranked.sort((a, b) => Number(b.remainder - a.remainder));
  for (const { key } of ranked.slice(0, left)) shares[key]++;
  return shares;
}
