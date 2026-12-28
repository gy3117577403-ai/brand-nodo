import type { MaterialBreakdown } from "./selection-api";

export type FreightSetting = { version: number; unitCents: Record<string, number>; projectCents?: number };
export type FreightMode = "auto" | "unit" | "project";
export type FreightMaterial = {
  rate: number;
  source: string;
  issue?: string;
  rows: {
    key: string; id?: string; group: string; name: string; code?: string; quantity: number; unit: string;
    unitKg: number | null; weight: number | null; status: "include" | "exempt" | "pending";
    source: string; issue?: string;
  }[];
};

export function freightBasis(id: string, name: string, count: number, standalone: boolean, data?: MaterialBreakdown) {
  const plates = standalone ? [] : data?.plates ?? [];
  const parts = data?.freight?.rows ?? [];
  const knownPlates = plates.filter(r => r.weight != null && Number.isFinite(r.weight) && r.weight > 0);
  const included = parts.filter(r => r.status === "include" && r.weight != null && Number.isFinite(r.weight) && r.weight > 0);
  const plateKg = knownPlates.reduce((kg, r) => kg + r.weight!, 0);
  // Self-made parts already occur in the assembly. Never add the material ledger's parts a second time.
  const partKg = included.reduce((kg, r) => kg + r.weight!, 0);
  const pending = parts.length - included.length - parts.filter(r => r.status === "exempt").length;
  const missingBody = !standalone && (!plates.length || data?.partsOnly || knownPlates.length !== plates.length);
  const issue = data?.freight?.issue || (!data?.freight ? "待核对装配清单"
    : missingBody ? "待补柜体计价重量" : standalone && !parts.length ? "待补独立附件重量" : "");
  const weight = plateKg + partKg;
  const complete = !issue && !pending;
  return { id, name, count, standalone, plates, parts, plateKg, partKg, weight, pending, issue, complete,
    rate: data?.freight?.rate, source: data?.freight?.source, loss: data?.lossPercent };
}

export type FreightBasis = ReturnType<typeof freightBasis>;
export type FreightEstimate = {
  mode: FreightMode; subtotal: number | null; lineCents?: number; complete: boolean; trial: boolean;
  projectCents?: number; issue?: string;
};

export function freightMode(setting: FreightSetting | undefined, key: string): FreightMode {
  return setting?.projectCents != null ? "project" : setting?.unitCents[key] != null ? "unit" : "auto";
}

export function inputCents(value: string) {
  const input = value.trim();
  if (!/^\d+(?:\.\d{0,2})?$/.test(input)) return;
  const cents = Math.round(Number(input) * 100);
  if (Number.isSafeInteger(cents) && cents <= 100_000_000_000) return cents;
}

// Allocate whole cents to lines, not to individual units. The largest remainders get
// the spare cents in stable quote order. Unit amounts are only for display and tax.
function apportion(bases: FreightBasis[], total: number, partial: boolean) {
  const zero = bases.map(() => 0);
  if (total === 0) return { shares: zero, complete: true };
  if (partial) return { issue: "还有产品未完成选型，整单运费待分摊。" };
  if (bases.length === 1) return { shares: [total], complete: true };
  const weights = bases.map(b => b.weight * b.count);
  const unknown = bases.find((b, i) => !Number.isSafeInteger(b.count) || b.count <= 0 ||
    (!b.complete && !(weights[i] > 0)));
  if (unknown) return { issue: unknown.name + " 缺少计价重量，整单运费待分摊。" };
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return { issue: "整单没有可分摊的计价重量，请核对附件计重或手填单台运费。" };
  const scaled = weights.map(w => total * w / sum);
  const shares = scaled.map(Math.floor);
  const tail = total - shares.reduce((a, b) => a + b, 0);
  const order = scaled.map((v, i) => ({ i, fraction: v - shares[i] })).sort((a, b) => b.fraction - a.fraction);
  for (const row of order.slice(0, tail)) shares[row.i]++;
  return { shares, complete: bases.every(b => b.complete) };
}

export function calculateFreight(bases: FreightBasis[], setting?: FreightSetting, partial = false) {
  const amounts = new Map<string, FreightEstimate>();
  const allocation = setting?.projectCents == null ? undefined : apportion(bases, setting.projectCents, partial);
  bases.forEach((b, i) => {
    const mode = freightMode(setting, b.id);
    const count = b.count;
    let unit: number | undefined;
    let lineCents: number | undefined;
    let issue: string | undefined;
    let complete = true;
    if (!Number.isSafeInteger(count) || count <= 0) {
      issue = "请核对产品数量。";
    } else if (allocation) {
      issue = allocation.issue;
      lineCents = allocation.shares?.[i];
      if (lineCents != null) unit = Math.round(lineCents / count);
      complete = !!allocation.complete;
    } else if (mode === "unit") {
      unit = setting!.unitCents[b.id];
    } else {
      complete = b.complete;
      issue = b.issue || undefined;
      if (b.rate == null || !Number.isFinite(b.rate) || b.rate <= 0) issue ||= "待补运费单价";
      else if (b.weight > 0 || complete) {
        const raw = b.weight * b.rate * 100;
        unit = Math.round(raw + Number.EPSILON * raw);
      }
    }
    if (unit != null) lineCents ??= unit * count;
    amounts.set(b.id, { mode, subtotal: unit == null ? null : unit / 100, lineCents,
      projectCents: partial ? undefined : setting?.projectCents,
      complete: complete && unit != null, trial: mode === "auto" || !complete || unit == null, issue });
  });
  return amounts;
}
