import { TableColumnSettings, type ColumnSettingsConfig } from "./table-column-settings";

const commonColumns = [
  ["docCode", "单号", "记录编号", "待办单号"],
  ["customer", "客户", "客户名称"],
  ["next", "备注", "处理备注"],
  ["label", "状态", "当前环节", "业务状态"],
  ["waitingSince", "停滞时间", "停留时间"],
  ["owner", "处理人", "负责人", "经办人", "当前负责人"],
  ["updatedAt", "最近更新", "更新时间", "更新日期"],
  ["category", "业务类型", "单据类型"],
  ["version", "版本", "报价版本"],
  ["context", "业务内容", "办理内容"],
  ["project", "项目", "项目名称"],
  ["lineName", "产品名称", "产品", "明细名称"],
  ["amount", "单据金额", "金额"],
  ["deadlineAt", "截止时间", "截止日期", "截止日", "到期时间", "到期日期"],
  ["createdAt", "待办产生时间", "待办产生", "产生时间"],
  ["handledAt", "办理完成时间", "处理时间", "完成时间"],
  ["responsibility", "责任部门", "负责岗位", "处理岗位"],
  ["returnReason", "退回原因"],
] as const;

// 列设置与订单、客诉共用存储，业务页只过滤展示，不改写其他页面的偏好。
const businessField = (key: string) => key !== "next" && key !== "updatedAt";
export const systemColumns = commonColumns;
export const businessColumns = [
  ...commonColumns.slice(0, 2), ["deskSummary", "项目 / 产品", "业务摘要", "业务概览"] as const,
  ...commonColumns.slice(2).filter(([key]) => businessField(key))
];

export const relatedSystemColumns = [
  ["contractNumber", "合同编号", "合同", "合同单号", "合同号", "关联合同编号", "编号"],
  ["customerContractNumber", "客户合同编号", "合同", "客户合同号", "客户合同单号"],
  ["contractAmount", "合同金额", "合同", "合同总价", "金额"],
  ["signedOn", "合同签订日期", "合同", "签订日期", "签约日期", "合同签订时间"],
  ["orderNumber", "订单编号", "订单", "订单号", "订单单号", "关联订单", "编号"],
  ["orderAmount", "订单金额", "订单", "订单总价", "金额"],
  ["deliveryDue", "交货日期", "订单", "交期", "承诺交期", "承诺交货日期", "订单交期"],
  ["orderedOn", "订单确认日期", "订单", "下单日期", "订单确认时间"],
  ["quoteNumber", "报价编号", "报价", "报价单号", "报价号", "来源报价", "编号"],
  ["quoteAmount", "报价金额", "报价", "报价总额", "金额"],
  ["quoteValidUntil", "报价有效期", "报价", "报价到期日", "报价有效截止日期"],
] as const;

export const shipmentColumns = [
  ["deliveryDue", "交货日期"],
  ["contractNumber", "合同编号"],
  ["productOrderRegisteredAt", "产品订单登记时间"],
  ["productionOrderedQuantity", "生产下单数量"],
  ["qualityInspectedQuantity", "成品检验数量"],
  ["unshippedQuantity", "未发货数量"],
  ["shippedQuantity", "实际发货数量"],
  ["qualityCompletedAt", "成品检验完成时间"],
] as const;

const catalog = [
  ...systemColumns.map(([key, label, ...aliases]) => ({ key, label, area: "待办", aliases })),
  ...shipmentColumns.slice(2).map(([key, label]) => ({ key, label, area: "待发货", aliases: [] })),
  ...relatedSystemColumns.map(([key, label, area, ...aliases]) => ({ key, label, area, aliases })),
];
const businessCatalog = [...catalog.filter(({ key }) => businessField(key))
  .map(item => item.key === "waitingSince" ? { ...item, label: "等待时长", aliases: [...item.aliases, "停滞时间"] } : item),
  { key: "deskSummary" as const, label: "项目 / 产品", area: "待办", aliases: ["业务摘要", "业务概览"] }];
type SystemKey = typeof businessCatalog[number]["key"];
type BuiltInColumnKey = typeof businessColumns[number][0] | typeof shipmentColumns[number][0];
export type RelatedTodoFields = Partial<Record<typeof relatedSystemColumns[number][0] | typeof shipmentColumns[number][0], string | number>>;
export type TodoColumns = ColumnSettingsConfig<SystemKey, BuiltInColumnKey>;
export const defaultTodoColumns: TodoColumns = {
  shown: [...systemColumns.slice(0, 7).map(([key]) => key), "deskSummary"], removedSystemColumns: [], custom: [], values: {}, widths: {},
};

export const todoWidthLimits = (key: string) => key === "rowAction" ? { min: 134, max: 260 } : { min: 100, max: 800 };
export function clampTodoWidth(key: string, width: number) {
  const { min, max } = todoWidthLimits(key);
  return Math.min(max, Math.max(min, Math.round(width)));
}

const normalized = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
const oldBindings = {
  docCode: { "合同编号": "contractNumber", "订单编号": "orderNumber", "订单号": "orderNumber", "订单单号": "orderNumber",
    "报价编号": "quoteNumber", "报价单号": "quoteNumber", "报价号": "quoteNumber" },
  amount: { "合同金额": "contractAmount", "订单金额": "orderAmount", "报价金额": "quoteAmount" },
} satisfies Record<string, Record<string, SystemKey>>;

export function loadTodoColumns(key: string, shipment = false): TodoColumns {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(value?.shown) && Array.isArray(value.custom) && value.values) {
      const config: TodoColumns = value;
      const removedSystemColumns = Array.isArray(config.removedSystemColumns) ? config.removedSystemColumns : [];
      const removed = new Set<string>(removedSystemColumns);
      const widths = Object.fromEntries(Object.entries(config.widths ?? {})
        .filter(([, width]) => Number.isFinite(width))
        .map(([key, width]) => [key, clampTodoWidth(key, width)]));
      const shown = config.shown.filter(key => !removed.has(key));
      // Keep existing custom layouts. Offer the new summary once when there is no product column.
      if (!shipment && value.deskSchema !== 1 && !removed.has("deskSummary") && !shown.includes("deskSummary") && !shown.includes("lineName") &&
          !config.custom.some(column => column.source === "lineName" && shown.includes(column.id))) {
        shown.splice(shown.indexOf("customer") + 1, 0, "deskSummary");
      }
      return { ...config, widths, removedSystemColumns, shown, custom: config.custom.map(column => {
        const aliases: Record<string, SystemKey> | undefined = column.source === "docCode" || column.source === "amount"
          ? oldBindings[column.source] : undefined;
        const title = normalized(column.label);
        const source = aliases && Object.hasOwn(aliases, title) ? aliases[title] : column.source;
        const label = source === "lineName" && title === "产品" ? "产品名称"
          : source === "orderNumber" && ["订单号", "订单单号"].includes(title) ? "订单编号"
          : source === "quoteNumber" && ["报价单号", "报价号"].includes(title) ? "报价编号" : column.label;
        return { ...column, source, label };
      }) };
    }
  } catch { /* Storage may be disabled in the browser. */ }
  return shipment ? { ...defaultTodoColumns,
    shown: ["docCode", "customer", "label", "waitingSince", "lineName", ...shipmentColumns.map(([key]) => key)] }
    : defaultTodoColumns;
}

export function TodoColumnSettings({ config, shipment, businessQueue, showQuoteReason, onApply, onCancel }: {
  config: TodoColumns; shipment: boolean; businessQueue: boolean; showQuoteReason: boolean;
  onApply: (config: TodoColumns) => void; onCancel: () => void;
}) {
  const columns = businessQueue ? businessColumns : shipment ? [...systemColumns, ...shipmentColumns] : systemColumns;
  const displayColumns = showQuoteReason
    ? columns.map(([key, label]) => [key, key === "label" ? "原因" : key === "waitingSince" ? "等待时长" : label] as const)
    : businessQueue ? columns.map(([key, label]) => [key, key === "waitingSince" ? "等待时长" : label] as const) : columns;
  return <TableColumnSettings config={config} systemColumns={displayColumns} catalog={businessQueue ? businessCatalog : catalog}
    reorderable={businessQueue} onApply={onApply} onCancel={onCancel} />;
}
