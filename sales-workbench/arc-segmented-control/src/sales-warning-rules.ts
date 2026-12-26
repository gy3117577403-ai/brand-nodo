type WarningMode = "age" | "date" | "sla" | "schedule" | "buffer" | "review" | "info";

type WarningRule = {
  label: string;
  mode: WarningMode;
  basis: string;
  end?: string;
  yellow?: number;
  red?: number;
  duration?: number;
  unit?: "hour";
  late?: string;
  note?: string;
  suggested?: boolean;
};

export const warningRules = {
  complaint: { label: "客诉处理", mode: "sla", basis: "客诉登记时间", yellow: 1, duration: 2,
    late: "到处理截止时间仍未结案", end: "客诉结案。",
    note: "单据另有更早的处理截止时间时，按较早的期限预警。" },
  approval: { label: "审批", mode: "sla", basis: "进入待主管审核的时间", yellow: 2, duration: 8, unit: "hour",
    late: "到审批期限仍未反馈", end: "审核通过或退回后解除。",
    note: "按连续时间计算。重新送审后重新起算，直签合同从确认签章并进入待审核时起算。" },
  quote: { label: "待报价", mode: "age", basis: "报价资料登记时间", yellow: 3, red: 7,
    end: "报价实际发出，或转入输单、搁置。", note: "技术协同期间沿用原报价资料登记时间。" },
  sent: { label: "已报价", mode: "age", basis: "报价实际发出时间", yellow: 7, red: 14,
    end: "双方签章、登记输单或搁置，或已生成销售订单。", note: "议价和待签沿用报价发出时间。" },
  won: { label: "下单 · 签章后未下单", mode: "age", basis: "合同双方签章时间", yellow: 3, red: 7,
    end: "生成销售订单。", note: "生产看板的下单环节共用这项规则。" },
  shipment: { label: "待发货", mode: "age", basis: "实际入库日期", yellow: 3, red: 7,
    end: "待发数量清零。", note: "已入库且尚未发出的部分继续计时。" },
  invoice: { label: "待开票", mode: "age", basis: "整单最后一批实际发出时间", yellow: 7, red: 15,
    end: "剩余应开金额清零。", note: "分次开票期间继续按原时间计时。" },
  hold: { label: "搁置复查", mode: "review", basis: "进入搁置的时间", yellow: 30,
    end: "恢复跟进或结束记录。", note: "超过搁置阈值后提醒复查，输单结束计时。" },
  drawing: { label: "设计 · 出图", mode: "date", basis: "计划出图日期", yellow: 1,
    late: "超过计划出图日期仍未出图", end: "登记实际出图日期。" },
  schedule: { label: "排产", mode: "schedule", basis: "设计完成时间及最晚开工日期", yellow: 2,
    late: "到最晚开工日期仍未排产", end: "登记计划开工日期。", note: "优先采用生产计划员填写的日期，未填写时按交货日期减去计划工期倒推。" },
  materials: { label: "排产 · 齐套", mode: "buffer", basis: "预计齐套日期和计划开工日期的间隔", yellow: 2,
    late: "预计齐套日期晚于计划开工日期，或到计划开工日期实物仍未到位", end: "实物齐套复核通过。" },
  production: { label: "生产 · 交货日期", mode: "date", basis: "订单交货日期", yellow: 2,
    late: "到交货日期仍未完成，当天显示今日到期", end: "检验合格并实际入库。" },
  warehouse: { label: "入库", mode: "info", basis: "实际入库日期",
    note: "实际入库后开始待发货计时。质检和入库没有单独的预警阈值。" },
  lead: { label: "普通商机线索", mode: "date", basis: "下次跟进日", yellow: 1, suggested: true,
    late: "超过跟进日仍未跟进", end: "完成跟进或登记为正式报价。" },
  bid: { label: "投标截标", mode: "date", basis: "截标时间", yellow: 1, suggested: true,
    late: "到截标时间仍未提交", end: "登记投标提交或弃标。", note: "未提交时按截标时间在「通知」预警，开标当天另发提醒。" },
} satisfies Record<string, WarningRule>;

export type WarningRuleKey = keyof typeof warningRules;
export type WarningThreshold = { yellow: number; red?: number };

const storageKey = "nodo:sales-warning-rules:v1";
let storedThresholds: Partial<Record<WarningRuleKey, WarningThreshold & Pick<WarningRule, "unit">>> | undefined;

export const readWarningRule = (key: WarningRuleKey): WarningRule => warningRules[key];

export function validWarningThreshold(rule: WarningRule, value: WarningThreshold) {
  return rule.yellow !== undefined && Number.isInteger(value.yellow) && value.yellow >= 0 && value.yellow <= (rule.duration ?? 90) &&
    (rule.red === undefined || (value.red !== undefined && Number.isInteger(value.red) && value.red > value.yellow && value.red <= 180));
}

function settings() {
  if (storedThresholds) return storedThresholds;
  try { storedThresholds = JSON.parse(localStorage.getItem(storageKey) ?? "{}") ?? {}; }
  catch { storedThresholds = {}; }
  return storedThresholds!;
}

export function salesWarningThreshold(key: WarningRuleKey): WarningThreshold | undefined {
  const rule = readWarningRule(key);
  if (!rule || rule.yellow === undefined) return undefined;
  const saved = settings()[key];
  return saved && saved.unit === rule.unit && validWarningThreshold(rule, saved)
    ? { yellow: saved.yellow, red: saved.red } : { yellow: rule.yellow, red: rule.red };
}

export function bidDeadlineWarning(deadline?: string | null) {
  if (!deadline) return "";
  const remaining = Date.parse(deadline + ":00+08:00") - Date.now();
  if (remaining <= 0) return "已截标 · 未提交";
  return remaining <= (salesWarningThreshold("bid")?.yellow ?? 1) * 86_400_000 ? "截标临期" : "";
}

export function saveSalesWarningThreshold(key: WarningRuleKey, value: WarningThreshold) {
  const rule = readWarningRule(key);
  if (!validWarningThreshold(rule, value)) return false;
  const updated = { ...settings(), [key]: { ...value, unit: rule.unit } };
  try { localStorage.setItem(storageKey, JSON.stringify(updated)); }
  catch { return false; }
  storedThresholds = updated;
  window.dispatchEvent(new Event("nodo:sales-warning-rules-changed"));
  return true;
}

export function salesWarningSla(key: "approval" | "complaint") {
  const rule = readWarningRule(key);
  const threshold = salesWarningThreshold(key);
  if (rule.duration === undefined || !threshold) return undefined;
  const unitMs = rule.unit === "hour" ? 3_600_000 : 86_400_000;
  return { durationMs: rule.duration * unitMs, leadMs: threshold.yellow * unitMs };
}
