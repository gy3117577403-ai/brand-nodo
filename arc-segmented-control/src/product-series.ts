import snapshot from "./quote-product-catalog.json";
import { productCatalog, type CatalogProduct, type Specs } from "./selection-api";

type SeriesOption = {
  value: string;
  label: string;
  products: CatalogProduct[];
  variant: string;
};

const seriesOrder = [
  "JA", "JC:STANDARD", "JC:LUXURY", "JE", "JK", "JM", "JP", "JP_WIDE", "JQ", "JS", "JS_WIDE", "OP_TABLE",
];
const legacyAe = "AE（历史产品）";

export function seriesOptions(products: CatalogProduct[]) {
  const groups = new Map<string, SeriesOption>();
  const names = new Map(Object.entries({ OP_TABLE: "操作台", JP_WIDE: "JP WIDE", JS_WIDE: "JS WIDE" }));
  for (const product of products) {
    const { product_code: code, product_name: name } = product;
    if (code === "JC_EXP") {
      groups.set("JC:STANDARD", { value: "JC:STANDARD", label: "JC 标配型", products: [product], variant: "STANDARD" });
      groups.set("JC:LUXURY", { value: "JC:LUXURY", label: "JC 豪华型", products: [product], variant: "LUXURY" });
      continue;
    }
    const key = code.replace(/_(?:SINGLE|DOUBLE|EXP)$/, "");
    const isGroup = seriesOrder.includes(key);
    const value = isGroup ? key : code;
    const group = groups.get(value) ?? { value, label: names.get(key) ?? (isGroup ? key : name), products: [], variant: "" };
    group.products.push(product);
    groups.set(value, group);
  }
  return [...seriesOrder.map(key => groups.get(key)).filter(item => item !== undefined),
    ...[...groups.values()].filter(item => !seriesOrder.includes(item.value))];
}

export const snapshotSeries = seriesOptions(snapshot.items);
let currentSeries = snapshotSeries;
let pending: Promise<SeriesOption[]> | undefined;

export function loadSeries() {
  pending ??= productCatalog().then(products => {
    currentSeries = seriesOptions(products);
    return currentSeries;
  }).finally(() => { pending = undefined; });
  return pending;
}

export function usesCombinedDoorField(series?: string) {
  return series === "JA" || series === "JE";
}

export function selectedSeries(fields: Pick<Specs, "series" | "model">, options = currentSeries) {
  const explicit = fields.series;
  if (explicit) return options.find(item => item.value === explicit && (!fields.model ||
    (explicit === "JA" && fields.model === "JA_DOUBLE") ||
    item.products.some(product => product.product_code === fields.model)));
  const code = fields.model.trim().toUpperCase();
  if (code === "JA_DOUBLE") return options.find(option => option.value === "JA");
  return code && options.find(option => option.products.some(product => {
    if (product.product_code === "JC_EXP") {
      const variant = /-2$/.test(code) ? "STANDARD" : /-1$/.test(code) ? "LUXURY" : "";
      return variant === option.variant && product.models.includes(code);
    }
    return product.product_code === code || product.models.includes(code);
  })) || undefined;
}

export function seriesLabel(fields: Specs, options = currentSeries) {
  return selectedSeries(fields, options)?.label ??
    (fields.series ? fields.series + "（历史产品）" :
      fields.kind === "cabinet" ?
        (!fields.model || /^AE(?:-|$)/i.test(fields.model) ? legacyAe : fields.model + "（历史产品）") : "");
}

export function catalogModel(option: SeriesOption, frontDoor: string) {
  if (usesCombinedDoorField(option.value)) {
    if (frontDoor === "DOUBLE") return option.value + "_DOUBLE";
    if (["SINGLE", "LEFT_SINGLE", "RIGHT_SINGLE"].includes(frontDoor)) return option.value + "_SINGLE";
  }
  const match = frontDoor && option.products.find(product => product.product_code.endsWith("_" + frontDoor));
  if (match) return match.product_code;
  if (option.products.length !== 1) return "";
  const code = option.products[0].product_code;
  return !frontDoor || !/_(?:SINGLE|DOUBLE)$/.test(code) || code.endsWith("_" + frontDoor) ? code : "";
}
