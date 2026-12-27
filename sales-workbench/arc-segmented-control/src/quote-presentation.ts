// Quote snapshots use W × D × H. Only transform the display of a cabinet size.
export function cabinetSpecification(spec?: string, kind?: string) {
  if (!spec || (kind && kind !== "cabinet")) return spec;
  return spec.replace(/^(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)(\s*mm)?$/i, "$1 × $3 × $2$4");
}

export function discountLabel(raw?: string | number | null) {
  const n = Number(raw);
  if (raw == null || String(raw).trim() === "" || !Number.isFinite(n) || n < 0 || n > 1) return "";
  if (n === 1) return "不打折";
  if (n === 0) return "零折";
  return (Number.isInteger(n * 10) ? "一二三四五六七八九"[n * 10 - 1] : Number((n * 10).toFixed(6))) + "折";
}
