// Quote snapshots use W × D × H. Only transform the display of a cabinet size.
export function cabinetSpecification(spec?: string, kind?: string) {
  if (!spec || (kind && kind !== "cabinet")) return spec;
  return spec.replace(/^(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)(\s*mm)?$/i, "$1 × $3 × $2$4");
}

export function discountLabel(raw?: string | number | null) {
  const n = Number(raw);
  if (raw == null || String(raw).trim() === "" || !Number.isFinite(n) || n < 0 || n > 1) return "";
  return String(n);
}
