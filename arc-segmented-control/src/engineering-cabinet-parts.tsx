import { Box, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "./arc/button/button";
import { Drawer } from "./arc/drawer/drawer";
import type { CabinetPart, EngineeringTask } from "./engineering-api";
import { modelKinds, type ModelKind, type PricePart } from "./price-library-api";
import { MaterialDrawer, type MaterialPicking } from "./quote-materials";

const groupLabels: Record<ModelKind, string> = { accessory: "附件", auxiliary: "辅料" };

function partStatus(part: CabinetPart, placed: boolean) {
  if (placed) return "已试装";
  return { draft: "待生成", placeable: "可试装", review: "待核对", unlinked: "待关联模型" }[part.state];
}

export function CabinetParts({ items, standard, editable, disabled, pending, meshParts, selectedPart, onSelect, onChange }: {
  items: CabinetPart[];
  standard: EngineeringTask["parts"]["standard"];
  editable: boolean;
  disabled: boolean;
  pending: boolean;
  meshParts: string[];
  selectedPart: string | null;
  onSelect: (part: string) => void;
  onChange: (parts: CabinetPart[]) => void;
}) {
  const [picking, setPicking] = useState<MaterialPicking & { replaceId?: string }>();
  const sequence = useRef(0);
  const opener = useRef<HTMLElement>(null);
  function openPicker(kind: ModelKind, trigger: HTMLElement, replaceId?: string) {
    opener.current = trigger;
    setPicking({ kind, replaceId, sequence: ++sequence.current });
  }

  function applyChoice(kind: ModelKind, choice: PricePart) {
    const existing = items.find(item => item.id === choice.id);
    const unchanged = existing?.perUnit === choice.perUnit && existing.version === choice.version;
    const replacement: CabinetPart = unchanged ? existing : {
      id: choice.id, kind, code: choice.code, name: choice.name, specification: choice.specification,
      version: choice.version, unit: choice.unit, perUnit: choice.perUnit,
      origin: "engineering", state: "draft", partId: null, note: "",
    };
    const replaced = picking?.replaceId ?? choice.id;
    const target = items.findIndex(item => item.id === replaced);
    const next = items.flatMap((item, index) => index === target ? [replacement]
      : item.id === choice.id ? [] : [item]);
    onChange(target >= 0 ? next : [...next, replacement]);
    setPicking(undefined);
  }

  return <section className="engineering-card eng-assembly" aria-labelledby="eng-assembly-title">
    <header className="eng-assembly-header">
      <h2 id="eng-assembly-title">选配装配</h2>
      {pending && <small role="status">待保存试案</small>}
    </header>
    {modelKinds.map(kind => {
      const rows = items.filter(item => item.kind === kind);
      const label = groupLabels[kind];
      return <section key={kind} className="eng-assembly-group" aria-label={label}>
        <div className="eng-assembly-heading">
          <h3>{label}</h3>
          {editable && <Button type="button" size="sm" variant="ghost" disabled={disabled}
            onClick={event => openPicker(kind, event.currentTarget)}><Plus size={14} aria-hidden="true" />添加{label}</Button>}
        </div>
        {rows.length ? <ul className="eng-assembly-list">{rows.map(part => {
          const placed = Boolean(part.partId && meshParts.includes(part.partId));
          const selected = placed && selectedPart === part.partId;
          const info = <><span className="eng-assembly-name">{part.name}</span>
            <small>{[part.code, part.specification, part.version ? "V" + String(part.version).padStart(2, "0") : ""]
              .filter(Boolean).join(" · ")}</small></>;
          return <li key={part.id} data-selected={selected || undefined}>
            <div className="eng-assembly-row">
              {placed ? <button type="button" className="eng-assembly-pick" aria-pressed={selected}
                aria-label={"定位" + part.name} onClick={() => onSelect(part.partId!)}>{info}</button>
                : <div className="eng-assembly-info">{info}</div>}
              <span className="eng-assembly-quantity">{part.perUnit} {part.unit || "件"} / 台</span>
            </div>
            <div className="eng-assembly-meta">
              <span className="eng-assembly-state" data-state={placed ? "placed" : part.state}>
                {partStatus(part, placed)}
              </span>
              <span>{part.origin === "sales" ? "销售选配" : "工程试配"}</span>
              {editable && <div className="eng-assembly-edit">
                <button type="button" aria-label={"调整" + part.name} disabled={disabled}
                  onClick={event => openPicker(kind, event.currentTarget, part.id)}>调整</button>
                <button type="button" aria-label={"移除" + part.name} disabled={disabled}
                  onClick={() => onChange(items.filter(item => item.id !== part.id))}>
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </div>}
            </div>
            {part.note && <p className="eng-assembly-note">{placed && <Box size={13} aria-hidden="true" />}{part.note}</p>}
          </li>;
        })}</ul> : <p className="eng-assembly-empty">{kind === "auxiliary" && standard.length ? "沿用原单标配" : "暂无选配"}</p>}
        {kind === "auxiliary" && standard.length > 0 && <details className="eng-assembly-standard">
          <summary>原单标配 <span>{standard.length} 项</span></summary>
          <ul>{standard.map((part, index) => <li key={(part.code || part.name) + index}>
            <span>{part.name}</span><span>{part.perUnit} {part.unit || "件"} / 台</span>
          </li>)}</ul>
        </details>}
      </section>;
    })}
    <Drawer open={Boolean(picking)} onOpenChange={open => { if (!open) setPicking(undefined); }}>
      <MaterialDrawer picking={picking} productUnit="台" addLabel="加入工程试案"
        onAdd={applyChoice} afterClose={() => opener.current?.focus({ preventScroll: true })} />
    </Drawer>
  </section>;
}
