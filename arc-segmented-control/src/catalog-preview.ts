import type { CabinetMesh } from "./engineering-board-geometry";
import type { PriceRecord } from "./price-library-api";
import { blankInnerPanel, innerPanelCover } from "./inner-panel-preview";
import { drawingPreview } from "./roof-drawing-mesh";
import { trialPartCover, trialPartPreview, type TrialSize } from "./trial-part-preview";

// Reuse the same presentation in the directory, the detail viewer and the
// geometry inspector. Never mutate the mesh cached for an assembled cabinet.
export function catalogMesh(source: CabinetMesh, item?: PriceRecord, size?: TrialSize) {
  const trial = item && trialPartPreview(source, item, size);
  return trial && trial !== source ? trial : drawingPreview(source);
}

// Geometry inspectors historically use the raw part for every other family.
export function inspectionMesh(source: CabinetMesh, item: PriceRecord) {
  return blankInnerPanel(item) ? drawingPreview(source) : trialPartPreview(source, item);
}

export function catalogCover(item: PriceRecord, size?: TrialSize) {
  return trialPartCover(item, size) ?? innerPanelCover(item);
}

export function missingPreview(item: PriceRecord) {
  if (item.modelStatus === "restricted") return "";
  if (item.previewKind === "jk") return "JK 专用图纸待核，暂无预览";
  if (item.previewKind === "gd60" && !item.meshUrl) return "GD-60 重建模型待接入";
  return "";
}

export function previewCaption(item: PriceRecord) {
  switch (item.previewKind) {
    case "post03": return "铰链侧 · 50 mm 试装";
    case "post0301": return "锁侧 · 45 mm 试装";
    case "gd60": return item.meshUrl ? "安装板按厂家二维图重建 · 沿用 GD-60-F 轮组 · 轮径 50 mm · 安装高度 82 mm" : "";
    case "gd100": return "原厂模型 · 轮径待核";
    default: return "";
  }
}
