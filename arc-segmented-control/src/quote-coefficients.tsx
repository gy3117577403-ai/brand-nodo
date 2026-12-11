import { useState, type FormEvent } from "react";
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
  ["surface", "表面处理价格"],
  ["surfaceOrangePeel", "橘纹价格"],
  ["surfaceFlat", "平光价格"],
  ["thickness", "料厚补价系数"],
] as const;
type Values = Partial<Record<(typeof fields)[number][0], string>>;
const coefficientKey = (quoteId: string) => "nodo.quote.coefficients." + quoteId;

function read(storageKey: string): Values {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) || "{}");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    const record = stored as Record<string, unknown>;
    return Object.fromEntries(fields.flatMap(([name]) =>
      typeof record[name] === "string" ? [[name, record[name]]] : []
    ));
  } catch {
    return {};
  }
}

export function confirmedQuoteCoefficients(quoteId: string) {
  const key = coefficientKey(quoteId);
  try {
    if (localStorage.getItem(key) === null) return null;
    const values = read(key);
    return Object.fromEntries(fields.flatMap(([name]) => {
      const value = values[name];
      return value?.trim() && Number.isFinite(Number(value)) && Number(value) >= 0 ? [[name, Number(value)]] : [];
    }));
  } catch {
    return null;
  }
}

export function QuoteCoefficients({ quoteId, onPending }: { quoteId: string; onPending?: (pending: boolean) => void }) {
  const storageKey = coefficientKey(quoteId);
  const [saved, setSaved] = useState(() => read(storageKey));
  const [values, setValues] = useState(saved);
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState(false);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = read(storageKey);
    for (const [field] of fields) {
      if (values[field] !== saved[field]) next[field] = values[field] ?? "";
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaved(next);
      setValues(next);
      setFailed(false);
      setStatus("系数已保存。");
      onPending?.(false);
    } catch {
      setFailed(true);
      setStatus("无法保存系数，请重试。");
    }
  }

  return <form className="quote-coefficients arc-workbench-theme" aria-label="报价系数" onSubmit={save}>
    <div className="quote-coefficient-fields">
      {fields.map(([name, label]) => <Input label={label} key={name} type="number" inputMode="decimal"
        min={0} step="any" value={values[name] ?? ""} placeholder="—"
        onChange={event => {
          const next = { ...values, [name]: event.target.value };
          setValues(next);
          onPending?.(fields.some(([field]) => (next[field] ?? "") !== (saved[field] ?? "")));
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

export function mountQuoteCoefficients(host: HTMLElement, quoteId: string) {
  const root = createRoot(host);
  root.render(<QuoteCoefficients quoteId={quoteId} />);
  return () => root.unmount();
}
