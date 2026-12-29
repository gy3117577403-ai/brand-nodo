import { bomKitRows, kitWords, kitRows } from "./assembly-kits";
import type { Sheet } from "./bom-data";
import type { EngineeringBomLine as Line } from "./engineering-bom-lines";

export const categories = ["全部", "自制件", "采购件", "配套件"] as const;

// Treat dimension separators and diameter symbols as equivalents without
// conflating letters in drawing numbers (e.g. AX) or dropping decimal points.
const normalize = (value: string) => value.normalize("NFKC").toLowerCase()
  .replace(/\s/g, "").replace(/[φø⌀]/g, "ø").replace(/(\d)[*x×✕✖](?=\d)/g, "$1×");

export function groupedBom(lines:Line[],sheet?:Sheet){
  const owners=new Map<string,string>();
  if(sheet)for(const {pair} of bomKitRows(sheet,sheet.rows)){
    if(pair)for(const item of pair.parts)owners.set(item.id,pair.key);
  }
  function owner(line:Line){
    if(line.depth)return;
    if(line.delivery?.kitKey)return line.delivery.kitKey;
    if(line.row)return owners.get(line.row.id);
    if(line.id.startsWith("kit/inner/") || line.delivery?.key.startsWith("kit/innerDoor/"))return "inner";
    // Early archives have no kit metadata. Only group an unambiguous pair
    // on the same host. Never group the loose rows of two separate kits.
    if(!sheet && line.delivery?.item)return "archived/"+line.delivery.area;
  }
  return kitRows(lines,line=>line,owner,(a,b)=>a.unit===b.unit&&a.category===b.category&&
    Number.isInteger(a.perUnit)&&a.perUnit>0&&a.perUnit===b.perUnit&&a.quantity===b.quantity&&
    a.delivery?.kitCount===b.delivery?.kitCount && a.delivery?.kitUnit===b.delivery?.kitUnit);
}

export const inCategory = (line:Line,category:string) => category==="全部" || line.category===category ||
  (category==="采购汇总" && (line.category==="采购件" || line.category==="配套件"));

export function bomResults(lines: Line[], category: string, query: string, pending: boolean) {
  const term = normalize(query);
  return lines.filter(line => {
    if (!inCategory(line,category)) return false;
    if (pending && !line.issues.length) return false;
    return !term || [line.name, line.code, kitWords(line.code), line.spec, line.row?.drawing, line.row?.modelCode,
      line.delivery?.name, line.delivery?.no, line.delivery?.mark, line.delivery?.area, line.delivery?.kind,
      line.delivery?.material, line.delivery?.kitName, line.delivery?.kitRole, line.source]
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
