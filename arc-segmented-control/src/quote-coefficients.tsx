import { useImperativeHandle, useState, type Ref } from "react";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import "./quote-coefficients.css";

const fields = [
  ["galvanized", "镀锌板价格"],
  ["carbonSteel", "碳钢价格"],
  ["stainless304", "不锈钢304价格"],
  ["stainless316", "不锈钢316价格"],
  ["materialDifference", "材料差价价格"],
  ["scrap", "废料系数"],
  ["labor", "人工折扣"],
  ["surface", "喷涂核算单价（元/㎡）"],
  ["surfaceOrangePeel", "橘纹喷涂核算单价（元/㎡）"],
  ["surfaceFlat", "平光喷涂核算单价（元/㎡）"],
  ["thickness", "料厚补价系数"],
] as const;
type Values = Partial<Record<(typeof fields)[number][0], string>>;
const defaults: Required<Values> = {
  galvanized: "4.55", carbonSteel: "4.20", stainless304: "16.00", stainless316: "32.40",
  materialDifference: "25.00", scrap: "1.20", labor: "1.00", surface: "26.00",
  surfaceOrangePeel: "26.00", surfaceFlat: "30.00", thickness: "10.00",
};
type Overrides = Values & Partial<Record<`surface:${string}`, string>>;
const surfaceField = (lineKey?: string) => lineKey ? `surface:${lineKey}` as const : "surface";

function resolved(values: Overrides, finish: string, lineKey?: string): Values {
  const fields = { ...defaults, ...values };
  const surface = values[surfaceField(lineKey)] ?? values.surface;
  fields.surface = surface ?? (finish === "无" ? "0.00" :
    finish === "平光" ? fields.surfaceFlat : fields.surfaceOrangePeel);
  return fields;
}

const coefficientKey = (quoteId: string) => "nodo.quote.coefficients." + quoteId;

function read(storageKey: string): Overrides {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) || "{}");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter(([name, value]) =>
      (fields.some(([field]) => name === field) || name.startsWith("surface:")) &&
      typeof value === "string" && value.trim() && Number.isFinite(Number(value)) && Number(value) >= 0
    ));
  } catch {
    return {};
  }
}

export function confirmedQuoteCoefficients(quoteId: string, finish = "", lineKey?: string) {
  const key = coefficientKey(quoteId);
  try {
    if (localStorage.getItem(key) === null) return null;
    const values = resolved(read(key), finish, lineKey);
    return Object.fromEntries(fields.flatMap(([name]) => {
      const value = values[name];
      return value?.trim() && Number.isFinite(Number(value)) && Number(value) >= 0 ? [[name, Number(value)]] : [];
    }));
  } catch {
    return null;
  }
}

export type QuoteCoefficientsHandle = { confirm: () => boolean };

export function QuoteCoefficients({ quoteId, finish = "", lineKey, onPending, onConfirmed, ref }: {
  quoteId: string; finish?: string; lineKey?: string; onPending?: (pending: boolean) => void;
  onConfirmed?: () => void; ref?: Ref<QuoteCoefficientsHandle>;
}) {
  const storageKey = coefficientKey(quoteId);
  const [saved, setSaved] = useState(() => read(storageKey));
  const [values, setValues] = useState(saved);
  const display = resolved(values, finish, lineKey);
  const fieldKey = (name: keyof Values) => name === "surface" ? surfaceField(lineKey) : name;
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState(false);

  function confirm() {
    if (Object.values(values).some(value => value?.trim() && (!Number.isFinite(Number(value)) || Number(value) < 0))) {
      setFailed(true);
      setStatus("请填写有效的非负系数。");
      return false;
    }
    const next = read(storageKey);
    for (const [field, value] of Object.entries(values) as [keyof Overrides, string][]) {
      if (value === saved[field]) continue;
      if (value.trim()) next[field] = value;
      else delete next[field];
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaved(next);
      setValues(next);
      setFailed(false);
      setStatus("系数已保存。");
      onPending?.(false);
      return true;
    } catch {
      setFailed(true);
      setStatus("无法保存系数，请重试。");
      return false;
    }
  }
  useImperativeHandle(ref, () => ({ confirm }));

  return <form className="quote-coefficients arc-workbench-theme" aria-label="报价系数" onSubmit={event => {
    event.preventDefault();
    if (confirm()) onConfirmed?.();
  }}>
    <div className="quote-coefficient-fields">
      {fields.map(([name, label]) => <Input label={label} key={name} type="number" inputMode="decimal"
        min={0} step="any" value={display[name] ?? ""} placeholder="—"
        onChange={event => {
          const next: Overrides = { ...values, [fieldKey(name)]: event.target.value };
          setValues(next);
          onPending?.((Object.keys(next) as (keyof Overrides)[]).some(field => next[field] !== saved[field]));
          setStatus("");
        }} />)}
    </div>
    <div className="quote-coefficient-actions">
      <Button type="button" size="sm" variant="secondary" onClick={() => { setValues(saved); setStatus(""); onPending?.(false); }}>取消</Button>
      <Button type="submit" size="sm" variant="primary">确定</Button>
    </div>
    <p className="quote-coefficient-status" role={failed ? "alert" : "status"}>{status}</p>
  </form>;
}

export function mountQuoteCoefficients(host: HTMLElement, quoteId: string, finish = "") {
  const root = createRoot(host);
  root.render(<QuoteCoefficients quoteId={quoteId} finish={finish} />);
  return () => root.unmount();
}
