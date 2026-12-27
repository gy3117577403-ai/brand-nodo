// JA and JE share the AE display category but keep their separate original row keys.
export function experienceSeries(series: string) {
  const code = series.trim().toUpperCase();
  return code === "JA" || code === "JE" ? "AE" : code;
}
