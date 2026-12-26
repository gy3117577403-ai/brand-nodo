export type TableMode = "filter" | "time";
export type TableSort = { key: string; direction: "asc" | "desc" };
export const emptyTableValue = "\u0000";
const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

export function tableMode(label: string): TableMode | undefined {
  const title = label.trim().replace(/\s+/g, "").replace(/[（(].*?[）)]$/, "");
  if (/(?:日期|时间|时长|周期|天数|期限|有效期|时效|交期|截止|最近更新|最近登录|正式发送|月份|账龄|耗时|更新时间|创建于|最后修改)$/.test(title)
    || /^(?:年月|年度|季度|年度\/月度|起始月|到期日|计划开工日|出图截止日|实际到货日|下次跟进)$/.test(title)) return "time";
  if (/名称|编号|单号|合同号|报价号|发票号码|凭证号|工号|编码|型号|图号|人员|负责人|处理人|经办人|登记人|占用人|创建人|执行人|发布人|提交人|审批人|受理人|录入人|验证人|申请人|收货人|验收人|联系人|客户|项目|产品|物料|材料|材质|类别|类型|状态|环节|节点|阶段|渠道|结果|部门|角色|岗位|供应商|供方|系列|板件|纹理|表面处理|规格|地区|币种|型号|参数|行业|主营业务|班组|团队|分组|账号|用户|科目|来源|标签|级别|等级|姓名|客户意见|业务员|销售|采购|车型|图版|文件名|附件名|模板名|单据版本|报价版本|色号|品牌|终端|优先级|重点客户|发件人|收件人|结案人|协办人|销售内勤|负责.*人/i.test(title)
    && !/数量|单价|金额|订单额|比率|成交率|占比|平均|完成率|合计|总数|客户数|项目数|产品数|物料数|份数|含税|收货地址|送货地址/.test(title)) return "filter";
  if (/^(?:单号|ID|问题摘要|品名|单位|工序|明细|选择.*人)$/i.test(title)) return "filter";
  return undefined;
}

export function tableText(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value).trim().replace(/\s+/g, " ");
  return /^(?:[-—–]+|未登记|未填写|暂无)$/.test(text) ? "" : text;
}

export function tableValues(values: readonly unknown[]): string[] {
  const clean = [...new Set(values.map(tableText).filter(Boolean))];
  return clean.length ? clean : [emptyTableValue];
}

export function tableOptions(values: readonly string[]) {
  return [...new Set(values)].sort((a, b) => a === emptyTableValue ? 1 : b === emptyTableValue ? -1 : collator.compare(a, b))
    .map(value => ({ value, label: value === emptyTableValue ? "未填写" : value }));
}

export function tableTime(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (value instanceof Date) return Number.isFinite(value.valueOf()) ? value.valueOf() : undefined;
  const text = tableText(value);
  if (!text) return undefined;
  if (/^\d{1,4}(?:\.\d+)?$/.test(text)) return Number(text);
  if (/^\d{4}-\d{1,2}-\d{1,2}T/.test(text)) {
    const iso = Date.parse(text);
    if (Number.isFinite(iso)) return iso;
  }
  const date = text.match(/^(\d{4})[-/.年](\d{1,2})(?:[-/.月](\d{1,2})日?)?(?:[T ,，]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (date) {
    const [, year, month, day = "1", hour = "0", minute = "0", second = "0"] = date;
    return Date.UTC(+year, +month - 1, +day, +hour - 8, +minute, +second);
  }
  const shortDate = text.match(/^(\d{1,2})[-/月](\d{1,2})日?$/);
  if (shortDate) return Date.UTC(2000, +shortDate[1]! - 1, +shortDate[2]!);
  const period = text.match(/^(?:第\s*)?(\d{1,4})\s*(月|季|年)$/);
  if (period) return Number(period[1]) * (period[2] === "季" ? 3 : 1);
  const clock = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (clock) return (+clock[1]! * 3600 + +clock[2]! * 60 + Number(clock[3] || 0)) * 1000;
  const stages = { 天: 86400000, 日: 86400000, 小时: 3600000, 分钟: 60000, 秒: 1000 };
  const duration = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(天|日|小时|分钟|秒)/g)];
  if (duration.length) return duration.reduce((sum, match) => sum + Number(match[1]) * stages[match[2] as keyof typeof stages], 0);
  return undefined;
}

export function sortTableTime<T>(rows: T[], value: (row: T) => unknown, direction: TableSort["direction"]): T[] {
  return rows.map((row, index) => ({ row, index, value: tableTime(value(row)) })).sort((a, b) => {
    if (a.value === undefined || b.value === undefined) return a.value === b.value ? a.index - b.index : a.value === undefined ? 1 : -1;
    return (direction === "asc" ? a.value - b.value : b.value - a.value) || a.index - b.index;
  }).map(item => item.row);
}
