import { useId, useState } from "react";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import catalog from "./quote-product-catalog.json";
import { selectedSeries, usesCombinedDoorField } from "./product-series";
import type { CatalogProduct, Specs } from "./selection-api";

type ProductType = { key: string; label: string };
type DiscountLine = { key: string; name: string; fields: Pick<Specs, "kind" | "model" | "series" | "variantCode"> };
type Group = ProductType & { lines: DiscountLine[] };
type SavedDiscounts = {
  groups?: Record<string, string>;
  lines?: Record<string, { group: string; factor: string }>;
};
type Props = { quoteKey: string; lines: DiscountLine[]; selectedKey?: string; onSaved?: () => void };

const catalogProducts: CatalogProduct[] = catalog.items;
const productsByCode = new Map(catalogProducts.map(item => [item.product_code, item]));
const families = new Map([
  ["JP_WIDE_EXP", { key: "JP_WIDE", label: "JP 超宽" }],
  ["JS_WIDE_EXP", { key: "JS_WIDE", label: "JS 超宽" }],
  ["JQ_EXP", { key: "JQ", label: "JQ 系列" }],
]);
const aeModels = new Set(["AE-101", "AE-202"]);

function catalogGroup(code: string, name: string, model: string): ProductType | null {
  if (code === "JC_EXP") {
    // The formal catalogue uses -1 for luxury and -2 for standard.
    if (/-1$/.test(model)) return { key: "JC_EXP:LUXURY", label: "JC 豪华型" };
    if (/-2$/.test(model)) return { key: "JC_EXP:STANDARD", label: "JC 标配型" };
    return null;
  }
  const family = code.replace(/_(SINGLE|DOUBLE)$/, "");
  if (usesCombinedDoorField(family)) return { key: "AE", label: "AE 系列" };
  return families.get(code) ?? {
    key: family,
    label: /^[A-Z]+$/.test(family) ? family + " 系列" : name,
  };
}

export function productDiscountType(fields: DiscountLine["fields"], name = ""): ProductType | null {
  const { kind, model, series, variantCode } = fields;
  if (usesCombinedDoorField(series)) return { key: "AE", label: "AE 系列" };
  const choice = series && model && selectedSeries(fields);
  if (choice) {
    if (variantCode === "LUXURY") return { key: "JC_EXP:LUXURY", label: choice.label };
    if (variantCode === "STANDARD") return { key: "JC_EXP:STANDARD", label: choice.label };
    return { key: choice.value === "OP_TABLE" ? "OP_TABLE_EXP" : choice.value, label: choice.label };
  }
  const code = model.trim().toUpperCase();
  if (code === "STANDALONE_ATTACHMENT" && name.trim()) {
    return { key: "attachment:" + name.trim(), label: name.trim() };
  }
  // The NODO selection form explicitly renders the built-in cabinet kind as AE.
  if (kind === "cabinet" && (!code || aeModels.has(code))) return { key: "AE", label: "AE 系列" };
  const official = productsByCode.get(code) ?? catalogProducts.find(item => item.product_code.replace(/_(SINGLE|DOUBLE)$/, "") === code);
  if (official) return catalogGroup(official.product_code, official.product_name, "");
  const matches = catalogProducts.filter(item => item.models.includes(code));
  if (matches.length !== 1) return null;
  return catalogGroup(matches[0].product_code, matches[0].product_name, code);
}

function groupDiscountLines(lines: DiscountLine[]) {
  const groups = new Map<string, Group>();
  let unresolved = 0;
  for (const line of lines) {
    const product = productDiscountType(line.fields, line.name);
    if (!product) {
      unresolved++;
      continue;
    }
    const group = groups.get(product.key) ?? { ...product, lines: [] };
    group.lines.push(line);
    groups.set(group.key, group);
  }
  return { groups: [...groups.values()], unresolved };
}

const storageBase = (quoteKey: string) => "nodo.quote.discount." + quoteKey;

function factorValue(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const factor = Number(raw);
  return Number.isFinite(factor) && factor >= 0 && factor <= 1 ? String(factor) : undefined;
}

// Only legacy saved values use the previous per-model key. The visible groups use the catalogue.
function legacyKey({ fields, name }: DiscountLine) {
  if (fields.kind !== "cabinet") return fields.kind;
  const candidates = new Set(name.toUpperCase().match(/\bAE-\d+\b/g));
  const model = fields.model.match(/^AE-\d+/i)?.[0].toUpperCase()
    ?? (fields.model.trim() || (candidates.size === 1 ? [...candidates][0] : ""));
  return model && "cabinet:" + model;
}

function readSaved(quoteKey: string): SavedDiscounts {
  const stored = JSON.parse(localStorage.getItem(storageBase(quoteKey) + ".by-line") ?? "{}");
  return stored && typeof stored === "object" ? stored : {};
}

function savedLineFactor(quoteKey: string, saved: SavedDiscounts, groupKey: string, line: DiscountLine, inheritedKey: string) {
  const current = saved.lines?.[line.key];
  const previous = legacyKey(line);
  const base = storageBase(quoteKey);
  const oldSeries = /^(JA|JE)(?:_|$)/.exec(line.fields.series === "AE"
    ? line.fields.model : line.fields.series || line.fields.model)?.[1];
  return (current?.group === groupKey ? factorValue(current.factor) : undefined)
    ?? factorValue(saved.groups?.[groupKey])
    ?? (oldSeries && groupKey === "AE"
      ? (current?.group === oldSeries ? factorValue(current.factor) : undefined) ?? factorValue(saved.groups?.[oldSeries])
      : undefined)
    ?? (previous ? factorValue(localStorage.getItem(base + "." + previous)) : undefined)
    ?? (previous && previous === inheritedKey ? factorValue(localStorage.getItem(base)) : undefined);
}

function groupFactors(quoteKey: string, group: Group, inheritedKey: string) {
  try {
    const saved = readSaved(quoteKey);
    return [...new Set(group.lines.map(line => savedLineFactor(quoteKey, saved, group.key, line, inheritedKey) ?? "1"))];
  } catch {
    return ["1"];
  }
}

export function legacyQuoteLineFactors(quoteKey: string, lines: DiscountLine[]) {
  const factors = new Map<string, number>();
  try {
    const saved = readSaved(quoteKey);
    const inherited = lines[0] ? legacyKey(lines[0]) : "";
    for (const group of groupDiscountLines(lines).groups) {
      for (const line of group.lines) {
        const factor = savedLineFactor(quoteKey, saved, group.key, line, inherited);
        if (factor !== undefined) factors.set(line.key, Number(factor));
      }
    }
  } catch {
    // Quotes may be opened without access to the old browser storage.
  }
  return factors;
}

function saveGroup(quoteKey: string, group: Group, factor: string) {
  const current = readSaved(quoteKey);
  const lines = { ...current.lines };
  for (const line of group.lines) lines[line.key] = { group: group.key, factor };
  localStorage.setItem(storageBase(quoteKey) + ".by-line", JSON.stringify({
    groups: { ...current.groups, [group.key]: factor },
    lines,
  }));
}

export function quoteLineFactors(quoteKey: string, lines: DiscountLine[]) {
  const { groups } = groupDiscountLines(lines);
  const inherited = lines[0] ? legacyKey(lines[0]) : "";
  return new Map(groups.flatMap(group => {
    const factors = groupFactors(quoteKey, group, inherited);
    return factors.length === 1 ? group.lines.map(line => [line.key, Number(factors[0])] as const) : [];
  }));
}

export function QuoteDiscountCard({ label, factorLabel, count, selected, value, mixed, disabled, canSave, onChange, onSave, feedback, saveLabel = "保存" }: {
  label: string; count?: number; selected?: boolean; value: string; mixed?: boolean;
  disabled?: boolean; canSave?: boolean; onChange: (value: string) => void; onSave?: () => void;
  feedback?: { text: string; failed: boolean }; saveLabel?: string; factorLabel?: string;
}) {
  const id = useId();
  const Card = onSave ? "form" : "div";
  const detail = [count === undefined ? "" : count + " 项明细", mixed ? "多值" : factorLabel].filter(Boolean).join(" · ");
  return <Card className="quote-discount-group" data-selected={selected || undefined}
    onSubmit={onSave ? event => { event.preventDefault(); if (canSave && !disabled) onSave(); } : undefined}>
    <div>
      <label htmlFor={id}>{label}</label>
      {detail && <small>{detail}</small>}
    </div>
    <div className="quote-discount-control">
      <input id={id} aria-label={label + "折扣系数"} className="tabular" type="number"
        inputMode="decimal" min="0" max="1" step="any" required value={value} disabled={disabled}
        placeholder={mixed ? "统一系数" : undefined} onChange={event => onChange(event.currentTarget.value)} />
      {onSave && <Button className="quote-discount-save" type="submit" size="sm" variant="secondary" disabled={disabled || !canSave}>{saveLabel}</Button>}
    </div>
    {feedback && <p className="quote-discount-feedback" role={feedback.failed ? "alert" : "status"}>{feedback.text}</p>}
  </Card>;
}

function DiscountRow({ quoteKey, group, selected, inheritedKey, onSaved }: {
  quoteKey: string; group: Group; selected: boolean; inheritedKey: string; onSaved?: () => void;
}) {
  const [edit, setEdit] = useState<string>();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const factors = groupFactors(quoteKey, group, inheritedKey);
  const multiple = factors.length > 1;
  const value = edit ?? (multiple ? "" : factors[0]);

  function save() {
    const factor = factorValue(value);
    if (factor === undefined) return;
    try {
      saveGroup(quoteKey, group, factor);
      setEdit(undefined);
      setFailed(false);
      setMessage(multiple ? "已统一该组的折扣系数。" : "折扣系数已保存。");
      onSaved?.();
    } catch {
      setFailed(true);
      setMessage("无法保存折扣系数。");
    }
  }

  return <QuoteDiscountCard label={group.label} count={group.lines.length} selected={selected}
    value={value} mixed={multiple} saveLabel={multiple ? "统一设置" : undefined}
    canSave={factorValue(value) !== undefined && (multiple || edit !== undefined)}
    onChange={value => { setEdit(value); setMessage(""); }} onSave={save}
    feedback={message ? { text: message, failed } : undefined} />;
}

export function QuoteProductDiscounts({ quoteKey, lines, selectedKey, onSaved }: Props) {
  const title = useId();
  const { groups, unresolved } = groupDiscountLines(lines);
  return <section className="quote-product-discount" aria-labelledby={title}>
    <h3 id={title}>折扣系数</h3>
    {groups.map(group => <DiscountRow key={group.key} quoteKey={quoteKey} group={group}
      inheritedKey={lines[0] ? legacyKey(lines[0]) : ""}
      onSaved={onSaved}
      selected={group.lines.some(line => line.key === selectedKey)} />)}
    {!lines.length && <p className="sel-muted">添加报价产品后可设置折扣系数。</p>}
    {unresolved > 0 && <p className="sel-muted">{unresolved} 项产品尚未匹配目录分类。</p>}
  </section>;
}

export function mountQuoteProductDiscounts(host: HTMLElement, props: Props) {
  const root = createRoot(host);
  root.render(<QuoteProductDiscounts {...props} />);
  return () => root.unmount();
}
