import { Check, Funnel } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import "./table-column-filter.css";

type FilterOption = { value: string; label: string };

export function TableColumnFilter({ label, allLabel, options, value, onChange, showLabel = true }: {
  label: string;
  allLabel: string;
  showLabel?: boolean;
  options: readonly (string | FilterOption)[];
  value: string;
  onChange: (value: string) => void;
}) {
  const items = [{ value: "", label: allLabel }, ...options.map(option =>
    typeof option === "string" ? { value: option, label: option } : option)];
  const selected = items.find(item => item.value === value);
  const accessibleLabel = "筛选" + label;

  return <span className="table-column-filter-heading">
    {showLabel && <span>{label}</span>}
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="table-column-filter-trigger" aria-label={accessibleLabel}
          title={value && selected ? label + "：" + selected.label : accessibleLabel} aria-pressed={Boolean(value)}
          data-nav="head">
          <Funnel size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="table-column-filter-menu arc-workbench-theme" align="start" sideOffset={5}
          collisionPadding={12} aria-label={accessibleLabel}>
          <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
            {items.map(item => <DropdownMenu.RadioItem key={item.value} value={item.value} textValue={item.label}>
              <span>{item.label}</span>
              <DropdownMenu.ItemIndicator><Check size={15} aria-hidden="true" /></DropdownMenu.ItemIndicator>
            </DropdownMenu.RadioItem>)}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  </span>;
}
