export const productionFlow = [
  { lane: "cutting", label: "下料" },
  { lane: "bending", label: "折弯" },
  { lane: "welding", label: "焊接" },
  { lane: "assembly", label: "装配" }
] as const;

type WorkshopLane = typeof productionFlow[number]["lane"];
type PreparationLane = "sales" | "technical";
type FactoryLane = WorkshopLane | "quality";
export type OrderFlowLane = PreparationLane | FactoryLane;

interface OrderIdentity {
  id: string;
  customer: string;
  subject: string;
  quantity: number;
  due: string;
  amount: number;
}

interface PreparationOrder extends OrderIdentity {
  lane: PreparationLane;
  activity: string;
  next: string;
}

export interface ProductionOrder extends OrderIdentity {
  material: string;
  process: string;
  updated: string;
  steps: readonly { label: string; lane: FactoryLane }[];
  completed: number;
}

export type FlowOrder = PreparationOrder | ProductionOrder;

export const preparationExamples: readonly PreparationOrder[] = [
  {
    id: "SO-261204-001", customer: "清禾电气", subject: "低压配电箱配套", quantity: 12, due: "2026-12-16", amount: 46800,
    lane: "sales", activity: "待确认交付要求", next: "确认合同规格、数量与交付条件，确认后交技术审核。"
  },
  {
    id: "SO-261203-002", customer: "远岚设备", subject: "设备控制柜改型", quantity: 8, due: "2026-12-18", amount: 32800,
    lane: "technical", activity: "图纸与工艺评审", next: "核对客户图纸、孔位与物料清单，评审通过后交生产排程。"
  }
];

// The workbench preview has read-only manufacturing orders with their own source records.
export const productionOrders: readonly ProductionOrder[] = [
  {
    id: "MO-261203-001", customer: "泊汀成套", subject: "储能汇流箱体", material: "SUS304 · 2.0 mm",
    process: "激光切割 / 折弯 / 焊接", quantity: 18, due: "2026-12-08", amount: 86400,
    updated: "2026-12-03T10:35:00+08:00",
    steps: [{ label: "备料", lane: "cutting" }, { label: "激光切割", lane: "cutting" }, { label: "折弯", lane: "bending" },
      { label: "焊接", lane: "welding" }, { label: "终检", lane: "quality" }], completed: 2
  },
  {
    id: "MO-261202-002", customer: "岚泊工控", subject: "户外控制柜打样", material: "SGCC · 1.5 mm",
    process: "折弯 / 喷粉 / 装配", quantity: 5, due: "2026-12-05", amount: 12400,
    updated: "2026-12-03T09:58:00+08:00",
    steps: [{ label: "备料", lane: "cutting" }, { label: "折弯", lane: "bending" }, { label: "喷粉", lane: "assembly" },
      { label: "装配", lane: "assembly" }, { label: "终检", lane: "quality" }], completed: 3
  },
  {
    id: "MO-261202-003", customer: "砚栖机电", subject: "变频柜门板", material: "SPCC · 1.5 mm",
    process: "冲孔 / 折弯 / 喷粉", quantity: 42, due: "2026-12-12", amount: 75600,
    updated: "2026-12-02T16:44:00+08:00",
    steps: [{ label: "备料", lane: "cutting" }, { label: "冲孔", lane: "cutting" }, { label: "折弯", lane: "bending" },
      { label: "喷粉", lane: "assembly" }, { label: "终检", lane: "quality" }], completed: 1
  },
  {
    id: "MO-261201-004", customer: "屿澜电控", subject: "光伏并网柜底座", material: "Q235B · 3.0 mm",
    process: "激光切割 / 焊接 / 防腐处理", quantity: 24, due: "2026-12-09", amount: 56320,
    updated: "2026-12-02T11:38:00+08:00",
    steps: [{ label: "备料", lane: "cutting" }, { label: "激光切割", lane: "cutting" }, { label: "焊接", lane: "welding" },
      { label: "防腐处理", lane: "assembly" }, { label: "终检", lane: "quality" }], completed: 4
  }
];

export function currentProductionStep(order: ProductionOrder) {
  return order.steps[order.completed]?.label ?? "已完工";
}

export function currentOrderLane(order: FlowOrder): OrderFlowLane | undefined {
  return "lane" in order ? order.lane : order.steps[order.completed]?.lane;
}
