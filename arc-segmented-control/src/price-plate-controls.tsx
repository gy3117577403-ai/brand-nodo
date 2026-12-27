import { useRef, useState } from "react";
import Button from "./arc/button/button";
import { trialRange, trialPlate, validTrialSize, type TrialSize } from "./trial-part-preview";

export function PricePlateControls({ size, apply }: { size: TrialSize; apply: (next: TrialSize) => void }) {
  const [width, setWidth] = useState(String(size.width));
  const [height, setHeight] = useState(String(size.height));
  const h = useRef<HTMLInputElement>(null);
  const next = { width: Number(width), height: Number(height) };
  const valid = [width, height].every(s => /^\d+(?:\.\d+)?$/.test(s.trim())) && validTrialSize(next);
  const changed = size.width !== next.width || size.height !== next.height;
  const plate = trialPlate(size);
  function commit() {
    if (valid && changed) apply(next);
  }
  return <div className="pc-plate" role="group" aria-label="AE03 安装板试装">
    <div className="pc-plate-inputs">
      <strong>AE03</strong>
      {(["柜宽", "柜高"] as const).map((label, i) =>
        <label key={label}>{label}
          <input ref={i ? h : undefined} inputMode="decimal" autoComplete="off" value={i ? height : width}
            aria-label={label + "（mm）"} onChange={e => (i ? setHeight : setWidth)(e.target.value)}
            onFocus={e => e.currentTarget.select()} onKeyDown={e => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (i) commit();
              else h.current?.focus();
            }}/>
        </label>)}
      <span>mm</span>
      <Button type="button" size="sm" variant="secondary" disabled={!valid || !changed} onClick={commit}>更新预览</Button>
    </div>
    <span role="status">{valid
      ? <>板面 {plate.width} × {plate.height} × {plate.thickness} mm · {plate.slots} 个 M8 槽{plate.folded ? " · 折边 " + plate.lip + " mm 待核" : ""}{changed ? " · 尚未应用" : " · 仅试装"}</>
      : <>柜宽、柜高均需在 {trialRange.min}–{trialRange.max} mm 内，当前预览不变</>}</span>
  </div>;
}
