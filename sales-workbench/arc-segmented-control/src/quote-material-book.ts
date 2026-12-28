import { useCallback, useEffect, useRef, useState } from "react";
import type { MaterialEstimate } from "./quote-project-cost";
import { previewLabor, previewMaterialCost, type LaborRequest, type LaborResult, type MaterialBreakdown, type MaterialOrigin,
  type CoatingBreakdown, type SelectionLine, type SelectionDoc, type Specs } from "./selection-api";
import { materialsChanged } from "./material-events";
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
    window.addEventListener(materialsChanged, refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(materialsChanged, refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled]);
  return revision;
}

async function pollCost<T extends object>(request: () => Promise<T | { pending: true }>, signal: AbortSignal, timeout: string): Promise<T> {
  const start = Date.now();
  while (!signal.aborted) {
    const next = await request();
    if (!("pending" in next)) return next;
    const elapsed = Date.now() - start;
    if (elapsed > 300000) throw new Error(timeout);
    if (signal.aborted) break;
    await new Promise<void>(resolve => {
      const finish = () => { window.clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
      const timer = window.setTimeout(finish, elapsed > 15000 ? 3500 : 1250);
      signal.addEventListener("abort", finish, { once: true });
    });
  }
  throw new DOMException("已取消", "AbortError");
}

export function loadMaterial(quote: string, line: string, revision: number, fields: Specs | undefined,
  grade: string | undefined, signal: AbortSignal, origin?: MaterialOrigin, partsOnly?: boolean) {
  return pollCost<MaterialBreakdown>(() => previewMaterialCost(quote, line, revision, fields, grade, signal, origin, partsOnly),
    signal, "展开时间较长，请稍后重试。");
}

export function loadLabor(quote: string, line: string, input: LaborRequest, signal: AbortSignal) {
  return pollCost<LaborResult>(() => previewLabor(quote, line, input, signal), signal, "三维零件取量时间较长，请稍后重试。");
}

function laborIdentity(line: SelectionLine, fields: Specs, grade: string) {
  return JSON.stringify([identity(line, fields), line.laborSetting, grade]);
}

function identity(line: SelectionLine, f: Specs, cabinet?: SelectionLine): string {
  return JSON.stringify([line.key, line.revision, f.model, f.frontDoor, f.doorHinge, f.doorLock, f.width, f.height,
    f.depth, f.baseHeight, f.quantity, f.unit, f.material, f.cabinetMaterial, f.mountMaterial, f.thickness,
    f.sheetStock, f.accessorySource, f.catalogParts, f.salesAssembly, f.extras, line.engineering?.version, f.finish,
    cabinet && identity(cabinet, cabinet.fields)]);
}

export function revisedSelection(line: SelectionLine, fields: Specs) {
  return (line.status === "submitted" || Boolean(line.receipt)) && identity(line, fields) !== identity(line, line.fields);
}

type Estimate = MaterialEstimate & { coating?: CoatingBreakdown };
type Entry = Estimate & { signature: string };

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
  const previous = useRef<{ saved: SelectionDoc; refreshVersion: number } | null>(null);
  const [labor, setLabor] = useState<Record<string, { signature: string; data?: LaborResult }>>({});
  const rememberLabor = useCallback((line: SelectionLine, fields: Specs, grade: string, data?: LaborResult) => {
    const signature = laborIdentity(line, fields, grade);
    setLabor(old => ({ ...old, [line.key]: { signature, data } }));
  }, []);
  // Re-opened quotes may have saved methods but no trial amounts in this session.
  // Never start a model for an unconfirmed method or edit the saved selection here.
  useEffect(() => {
    if (!saved) return;
    const controller = new AbortController();
    async function check(lines: SelectionLine[]) {
      for (const line of lines) {
        if (controller.signal.aborted) return;
        if (!line.laborSetting || !isSalesAE(line.fields) || line.status === "submitted" || line.receipt) continue;
        const grade = grades.current.get(line.key) ?? "SUS304";
        const input = { ...line.laborSetting, revision: line.revision, grade };
        const data = await loadLabor(quote, line.key, input, controller.signal).catch(() => undefined);
        if (!controller.signal.aborted && grade === (grades.current.get(line.key) ?? "SUS304"))
          rememberLabor(line, line.fields, grade, data);
      }
    }
    void check(saved.lines);
    return () => controller.abort();
  }, [quote, saved, rememberLabor, refreshVersion]);
  const remember = useCallback((line: SelectionLine, fields: Specs, cabinet?: SelectionLine,
    data?: MaterialBreakdown | "checking", suppliesOnly = false) => {
    const signature = identity(line, fields, cabinet);
    setEntries(old => {
      const next = { ...old };
      if (data && data !== "checking") {
        // Inspecting supplies does not expand the cabinet. Keep the last complete material ledger.
        if (suppliesOnly && old[line.key]?.signature === signature && !old[line.key].lookup) {
          next[line.key] = { ...old[line.key], supplies: data.supplies };
          return next;
        }
        const rows = [...data.plates, ...data.parts];
        const weighed = rows.filter(row => row.weight != null && Number.isFinite(row.weight));
        const parts = [...data.parts, ...(data.supplies?.rows ?? [])];
        const partCosts: Record<string, number> = {};
        for (const part of parts) {
          if (part.id && part.amount != null && Number.isFinite(part.amount)) {
            partCosts[part.id] = (partCosts[part.id] ?? 0) + part.amount;
          }
        }
        next[line.key] = {
          partCosts,
          weightKg: weighed.length ? weighed.reduce((kg, row) => kg + row.weight!, 0) : undefined,
          partialWeight: !!data.partsOnly || rows.length !== weighed.length,
          signature, subtotal: data.subtotal, complete: data.complete, trial: data.trial, partsOnly: data.partsOnly,
          supplies: data.supplies, coating: data.coating,
          partIds: Array.from(new Set([...data.parts, ...(data.supplies?.rows ?? []), ...(fields.salesAssembly?.standard ?? [])]
            .flatMap(row => row.id ? [row.id] : []))),
        };
      } else next[line.key] = unverified(signature, fields, data ?? "failed");
      return next;
    });
  }, []);

  useEffect(() => {
    const prior = previous.current;
    previous.current = saved ? { saved, refreshVersion } : null;
    if (!saved) return;
    const controller = new AbortController();
    const parents = new Map(saved.lines.map(line => [line.key, line]));
    const parentOf = (line: SelectionLine) => parents.get(line.fields.accessorySource ?? "");
    // On a plate-only save, keep verified rows on screen and resume any unfinished lookups.
    // A catalogue refresh, a new selection or re-entering pricing still rechecks every product.
    const plateOnly = prior && prior.refreshVersion === refreshVersion &&
      saved.lines.length === prior.saved.lines.length && saved.lines.every((line, index) => {
        const old = prior.saved.lines[index];
        return line === old || (line.key === old.key && line.fields === old.fields &&
          line.revision === old.revision && line.coatingSetting !== old.coatingSetting);
      });
    const refreshPlates: SelectionLine[] = [];
    const lines = saved.lines.filter(line => {
      if (!materialProduct(line.fields) || line.status === "draft") return false;
      const entry = entries[line.key];
      if (!plateOnly || !entry || entry.lookup || entry.partsOnly ||
          entry.signature !== identity(line, line.fields, parentOf(line))) return true;
      if ((entry.coating?.version ?? 0) !== (line.coatingSetting?.version ?? 0)) refreshPlates.push(line);
      return false;
    });
    const checks = Object.fromEntries(lines.map(line => [line.key,
      unverified(identity(line, line.fields, parentOf(line)), line.fields, "checking")]));
    if (lines.length) setEntries(old => ({ ...old, ...checks }));
    async function check(line: SelectionLine, partsOnly: boolean, fallback?: MaterialBreakdown) {
      const parent = parentOf(line);
      const grade = grades.current.get(line.key) ?? "SUS304";
      const current = () => !controller.signal.aborted && grade === (grades.current.get(line.key) ?? "SUS304");
      try {
        const data = await loadMaterial(quote, line.key, line.revision, undefined, grade,
          controller.signal, parent && { key: parent.key, revision: parent.revision }, partsOnly);
        if (current()) {
          remember(line, line.fields, parent, data);
          return data;
        }
      } catch {
        if (current()) remember(line, line.fields, parent, fallback);
      }
    }
    // Show the parts first, then load cabinet weights one at a time.
    async function refresh() {
      for (const line of refreshPlates) {
        if (controller.signal.aborted) return;
        await check(line, false);
      }
      const cabinets = new Map<SelectionLine, MaterialBreakdown>();
      for (const line of lines) {
        if (controller.signal.aborted) return;
        const cabinet = line.fields.kind === "cabinet";
        const quick = await check(line, cabinet);
        if (quick && cabinet) cabinets.set(line, quick);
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
    const results: Record<string, Estimate> = {};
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
      // A saved installation-plate override does not revise the product or invalidate its other ledgers.
      if (current?.coating && current.coating.version !== (line.coatingSetting?.version ?? 0))
        results[line.key] = { ...results[line.key], coating: undefined };
      const laborEntry = labor[line.key];
      if (line.laborSetting && laborEntry?.data &&
          laborEntry.signature === laborIdentity(line, f, grades.current.get(line.key) ?? "SUS304")) {
        results[line.key] = { ...results[line.key], labor: laborEntry.data };
      }
    }
    return results;
  }
  return { grades: grades.current, remember, rememberLabor, projection };
}

export function materialSummary(lines: SelectionLine[], view?: Record<string, MaterialEstimate>, category?: "supplies" | "labor") {
  if (!view) return;
  let amount = 0, count = 0, partial = false, trial = false;
  for (const {key, fields} of lines) {
    if (category && fields.kind !== "cabinet") continue;
    const item = category ? view[key]?.[category] : view[key];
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
