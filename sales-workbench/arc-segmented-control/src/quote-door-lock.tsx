import { useEffect, useRef, useState, type RefObject } from "react";
import { Check } from "lucide-react";
import { TimedLoad } from "./quote-cost-progress";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import type { ModelContext } from "./price-library-api";
import { explain, previewQuoteAssembly, type AssemblyDoorLock, type AssemblyPreview, type DoorLockChoice, type Specs } from "./selection-api";
import { showQuoteToast } from "./quote-toast";

const notes: Record<DoorLockChoice, string> = {
  stock: "按门型和尺寸自动匹配",
  MS813: "每台 1 把",
  "MS813-pair": "每台 2 把",
  MS821: "配套锁杆随装配清单带入",
  none: "同时移除上下锁杆",
};

function difference(lock: AssemblyDoorLock) {
  if (lock.value === "stock") return "";
  if (lock.deltaCents == null) return "待补价";
  if (!lock.deltaCents) return "无差价";
  return (lock.deltaCents > 0 ? "+" : "−") + (Math.abs(lock.deltaCents) / 100).toFixed(2) + " 元/台";
}

export function QuoteDoorLock({ context, revision, fields, lock, trigger, invalid, disabled, onApply }: {
  context: ModelContext;
  revision: number;
  fields: Specs;
  lock: AssemblyDoorLock;
  trigger: RefObject<HTMLButtonElement | null>;
  invalid: Map<string, string>;
  disabled: boolean;
  onApply: (value: DoorLockChoice, result: AssemblyPreview) => void;
}) {
  const { quote, line } = context;
  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<DoorLockChoice>();
  const [error, setError] = useState("");
  const available = lock.options.some(option => option.value !== lock.value);
  const delta = difference(lock);

  useEffect(() => () => request.current?.abort(), [quote, line, revision, lock]);
  useEffect(() => {
    if (disabled || !available || open) return;
    function shortcut(event: KeyboardEvent) {
      if (event.repeat || event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
        event.defaultPrevented || event.key.toLowerCase() !== "l") return;
      const target = event.target;
      const button = trigger.current;
      if (!(target instanceof Element) || !button?.getClientRects().length ||
        target.closest("input,textarea,select,[contenteditable=true],[role=textbox],[role=combobox]") ||
        document.querySelector('dialog[open],[role=dialog][data-state=open],[role=menu],[role=listbox]')) return;
      const panel = button.closest(".sales-quote-side-panel") ?? button.closest(".price-materials");
      if (!panel?.contains(target) && !panel?.matches(":hover")) return;
      event.preventDefault();
      // Arc keeps collapsed content mounted. Reveal the row before restoring focus to it.
      button.closest(".assembly-standard")?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
      button.click();
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [open, available, disabled, trigger]);

  function close() {
    request.current?.abort();
    request.current = null;
    setPending(undefined);
    setOpen(false);
    setError("");
  }

  async function choose(value: DoorLockChoice) {
    if (!quote || !line || request.current || disabled || value === lock.value) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(value);
    setError("");
    try {
      const result = await previewQuoteAssembly(quote, line, revision, { ...fields, doorLock: value }, controller.signal);
      if (controller.signal.aborted) return;
      const issue = result.invalid.find(row => !invalid.has(row.id));
      if (issue) throw new Error(issue.reason);
      const next = result.doorLock;
      if (!result.ready || !next || next.value !== value) {
        throw new Error(result.message || "门锁适配已更新，请重新选择。");
      }
      onApply(value, result);
      setOpen(false);
      showQuoteToast({ tone: next.deltaCents === null ? "info" : "success",
        message: value === "stock" ? "已恢复随规格 · " + next.current : next.current + " · " + difference(next) });
    } catch (cause) {
      if (!controller.signal.aborted) setError(explain(cause));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(undefined);
      }
    }
  }

  return <>
    <Button type="button" ref={trigger} variant="ghost" size="sm" disabled={disabled || !available}
      aria-haspopup="dialog" aria-keyshortcuts="L" aria-label="换锁" title={available ? "更换标配门锁 (L)" : lock.reason}
      onClick={() => setOpen(true)}>换锁 <kbd>L</kbd></Button>
    {delta && <small>{delta}</small>}
    {!available && lock.reason && <small>{lock.reason}</small>}
    <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
      <DialogContent title="更换标配门锁" className="arc-workbench-theme assembly-lock-dialog"
        description="仅更改当前产品。按每台实际用量扣除原锁组，再计入新锁组。"
        closeLabel="关闭换锁" onCloseAutoFocus={event => {
          event.preventDefault();
          trigger.current?.focus({ preventScroll: true });
        }}>
        <div className="assembly-picker">
          <ul className="assembly-options" aria-label="可用锁型" aria-busy={Boolean(pending)}>
            {lock.options.map(({ value, label }) => {
              const current = value === lock.value;
              return <li key={value}>
                <button type="button" aria-label={label} aria-pressed={current}
                  disabled={disabled || Boolean(pending)} onClick={() => current ? close() : choose(value)}>
                  <span><strong>{label}</strong><small>{value === "stock" && current ? lock.current : notes[value]}</small></span>
                  {current ? <span className="assembly-price"><Check size={15} aria-hidden />当前</span> :
                    value === pending ? <small><TimedLoad compact label="匹配中" /></small> : null}
                </button>
              </li>;
            })}
          </ul>
          {error && <p role="alert">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
