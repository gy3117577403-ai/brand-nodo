import type { Plugin } from "vite";

// Localize the registry's fixed screen-reader copy without editing the vendored components.
const copy: Record<string, [string, string][]> = {
  combobox: [
    ['"Clear selection"', '"清除选择"'],
    ["`${label} options`", "`${label}选项`"],
  ],
  "number-field": [
    ['`${toward > 0 ? "Increase" : "Decrease"} ${label}`', '`${toward > 0 ? "增加" : "减少"}${label}`'],
    [
      '`${noteEdge > 0 ? "Max" : "Min"} ${spoken(noteLimit)}`',
      '`${noteEdge > 0 ? "最大" : "最小"} ${spoken(noteLimit)}`',
    ],
    [
      '`${spoken(clamped)}, ${limit > 0 ? "maximum" : "minimum"}`',
      '`${spoken(clamped)}，${limit > 0 ? "最大值" : "最小值"}`',
    ],
  ],
};
export function translateSelection(): Plugin {
  return {
    name: "nodo-selection-zh-cn",
    enforce: "pre",
    transform(code, id) {
      const slug = /\/arc\/([^/]+)\/[^/]+\.tsx$/.exec(id)?.[1];
      if (!slug || !copy[slug]) return;
      for (const [source, translation] of copy[slug]) code = code.replaceAll(source, translation);
      return { code, map: null };
    },
  };
}
