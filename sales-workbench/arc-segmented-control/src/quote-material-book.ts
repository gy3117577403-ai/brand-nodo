import { useCallback, useEffect, useRef, useState } from "react";
import type { MaterialEstimate } from "./quote-project-cost";
import { previewMaterialCost, type MaterialBreakdown, type MaterialOrigin, type SelectionLine, type SelectionDoc, type Specs } from "./selection-api";
import { isSalesAE } from "./selection-mount-material";

export function materialProduct(f: Specs) {
  return isSalesAE(f) || Boolean(f.kind === "accessory" && f.accessorySource &&
    (f.catalogParts?.accessory?.length || f.catalogParts?.auxiliary?.length));
}

// Moving a part or changing its formula does not change the quote revision.
// Recheck on return from the catalogue, coalescing focus and visibility events.
export function useMaterialRefresh(enabled: boolean) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => setRevision(value => value + 1), 120);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled]);
  return revision;
}

export async function loadMaterial(quote: string, line: string, revision: number, fields: Specs | undefined,
  grade: string | undefined, signal: AbortSignal, origin?: MaterialOrigin, partsOnly?: boolean): Promise<MaterialBreakdown> {
  const start = Date.now();
  while (!signal.aborted) {
    const next = await previewMaterialCost(quote, line, revision, fields, grade, signal, origin, partsOnly);
    if (!("pending" in next)) return next;
    const elapsed = Date.now() - start;
    if (elapsed > 300000) throw new Error("展开时间较长，请稍后重试。");
    await new Promise<void>(resolve => {
      const finish = () => { window.clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
      const timer = window.setTimeout(finish, elapsed > 15000 ? 3500 : 1250);
      signal.addEventListener("abort", finish, { once: true });
    });
  }
  throw new DOMException("已取消", "AbortError");
}

function identity(line: SelectionLine, f: Specs, cabinet?: SelectionLine): string {
  return JSON.stringify([line.key, line.revision, f.model, f.frontDoor, f.doorHinge, f.doorLock, f.width, f.height,
    f.depth, f.baseHeight, f.quantity, f.unit, f.material, f.cabinetMaterial, f.mountMaterial, f.thickness,
    f.sheetStock, f.accessorySource, f.catalogParts, f.salesAssembly, f.extras, line.engineering?.version,
    cabinet && identity(cabinet, cabinet.fields)]);
}

export function revisedSelection(line: SelectionLine, fields: Specs) {
  return (line.status === "submitted" || Boolean(line.receipt)) && identity(line, fields) !== identity(line, line.fields);
}

type Entry = MaterialEstimate & { signature: string };

function partsOf(fields: Specs) {
  return [...(fields.catalogParts?.accessory ?? []), ...(fields.catalogParts?.auxiliary ?? []),
    ...(fields.salesAssembly?.standard ?? [])];
}

// Until the catalogue confirms ownership, neither the old all-in price nor
// a previously displayed estimate is safe to count as the cost of these picks.
function unverified(signature: string, fields: Specs, lookup: "checking" | "failed"): Entry {
  return { signature, subtotal: null, complete: false, trial: false, lookup,
    partIds: partsOf(fields).map(part => part.id) };
}

// Session-only display data. Never write a material estimate to a quote, a price audit or a discount.
export function useMaterialBook(quote: string, saved?: SelectionDoc) {
  const grades = useRef(new Map<string, string>());
  const refreshVersion = useMaterialRefresh(Boolean(saved));
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const remember = useCallback((line: SelectionLine, fields: Specs, cabinet?: SelectionLine, data?: MaterialBreakdown | "checking") => {
    const signature = identity(line, fields, cabinet);
    setEntries(old => {
      const next = { ...old };
      if (data && data !== "checking") next[line.key] = {
        signature, subtotal: data.subtotal, complete: data.complete, trial: data.trial, partsOnly: data.partsOnly,
        supplies: data.supplies,
        partIds: Array.from(new Set([...data.parts, ...(data.supplies?.rows ?? []), ...(fields.salesAssembly?.standard ?? [])]
          .flatMap(row => row.id ? [row.id] : []))),
      };
      else next[line.key] = unverified(signature, fields, data ?? "failed");
      return next;
    });
  }, []);

  useEffect(() => {
    if (!saved) return;
    const controller = new AbortController();
    const lines = saved.lines.filter(line => materialProduct(line.fields) && line.status !== "draft");
    const parents = new Map(saved.lines.map(line => [line.key, line]));
    const parentOf = (line: SelectionLine) => parents.get(line.fields.accessorySource ?? "");
    const checks = Object.fromEntries(lines.map(line => [line.key,
      unverified(identity(line, line.fields, parentOf(line)), line.fields, "checking")]));
    if (lines.length) setEntries(old => ({ ...old, ...checks }));
    async function check(line: SelectionLine, partsOnly: boolean, fallback?: MaterialBreakdown) {
      const parent = parentOf(line);
      try {
        const data = await loadMaterial(quote, line.key, line.revision, undefined, grades.current.get(line.key),
          controller.signal, parent && { key: parent.key, revision: parent.revision }, partsOnly);
        if (!controller.signal.aborted) remember(line, line.fields, parent, data);
        return data;
      } catch {
        if (!controller.signal.aborted) remember(line, line.fields, parent, fallback);
      }
    }
    // Reconcile every saved part before waiting for any slow CAD work. Only
    // cabinets previously opened in this session require a full development.
    async function refresh() {
      const cabinets = new Map<SelectionLine, MaterialBreakdown>();
      for (const line of lines) {
        if (controller.signal.aborted) return;
        const cabinet = line.fields.kind === "cabinet";
        const quick = await check(line, cabinet);
        if (quick && cabinet && grades.current.has(line.key)) cabinets.set(line, quick);
      }
      for (const [line, quick] of cabinets) {
        if (controller.signal.aborted) return;
        await check(line, false, quick);
      }
    }
    void refresh();
    return () => controller.abort();
  }, [quote, saved, remember, refreshVersion]);

  function projection(lines: SelectionLine[]) {
    const results: Record<string, MaterialEstimate> = {};
    for (const line of lines) {
      const f = line.fields;
      if (!materialProduct(f)) continue;
      const item = entries[line.key];
      const parent = lines.find(row => row.key === f.accessorySource);
      const current = item?.signature === identity(line, f, parent) ? item : undefined;
      // A linked purchase is eligible for lookup, but only a self-made item
      // (including one awaiting its formula) replaces its purchase cost.
      if (f.kind === "accessory" && !(current ? current.partIds.length : f.catalogParts?.accessory?.length)) continue;
      results[line.key] = current ?? {
        subtotal: null, complete: false, trial: false,
        partIds: [...(f.catalogParts?.accessory ?? []),
          ...(f.salesAssembly?.standard ?? []).filter(row => row.kind === "accessory")].map(row => row.id),
      };
    }
    return results;
  }
  return { grades: grades.current, remember, projection };
}

export function materialSummary(lines: SelectionLine[], view?: Record<string, MaterialEstimate>, supplies = false) {
  if (!view) return;
  let amount = 0, count = 0, partial = false, trial = false;
  for (const {key, fields} of lines) {
    if (supplies && fields.kind !== "cabinet") continue;
    const item = supplies ? view[key]?.supplies : view[key];
    const units = Number(fields.quantity);
    if (!item) { partial = true; continue; }
    if (item.subtotal == null || !Number.isSafeInteger(units) || units < 1) { partial = true; continue; }
    count++;
    amount += Math.round(item.subtotal * 100) * units;
    partial ||= !item.complete;
    trial ||= item.trial;
  }
  if (count && Number.isSafeInteger(amount)) return { amount: amount / 100, partial, trial };
}
