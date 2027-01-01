import { useMemo, useState, type ReactNode } from "react";
import { Box, Check, Maximize2, Minimize2, RotateCcw } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { catalogCover } from "./catalog-preview";
import { assetUrl, type PriceRecord } from "./price-library-api";
import { MeshViewport } from "./price-model-viewer";
import { TimedLoad } from "./quote-cost-progress";
import type { AssemblyItem } from "./selection-api";

export type ModelPreview = {
  record: PriceRecord;
  poster?: string;
  origin: HTMLButtonElement;
};

// Only the assembly service decides which model and edition belong to this quote.
function previewRecord(item: AssemblyItem, name: string): PriceRecord {
  return {
    ...item, name, editable: false, category: "", effectiveFrom: "", note: "",
    modelCode: item.modelCode ?? "", modelStatus: item.meshUrl ? "available" : "no_mesh",
    meshUrl: item.meshUrl ?? null, imageUrl: item.imageUrl ?? null, image2x: item.image2x ?? null,
  };
}

export function AccessoryOption({ item, name, selected, disabled, choose, preview, children }: {
  item: AssemblyItem;
  name: string;
  selected: boolean;
  disabled: boolean;
  choose: () => void;
  preview: (model: ModelPreview) => void;
  children: ReactNode;
}) {
  const record = useMemo(() => previewRecord(item, name), [item, name]);
  const cover = useMemo(() => catalogCover(record) ?? (record.imageUrl && assetUrl(record.imageUrl)), [record]);
  const [failed, setFailed] = useState<string>();
  const poster = cover && cover !== failed ? cover : undefined;
  const available = Boolean(poster || record.meshUrl);
  const inspect = (origin: HTMLButtonElement) => preview({ record, origin, poster });
  return <li className="assembly-option">
    {available ? <button type="button" className="assembly-thumb" aria-label={"预览 " + name}
      aria-haspopup="dialog" onClick={event => inspect(event.currentTarget)}>
      {poster ? <img key={poster} src={poster} alt="" width={64} height={64} loading="lazy" decoding="async"
        onError={() => setFailed(poster)} /> : <Box size={20} aria-hidden />}
    </button> : <span className="assembly-thumb">暂无预览</span>}
    <button type="button" className="assembly-choose" aria-pressed={selected} disabled={disabled} onClick={choose}>
      <span className="assembly-option-label">
        <span className="assembly-pick-mark" aria-hidden>{selected && <Check size={12} strokeWidth={3} />}</span>
        <span><strong>{name}{item.formulaPending && <small className="option-formula-pending">待补公式</small>}</strong>
          <small>{[item.code, item.fittedSpec || item.specification].filter(Boolean).join(" · ")}</small></span>
      </span>
      {children}
    </button>
    {available && <Button type="button" variant="ghost" size="sm" className="assembly-inspect"
      aria-haspopup="dialog" onClick={event => inspect(event.currentTarget)}>查看预览</Button>}
  </li>;
}

export function AccessoryPreview({ preview, close, refresh }: {
  preview?: ModelPreview;
  close: () => void;
  refresh: () => void;
}) {
  const [wide, setWide] = useState(false);
  const record = preview?.record;
  const expand = <Button type="button" size="sm" variant="ghost" onClick={() => setWide(value => !value)}>
    {wide ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
    {wide ? "退出全屏" : "全屏查看"}
  </Button>;
  return <Dialog open={Boolean(preview)} onOpenChange={open => {
    if (!open) { setWide(false); close(); }
  }}>
    <DialogContent className="arc-workbench-theme assembly-model-dialog" data-wide={wide}
      title={record?.name ?? "模型预览"} closeLabel="关闭模型预览"
      description={record && [record.code, record.specification].filter(Boolean).join(" · ")}
      onEscapeKeyDown={event => {
        if (wide) { event.preventDefault(); setWide(false); }
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (preview?.origin.isConnected) preview.origin.focus({ preventScroll: true });
      }}>
      {preview && record && <div className="assembly-model-stage">
        {record.meshUrl ? <MeshViewport name={record.name} record={record} meshUrl={record.meshUrl}
          loadingIndicator={<TimedLoad compact label="正在加载三维模型" />}
          onRematch={() => { setWide(false); close(); refresh(); }}
          poster={preview.poster} emptyLabel="暂无三维模型" controls={(reset, ready) =>
            <div className="assembly-model-tools">
              <Button type="button" size="sm" variant="ghost" disabled={!ready} onClick={reset}>
                <RotateCcw size={15} aria-hidden />复位视角
              </Button>
              {expand}
            </div>} /> : <>
          <img src={preview.poster} alt={record.name} />
          <div className="assembly-model-tools">{expand}</div>
        </>}
      </div>}
    </DialogContent>
  </Dialog>;
}
