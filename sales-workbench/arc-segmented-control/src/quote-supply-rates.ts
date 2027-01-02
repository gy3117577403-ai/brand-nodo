import { useEffect, useMemo, useState } from "react";
import { priceGroups } from "./price-material-groups";
import { materialRequest, PriceRequestError, type PriceRecord } from "./price-library-api";
import { notifyMaterialsChanged } from "./material-events";
import { validPrice } from "./standard-config";
import type { RateState } from "./standard-api";
import type { SupplyCostRow } from "./selection-api";
import type { kitEntries } from "./quote-kits";

type Rate = RateState & { id?: string; revision?: number; price?: string | null };
type Entry = ReturnType<typeof kitEntries<SupplyCostRow>>[number];
export type SupplyTarget = {
  key: string; unit: string; name: string; spec: string;
  request: (value: string) => object; kit?: boolean;
};

export function validSupplyPrice(target: SupplyTarget, text: string) {
  return validPrice(text) && (!target.kit || !/\.\d{3}/.test(text));
}

// Existing catalogue endpoints own permission checks, revision checks, kit allocation and history.
// Never create a price record from a text search or substitute another item's formula.
export async function supplyPrice(target: SupplyTarget, text: string) {
  const result = await materialRequest<{ count: number }>("rates", target.request(text.trim()), AbortSignal.timeout(15000));
  if (!Number.isInteger(result.count)) throw new Error("保存结果未确认，请重新核对。");
  notifyMaterialsChanged();
}

function standardTarget(row: SupplyCostRow, rates: Rate[]): SupplyTarget | undefined {
  const name = row.group === "内门配套" ? row.name.replace(/^内门\s*/, "") : row.name;
  const unit = row.measure === "metre" ? "米" : row.unit;
  const matches = rates.filter(item => item.specification === row.specification && item.name === name &&
    item.unit === unit && (item.key === "foam") === (row.measure === "metre"));
  const item = matches[0];
  if (matches.length !== 1 || !item?.id || item.ready || item.issue || item.price != null ||
      item.revision == null || (row.id ? row.id !== item.id || row.priceRevision !== item.revision
        : !!row.code || item.revision !== 0)) return;
  return { key: item.id, unit, name, spec: item.specification, request: price =>
    ({ assemblyRate: item.key, id: item.id, revision: item.revision, price }) };
}

export function supplyTargets(directory: Map<string, PriceRecord> | undefined, rates: Rate[]) {
  const pairs = priceGroups(Array.from(directory?.values() ?? []));
  const targets = new Map<string, SupplyTarget>();
  function identify(entry: Entry): SupplyTarget | undefined {
    const row = entry.first;
    const rate = standardTarget(row, rates);
    if (rate) return rate;
    const part = row.id && directory?.get(row.id);
    if (!part || part.kind !== "auxiliary" || !part.editable || part.priceHidden || part.price != null ||
        part.revision !== row.priceRevision || (row.code && row.code !== part.code)) return;
    const pair = pairs.get(part.id);
    if (entry.kit || pair?.paired || part.kitId) {
      if (!pair?.paired || !entry.kit || !pair.parts.every(item => item.kitId === pair.kitId &&
          item.kind === "auxiliary" && !item.priceHidden && item.editable && item.price == null &&
          entry.members.some(member => member.id === item.id && member.priceRevision === item.revision))) return;
      const versions = Object.fromEntries(pair.parts.map(item => [item.id, item.revision]));
      return { key: pair.kitId, name: pair.name, spec: pair.labels.join("、"), kit: true, unit: "套",
        request: value => ({ kit: pair.kitId, versions, field: "price", value }) };
    }
    if (part.selectable === false || (part.measure === "metre") !== (row.measure === "metre") ||
        (part.measure !== "metre" && part.unit !== row.unit && part.unit !== "件")) return;
    return { key: part.id, unit: part.measure === "metre" ? "米" : part.unit,
      name: part.name, spec: part.specification, request: price => ({ rows: [{ id: part.id, revision: part.revision, price }] }) };
  }
  return (entry: Entry) => {
    const target = identify(entry);
    if (!target) return;
    if (!targets.has(target.key)) targets.set(target.key, target);
    return targets.get(target.key);
  };
}

export function useSupplyRates(open: boolean, directory?: Map<string, PriceRecord>) {
  const [rates, setRates] = useState<Rate[]>();
  const [error, fail] = useState("");
  const [version, reload] = useState(0);
  useEffect(() => {
    setRates(undefined);
    fail("");
    if (!open) return;
    const request = new AbortController();
    void materialRequest<Rate[]>("rates?scope=assembly", undefined,
      AbortSignal.any([request.signal, AbortSignal.timeout(12000)])).then(data => {
      if (!request.signal.aborted) setRates(data);
    }).catch(error => {
      if (request.signal.aborted || error instanceof PriceRequestError && error.status === 403) return;
      fail("未能读取单价档案");
    });
    return () => request.abort();
  }, [open, version]);
  const targetFor = useMemo(() => rates && supplyTargets(directory, rates), [directory, rates]);
  return { targetFor, error, retry: () => reload(v => v + 1) };
}
