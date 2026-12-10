import { Scan } from "lucide-react";
import { Button } from "./arc/button/button";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Dialog, DialogContent } from "./arc/dialog/dialog";

export type HoleReviewRow = {
  id: number;
  title: string;
  reason: string;
  position?: string;
  kind: "confirm" | "frame" | "blocked";
};

export function HoleSaveReview({ open, name, nextName, rows, selected, ready, combined, limit, disabled, onSelected,
  onLocate, onResolve, onExclude, onSave, onClose, onCloseAutoFocus }: {
  open: boolean;
  name: string;
  nextName?: string;
  rows: HoleReviewRow[];
  selected: ReadonlySet<number>;
  ready: number;
  combined: number;
  limit: boolean;
  disabled: boolean;
  onSelected: (ids: Set<number>) => void;
  onLocate: (id: number) => void;
  onResolve: (id: number, purpose: "frame" | "opening") => void;
  onExclude: (id: number) => void;
  onSave: (includeReviewed: boolean) => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const eligible = rows.filter(row => row.kind === "confirm").map(row => row.id);
  const checked = eligible.filter(id => selected.has(id)).length;
  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <DialogContent className="arc-workbench-theme eng-theme eng-import-pending-dialog eng-import-save-review"
      title="核对本板孔组" closeLabel="关闭孔组核对"
      description={name + " · 可直接保存 " + ready + " 孔 · 待核对 " + rows.length + " 处"}
      onCloseAutoFocus={onCloseAutoFocus}>
      {eligible.length > 1 && <div className="eng-import-select-review">
        <Checkbox label="全选可确认轮廓" disabled={disabled}
          checked={checked === eligible.length ? true : checked > 0 ? "indeterminate" : false}
          onCheckedChange={value => onSelected(new Set(value === true ? eligible : []))} />
      </div>}
      <ul className="eng-import-save-list" aria-label="待核对轮廓">
        {rows.map(row => <li key={row.id}>
          {row.kind === "confirm" && <Checkbox aria-label={"纳入" + row.title} disabled={disabled}
            checked={selected.has(row.id)} onCheckedChange={value => {
              const ids = new Set(selected);
              if (value === true) ids.add(row.id);
              else ids.delete(row.id);
              onSelected(ids);
            }} />}
          <div className="eng-import-save-row-info">
            <strong>{row.title}</strong>
            {row.position && <small>{row.position}</small>}
            <span>{row.reason}</span>
          </div>
          <div className="eng-import-buttons">
            <Button size="sm" variant="ghost" disabled={disabled} aria-label={"定位" + row.title}
              onClick={() => onLocate(row.id)}><Scan size={14} aria-hidden="true" />定位</Button>
            {row.kind === "frame" && <>
              <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onResolve(row.id, "frame")}>用作板框</Button>
              <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onResolve(row.id, "opening")}>作为开口</Button>
            </>}
            {row.kind === "blocked" && <Button size="sm" variant="ghost" disabled={disabled}
              onClick={() => onExclude(row.id)}>排除轮廓</Button>}
          </div>
        </li>)}
      </ul>
      {limit && <p className="eng-import-error" role="alert">所选孔位超过单柜上限，请减少选中的待核对孔。</p>}
      <footer className="eng-import-pending-actions">
        {nextName && <small className="eng-import-save-next">保存后切到{nextName}</small>}
        {ready > 0 && <Button variant={checked ? "secondary" : "primary"} disabled={disabled}
          onClick={() => onSave(false)}>先保存 {ready} 孔</Button>}
        {eligible.length > 0 && <Button disabled={disabled || !checked || limit || combined <= ready}
          onClick={() => onSave(true)}>确认所选并保存 {combined} 孔</Button>}
        {!ready && !eligible.length && <Button variant="secondary" onClick={onClose}>返回图纸</Button>}
      </footer>
    </DialogContent>
  </Dialog>;
}
