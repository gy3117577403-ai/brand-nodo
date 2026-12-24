import type { Item } from "./material-directory";

// In the same order as the reviewed NODO 物料分类图. Display labels distinguish
// variants in the diagram only. Neither names nor assignments are written back.
type Reference = [Item["kind"], string, string, string, string?];
type Group = { name: string; members: Reference[] };
const boxes: Group = { name: "资料盒", members: [
  ["accessory", "JN-ATT-010", "A3 · 碳钢", "A3 资料盒", "A3 资料盒（碳钢）"],
  ["accessory", "JN-ATT-010-SS", "A3 · 304 不锈钢", "A3 资料盒", "A3 资料盒（304 不锈钢）"],
  ["accessory", "JN-ATT-011", "A4 · 碳钢", "A4 资料盒", "A4 资料盒（碳钢）"],
  ["accessory", "JN-ATT-011-SS", "A4 · 304 不锈钢", "A4 资料盒", "A4 资料盒（304 不锈钢）"],
  ["accessory", "FJ.A4", "270 × 230 × 30 mm · 冷轧板", "A4 资料盒"],
] };

// Keep the two finishes adjacent in the live tree, without overriding any assignment.
export const boxOrder = new Map(boxes.members.map(([, code], i) => [code, i]));
const proposal: Group[] = [
  { name: "吊装件", members: [
    ["accessory", "FJ.AE.DHJQB.50", "Φ50 × Φ13.5 × 2 mm", "吊环加强板"],
    ["auxiliary", "30315000020", "普钢配置", "吊环", "吊环（普钢配置）"],
    ["auxiliary", "30315000020", "不锈钢配置", "吊环", "吊环（不锈钢配置）"],
    ["auxiliary", "JN-AE-EYE-BOLT", "", "吊环 · 4568.000", "吊环 4568.000"],
  ] },
  { name: "密封件", members: [
    ["auxiliary", "30215000004", "通用", "AE 箱双门密封胶", "AE 箱双开门密封胶"],
  ] },
  { name: "底座", members: [
    ["accessory", "FJ.AE.DZ.500.100.250", "499 × 100 × 230 mm", "底座焊接总成", "焊接底座总成"],
    ["accessory", "FJ.AE.DZ.500.100.250.01", "499 × 100 × 228 mm", "底座焊件 1"],
    ["accessory", "FJ.AE.DZ.500.100.250.02", "499 × 100 × 228 mm", "底座焊件 2"],
    ["accessory", "FJ.AE.DZ.600.100.350.03", "180 × 80 × 1.5 mm", "底座盖板"],
    ["accessory", "JN-ATT-008", "标准规格", "活动底座"],
    ["accessory", "JN-FIXED-BASE", "标准规格", "固定底座"],
  ] },
  { name: "壁挂件", members: [
    ["accessory", "FJ.AE.HDXBGJ", "54 × 53 × 19 mm", "蝴蝶型壁挂件"],
    ["accessory", "FJ.AE.HDXBGJ.40", "54 × 59 × 47 mm", "蝴蝶型壁挂件 40", "蝴蝶型壁挂件（40）"],
    ["accessory", "JN-ATT-026", "标准规格", "壁挂件"],
    ["accessory", "JN-ATT-027", "标准规格", "重型壁挂件"],
  ] },
  { name: "脚轮", members: [
    ["accessory", "JN-ATT-037-GD-40-F", "GD-40-F", "福马轮", "福马轮 GD-40-F"],
    ["accessory", "JN-ATT-037-GD-60-F", "GD-60-F", "福马轮", "福马轮 GD-60-F"],
    ["accessory", "JN-ATT-037-GD-60-F-PEU", "GD-60-F-PEU", "福马轮", "福马轮 GD-60-F-PEU"],
    ["accessory", "JN-ATT-037-GD-60-F-PUS", "GD-60-F-PUS", "福马轮", "福马轮 GD-60-F-PUS"],
    ["accessory", "JN-ATT-037-GD-80-F", "GD-80-F", "福马轮", "福马轮 GD-80-F"],
    ["accessory", "JN-ATT-037-GD-100-F", "GD-100-F", "福马轮", "福马轮 GD-100-F"],
    ["accessory", "JN-ATT-037-GD-100-F-PEU", "GD-100-F-PEU", "福马轮", "福马轮 GD-100-F-PEU"],
    ["accessory", "JN-ATT-037-GD-100-F-PUS", "GD-100-F-PUS", "福马轮", "福马轮 GD-100-F-PUS"],
    ["accessory", "JN-ATT-037-GD-120-F", "GD-120-F", "福马轮", "福马轮 GD-120-F"],
    ["accessory", "JN-ATT-037-GD-120-F-PEU", "GD-120-F-PEU", "福马轮", "福马轮 GD-120-F-PEU"],
    ["accessory", "JN-ATT-037-GD-120-F-PUS", "GD-120-F-PUS", "福马轮", "福马轮 GD-120-F-PUS"],
    ["accessory", "JN-ATT-037-GD-150-F", "GD-150-F", "福马轮", "福马轮 GD-150-F"],
  ] },
  { name: "接地带", members: [
    ["auxiliary", "AE-REF-EARTH-200", "通用", "接地编织带 200 mm"],
    ["accessory", "JN-ATT-036-GREEN-YELLOW", "黄绿双色", "接地线 · 编织带", "接地编织带（黄绿双色）"],
    ["accessory", "JN-ATT-036-SILVER", "银色", "接地线 · 编织带", "接地编织带（银色）"],
  ] },
  { name: "柜门及配件", members: [
    ["accessory", "JN-ATT-023", "标准规格", "内门"],
    ["accessory", "AE04.600.800.02", "540 × 740 × 15 mm", "内门板"],
    ["accessory", "AE04.600.800.03", "45 × 740 × 30 mm", "内门立柱 03"],
    ["accessory", "AE04.600.800.03.01", "45 × 740 × 30 mm", "内门立柱 03.01"],
    ["accessory", "JN-ATT-025", "标准规格", "玻璃门"],
    ["accessory", "JN-ATT-047", "标准规格", "侧门"],
    ["accessory", "JN-ATT-050", "标准规格", "门加强筋"],
    ["accessory", "FJ.AE.ZJ.800", "710 × 63 × 38 mm · 冷轧板 2.0 mm", "支架"],
    ["accessory", "FJ.AE.ATZJ1", "498 × 69 × 46.5 mm", "凹凸支架 1"],
  ] },
  boxes,
  { name: "面板", members: [
    ["accessory", "FJ.AE.1UMB", "498 × 69 × 10 mm", "1U 面板"],
  ] },
  { name: "安装条", members: [
    ["accessory", "FJ.AE.AZT.477", "477 × 25 × 10 mm", "安装条", "安装条 477 mm"],
  ] },
  { name: "深度扩展轨", members: [
    ["accessory", "FJ.AE.KZG.187", "L187 · 35 mm · 孔距 25 mm", "AE 箱深度扩展轨 187", "AE 箱深度扩展轨 L187"],
    ["accessory", "FJ.AE.KZG.227", "L227 · 35 mm · 孔距 25 mm", "AE 箱深度扩展轨 227", "AE 箱深度扩展轨 L227"],
    ["accessory", "FJ.AE.KZG.277", "L277 · 35 mm · 孔距 25 mm", "AE 箱深度扩展轨 277", "AE 箱深度扩展轨 L277"],
    ["accessory", "FJ.AE.KZG.327", "L327 · 35 mm · 孔距 25 mm", "AE 箱深度扩展轨 327", "AE 箱深度扩展轨 L327"],
  ] },
  { name: "柜体板件", members: [
    ["accessory", "JN-ATT-001", "JP", "JP 控制柜侧板"],
    ["accessory", "JN-ATT-005-1935.200", "1935.200", "分段板", "分段板 1935.200"],
    ["accessory", "JN-ATT-048", "标准规格", "隔板"],
  ] },
  { name: "安装板", members: [
    ["accessory", "JN-ATT-002", "标准规格", "安装板"],
    ["accessory", "JN-ATT-024", "JK", "JK 安装板"],
    ["accessory", "JN-ATT-034", "标准规格", "填充安装板"],
  ] },
  { name: "立柱及横梁", members: [
    ["accessory", "JN-ATT-003-8612.750", "8612.750", "固定立柱", "固定立柱 8612.750"],
    ["accessory", "JN-ATT-003-8612.760", "8612.760", "固定立柱", "固定立柱 8612.760"],
    ["accessory", "JN-ATT-003-8612.780", "8612.780", "固定立柱", "固定立柱 8612.780"],
    ["accessory", "JN-ATT-004", "标准规格", "三排安装梁"],
  ] },
  { name: "承板及托盘", members: [
    ["accessory", "JN-ATT-029", "标准规格", "无孔承板"],
    ["accessory", "JN-ATT-030", "标准规格", "有孔承板"],
    ["accessory", "JN-ATT-031-4638.600", "4638.600", "电脑托盘", "电脑托盘 4638.600"],
    ["accessory", "JN-ATT-031-4638.800", "4638.800", "电脑托盘", "电脑托盘 4638.800"],
  ] },
  { name: "柜内照明", members: [
    ["accessory", "JN-ATT-009-LIGHT", "标准规格", "照明灯"],
    ["accessory", "FJ.AE.DZJ.400.60", "400 × 20 × 43.5 mm", "灯支架", "照明灯支架"],
  ] },
  { name: "行程开关", members: [
    ["accessory", "JN-ATT-009-LIMIT", "参考尺寸", "行程开关"],
    ["accessory", "FJ.JP.XCZJ.30", "61 × 66 × 30 mm", "行程开关支架"],
  ] },
  { name: "绑线条", members: [
    ["accessory", "JN-ATT-006", "标准规格", "绑线条"],
  ] },
  { name: "铜排", members: [
    ["accessory", "JN-ATT-049", "标准规格", "铜排"],
  ] },
  { name: "铰链", members: [
    ["accessory", "JN-ATT-014", "装配件", "铰链组件"],
    ["auxiliary", "30209000001", "普钢配置", "AE 箱铰链配件", "AE 箱铰链配件（普钢配置）"],
    ["auxiliary", "30209000001", "不锈钢配置", "AE 箱铰链配件", "AE 箱铰链配件（不锈钢配置）"],
    ["auxiliary", "30209000002", "长度 25 mm", "AE 箱铰链管", "AE 箱铰链管 25 mm"],
    ["auxiliary", "CL253-1", "叶片 35 × 37 · 孔距 23 × 22.5 mm", "铰链 CL253-1"],
    ["auxiliary", "JN-AE-HINGE", "", "铰链"],
    ["auxiliary", "JN-AE-HINGE-PLATE", "", "铰链安装片"],
  ] },
  { name: "并柜件", members: [
    ["accessory", "JN-ATT-022-4540.000", "4540.000", "并柜件", "并柜件 4540.000"],
    ["accessory", "JN-ATT-022-4582.000", "4582.000", "并柜件", "并柜件 4582.000"],
  ] },
  { name: "门提升器", members: [
    ["auxiliary", "TS015F3D001", "固定板 70 × 20 mm · 7 × 14 mm 长圆孔 · 孔距 50 mm", "门提升器 TS015"],
  ] },
  { name: "门限位器", members: [
    ["accessory", "JN-ATT-033", "标准规格", "门限位器"],
    ["auxiliary", "2519.000", "169 × 37.9 × 62.6 mm", "门限位 2519.000", "门限位器 2519.000"],
  ] },
  { name: "防雨顶", members: [
    ["accessory", "FJ.AE.FJD1.600.300", "660 × 60 × 330.1 mm", "防雨顶 FJD1"],
    ["accessory", "FJ.FYD.400.250", "410 × 50 × 270.1 mm", "防雨顶焊接总成", "焊接式防雨顶总成"],
    ["accessory", "FJ.FYD.400.250.01", "410 × 50 × 270.1 mm", "防雨顶板"],
    ["accessory", "FJ.FYD.400.250.02", "222 × 36 × 17 mm", "顶盖固定板"],
    ["accessory", "JN-ATT-028-2472.000", "不锈钢 · 2472.000", "防雨顶", "防雨顶 2472.000（不锈钢）"],
    ["accessory", "JN-ATT-028-2501.500", "钢制 · 2501.500", "防雨顶", "防雨顶 2501.500（钢制）"],
  ] },
  { name: "通风件", members: [
    ["accessory", "JN-ATT-012", "标准规格", "风机"],
    ["accessory", "JN-ATT-013", "标准规格", "过滤网"],
    ["accessory", "JN-ATT-032", "标准规格", "通风顶罩"],
  ] },
  { name: "门锁及锁杆", members: [
    ["auxiliary", "JN-MS705-1-STEEL", "普钢配置", "MS705-1 转舌锁", "MS705-1 转舌锁（普钢配置）"],
    ["auxiliary", "JN-MS705-1-STAINLESS", "不锈钢配置", "MS705-1 转舌锁", "MS705-1 转舌锁（不锈钢配置）"],
    ["auxiliary", "JN-MS713-3A-STEEL", "普钢配置", "MS713-3A 按钮锁", "MS713-3A 按钮锁（普钢配置）"],
    ["auxiliary", "JN-MS713-3A-STAINLESS", "不锈钢配置", "MS713-3A 按钮锁", "MS713-3A 按钮锁（不锈钢配置）"],
    ["auxiliary", "30102000002", "普钢配置", "MS813 小方锁", "MS813 小方锁（普钢配置）"],
    ["auxiliary", "30102000002", "不锈钢配置", "MS813 小方锁", "MS813 小方锁（不锈钢配置）"],
    ["auxiliary", "30104000002", "普钢配置", "MS821 大锁", "MS821 大锁（普钢配置）"],
    ["auxiliary", "30104000002", "不锈钢配置", "MS821 大锁", "MS821 大锁（不锈钢配置）"],
    ["auxiliary", "JN-MS830-STEEL", "普钢配置", "MS830 双门锁", "MS830 双门锁（普钢配置）"],
    ["auxiliary", "JN-MS830-STAINLESS", "不锈钢配置", "MS830 双门锁", "MS830 双门锁（不锈钢配置）"],
    ["auxiliary", "30199000155", "通用", "配套锁杆（155）"],
    ["auxiliary", "30199000156", "通用", "配套锁杆（156）"],
    ["auxiliary", "JN-AE-LOCK-ROD", "", "锁杆 · 大锁头", "锁杆（大锁头）"],
  ] },
];

export const actions = { split:"拆分", combine:"合并", rename:"更名", assign:"补分类", same:"不变", verify:"待核实" };
export type Adjustment = keyof typeof actions;
export type ReviewLeaf = {
  number: string; caption: string; code: string; specification: string; name: string;
  item?: Item; issue?: string; origin: string; action: Adjustment;
};
export type ReviewGroup = { id: string; name: string; leaves: ReviewLeaf[] };
export const norm = (text: string) => text.normalize("NFKC").trim().toLowerCase();
const signature = (kind: string, code: string, spec: string, name: string) =>
  JSON.stringify([kind, code, spec, name].map(s => s.normalize("NFKC").trim()));
const ordinal = (index: number) => String(index + 1).padStart(2, "0");

// Match independently of ordering and current classification. Several steel and
// stainless variants share a part number. A non-unique match is never a vote.
export function compareProposal(items: Item[]) {
  const matches = new Map<string, Item[]>();
  const size = new Map<string, number>();
  const expected = new Set<string>();
  for (const row of items) {
    const key = signature(row.kind, row.code, row.specification, row.name);
    const found = matches.get(key) ?? [];
    found.push(row);
    matches.set(key, found);
    const from = norm(row.category);
    size.set(from, (size.get(from) ?? 0) + 1);
  }
  const groups: ReviewGroup[] = proposal.map(({name: target, members}, index) => {
    const id = ordinal(index);
    const leaves = members.map<ReviewLeaf>(([kind, code, specification, name, caption = name], i) => {
      const key = signature(kind, code, specification, name);
      expected.add(key);
      const found = matches.get(key) ?? [];
      const item = found.length === 1 ? found[0] : undefined;
      const issue = item ? undefined : found.length ? "匹配到多项" : "未匹配";
      return { number:id + "-" + ordinal(i), name, caption, code, specification, item, issue,
        origin:item ? item.category || "未分类" : issue!, action:"verify" };
    });
    // Count by source first, so split-and-merged groups never double-count.
    const incoming = new Map<string, number>();
    for (const {item} of leaves) {
      if (!item) continue;
      const from = norm(item.category);
      incoming.set(from, (incoming.get(from) ?? 0) + 1);
    }
    for (const leaf of leaves) {
      if (!leaf.item) continue;
      const from = norm(leaf.item.category);
      leaf.action = !from ? "assign" : from === norm(target) ? "same"
        : incoming.get(from) !== size.get(from) ? "split"
        : incoming.size > 1 ? "combine" : "rename";
    }
    return { id, name:target, leaves };
  });
  const counts: Record<Adjustment, number> = {split:0, combine:0, rename:0, assign:0, same:0, verify:0};
  const leaves = groups.flatMap(g => g.leaves);
  for (const leaf of leaves) counts[leaf.action]++;
  const outside = items.filter(i => !expected.has(signature(i.kind,i.code,i.specification,i.name)));
  return {groups, counts, total:leaves.length, outside};
}
