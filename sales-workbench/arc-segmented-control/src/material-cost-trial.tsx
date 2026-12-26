import { useState } from "react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import type { CostLibrary, CostBinding, CostStep } from "./price-library-api";

// Evaluate only arithmetic tokens. Workbook text is for display, never executable.
function compute(step: CostStep, values: Map<string, number>) {
  const stack: number[] = [];
  for (const token of step.tokens) {
    if (typeof token === "number") stack.push(token);
    else if (values.has(token)) stack.push(values.get(token)!);
    else {
      if (stack.length < 2) return NaN;
      const b = stack.pop()!, a = stack.pop()!;
      switch (token) {
        case "+": stack.push(a + b); break;
        case "-":
          if (step.unit !== "元" && a < b) return NaN;
          stack.push(a - b);
          break;
        case "*": stack.push(a * b); break;
        case "/": stack.push(a / b); break;
        default: return NaN;
      }
    }
  }
  const n = stack[0];
  if (stack.length !== 1 || !Number.isFinite(n) || n < 0) return NaN;
  // Monetary components round separately. Weight and area retain full precision.
  return step.unit === "元" ? Math.round((Math.round(n * 1e8) / 1e8 + 1e-9) * 100) / 100 : n;
}

type Props = { library: CostLibrary; initial: CostBinding; close: () => void };

export function MaterialCostTrial({ library, initial, close }: Props) {
  const [id, setId] = useState(initial.rule);
  const [material, setMaterial] = useState(initial.material);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const rule = library.rules.find(r => r.id === id) ?? library.rules[0];
  const rate = library.materials.find(m => m.code === material) ?? library.materials[0];
  const metal = rule.steps.some(s => s.tokens.includes("材质密度"));
  const sprayed = rule.steps.some(s => s.label === "喷塑面积" && s.expression !== "0");
  const values = new Map<string, number>([["材质密度", rate.density], ["材质单价", rate.price], ["喷塑单价", rate.spray]]);
  const cabinet = initial.rule === rule.id ? initial.cabinet : undefined;
  const dimension = (key: string) => inputs[key] ?? cabinet?.[key] ?? rule.defaults[key] ?? "";
  for (const key of rule.dimensions) {
    const n = Number(dimension(key));
    if (Number.isFinite(n) && n > 0) values.set(key, n);
  }
  const references = rule.references ?? [];
  const reference = references.find(ref => rule.dimensions.every(k => ref.dims[k] === values.get(k)));
  const original = cabinet && rule.dimensions.every(k => cabinet[k] === values.get(k));
  const showSale = !metal || rate.code === library.materials[0].code;
  const describe = (dims: Record<string, number>) =>
    Object.entries(dims).map(([k, n]) => k + " " + n).join(" × ") + " mm";
  const missing = rule.dimensions.some(key => !values.has(key));
  const rows = rule.steps.map(step => {
    const result = compute(step, values);
    values.set(step.label, result);
    return { ...step, result };
  });
  const invalid = rows.some(s => !Number.isFinite(s.result) ||
    (s.unit !== "元" && s.expression !== "0" && s.result === 0));
  const total = rows.reduce((sum, s) => s.unit === "元" ? sum + s.result : sum, 0);
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="arc-workbench-theme price-modal cost-trial" title="成本试算"
      description="按原表参数分项计算，试算不会修改库价。">
      <div className="cost-fields">
        <label>物料与适用系列
          <select value={rule.id} onChange={e => { setId(Number(e.target.value)); setInputs({}); }}>
            {library.rules.map(r => <option key={r.id} value={r.id}>
              {[r.group, r.name, r.series].filter(Boolean).join(" · ")}
            </option>)}
          </select>
        </label>
        {metal && <label>材质<select value={rate.code} onChange={e => setMaterial(e.target.value)}>
          {library.materials.map(m => <option key={m.code}>{m.code}</option>)}
        </select></label>}
      </div>
      {references.length > 0 && <div className="cost-fields">
        <label>参考规格
          <select value={original ? "original" : reference?.model ?? ""}
            onChange={e => {
              const selected = references.find(r => r.model === e.target.value);
              setInputs(Object.fromEntries(rule.dimensions.map(k => [k, String(selected?.dims[k] ??
                (e.target.value === "original" ? cabinet?.[k] : "") ?? "")])));
            }}>
            <option value="">自定义尺寸</option>
            {cabinet && <option value="original">当前成品 · 柜体{describe(cabinet)}</option>}
            {references.map(ref => <option key={ref.model} value={ref.model}>{ref.model} · {describe(ref.dims)}</option>)}
          </select>
        </label>
      </div>}
      {rule.dimensions.length > 0 && <div className="cost-fields">
        {rule.dimensions.map(key => <label key={key}>{cabinet ? "柜体" : ""}{key}（mm）
          <input type="number" min="0" step="any" placeholder="请输入" value={dimension(key)}
            onChange={e => setInputs({ ...inputs, [key]: e.target.value })} />
        </label>)}
      </div>}
      <div className="cost-params">
        {references.length > 0 && !missing && <span role="status">
          {reference && showSale ? "参考销售价 ¥" + reference.sale + " / " + reference.unit + " · 快速报价第 " + reference.row + " 行"
            : "该规格或材质暂无匹配销售价"}
        </span>}
        {Object.entries(rule.defaults).map(([key, val]) => <span key={key}>原表示例{key} {val} mm</span>)}
        {metal && <><span>密度 {rate.density} g/cm³</span><span>材料 ¥{rate.price.toFixed(2)}/kg</span></>}
        {sprayed && <span>喷塑 ¥{rate.spray.toFixed(2)}/㎡</span>}
      </div>
      <table data-workbench-table-off="" className="cost-breakdown">
        <thead><tr><th>项目</th><th>计算公式</th><th>结果</th></tr></thead>
        <tbody>{rows.map(s => <tr key={s.label}>
          <td>{s.label}</td><td>{s.expression}</td>
          <td>{(invalid && !missing) || !Number.isFinite(s.result) ? "—" : s.unit === "元" ? "¥" + s.result.toFixed(2)
            : Number(s.result.toFixed(8)) + " " + s.unit}</td>
        </tr>)}</tbody>
      </table>
      <div className="cost-result" role="status"><span>材料成本 + 喷塑成本 + 辅材 + 人工</span>
        <strong>{missing ? "请补全尺寸" : invalid ? "请检查尺寸" : "¥" + total.toFixed(2) + (rule.unit ? " / " + rule.unit : "（原表未标单位）")}</strong>
      </div>
      <small>公式法报价 · 第 {rule.id} 行　各项金额取到分后合计</small>
    </DialogContent>
  </Dialog>;
}
