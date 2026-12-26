import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import { SpecForm, withCabinetUnit } from "./selection-specs";
import { explain, type Specs } from "./selection-api";
import "./quote-product-editors.css";

type InlineSelectionActions = {
  startOnSeries?: boolean;
  onSave: (fields: Specs) => Promise<void>;
  onAddAccessory: (fields: Specs) => Promise<void>;
  accessoryHref?: string;
  openAccessoryInitially?: boolean;
};

function InlineSelection({ initial, startOnSeries, onSave, onAddAccessory, accessoryHref, openAccessoryInitially }:
  InlineSelectionActions & { initial: Specs }) {
  const [fields, setFields] = useState(() => withCabinetUnit(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const initialAccessory = useRef(openAccessoryInitially);
  async function apply(action: (fields: Specs) => Promise<void>, next = fields) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action(next);
    } catch (cause) {
      setError(explain(cause));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!initialAccessory.current) return;
    initialAccessory.current = false;
    void apply(onAddAccessory);
  }, [onAddAccessory]);
  return <form className="quote-inline-selection arc-workbench-theme" aria-label="选型配置" onSubmit={event => { event.preventDefault(); void apply(onSave); }} noValidate>
    <fieldset disabled={busy}>
      <SpecForm fields={fields} savedFields={initial} onChange={next => {
        setFields(next);
        if (startOnSeries && next.series && next.series !== fields.series) void apply(onSave, next);
      }} readOnly={busy}
        mark={() => {}} preview={() => {}} canMark={false} problem={null} />
    </fieldset>
    {!startOnSeries && (accessoryHref
      ? <a className="button quote-inline-accessory-link" href={accessoryHref} target="_blank" rel="noopener">添加自制件</a>
      : <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void apply(onAddAccessory)}>添加自制件</Button>)}
    {error && <p role="alert">{error}</p>}
    {(!startOnSeries || error) && <Button type="submit" size="sm" loading={busy}>{startOnSeries ? "重试" : "保存选型"}</Button>}
  </form>;
}

export function mountInlineQuoteSelection(host: HTMLElement, initial: Specs, actions: InlineSelectionActions) {
  const root = createRoot(host);
  root.render(<InlineSelection initial={initial} {...actions} />);
  return () => root.unmount();
}
