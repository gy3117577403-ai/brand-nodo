import { aeKits } from "./ae-kits.ts";

type Part = {
  id?: string; code?: string; unit: string; group?: string; parentItemId?: string;
  quantity?: number | null; perUnit?: number; total?: number;
};
type Entry<T> = { first: T; kit?: undefined } | {
  first: T; kit: typeof aeKits[number]; members: [T, T]; quantity: number;
};

export const kitFor = (code?: string) => aeKits.find(kit => kit.codes.includes(code ?? ""));

// Group only within one ledger. Never use a kit as a persisted article or an extra charge.
export function kitEntries<T extends Part>(rows: readonly T[]): Entry<T>[] {
  const pairs = new Map<T, Entry<T>>();
  const taken = new Set<T>();
  for (const kit of aeKits) {
    const parts = rows.filter(row => kit.codes.includes(row.code ?? ""));
    if (parts.length !== 2) continue;
    const [first, second] = parts;
    const quantity = first.quantity ?? first.perUnit;
    if (first.code === second.code || first.id === second.id || first.unit !== second.unit ||
        first.parentItemId !== second.parentItemId || first.group !== second.group ||
        !quantity || quantity < 1 || !Number.isInteger(quantity) ||
        quantity !== (second.quantity ?? second.perUnit) || first.total !== second.total) continue;
    pairs.set(first, { first, kit, members: [first, second], quantity });
    taken.add(second);
  }
  return rows.filter(row => !taken.has(row)).map(first => pairs.get(first) ?? { first });
}

export function kitAmount(rows: readonly { included?: boolean; amount: number | null; issue?: string }[]) {
  const charged = rows.filter(row => !row.included);
  if (!charged.length || charged.some(row => row.issue || row.amount == null)) return null;
  return charged.reduce((sum, row) => sum + Math.round(row.amount! * 100), 0) / 100;
}
