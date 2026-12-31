import { aeKits } from "./ae-kits.ts";
export { aeKitPartName } from "./ae-kits.ts";

type Part = {
  id?: string; code?: string; unit: string; group?: string; parentItemId?: string;
  key?: string; lineId?: string; position?: string; inner?: boolean; kitId?: string; kitRole?: string;
  quantity?: number | null; perUnit?: number; total?: number;
};
type Entry<T> = { first: T; kit?: undefined } | {
  first: T; kit: typeof aeKits[number]; members: [T, T]; quantity: number;
};

export const kitFor = (code?: string) => aeKits.find(kit => kit.codes.includes(code ?? ""));

// Keep each product, parent installation and ledger separate. A kit is not an extra charge.
export function kitEntries<T extends Part>(rows: readonly T[]): Entry<T>[] {
  const pairs = new Map<T, Entry<T>>();
  const taken = new Set<T>();
  for (const kit of aeKits) {
    const scopes = new Map<string, T[]>();
    for (const row of rows) {
      if (row.kitId ? row.kitId !== "kit:ae:" + kit.id : !kit.codes.includes(row.code ?? "")) continue;
      // The two stock positions are intentionally different. Require the same
      // line, parent, cost group and inner/outer installation, plus exact codes.
      const key = JSON.stringify([row.lineId, row.parentItemId, row.group, !!row.inner || !!row.key?.startsWith("inner:")]);
      const parts = scopes.get(key) ?? [];
      parts.push(row);
      scopes.set(key, parts);
    }
    for (const parts of scopes.values()) {
      if (parts.length !== 2) continue;
      const [first, second] = parts;
      const quantity = first.quantity ?? first.perUnit;
      const roles = kit.id === "posts" ? ["hinge","lock"] : ["top","bottom"];
      const distinct = kit.codes.every(code => parts.some(p => p.code === code));
      const matched = first.kitId || second.kitId
        ? first.kitId === second.kitId && roles.every((role,i) => parts.some(p =>
            p.kitRole === role && (!p.code || p.code === kit.codes[i])))
        : distinct;
      const id = first.id ?? first.key;
      if (!matched || id && id === (second.id ?? second.key) || first.unit !== second.unit ||
          !quantity || (quantity < 0 && !first.key) || !Number.isInteger(quantity) ||
          quantity !== (second.quantity ?? second.perUnit) || first.total !== second.total) continue;
      pairs.set(first, { first, kit, members: [first, second], quantity });
      taken.add(second);
    }
  }
  return rows.filter(row => !taken.has(row)).map(first => pairs.get(first) ?? { first });
}

export function kitAmount(rows: readonly { included?: boolean; amount: number | null; issue?: string }[]) {
  const charged = rows.filter(row => !row.included);
  if (!charged.length || charged.some(row => row.issue || row.amount == null)) return null;
  return charged.reduce((sum, row) => sum + Math.round(row.amount! * 100), 0) / 100;
}
