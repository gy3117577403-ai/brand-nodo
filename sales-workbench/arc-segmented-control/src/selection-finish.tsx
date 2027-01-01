import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, ChevronRight, CornerUpLeft } from "lucide-react";
import Button from "./arc/button/button";
import { TimedLoad } from "./quote-cost-progress";
import { finishMode, rememberMode, type FinishMode } from "./sales-continuation";

export function SelectionFinish({ actor, disabled, saving, confirmOnly, continuous, submit }: {
  actor: string; disabled: boolean; saving: boolean; confirmOnly: boolean; continuous: boolean;
  submit: (mode: FinishMode) => void;
}) {
  const [mode, setMode] = useState(() => finishMode(actor));
  const [open, setOpen] = useState(false);
  const choices = [
    { key: "stay", label: confirmOnly ? "确认选型" : "完成选型", icon: Check },
    { key: "next", label: "完成并继续下一项", icon: ChevronRight },
    { key: "return", label: "完成并返回工作台", icon: CornerUpLeft }
  ] as const;
  const selected = continuous ? choices.find(row => row.key === mode)! : choices[0];
  const main = <Button className="quote-primary-action" type="button" size="sm" variant="primary"
    disabled={disabled} aria-busy={saving} onClick={() => submit(selected.key)}>
    {saving ? <TimedLoad compact label="保存中" /> : selected.label}
  </Button>;
  if (!continuous) return main;
  return <div className="selection-finish">
    {main}
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" disabled={disabled} className="quote-primary-action" aria-label="选择完成后的操作">
          <ChevronDown size={14}/>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="desk-finish-menu" side="top" align="end" sideOffset={7} collisionPadding={10}
          aria-label="完成后的操作">
          {choices.map(({ key, label, icon: Icon }) => <button type="button" key={key} aria-pressed={mode === key}
            disabled={disabled} onClick={() => {
              rememberMode(actor, key); setMode(key); setOpen(false); submit(key);
            }}>
            <Icon size={15}/>{label}{mode === key && <Check size={14}/>}
          </button>)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </div>;
}
