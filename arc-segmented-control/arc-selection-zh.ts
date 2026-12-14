import type { Plugin } from "vite";

// Localize the registry's fixed screen-reader copy without editing the vendored components.
const copy: Record<string, [string, string][]> = {
  "sortable-data-table": [
    ['"Select all rows"', '"选择本页全部"'],
    ['`Select ${String(row[columns[0]?.key as string] ?? key)}`', '`选择 ${String(row[columns[0]?.key as string] ?? key)}`'],
    ['selectedCount ? "selected"', 'selectedCount ? "项已选"'],
    ['>Clear selection<', '>清空选择<'],
  ],
  drawer: [['"Close drawer"', '"关闭详情"']],
  dialog: [['"Close dialog"', '"关闭弹窗"']],
  "date-picker": [
    ['`${label} calendar`', '`${label}日历`'],
    ['>Clear<', '>清除<'],
    ['`Selected ${formatter.format(value)}`', '`已选 ${formatter.format(value)}`'],
    ['"Choose a day"', '"请选择日期"'],
  ],
  calendar: [
    ['"Previous month"', '"上个月"'],
    ['"Next month"', '"下个月"'],
  ],
  "confirm-morph": [['"Cancelled"', '"已取消"']],
  "filter-toolbar": [
    ['"Back to fields"', '"返回筛选项目"'],
    ['"Active filters"', '"目录筛选"'],
    ['"Add filter"', '"筛选"'],
    ["No filters applied", "暂无筛选"],
    [">Clear all<", ">清空筛选<"],
    ['`Remove ${filter.label}${filter.value ? `: ${filter.value}` : ""}`', '`移除${filter.label}${filter.value ? ` ${filter.value}` : ""}`'],
    ['`Added ${text(filter)}`', '`已添加${text(filter)}`'],
    ['`Removed ${text(filter)}`', '`已移除${text(filter)}`'],
    ['`${filter.label} changed to ${filter.value ?? "any"}`', '`${filter.label}已改为${filter.value ?? "全部"}`'],
  ],
  combobox: [
    ['"Clear selection"', '"清除选择"'],
    ["`${label} options`", "`${label}选项`"],
  ],
  "search-field": [['"Clear search"', '"清空搜索"']],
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
