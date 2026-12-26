import { dateKey, type ReportPeriod, type ReportSection } from "./quote-report-data";

export type ReportComplaint = {
  id: string;
  issue?: string;
  customer: string;
  orderId?: string;
  owner: string;
  status: string;
  openedAt?: string;
  deadline: string;
  alertBucket?: string;
  alertLabel?: string;
  href: string;
};

const closed = "已结案";
const standardStatuses = ["待受理", "处理中", "待客户确认", closed];
const statusLabel = (status: string) => ["已关闭", "已完成", "完成", closed].includes(status)
  ? closed : status === "待验证" ? "待客户确认" : status;

export function complaintStatuses(rows: ReportComplaint[]) {
  return [...new Set([...standardStatuses, ...rows.map(row => statusLabel(row.status))])];
}

export function filterComplaints(rows: ReportComplaint[], period: ReportPeriod,
  since: string, today: string, customer: string, status: string) {
  return rows.filter(row => {
    const day = dateKey(row.openedAt);
    return (period === "all" || day >= since && day <= today) &&
      (!customer || row.customer === customer) && (!status || statusLabel(row.status) === statusLabel(status));
  });
}

export function summarizeComplaints(rows: ReportComplaint[]): ReportSection {
  const counts = new Map<string, number>();
  let overdue = 0;
  for (const row of rows) {
    const status = statusLabel(row.status);
    counts.set(status, (counts.get(status) ?? 0) + 1);
    if (status !== closed && row.alertBucket === "overdue") overdue++;
  }
  const closedCount = counts.get(closed) ?? 0;
  return {
    metrics: [["登记客诉", rows.length], ["待结案", rows.length - closedCount], ["逾期待结案", overdue], ["已结案", closedCount]],
    charts: [{
      title: "客诉状态分布", format: String,
      rows: complaintStatuses(rows).map(status => ({ key: status, label: status, value: counts.get(status) ?? 0 })),
    }],
    lead: {
      title: "客诉明细",
      columns: ["客诉编号", "问题", "客户", "关联订单", "处理状态", "客诉负责人", "登记日期", "处理截止时间", "预警"],
      rows: rows.map(row => ({
        key: row.id, href: row.href,
        cells: [row.id, row.issue || "—", row.customer || "—", row.orderId || "—", statusLabel(row.status), row.owner,
          dateKey(row.openedAt) || "—", row.deadline || "—",
          statusLabel(row.status) === closed ? "—" : row.alertBucket === "overdue" ? "逾期待结案" : row.alertLabel || "—"],
      })),
    },
  };
}
