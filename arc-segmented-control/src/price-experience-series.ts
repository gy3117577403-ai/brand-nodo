import experience from "./price-experience-data.json";

export function experienceSeries(series: string) {
  const code = series.trim().toUpperCase();
  return code === "JA" || code === "JE" ? "AE" : code;
}

const catalogSeries = new Set(experience.rows.map(row => experienceSeries(row.series)));

export function catalogProductSeries(series?: string, model?: string) {
  const code = experienceSeries(series?.trim() || model?.trim().split(/[-_]/, 1)[0] || "");
  return catalogSeries.has(code) ? code : "";
}
