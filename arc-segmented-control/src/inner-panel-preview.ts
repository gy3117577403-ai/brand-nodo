import type { PriceRecord } from "./price-library-api";
import profile from "./ae-linkage.json" with { type: "json" };

// The V1 DWG and PNG contain the old window and lock cut-outs. Keep them
// intact for archives. Only the catalogue shows the unmachined R5 panel.
const { codes, postRule } = profile.innerDoor;
export const innerPanelStock = { width: 540, height: 740, depth: 15, gauge: 1.5 };

export function blankInnerPanel(item: PriceRecord) {
  return postRule.panel.blank && item.kind === "accessory" && item.code === codes.leaf &&
    item.modelCode === codes.leaf && item.version === 1 && !item.customModel;
}

// Same front, top and right faces as the catalogue camera. A vector cover
// works at either DPR, including for roles with cover-only access, without
// fetching the protected mesh or creating WebGL contexts in the list.
function panelCover() {
  const { width, height, depth } = innerPanelStock;
  const point = (x: number, y: number, z: number) =>
    [214 + x * .387 + z * .19, 43 + y * .421 + x * .066 - z * .153].join(",");
  const a = point(0, 0, 0), b = point(width, 0, 0), c = point(width, height, 0), d = point(0, height, 0);
  const e = point(0, 0, depth), f = point(width, 0, depth), g = point(width, height, depth);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="432" viewBox="0 0 640 432"
      stroke="#445362" stroke-width="1.2" stroke-linejoin="round">
    <polygon fill="#c6d0da" points="${a} ${b} ${f} ${e}"/>
    <polygon fill="#798999" points="${b} ${f} ${g} ${c}"/>
    <polygon fill="#9ca9b3" points="${a} ${b} ${c} ${d}"/>
  </svg>`;
  return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
}
const cover = panelCover();
export function innerPanelCover(item: PriceRecord) {
  return blankInnerPanel(item) && (item.imageUrl || item.image2x || item.meshUrl) ? cover : undefined;
}

export function catalogModelNote(item: PriceRecord) {
  if (item.previewKind === "post03") return "铰链侧试装 · Z 型截面 50 × 30 × 16 mm，原图加工尺寸待核。";
  if (item.previewKind === "post0301") return "锁侧试装 · Z 型截面 45 × 30 × 16 mm。";
  return blankInnerPanel(item) ? item.modelNote?.replace("原四处面板窗口", "默认完整无孔") : item.modelNote;
}
