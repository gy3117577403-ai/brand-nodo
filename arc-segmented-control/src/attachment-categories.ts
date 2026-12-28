import type { MaterialCatalog, ModelKind, PriceRecord } from "./price-library-api";

// Supplies have their own product tree. A real part assignment still takes
// precedence if the directory has not caught up with a category change.
const supplyFolders: Record<ModelKind, Set<string>> = {
  accessory: new Set(["吊装与固定", "连接与固定"]),
  auxiliary: new Set(["吊装与固定", "安装与固定", "密封", "铰链与连接"]),
};

export const attachmentCategory = (item: PriceRecord) => item.purpose ?? item.category;

export function attachmentCategories(folders: MaterialCatalog["categories"], kinds: ModelKind[], actual: string[]) {
  const names = folders.filter(({ name, scope }) => kinds.some(kind =>
    (scope === "both" || scope === kind) && !supplyFolders[kind].has(name)
  )).map(folder => folder.name);
  return [...new Set([...names, ...actual.filter(Boolean)])];
}
