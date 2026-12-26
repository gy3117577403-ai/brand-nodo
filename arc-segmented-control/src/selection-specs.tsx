import { useEffect, useId, useState } from "react";
import { Crosshair, MapPin } from "lucide-react";
import { Combobox } from "./arc/combobox/combobox";
import { Input } from "./arc/input/input";
import { NumberField } from "./arc/number-field/number-field";
import { Select } from "./arc/select/select";
import { Textarea } from "./arc/textarea/textarea";
import { kindNames, selectionMaterialOptions, type Specs, type SpecKey } from "./selection-api";
import { catalogModel, loadSeries, selectedSeries, seriesLabel, snapshotSeries } from "./product-series";

export const labels: Record<SpecKey, string> = {
  kind: "产品系列",
  model: "产品型号",
  quantity: "选型数量",
  unit: "单位",
  material: "材质",
  thickness: "板厚",
  finish: "表面处理",
  color: "色号",
  frontDoor: "前门",
  rearDoor: "后门",
  doorHinge: "单开门方向",
  width: "宽",
  depth: "深",
  height: "柜体高",
  baseHeight: "底座高",
  structure: "结构要求",
  requirements: "工艺与客户要求",
  drawingNo: "图号",
};
const dimensions: SpecKey[] = ["width", "depth", "height"];
const localMaterials = [
  { value: "SECC", label: "碳钢板 · SECC" },
  { value: "SGCC", label: "镀锌板 · SGCC" },
  { value: "SUS304", label: "不锈钢304 · SUS304" },
  { value: "SUS316", label: "不锈钢316 · SUS316" },
];
const localKinds = Object.entries(kindNames).map(([value, label]) => ({ value, label }));
const localCabinets = [{ value: "AE-101", label: "AE-101 · 单开门" }, { value: "AE-202", label: "AE-202 · 双开门" }];
const hinges = [{ value: "left", label: "左开门（左铰链）" }, { value: "right", label: "右开门（右铰链）" }];
const frontDoors = [{ value: "SINGLE", label: "单门" }, { value: "DOUBLE", label: "双门" }];
const rearDoors = [{ value: "PANEL", label: "后背板" }, ...frontDoors];
export const cabinetDoorFields = ["frontDoor", "rearDoor"] as const;
export function doorOptionLabel(value: string) {
  return rearDoors.find(option => option.value === value)?.label ?? value;
}
const finishes = [
  { value: "无", label: "无喷塑", keywords: ["不喷塑", "不喷涂"] },
  { value: "平光", label: "喷塑·平光" },
  { value: "橘纹", label: "喷塑·橘纹" },
];
export function surfaceFinishLabel(value: string) {
  return finishes.find(option => option.value === value)?.label ?? value;
}
export function withCabinetUnit(fields: Specs): Specs {
  return fields.kind === "cabinet" && fields.unit !== "台" ? { ...fields, unit: "台" } : fields;
}
const colors = [
  ["RAL7035", "浅灰"], ["RAL7032", "灰"], ["RAL9005", "黑"], ["RAL9016", "白"], ["RAL5015", "蓝"],
];
const colorOptions = colors.map(([code, name]) => ({ value: code, label: code + " · " + name }));
export function findIssue(f: Specs): [SpecKey, string] | null {
  if (!kindNames[f.kind]) return ["kind", "请选择产品系列。"];
  if (f.series && !f.model) return ["frontDoor", f.frontDoor
    ? "产品目录中还没有该系列与前门的对应型号。"
    : "请选择前门，以确定产品编码。"];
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
  return null;
}
export function SpecForm({
  fields: f,
  savedFields,
  onChange,
  readOnly,
  mark,
  preview,
  canMark,
  problem,
}: {
  fields: Specs;
  savedFields: Specs;
  onChange: (v: Specs) => void;
  readOnly: boolean;
  mark: (key: SpecKey) => void;
  preview: (key: SpecKey) => void;
  canMark: boolean;
  problem: SpecKey | null;
}) {
  const cabinet = f.kind === "cabinet";
  const sheet = f.kind === "sheet";
  const [materials, setMaterials] = useState(localMaterials);
  const [series, setSeries] = useState(snapshotSeries);
  const [catalogOffline, setCatalogOffline] = useState(false);
  const product = selectedSeries(f, series);
  const historical = seriesLabel(f, series);
  const set = (k: SpecKey, value: string) => onChange({
    ...f, [k]: value,
    ...(k === "frontDoor" && f.series && product ? { model: catalogModel(product, value, f.model) } : {}),
  });
  useEffect(() => {
    let active = true;
    void loadSeries().then(value => { if (active) setSeries(value); })
      .catch(() => { if (active) setCatalogOffline(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    void selectionMaterialOptions().then(catalog => {
      if (active && catalog.configured) setMaterials(catalog.items);
    }).catch(() => { /* The local material list is available offline. */ });
    return () => { active = false; };
  }, []);
  const ae = cabinet && (f.model === "AE-101" || f.model === "AE-202");
  // An uncoded price catalog cannot supply grade options. AE only uses the grade to select a BOM family.
  const grades = ae && !materials.length ? localMaterials : materials;
  const materialOptions = f.material && !grades.some(item => item.value === f.material)
    ? [...grades, { value: f.material, label: f.material + "（原记录）", disabled: true }]
    : grades;
  const doorTitleId = useId();
  const changed = (key: "material" | "finish" | "color") => f[key] !== savedFields[key];
  const finishOptions = f.finish && !finishes.some(item => item.value === f.finish)
    ? [...finishes, { value: f.finish, label: f.finish + "（原记录）", disabled: true }]
    : finishes;
  const bind = (k: SpecKey, modified = false) => {
    const has = Boolean(f.evidence[k]);
    return (
      <span className="sel-field-tools">
        {modified && <span className="sel-field-change">已改</span>}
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
        required={(cabinet && dimensions.includes(k)) || ((cabinet || sheet) && k === "thickness")}
        value={f[k] ?? ""}
        disabled={readOnly}
        aria-invalid={problem === k}
        onChange={(e) => set(k, e.target.value)}
      />
    </div>
  );
  const chooseMaterial = (
    <div data-spec="material" className="sel-field" data-changed={cabinet && changed("material") || undefined}>
      {bind("material", cabinet && changed("material"))}
      <Combobox label="材质" value={f.material} options={materialOptions} placeholder="选择材质"
        emptyMessage="没有匹配的材质" aria-invalid={problem === "material"} disabled={readOnly}
        onValueChange={value => set("material", value)} />
    </div>
  );
  function chooseSeries(value: string) {
    if (Object.hasOwn(kindNames, value)) {
      if (f.kind !== value || product) {
        onChange({ ...f, kind: value, series: "", variantCode: "", model: "", doorHinge: "",
          unit: value === "cabinet" ? "台" : f.unit });
      }
      return;
    }
    if (!value && product) {
      onChange({ ...f, kind: "", model: "", series: "", variantCode: "" });
      return;
    }
    const option = series.find(item => item.value === value);
    if (!option || option.value === product?.value) return;
    const onlyCode = option.products.length === 1 ? option.products[0].product_code : "";
    const frontDoor = onlyCode.match(/_(SINGLE|DOUBLE)$/)?.[1] ?? f.frontDoor;
    onChange({ ...f, kind: "cabinet", series: option.value, variantCode: option.variant,
      model: catalogModel(option, frontDoor), frontDoor, unit: "台" });
  }
  const unchangedKind = historical || (f.kind ? kindNames[f.kind] : "");
  const oldOption = !product && f.series && unchangedKind ? [{ value: "historical", label: unchangedKind, disabled: true }] : [];
  return (
    <div className="sel-specs">
      <div className="sel-grid">
        <div data-spec="kind">
          <Combobox
            label="产品系列"
            value={product?.value ?? (oldOption.length ? "historical" : f.kind)}
            options={[...oldOption, ...series, ...localKinds]}
            emptyMessage="没有匹配的产品系列"
            placeholder="选择产品系列"
            disabled={readOnly}
            onValueChange={chooseSeries}
          />
          {catalogOffline && <small className="sel-muted">产品目录暂不可用，可选择本地柜型</small>}
        </div>
        <div data-spec="quantity">
          <NumberField
            id="selection-quantity"
            label="选型数量"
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
        {cabinet && input("width", "宽度（mm）", true)}
        {cabinet && input("depth", "深度（mm）", true)}
        {cabinet ? input("height", "高度（mm）", true) : input("model", "产品型号", false, "填写型号")}
        {cabinet && !product && <div data-spec="model" className="sel-field">
          {bind("model")}
          <Combobox label="柜型" value={f.model} options={localCabinets} allowCustomValue
            emptyMessage="可填写柜型" placeholder="选择或填写柜型" disabled={readOnly} aria-invalid={problem === "model"}
            onValueChange={model => onChange({ ...f, model, doorHinge: model === "AE-101" ? f.doorHinge : "" })} />
        </div>}
        {cabinet && f.model === "AE-101" && <div data-spec="doorHinge" className="sel-field">
          {bind("doorHinge")}
          <Select label={labels.doorHinge} value={f.doorHinge ?? ""} options={hinges}
            placeholder="选择铰链方向" disabled={readOnly} onValueChange={value => set("doorHinge", value)} />
        </div>}
        {!cabinet && (sheet || !f.kind ? chooseMaterial : input("material"))}
        {input("thickness", cabinet ? "箱体料厚（mm）" : "料厚（mm）", true)}
      </div>
      {cabinet && <section className="sel-surface-fields" role="group" aria-label="材质 / 表面处理 / 颜色">
        {chooseMaterial}
        <div data-spec="finish" className="sel-field" data-changed={changed("finish") || undefined}>
          {bind("finish", changed("finish"))}
          <Combobox label="表面处理" value={f.finish} options={finishOptions}
            placeholder="选择表面处理" emptyMessage="没有匹配的表面处理"
            aria-invalid={problem === "finish"} disabled={readOnly}
            onValueChange={value => set("finish", value)} />
        </div>
        <div data-spec="color" className="sel-field" data-changed={changed("color") || undefined}>
          {bind("color", changed("color"))}
          <Combobox label="色号" value={f.color ?? ""} options={colorOptions} allowCustomValue
            placeholder="选择或输入色号" emptyMessage="可保留输入的色号"
            disabled={readOnly} aria-invalid={problem === "color"} onValueChange={value => set("color", value)} />
        </div>
      </section>}
      {cabinet && <section className="sel-surface-fields" role="group" aria-labelledby={doorTitleId}>
        <h3 id={doorTitleId}>门型</h3>
        <div className="sel-door-fields">
          {cabinetDoorFields.map(key => <div key={key} data-spec={key} className="sel-field">
            {bind(key)}
            <Select label={labels[key]} value={f[key] ?? ""} options={key === "frontDoor" ? frontDoors : rearDoors}
              placeholder={"选择" + labels[key]} disabled={readOnly||!!f.bomEnabled&&key==="frontDoor"} onValueChange={value => set(key, value)} />
          </div>)}
        </div>
      </section>}
      {sheet && <div className="sel-field sel-note" data-spec="requirements">
        {bind("requirements")}
        <Textarea
          label="工艺与客户要求"
          id="selection-requirements"
          rows={2}
          value={f.requirements}
          disabled={readOnly}
          placeholder="填写切割、折弯或表面处理要求"
          onChange={(e) => set("requirements", e.target.value)}
        />
      </div>}
    </div>
  );
}
