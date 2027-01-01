import { useEffect, useMemo, useState } from "react";
import type { MaterialEstimate } from "./quote-project-cost";
import type { MaterialBreakdown, CoatingBreakdown, SelectionLine, SelectionDoc, Specs } from "./selection-api";
import { QuoteCostReader, type Target, type ProductJob } from "./quote-cost-reader";
import { findIssue, withCabinetUnit } from "./selection-specs";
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
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(materialsChanged, refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled]);
  return revision;
}

function identity(line: SelectionLine, f: Specs, cabinet?: SelectionLine): string {
  return JSON.stringify([line.key, line.revision, f.model, f.frontDoor, f.doorHinge, f.doorLock, f.innerEquipment, f.width, f.height,
    f.depth, f.baseHeight, f.quantity, f.unit, f.material, f.cabinetMaterial, f.mountMaterial, f.thickness,
    f.sheetStock, f.panelChoices, f.accessorySource, f.catalogParts, f.salesAssembly, f.extras, line.engineering?.version, f.finish, f.color,
    cabinet && identity(cabinet, cabinet.fields)]);
}

export function revisedSelection(line: SelectionLine, fields: Specs) {
  return (line.status === "submitted" || Boolean(line.receipt)) && identity(line, fields) !== identity(line, line.fields);
}

type Estimate = MaterialEstimate & {
  coating?: CoatingBreakdown;
  currentKinds?: Record<string, "采购件" | "自制件">;
};
type Entry = Estimate & { signature: string };

function partsOf(fields: Specs) {
  return [...(fields.catalogParts?.accessory ?? []), ...(fields.catalogParts?.auxiliary ?? []),
    ...(fields.salesAssembly?.standard ?? [])];
}

// Until the catalogue confirms ownership, neither the old all-in price nor
// a previously displayed estimate is safe to count as the cost of these picks.
function unverified(signature: string, fields: Specs, lookup: "checking" | "failed"): Entry {
  return { signature, subtotal: null, complete: false, trial: false, lookup,
    purchases: undefined, standalone: fields.kind === "accessory",
    partIds: partsOf(fields).map(part => part.id) };
}

function estimate(signature: string, fields: Specs, data: MaterialBreakdown): Entry {
  const rows = [...data.plates, ...data.parts];
  const weighed = rows.filter(row => row.weight != null && Number.isFinite(row.weight));
  const parts = [...data.parts, ...(data.supplies?.rows ?? [])];
  const partCosts: Record<string, number> = {};
  const currentKinds: NonNullable<Estimate["currentKinds"]> = {};
  for (const part of parts) {
    if (part.id && part.amount != null && Number.isFinite(part.amount)) {
      partCosts[part.id] = (partCosts[part.id] ?? 0) + part.amount;
    }
  }
  for (const part of data.parts) if (part.id) currentKinds[part.id] = "自制件";
  // Combine billed paths in cents. A missing component invalidates the entire
  // option and must never inherit an automatic fitting's cost or a saved price.
  const options = new Map<string, number | null>();
  for (const part of data.purchases?.rows ?? []) {
    if (!part.id) continue;
    currentKinds[part.id] = part.stockKind === "accessory" ? "自制件" : "采购件";
    const previous = options.get(part.id);
    options.set(part.id, previous === null || part.amount == null || !Number.isFinite(part.amount)
      ? null : (previous ?? 0) + Math.round(part.amount * 100));
  }
  for (const [id, cents] of options) {
    if (cents == null) delete partCosts[id];
    else partCosts[id] = cents / 100;
  }
  return {
    partCosts, currentKinds, purchases: data.purchases, standalone: fields.kind === "accessory",
    weightKg: weighed.length ? weighed.reduce((kg, row) => kg + row.weight!, 0) : undefined,
    partialWeight: !!data.partsOnly || rows.length !== weighed.length,
    signature, subtotal: data.subtotal, complete: data.complete, trial: data.trial, partsOnly: data.partsOnly,
    supplies: data.supplies, coating: data.coating,
    partIds: Array.from(new Set([...parts, ...(data.purchases?.rows ?? []), ...partsOf(fields)]
      .flatMap(row => row.id ? [row.id] : []))),
  };
}

// Keep pricing separate from the saved selection, the approved quote and its audit.
export function useMaterialBook(quote: string, saved: SelectionDoc | undefined,
  edits: Record<string, { fields: Specs }>, migrated: Map<string, Specs>, pricing: boolean) {
  const [, redraw] = useState(0);
  const reader = useMemo(() => new QuoteCostReader(quote, () => redraw(n => n + 1)), [quote]);
  useEffect(() => () => reader.clear(), [reader]);
  const [grades, setGrades] = useState(new Map<string, string>());
  const [attempt, again] = useState(0);
  const refresh = useMaterialRefresh(Boolean(saved));
  const targets = useMemo(() => {
    const eligible = new Map<string, Target>();
    if (!saved) return eligible;
    const draft = (l: SelectionLine) => !l.receipt && l.status !== "submitted" &&
      Boolean(migrated.has(l.key) || edits[l.key]);
    const lines = saved.lines.map(l => draft(l) ? {
      ...l, fields: withCabinetUnit(migrated.get(l.key) ?? edits[l.key].fields),
    } : l);
    for (const line of lines) {
      const { fields, key } = line;
      if (!materialProduct(fields) || findIssue(fields)) continue;
      const cabinet = fields.kind === "cabinet";
      if (cabinet && (!fields.cabinetMaterial || !fields.frontDoor)) continue;
      const parent = lines.find(l => l.key === fields.accessorySource);
      const grade = grades.get(key) ?? "SUS304";
      const edited = draft(line);
      const parentDraft = parent && draft(parent);
      const base = [identity(line, fields, parent), grade, edited, parentDraft];
      eligible.set(key, { line, fields, draft: edited, grade, parent, parentDraft,
        material: JSON.stringify([...base, line.coatingSetting]),
        labor: cabinet && line.status !== "submitted" && !line.receipt
          ? JSON.stringify([identity(line, { ...fields, finish: "", color: "" }), grade, edited, line.laborSetting]) : undefined,
      });
    }
    return eligible;
  }, [saved, edits, migrated, grades]);
  // Product navigation never resets this effect. Coalesce dimension keystrokes before starting CAD.
  useEffect(() => {
    const inputs = [...targets.values()];
    if (!inputs.length) { reader.clear(); return; }
    const timer = window.setTimeout(() => void reader.sync(inputs), inputs.some(t => t.draft) ? 480 : 0);
    return () => window.clearTimeout(timer);
  }, [reader, targets, pricing, refresh, attempt]);

  function job(key: string): ProductJob {
    const target = targets.get(key);
    return target ? reader.current(target) : {};
  }

  function projection(lines: SelectionLine[]) {
    const results: Record<string, Estimate> = {};
    for (const line of lines) {
      const f = line.fields;
      if (!materialProduct(f)) continue;
      const target = targets.get(line.key);
      const { material, labor } = job(line.key);
      const current = target && (material?.data ? estimate(target.material, f, material.data)
        : unverified(target.material, f, material?.timing?.state === "failed" ? "failed" : "checking"));
      results[line.key] = current ?? {
        subtotal: null, complete: false, trial: false, purchases: undefined, standalone: f.kind === "accessory",
        partIds: [...(f.catalogParts?.accessory ?? []),
          ...(f.salesAssembly?.standard ?? []).filter(row => row.kind === "accessory")].map(row => row.id),
      };
      // A saved installation-plate override does not revise the product or invalidate its other ledgers.
      if (current?.coating && current.coating.version !== (line.coatingSetting?.version ?? 0))
        results[line.key] = { ...results[line.key], coating: undefined };
      if (line.laborSetting && labor?.data && "subtotal" in labor.data) {
        results[line.key] = { ...results[line.key], labor: labor.data };
      }
    }
    return results;
  }
  return {
    grades, job, projection, eligible: (key: string) => targets.has(key),
    setGrade: (key: string, grade: string) => setGrades(old => new Map(old).set(key, grade)),
    retry: (key: string, type: "material" | "labor") => { reader.retry(key, type); again(n => n + 1); },
  };
}

export type MaterialBook = ReturnType<typeof useMaterialBook>;

export function materialSummary(lines: SelectionLine[], view?: Record<string, MaterialEstimate>, category?: "supplies" | "labor") {
  if (!view) return;
  let amount = 0, count = 0, partial = false, trial = false;
  for (const {key, fields} of lines) {
    if (category && fields.kind !== "cabinet") continue;
    if (view[key]?.standalone && view[key]?.purchases?.rows.length) continue;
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
