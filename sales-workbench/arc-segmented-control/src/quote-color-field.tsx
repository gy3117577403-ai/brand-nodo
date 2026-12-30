import { useEffect, useRef, useState } from "react";
import { Combobox } from "./arc/combobox/combobox";
import { workspaceLogin } from "./preview-account-switch";
import { workspaceApiOrigin } from "./selection-api";

const defaults = [
  ["RAL7035", "浅灰"], ["RAL7032", "灰"], ["RAL9005", "黑"], ["RAL9016", "白"], ["RAL5015", "蓝"],
].map(([code, name]) => ({ value: code, label: code + " · " + name }));
const colorKey = (value: string) => value.normalize("NFKC").replace(/\s+/g, "").toUpperCase();

type Choices = { saved: string[]; hidden: string[] };

export async function readChoices(change?: {action: "save" | "remove"; color: string}): Promise<Choices> {
  const reply = await fetch(workspaceApiOrigin + "/api/quote-color-options", change ? {
    method: "POST", headers: { "Content-Type": "application/json", "X-NODO-Request": "sales-workspace" },
    body: JSON.stringify(change),
  } : { cache: "no-store" });
  if (!reply.ok) throw new Error("色号选项暂时无法保存或读取。");
  return reply.json();
}

export function QuoteColorField({ value, disabled, invalid, onChange }: {
  value: string; disabled: boolean; invalid: boolean; onChange: (color: string) => void;
}) {
  const account = workspaceLogin()?.id;
  const available = Boolean(account) && !disabled;
  const [choices, setChoices] = useState<Choices>();
  const [error, setError] = useState("");
  // Keep the field in place while typing. Standard RAL codes fit beside the finish.
  const longColor = value.replace(/[^\x00-\x7f]/gu, "xx").length > 7;
  const [editingWide, setEditingWide] = useState<boolean>();
  const edited = useRef<string | undefined>(undefined);
  const changes = useRef(Promise.resolve());

  useEffect(() => {
    if (!account) return;
    let active = true;
    changes.current = changes.current.then(async () => {
      try {
        const result = await readChoices();
        if (active) setChoices(result);
      } catch {
        if (active) setError("色号历史暂时无法读取。");
      }
    });
    return () => { active = false; };
  }, [account]);

  const hidden = new Set(choices?.hidden.map(colorKey));
  const options = new Map(defaults.map(option => [colorKey(option.value), option]));
  for (const color of choices?.saved ?? []) {
    const key = colorKey(color);
    if (!options.has(key)) options.set(key, { value: color, label: color });
  }
  for (const key of hidden) options.delete(key);

  function change(action: "save" | "remove", color: string) {
    if (!available) return;
    changes.current = changes.current.then(async () => {
      try {
        setChoices(await readChoices({ action, color }));
        setError("");
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "色号选项暂时无法更新。");
      }
    });
  }
  function commit() {
    setEditingWide(undefined);
    const input = edited.current?.trim();
    edited.current = undefined;
    if (input && !options.has(colorKey(input))) change("save", input);
  }

  return <>
    {error && <small role="alert">{error}</small>}
    <Combobox label="色号" value={value} options={[...options.values()]} allowCustomValue autoComplete="off"
      className={(editingWide ?? longColor) ? "sel-long-color" : undefined} onFocus={() => setEditingWide(longColor)}
      placeholder="选择或输入" title={value || undefined} emptyMessage="输入色号后按回车或离开输入框保存"
      disabled={disabled} aria-invalid={invalid} maxLength={80}
      onValueChange={next => { edited.current = next; onChange(next); }}
      onBlur={commit} onCommitCustomValue={commit}
      onRemoveOption={available && choices ? option => {
        edited.current = undefined;
        change("remove", option.value);
      } : undefined} />
  </>;
}
