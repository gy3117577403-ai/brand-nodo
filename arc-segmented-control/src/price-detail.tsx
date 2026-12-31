import type { ReactNode, Ref } from "react";
import { Dialog, DialogContent, type DialogContentProps } from "./arc/dialog/dialog";
import { UnitPrice } from "./price-catalog";
import { specificationLabel } from "./material-specification";
import { assetUrl, modelStatus, type PriceRecord } from "./price-library-api";
import type {TrialSize} from "./trial-part-preview";
import {KitViewport} from "./ae-kit-viewport";
import type {PriceGroup} from "./price-material-groups";
import { ModelViewer, previewKey } from "./price-model-viewer";
import "./price-library.css";

export function PriceDetailDialog({ open, onOpenChange, model, className, description, ...content }:
  DialogContentProps & { open: boolean; onOpenChange: (open: boolean) => void; model: boolean }) {
  const classes = ["arc-workbench-theme", "price-modal", model ? "price-modal-model" : "price-modal-rate", className];
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent {...content} className={classes.filter(Boolean).join(" ")} description={description}
      {...(description ? {} : { "aria-describedby": undefined })} />
  </Dialog>;
}

export function PriceModelDetail({ item, cover, viewportRef, traveling, children, detailKey, fixedSize, pair }: {
  pair?: PriceGroup&{paired:true};
  item: PriceRecord;
  cover?: string;
  detailKey?: string;
  fixedSize?: TrialSize;
  viewportRef?: Ref<HTMLDivElement>;
  traveling?: boolean;
  children: ReactNode;
}) {
  const thumbnail = item.image2x || item.imageUrl;
  const poster = cover || (thumbnail ? assetUrl(thumbnail) : undefined);
  return <div className="price-detail-columns">
    {pair?<KitViewport key={pair.kitId} pair={pair} viewportRef={viewportRef} traveling={traveling}/>:<ModelViewer key={previewKey(item)} item={item} fixedSize={fixedSize} viewportRef={viewportRef} poster={poster} traveling={traveling} inspect />}
    <section key={detailKey} className="price-detail-info" aria-label="型号与报价">{children}</section>
  </div>;
}

export function PriceFacts({ item, compact = false }: { item: PriceRecord; compact?: boolean }) {
  const facts = item.kind === "sheet" ? [
    ["板材类别", item.code ? item.category : ""],
    ["密度", item.density ? item.density + " g/cm³" : "待补"],
    ["来料状态或镀层", item.supplyCondition ?? ""],
  ] : [
    ["采购规格", specificationLabel(item)],
    ["模型版次", item.version ? [item.modelCode !== item.code ? item.modelCode : "", "V" + String(item.version).padStart(2, "0")].filter(Boolean).join(" · ") : ""],
  ];
  if (!compact) facts.push(
    ["工程状态", item.modelStatus === "pending" ? modelStatus.pending : ""],
    ["价格性质", item.basis],
    ["生效日期", item.effectiveFrom],
    ["取价依据", item.note],
  );
  return <div className="price-facts">
    <span className="price-facts-label">核算单价</span>
    <UnitPrice item={item} />
    <dl>{facts.filter(([, value]) => compact || value).map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}</dl>
  </div>;
}
