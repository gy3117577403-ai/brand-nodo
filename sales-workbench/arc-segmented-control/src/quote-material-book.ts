import { useCallback, useEffect, useRef, useState } from "react";
import type { MaterialEstimate } from "./quote-project-cost";
import { previewMaterialCost, type MaterialBreakdown, type MaterialOrigin, type SelectionLine, type SelectionDoc, type Specs } from "./selection-api";
import { isSalesAE } from "./selection-mount-material";

export function materialProduct(f: Specs) {
  return isSalesAE(f) || Boolean(f.kind === "accessory" && f.accessorySource && f.catalogParts?.accessory?.length);
}

export async function loadMaterial(quote: string, line: string, revision: number, fields: Specs | undefined,
  grade: string, signal: AbortSignal, origin?: MaterialOrigin): Promise<MaterialBreakdown> {
  const start = Date.now();
  while (!signal.aborted) {
    const next = await previewMaterialCost(quote, line, revision, fields, grade, signal, origin);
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

type Entry = MaterialEstimate & { signature: string };

// Session-only display data. Never write a material estimate to a quote, a price audit or a discount.
export function useMaterialBook(quote: string, saved?: SelectionDoc) {
  const grades = useRef(new Map<string, string>());
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const remember = useCallback((line: SelectionLine, fields: Specs, cabinet?: SelectionLine, data?: MaterialBreakdown) => {
    const signature = identity(line, fields, cabinet);
    setEntries(old => {
      const next = { ...old };
      if (data) next[line.key] = {
        signature, subtotal: data.subtotal, complete: data.complete, trial: data.trial,
        partIds: data.parts.flatMap(row => row.id ? [row.id] : []),
      };
      else delete next[line.key];
      return next;
    });
  }, []);

  useEffect(() => {
    if (!saved) return;
    const controller = new AbortController();
    // Saving increments the revision. Refresh viewed products from the new server-owned snapshot,
    // without queueing a folder of unrequested CAD models or holding up commercial pricing.
    async function refresh(lines: SelectionLine[]) {
      for (const line of lines) {
        if (controller.signal.aborted) return;
        const grade = grades.current.get(line.key);
        if (!grade || !materialProduct(line.fields) || line.status === "draft") continue;
        const parent = lines.find(row => row.key === line.fields.accessorySource);
        try {
          const data = await loadMaterial(quote, line.key, line.revision, undefined, grade, controller.signal,
            parent && { key: parent.key, revision: parent.revision });
          if (!controller.signal.aborted) remember(line, line.fields, parent, data);
        } catch {
          if (!controller.signal.aborted) remember(line, line.fields);
        }
      }
    }
    void refresh(saved.lines);
    return () => controller.abort();
  }, [quote, saved, remember]);

  function projection(lines: SelectionLine[]) {
    const results: Record<string, MaterialEstimate> = {};
    for (const line of lines) {
      const f = line.fields;
      if (!materialProduct(f)) continue;
      const item = entries[line.key];
      const parent = lines.find(row => row.key === f.accessorySource);
      results[line.key] = item?.signature === identity(line, f, parent) ? item : {
        subtotal: null, complete: false, trial: false,
        partIds: [...(f.catalogParts?.accessory ?? []),
          ...(f.salesAssembly?.standard ?? []).filter(row => row.kind === "accessory")].map(row => row.id),
      };
    }
    return results;
  }
  return { grades: grades.current, remember, projection };
}

export function materialSummary(lines: SelectionLine[], view?: Record<string, MaterialEstimate>) {
  if (!view) return;
  let amount = 0, count = 0, partial = false, trial = false;
  for (const {key, fields} of lines) {
    const item = view[key];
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
