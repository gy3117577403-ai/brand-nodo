import type { EngineeringBomLine as Line } from "./engineering-bom-lines";

export const categories = ["全部", "自制件", "采购件", "配套件"] as const;

// Treat dimension separators and diameter symbols as equivalents without
// conflating letters in drawing numbers (e.g. AX) or dropping decimal points.
const normalize = (value: string) => value.normalize("NFKC").toLowerCase()
  .replace(/\s/g, "").replace(/[φø⌀]/g, "ø").replace(/(\d)[*x×✕✖](?=\d)/g, "$1×");

export function bomResults(lines: Line[], category: string, query: string, pending: boolean) {
  const term = normalize(query);
  return lines.filter(line => {
    if (category !== "全部" && category !== line.category) return false;
    if (pending && !line.issues.length) return false;
    return !term || [line.name, line.code, line.spec, line.row?.drawing, line.row?.modelCode]
      .some(text => text && normalize(text).includes(term));
  });
}

export function bomStatus(line: Line) {
  const issue = line.issues[0];
  return issue && (/^[^，。、：·\s]{1,4}待核/.exec(issue)?.[0] ?? "待核");
}

export function bomAmount(value: number, unit: string) {
  return Number.isFinite(value) ? [String(value), unit].filter(Boolean).join(" ") : "—";
}
