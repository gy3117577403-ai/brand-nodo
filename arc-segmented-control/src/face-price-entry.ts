import type { CostRule, FacePrice, FacePriceEntry, PriceRecord } from "./price-library-api";
import { complete, readDimension, sameDims, validDimension, validSale, type Dimensions } from "./material-cost.ts";

export const maxFaceRows = 500;
type InputRow = { line: number; cells: string[] };
type Sheet = { rows: InputRow[]; issue?: string };
export type CheckRow = {
  line: number; spec: string; sale: string; old?: string; archive: boolean;
  state: "新增" | "修改" | "未变化" | "待修正";
  issue: string;
};
export type FaceCheck = { rows: CheckRow[]; entries: FacePriceEntry[]; issue: string };

export function singleFace(rule: CostRule, values: Record<string, string>, sale: string): Sheet {
  return { rows: [{ line: 1, cells: [...rule.dimensions.map(k => values[k]?.trim() ?? ""), sale.trim()] }] };
}

function header(s: string) {
  return s.normalize("NFKC").toLowerCase().replace(/\s/g, "");
}
function dimensionTitle(s: string) {
  return header(s).replace(/^柜体/, "").replace(/(?:\(mm\)|mm|\(毫米\)|毫米)$/, "")
    .replace(/^([宽高深长厚])度$/, "$1");
}

// Excel copies fields separated by tabs. Preserve blank cells, especially an empty last price.
export function pasteFaces(rule: CostRule, source: string): Sheet {
  const fail = (issue: string): Sheet => ({ rows: [], issue });
  if (!rule.dimensions.length) return fail("此物料只有一个规格，请使用单项录入。");
  if (source.length > 512 * 1024) return fail("粘贴内容过长，请分批录入。");
  const rows = source.split(/\r\n?|\n/).map((text, i) => ({ line: i + 1, text }))
    .filter(r => r.text.trim() || r.text.includes("\t"))
    .map(r => ({ line: r.line, cells: r.text.split("\t").map(s => s.trim()) }));
  if (!rows.length) return fail("请粘贴要维护的尺寸和面价。");
  const columns = [...rule.dimensions, "面价"];
  const labels = rule.dimensions.map(dimensionTitle);
  const priceTitles = ["面价", "销售价"].flatMap(k => [k, k+"(元)", k+"(元/"+header(rule.unit)+")"]);
  const ids = rows[0].cells.map(value => priceTitles.includes(header(value)) ?
    labels.length : labels.indexOf(dimensionTitle(value)));
  if (ids.some(i => i >= 0)) {
    if (ids.length !== columns.length || ids.includes(-1) || new Set(ids).size !== ids.length)
      return fail("表头须各有一列"+columns.join("、")+"。请核对列名和单位。");
    rows.shift();
    if (!rows.length) return fail("只有表头，请补充规格和面价。");
    if (rows.length <= maxFaceRows) {
      const order = columns.map((_, i) => ids.indexOf(i));
      for (const row of rows) if (row.cells.length === columns.length) row.cells = order.map(i => row.cells[i]);
    }
  }
  if (rows.length > maxFaceRows) return fail("每次最多录入 500 个规格，请分批粘贴。");
  return { rows };
}

export function previewFaces(item: PriceRecord, rule: CostRule, sheet: Sheet): FaceCheck {
  const fail = (issue: string): FaceCheck => ({ rows: [], entries: [], issue });
  const binding = item.costRule, version = item.costRuleVersion, keys = rule.dimensions;
  if (item.priceHidden || !item.selectable || item.kind !== "accessory") return fail("此物料不支持维护面价。");
  if (item.facePriceIssue) return fail(item.facePriceIssue);
  if (!version || !binding || binding.rule !== rule.id || !rule.unit || item.unit !== rule.unit)
    return fail("公式或单位已变化，请重新打开物料核对。");
  if (sheet.issue) return fail(sheet.issue);
  if (!sheet.rows.length || sheet.rows.length > maxFaceRows) return fail("每批请录入 1 至 500 个规格。");
  if (!keys.length && sheet.rows.length !== 1) return fail("当前物料只能录入一个面价。");
  const material = binding.material ?? "";
  const keyOf = (dims: Dimensions) => JSON.stringify(keys.map(k => dims[k]));
  const previous = new Map<string, FacePrice | null>();
  for (const row of item.facePrices ?? []) {
    if (row.ruleVersion !== version || row.rule !== rule.id || row.unit !== rule.unit ||
        row.material !== material || !complete(rule, row.dims)) continue;
    const key = keyOf(row.dims);
    previous.set(key, previous.has(key) ? null : row);
  }
  const seen = new Map<string, number>();
  const entries: FacePriceEntry[] = [];
  const rows = sheet.rows.map(({ cells, line }): CheckRow => {
    const values = cells.slice(0, keys.length);
    const sale = cells[keys.length] ?? "";
    const spec = keys.length ? values.map(v => v || "—").join(" × ") : "当前成品";
    const invalid = (issue: string): CheckRow => ({ line, sale, spec, archive: false, issue, state: "待修正" });
    if (cells.length !== keys.length + 1) return invalid("应有 "+(keys.length + 1)+" 列，请核对空格和制表符");
    const dims = Object.fromEntries(keys.map((k, i) => [k, readDimension(values[i])]));
    const bad = keys.find(k => !validDimension(dims[k]));
    if (bad) return invalid(bad+"须大于 0 且不超过 100000 mm，最多三位小数");
    const key = keyOf(dims);
    const duplicate = seen.get(key);
    if (duplicate) return invalid("与第 "+duplicate+" 行规格重复");
    seen.set(key, line);
    const prior = previous.get(key);
    if (prior === null || (prior && !validSale(prior.sale))) return invalid("现有面价重复或无效，请核对档案");
    const archive = !prior && sameDims(rule, binding.cabinet ?? {}, dims) && validSale(item.salesPrice);
    const old = prior?.sale ?? (archive ? item.salesPrice! : undefined);
    if (!validSale(sale)) return { ...invalid(sale ? "面价须大于 0，整数最多十位、小数最多四位" : "请填写面价"), old, archive };
    const unchanged = !!prior && Number(prior.sale) === Number(sale);
    if (!unchanged) entries.push({
      id: item.id, revision: item.revision, rule: rule.id, ruleVersion: version, unit: rule.unit, material,
      dims, sale, faceRevision: prior?.revision ?? 0,
    });
    return { line, spec, old, archive, sale, issue: "", state: unchanged ? "未变化" : prior ? "修改" : "新增" };
  });
  const errors = rows.filter(r => r.issue);
  if (errors.length) return { rows, entries: [], issue: rows.length === 1 ? errors[0].issue :
    errors.length+" 行待修正。请核对第 "+errors[0].line+" 行起的提示，整批尚未保存。" };
  return { rows, entries, issue: entries.length ? "" : "面价没有变化，无需保存。" };
}
