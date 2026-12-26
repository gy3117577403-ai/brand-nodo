import type { Ref } from "react";
import { Plus } from "lucide-react";
import Button from "./arc/button/button";

type WorkspaceCreateButtonProps = {
  label: string;
  dialogId: string;
  onOpen: () => void;
  disabled?: boolean;
  disabledReason?: string;
  buttonRef?: Ref<HTMLButtonElement>;
};

export function WorkspaceCreateButton({ label, dialogId, onOpen, disabled = false, disabledReason, buttonRef }: WorkspaceCreateButtonProps) {
  return (
    <Button ref={buttonRef} className="arc-workbench-theme workspace-create-button"
      variant="primary" size="md" type="button" disabled={disabled}
      title={disabled ? disabledReason || "当前账号无权" + label : undefined}
      aria-haspopup="dialog" aria-controls={dialogId} onClick={onOpen}>
      <Plus size={16} aria-hidden="true" />
      {label}
    </Button>
  );
}
