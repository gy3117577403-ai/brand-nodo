import { experienceSeries } from "./price-series";
export { experienceSeries };

// Reports only use series identifiers. Keep the cabinet prices behind the catalogue API.
const catalogSeries = new Set(["AE", "JS", "JP", "JK", "JM", "JC", "JQ", "JP超宽柜", "JS超宽柜", "操作台"]);

export function catalogProductSeries(series?: string, model?: string) {
  const code = experienceSeries(series?.trim() || model?.trim().split(/[-_]/, 1)[0] || "");
  return catalogSeries.has(code) ? code : "";
}
