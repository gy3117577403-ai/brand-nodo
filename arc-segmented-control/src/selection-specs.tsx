import { Crosshair, MapPin, Plus, Trash2 } from "lucide-react";
import { Accordion } from "./arc/accordion/accordion";
import { Combobox } from "./arc/combobox/combobox";
import { Input } from "./arc/input/input";
import { NumberField } from "./arc/number-field/number-field";
import { Select } from "./arc/select/select";
import { hinges } from "./engineering-api";
import { SalesSheetStock } from "./engineering-cabinet-stock";
import Button from "./arc/button/button";
import { Textarea } from "./arc/textarea/textarea";
import policy from "./ae-standard.json";
import { kindNames, type Specs, type SpecKey } from "./selection-api";

export const labels: Record<SpecKey, string> = {
  kind: "选型类别",
  model: "产品型号",
  quantity: "需求数量",
  unit: "单位",
  material: "材质",
  thickness: "板厚",
  finish: "表面处理",
  color: "颜色 / 色号",
  width: "宽",
  depth: "深",
  height: "柜体高",
  baseHeight: "底座高",
  structure: "结构要求",
  doorHinge: "单开门方向",
  requirements: "工艺与客户要求",
  drawingNo: "图号",
};
const dimensions: SpecKey[] = ["width", "depth", "height"];
export function standardParts(fields: Specs) {
  const door = policy.doors[fields.model as keyof typeof policy.doors] as "single" | "double" | undefined;
  if (fields.kind !== "cabinet" || !door || !(Number(fields.height) > 0)) return [];
  return policy.parts
    .filter(
      (p) =>
        p[door] &&
        Number(fields.height) > (p.above ?? 0) &&
        Number(fields.height) <= (p.maxHeight ?? Infinity),
    )
    .map((p) => ({ name: p.name, perUnit: p[door]! }));
}
export function findIssue(f: Specs): [SpecKey, string] | null {
  if (!kindNames[f.kind]) return ["kind", "请选择选型类别。"];
  if (!(Number(f.quantity) > 0) || !f.unit) return ["quantity", "请核对需求数量和单位。"];
  if (f.kind === "cabinet") {
    if (!f.model.trim()) return ["model", "请选择柜型。"];
    if (f.model === "AE-101" && !hinges.some(option => option.value === f.doorHinge))
      return ["doorHinge", "请选择单开门的铰链方向。"];
    for (const k of [...dimensions, "thickness"] as SpecKey[])
      if (!(Number(f[k]) > 0)) return [k, "请填写有效的" + labels[k] + "（mm）。"];
    if (!f.material.trim()) return ["material", "请填写柜体材质。"];
    if (!f.finish.trim()) return ["finish", "请填写表面处理。"];
    if (f.unit !== "台" || !Number.isInteger(Number(f.quantity)))
      return ["quantity", "柜体数量须为正整数，单位为台。"];
  } else if (f.kind === "sheet") {
    if (!f.material.trim()) return ["material", "请填写钣金件材质。"];
    if (!(Number(f.thickness) > 0)) return ["thickness", "请填写有效的板厚。"];
    if (!f.requirements.trim()) return ["requirements", "请填写工艺与客户要求。"];
  } else if (!f.model.trim() && !f.requirements.trim()) return ["model", "请填写产品型号或需求说明。"];
  if (f.extras.some((p) => !p.name.trim() || p.perUnit <= 0)) return ["model", "请补全或移除空白选配件。"];
  return null;
}
export function SpecForm({
  fields: f,
  onChange,
  readOnly,
  mark,
  preview,
  canMark,
  problem,
}: {
  fields: Specs;
  onChange: (v: Specs) => void;
  readOnly: boolean;
  mark: (key: SpecKey) => void;
  preview: (key: SpecKey) => void;
  canMark: boolean;
  problem: SpecKey | null;
}) {
  const set = (k: SpecKey, value: string) => {
    if ((k === "material" || k === "thickness") && f.sheetStock?.body) {
      const sheetStock = { ...f.sheetStock };
      delete sheetStock.body;
      onChange({ ...f, [k]: value, sheetStock });
    } else onChange({ ...f, [k]: value });
  };
  const bind = (k: SpecKey) => {
    const has = Boolean(f.evidence[k]);
    return (
      <span className="sel-field-tools">
        {has && (
          <button
            type="button"
            aria-label={"查看" + labels[k] + "依据"}
            title="查看原图依据"
            onClick={() => preview(k)}
          >
            <MapPin size={13} />
          </button>
        )}
        {canMark && !readOnly && (
          <button
            type="button"
            title={"在原图标记" + labels[k]}
            aria-label={"标记" + labels[k] + "依据"}
            onClick={() => mark(k)}
          >
            <Crosshair size={13} />
          </button>
        )}
      </span>
    );
  };
  const input = (k: SpecKey, label = labels[k], numeric = false, placeholder = "") => (
    <div key={k} data-spec={k} className="sel-field">
      {bind(k)}
      <Input
        label={label}
        type={numeric ? "number" : "text"}
        step={numeric ? "any" : undefined}
        min={numeric ? 0 : undefined}
        placeholder={placeholder}
        value={f[k] ?? ""}
        disabled={readOnly}
        aria-invalid={problem === k}
        onChange={(e) => set(k, e.target.value)}
      />
    </div>
  );
  function changeKind(kind: string) {
    if (f.kind === kind) return;
    const next = {
      ...f,
      kind,
      model: "",
      unit: f.unit,
      evidence: { ...f.evidence },
    };
    for (const key of [
      "model",
      "width",
      "depth",
      "height",
      "baseHeight",
      "structure",
      "doorHinge",
      "finish",
      "color",
    ] as SpecKey[]) {
      next[key] = "";
      delete next.evidence[key];
    }
    onChange(next);
  }
  const options = (sets: Record<string, string>) =>
    Object.entries(sets).map(([value, label]) => ({ value, label }));
  const modelOptions = { "AE-101": "AE-101 · 单开门", "AE-202": "AE-202 · 双开门" };
  const cabinet = f.kind === "cabinet",
    sheet = f.kind === "sheet";
  const bodyCategory = f.material.toUpperCase().startsWith("SUS") || f.material === "不锈钢板" ? "stainless"
    : /^(SECC|SGCC|镀锌板)$/i.test(f.material) ? "galvanized" : "cold_rolled";
  const sheetStock = {
    body: Number(f.thickness) > 0 && f.material
      ? { category: bodyCategory as "stainless" | "galvanized" | "cold_rolled",
          thickness: Number(f.thickness), grade: f.material }
      : undefined,
    ...f.sheetStock,
  };
  const parts = standardParts(f);
  return (
    <div className="sel-specs">
      <div className="sel-grid">
        <div data-spec="kind">
          <Combobox
            label="选型类别"
            value={f.kind}
            options={options(kindNames)}
            emptyMessage="没有匹配的类别"
            placeholder="选择类别"
            onValueChange={changeKind}
          />
        </div>
        {cabinet ? (
          <div data-spec="model">
            <Combobox
              label="柜型"
              value={f.model}
              options={options(modelOptions)}
              placeholder="选择柜型"
              emptyMessage="没有匹配的柜型"
              onValueChange={(v) => onChange({ ...f, model: v, doorHinge: v === "AE-101" ? f.doorHinge ?? "" : "" })}
            />
          </div>
        ) : (
          input("model", "产品型号", false, "填写型号")
        )}
      </div>
      {cabinet && f.model === "AE-101" && <div data-spec="doorHinge">
        <Select label="单开门方向" placeholder="按面对柜门时的铰链位置选择"
          options={hinges} value={f.doorHinge ?? ""} onValueChange={value => set("doorHinge", value)} />
      </div>}
      {cabinet && (
        <div className="sel-grid sel-three">
          {dimensions.map((k) => input(k, labels[k] + " (mm)", true, "—"))}
        </div>
      )}
      <div className="sel-grid">
        {input("material", "材质", false, "材料牌号")}
        {input("thickness", "板厚 (mm)", true, "—")}
      </div>
      {cabinet && <SalesSheetStock stock={sheetStock} double={f.model === "AE-202"}
        onChange={({ body: group, ...overrides }) => onChange({
          ...f, sheetStock: f.sheetStock?.body ? { ...overrides, body: group } : overrides,
        })} />}
      {cabinet && (
        <div className="sel-grid">
          {input("finish", "表面处理", false, "如：喷粉")}
          {input("color", "颜色 / 色号", false, "如：RAL 7035")}
        </div>
      )}
      <div className="sel-grid">
        <div data-spec="quantity">
          <NumberField
            id="selection-quantity"
            label="需求数量"
            locale="zh-CN"
            size="sm"
            min={cabinet ? 1 : 0.001}
            step={cabinet ? 1 : 0.001}
            formatOptions={{ minimumFractionDigits: 0, maximumFractionDigits: 3 }}
            value={Number(f.quantity) || 1}
            disabled={readOnly}
            onValueChange={(v) => set("quantity", String(v))}
          />
        </div>
        {input("unit", "单位", false, "件、套或台")}
      </div>
      <div className="sel-field sel-note" data-spec="requirements">
        {bind("requirements")}
        <Textarea
          label={sheet ? "工艺与客户要求" : "客户要求"}
          id="selection-requirements"
          rows={2}
          value={f.requirements}
          disabled={readOnly}
          placeholder={sheet ? "填写切割、折弯或表面处理要求" : "填写需要交给核算岗的要求"}
          onChange={(e) => set("requirements", e.target.value)}
        />
      </div>
      <Accordion
        defaultOpen={-1}
        items={[
          {
            title: "图号与结构",
            content: (
              <div className="sel-grid">
                {input("drawingNo")}
                {cabinet && input("baseHeight", "底座高 (mm)", true)}
                {cabinet && input("structure", "结构与开孔要求")}
              </div>
            ),
          },
          {
            title:
              "柜型基准与其他选配" + (parts.length + f.extras.length ? " · " + (parts.length + f.extras.length) : ""),
            content: (
              <div className="sel-parts">
                {parts.length > 0 && (
                  <div>
                    <h4>柜体标配</h4>
                    {parts.map((p) => (
                      <div className="sel-part" key={p.name}>
                        <span>{p.name}</span>
                        <span>{p.perUnit} 件 / 台</span>
                        <strong>共 {p.perUnit * Number(f.quantity)} 件</strong>
                      </div>
                    ))}
                  </div>
                )}
                <h4>选配件</h4>
                {f.extras.map((p, i) => (
                  <div className="sel-extra" key={i}>
                    <Input
                      label={"名称 " + (i + 1)}
                      value={p.name}
                      onChange={(e) =>
                        onChange({
                          ...f,
                          extras: f.extras.map((a, j) => (j === i ? { ...a, name: e.target.value } : a)),
                        })
                      }
                    />
                    <NumberField
                      label="每件用量"
                      size="sm"
                      locale="zh-CN"
                      min={0.001}
                      step={0.001}
                      formatOptions={{ minimumFractionDigits: 0, maximumFractionDigits: 3 }}
                      value={p.perUnit}
                      onValueChange={(v) =>
                        onChange({
                          ...f,
                          extras: f.extras.map((a, j) => (j === i ? { ...a, perUnit: v } : a)),
                        })
                      }
                    />
                    <button
                      title="移除选配件"
                      aria-label={"移除选配件 " + (i + 1)}
                      type="button"
                      onClick={() => onChange({ ...f, extras: f.extras.filter((_, j) => j !== i) })}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
                {!readOnly && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onChange({ ...f, extras: [...f.extras, { name: "", perUnit: 1 }] })}
                  >
                    <Plus size={13} />
                    添加选配件
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
