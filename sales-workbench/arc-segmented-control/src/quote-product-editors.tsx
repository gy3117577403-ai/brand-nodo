import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { SpecForm, withCabinetUnit } from "./selection-specs";
import { explain, type NewQuoteProduct, type Specs } from "./selection-api";
import "./quote-product-editors.css";

export function QuoteProductEntry({ open, initialName, draftName, onNameChange, disabled, onClose, onSave }: {
  open: boolean;
  initialName?: string;
  draftName?: string;
  onNameChange?: (name: string) => void;
  disabled?: boolean;
  onClose: () => void;
  onSave: (product: NewQuoteProduct) => Promise<void>;
}) {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(draftName ?? initialName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    setKey(crypto.randomUUID());
    if (initialName === undefined) setName(draftName ?? "");
    setError("");
    nameInput.current?.focus({ preventScroll: true });
    if (initialName !== undefined) nameInput.current?.select();
  }, [open, initialName]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || disabled) return;
    if (!name.trim()) {
      setError("请填写产品名称。");
      nameInput.current?.focus();
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave({ key, name: name.trim(), quantity: "1", unit: "件" });
      onClose();
    } catch (cause) {
      setError(explain(cause));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (!open) return null;
  return <form className="quote-product-entry arc-workbench-theme" aria-label={initialName === undefined ? "新增产品" : "重命名产品"} onSubmit={save}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing && !pending.current) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }} noValidate>
    <Input ref={nameInput} label={initialName === undefined ? "新增柜体产品" : "修改产品名称"}
      aria-label="产品名称" placeholder="输入产品名称" value={name} onChange={event => {
      setName(event.target.value); onNameChange?.(event.target.value); setError("");
    }} required maxLength={initialName === undefined ? 200 : 450} disabled={busy || disabled} aria-invalid={Boolean(error)} />
    {error && <p role="alert">{error}</p>}
    <div className="quote-product-entry-actions">
      <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onClose}>取消</Button>
      <Button type="submit" size="sm" loading={busy} disabled={disabled}>{initialName === undefined ? "添加" : "保存"}</Button>
    </div>
  </form>;
}

export function mountQuoteProductEntry(host: HTMLElement, onSave: (product: NewQuoteProduct) => Promise<void>) {
  const root = createRoot(host);
  let trigger: HTMLElement | null = null;
  let disposed = false;
  function render(open: boolean) {
    if (disposed) return;
    root.render(<QuoteProductEntry open={open} onSave={onSave} onClose={() => {
      render(false);
      if (trigger?.isConnected) {
        trigger.setAttribute("aria-expanded", "false");
        trigger.focus({ preventScroll: true });
      }
    }} />);
  }
  render(false);
  return {
    open(button: HTMLElement) {
      const input = host.querySelector("input");
      if (input) { input.focus(); return; }
      trigger = button;
      trigger.setAttribute("aria-expanded", "true");
      render(true);
    },
    dispose() { disposed = true; root.unmount(); },
  };
}

type InlineSelectionActions = {
  onSave: (fields: Specs) => Promise<void>;
  onAddAccessory: (fields: Specs) => Promise<void>;
  accessoryHref?: string;
  openAccessoryInitially?: boolean;
};

function InlineSelection({ initial, onSave, onAddAccessory, accessoryHref, openAccessoryInitially }:
  InlineSelectionActions & { initial: Specs }) {
  const [fields, setFields] = useState(() => withCabinetUnit(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const initialAccessory = useRef(openAccessoryInitially);
  async function apply(action: (fields: Specs) => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action(fields);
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
      <SpecForm fields={fields} savedFields={initial} onChange={setFields} readOnly={busy}
        preview={() => {}} hasDrawing={false} problem={null} />
    </fieldset>
    {accessoryHref
      ? <a className="button quote-inline-accessory-link" href={accessoryHref} target="_blank" rel="noopener">添加自制件</a>
      : <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void apply(onAddAccessory)}>添加自制件</Button>}
    {error && <p role="alert">{error}</p>}
    <Button type="submit" size="sm" loading={busy}>保存选型</Button>
  </form>;
}

export function mountInlineQuoteSelection(host: HTMLElement, initial: Specs, actions: InlineSelectionActions) {
  const root = createRoot(host);
  root.render(<InlineSelection initial={initial} {...actions} />);
  return () => root.unmount();
}
