import { useEffect, useId, useState, type ReactNode } from "react";
import { MapPin, ScanLine } from "lucide-react";
import Button from "./arc/button/button";
import { Combobox } from "./arc/combobox/combobox";
import { Input } from "./arc/input/input";
import { NumberField } from "./arc/number-field/number-field";
import { Select } from "./arc/select/select";
import { Textarea } from "./arc/textarea/textarea";
import { kindNames, selectionCoatingSpecifications, selectionMaterialOptions, type Specs, type SpecKey } from "./selection-api";
import { catalogModel, usesCombinedDoorField, loadSeries, selectedSeries, seriesLabel, snapshotSeries } from "./product-series";
import { QuoteColorField } from "./quote-color-field";
import { useLoadingTime } from "./quote-cost-progress";
import { cabinetLabel, cabinetOptions, cabinetValue, isSalesAE } from "./selection-mount-material";

export const labels: Record<SpecKey, string> = {
  kind: "产品系列",
  doorHinge: "铰链方向",
  model: "产品型号",
  quantity: "选型数量",
  unit: "单位",
  material: "材质",
  thickness: "板厚",
  finish: "表面处理",
  color: "色号",
  frontDoor: "前门",
  rearDoor: "后门",
  width: "宽",
  height: "高",
  depth: "深",
  baseHeight: "底座高",
  structure: "结构要求",
  requirements: "工艺与客户要求",
  drawingNo: "图号",
};
export const dimensionKeys = ["width", "height", "depth"] as const;
export function isDimensionField(key: SpecKey) {
  return dimensionKeys.some(dimension => dimension === key);
}

function isPositiveDimension(value: string) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0;
}

export function formatSelectionDimensions(fields: Pick<Specs, typeof dimensionKeys[number]>) {
  return dimensionKeys.map(key => fields[key] || "—").join(" × ");
}

function validDimension(value: string) {
  return /^\d{1,8}(?:\.\d{1,8})?$/.test(value) && isPositiveDimension(value);
}

function pastedDimensions(input: string) {
  const text = input.normalize("NFKC").trim();
  const parts = /^\d+\.\d+\.\d+$/.test(text) ? text.split(".") : text.split(/[×✖xX*+。\t]/);
  const values = parts.map(part => part.trim());
  if (values.length !== 3 || !values.every(validDimension)) return null;
  const [width, height, depth] = values;
  return { width, depth, height };
}

function DimensionsInput({ fields, onChange, readOnly, problem, issueMessage, tools }: {
  fields: Specs;
  onChange: (fields: Specs) => void;
  readOnly: boolean;
  problem: SpecKey | null;
  issueMessage?: string;
  tools: ReactNode;
}) {
  function manual(values: Partial<Pick<Specs,typeof dimensionKeys[number]>>) {
    const evidence = { ...fields.evidence };
    for (const key of dimensionKeys) {
      if (values[key] !== undefined && values[key] !== fields[key]) delete evidence[key];
    }
    onChange({ ...fields, ...values, evidence });
  }
  return <div className="sel-field sel-dimensions" role="group" aria-label="尺寸（mm）">
    <div className="dimension-heading"><strong>尺寸（mm）</strong>{tools}</div>
    <div className="sel-dimensions-row">
      {dimensionKeys.map((key, index) => (
        <div key={key} data-spec={key}>
          <Input label={labels[key]} inputMode="decimal" enterKeyHint="next"
            autoComplete="off" required disabled={readOnly}
            value={fields[key]} aria-invalid={problem === key}
            onChange={event => manual({ [key]: event.currentTarget.value.normalize("NFKC").trim() })}
            onPaste={event => {
              const values = pastedDimensions(event.clipboardData.getData("text"));
              if (!values) return;
              event.preventDefault();
              manual(values);
            }}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              if (event.repeat) return;
              const next = event.shiftKey ? dimensionKeys[index - 1] ?? "quantity" : dimensionKeys[index + 1] ?? "thickness";
              const input = event.currentTarget.closest(".sel-grid")?.querySelector<HTMLInputElement>(
                '[data-spec="' + next + '"] input:not(:disabled)',
              );
              input?.focus();
              input?.select();
            }} />
        </div>
      ))}
    </div>
    {dimensionKeys.some(key => problem === key) && issueMessage &&
      <small className="sel-field-problem" role="alert">{issueMessage}</small>}
  </div>;
}
const frontDoors = [{ value: "SINGLE", label: "单门" }, { value: "DOUBLE", label: "双门" }];
const rearDoors = [{ value: "PANEL", label: "后背板" }, ...frontDoors];
const aeDoors = [
  { value: "LEFT_SINGLE", label: "左单门" },
  { value: "RIGHT_SINGLE", label: "右单门" },
  { value: "DOUBLE", label: "双开门" },
];
export const cabinetDoorFields = ["frontDoor", "rearDoor"] as const;
export function hasCombinedDoorField(fields: Specs) {
  return usesCombinedDoorField(fields.series || selectedSeries(fields)?.value);
}
export function doorValue(fields: Specs) {
  return fields.frontDoor || fields.model.match(/_(SINGLE|DOUBLE)$/)?.[1] || "";
}
export function doorOptionLabel(value: string, combined = false) {
  if (combined && value === "SINGLE") return "单门（方向未记录）";
  return (combined ? aeDoors : rearDoors).find(option => option.value === value)?.label ?? value;
}
const noFinish = { value: "无", label: "无", keywords: ["不喷塑", "不喷涂"] };
export function withCabinetUnit(fields: Specs): Specs {
  return fields.kind === "cabinet" && fields.unit !== "台" ? { ...fields, unit: "台" } : fields;
}
export function quantityIssue(f: Specs) {
  if (f.kind && f.kind !== "cabinet" && f.kind !== "accessory") return "";
  return /^[1-9]\d{0,7}$/.test(f.quantity) ? "" : "请输入 1 至 99999999 的整数数量。";
}

export function findIssue(f: Specs): [SpecKey, string] | null {
  if (!kindNames[f.kind]) return ["kind", "请选择产品系列。"];
  if (f.series && !f.model) {
    if (hasCombinedDoorField(f)) return ["frontDoor", "请选择门型。"];
    return ["frontDoor", f.frontDoor ? "产品目录中还没有该系列与前门的对应型号。" : "请选择前门，以确定产品编码。"];
  }
  const quantityError = quantityIssue(f);
  if (quantityError) return ["quantity", quantityError];
  if (!(Number(f.quantity) > 0) || !f.unit) return ["quantity", "请核对需求数量和单位。"];
  if (f.kind === "accessory") {
    if (!f.model.trim()) return ["model", "请填写独立附件的规格型号。"];
  } else if (f.kind === "cabinet") {
    if (f.model==="AE-101" && !["left","right"].includes(f.doorHinge)) return ["doorHinge", "请选择单开门的铰链方向。"];
    const incomplete = dimensionKeys.find(key => !validDimension(f[key]));
    if (incomplete) return [incomplete, `请填写有效的${labels[incomplete]}度（大于 0 mm）。`];
    if (!isPositiveDimension(f.thickness)) return ["thickness", "请填写有效的板厚（mm）。"];
    if (isSalesAE(f) && (f.cabinetMaterial !== undefined || !f.material.trim())) {
      if (!cabinetLabel(f.cabinetMaterial)) return ["material", "请选择柜体材质。"];
    } else if (!f.material.trim()) return ["material", "请填写柜体材质。"];
    if (!f.finish.trim()) return ["finish", "请选择表面处理。"];
    if (f.unit !== "台" || !Number.isInteger(Number(f.quantity)))
      return ["quantity", "柜体数量须为正整数，单位为台。"];
  } else if (f.kind === "sheet") {
    if (!f.material.trim()) return ["material", "请填写钣金件材质。"];
    if (!(Number(f.thickness) > 0)) return ["thickness", "请填写有效的板厚。"];
    if (!f.requirements.trim()) return ["requirements", "请填写工艺与客户要求。"];
  } else if (!f.model.trim() && !f.requirements.trim()) return ["requirements", "请填写需求说明。"];
  return null;
}
export function DimensionOrigins({ fields, preview }: { fields: Specs; preview: (key: SpecKey) => void }) {
  const labelsByPoint = new Map<string, (typeof dimensionKeys[number])[]>();
  for (const key of dimensionKeys) {
    const p = fields.evidence[key];
    if (p) {
      const id = JSON.stringify([p.file,p.page,p.x,p.y]);
      labelsByPoint.set(id, [...(labelsByPoint.get(id) ?? []),key]);
    }
  }
  return <>{[...labelsByPoint].map(([id,keys]) => {
    const label = "查看" + (keys.length === 3 ? "尺寸" : keys.map(k=>labels[k]).join("、")) + "依据";
    return <button type="button" className="dimension-origin" key={id} aria-label={label} title={label}
      onClick={() => preview(keys[0])}><MapPin size={14} /></button>;
  })}</>;
}

export function SpecForm({
  fields: f,
  savedFields,
  plate = "galvanized",
  productKey,
  onChange,
  readOnly,
  preview,
  hasDrawing,
  captureSize,
  capturing,
  problem,
  issueMessage,
}: {
  fields: Specs;
  savedFields: Specs;
  plate?: Specs["mountMaterial"];
  productKey?: string;
  onChange: (v: Specs) => void;
  readOnly: boolean;
  preview: (key: SpecKey) => void;
  hasDrawing: boolean;
  captureSize?: () => void;
  capturing?: boolean;
  problem: SpecKey | null;
  issueMessage?: string;
}) {
  const hint = (key: SpecKey) => problem === key && issueMessage
    ? <small className="sel-field-problem" role="alert">{issueMessage}</small> : null;
  const cabinet = f.kind === "cabinet";
  const integerQuantity = cabinet || !f.kind;
  const quantityError = quantityIssue(f);
  const sheet = f.kind === "sheet";
  const salesAE = isSalesAE(f);
  const useMaterialCatalog = cabinet || sheet || (!f.kind && Boolean(f.material));
  const [materials, setMaterials] = useState<Awaited<ReturnType<typeof selectionMaterialOptions>>["items"]>();
  const [materialLoadFailed, setMaterialLoadFailed] = useState(false);
  const [coatings, setCoatings] = useState<Awaited<ReturnType<typeof selectionCoatingSpecifications>>["items"]>();
  const [coatingLoadFailed, setCoatingLoadFailed] = useState(false);
  const [series, setSeries] = useState(snapshotSeries);
  const [catalogOffline, setCatalogOffline] = useState(false);
  const product = selectedSeries(f, series);
  const historical = seriesLabel(f, series);
  const combinedDoor = usesCombinedDoorField(product?.value ?? f.series);
  const currentDoor = combinedDoor ? doorValue(f) : f.frontDoor;
  const set = (k: SpecKey, value: string) => onChange({
    ...f, [k]: value,
    ...(k === "frontDoor" && product ? { model: catalogModel(product, value, f.model) } : {}),
    ...(k === "frontDoor" && combinedDoor ? { rearDoor: "" } : {}),
  });
  useEffect(() => {
    let active = true;
    void loadSeries().then(value => { if (active) setSeries(value); })
      .catch(() => { if (active) setCatalogOffline(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!useMaterialCatalog) return;
    let active = true;
    void selectionMaterialOptions().then(catalog => {
      if (active) setMaterials(catalog.items);
    }).catch(() => { if (active) setMaterialLoadFailed(true); });
    return () => { active = false; };
  }, [useMaterialCatalog]);
  useEffect(() => {
    let active = true;
    void selectionCoatingSpecifications().then(catalog => {
      if (active) setCoatings(catalog.items);
    }).catch(() => { if (active) setCoatingLoadFailed(true); });
    return () => { active = false; };
  }, []);
  const ae = cabinet && (f.model === "AE-101" || f.model === "AE-202");
  const grades = (materials ?? []).filter(option =>
    !cabinet || !/^(?:镀锌板|SGCC)$/i.test(option.value.trim()));
  const materialOptions = f.material && !grades.some(item => item.value === f.material)
    ? [...grades, { value: f.material, label: f.material + "（原记录）", disabled: true }]
    : grades;
  const materialTime = useLoadingTime(useMaterialCatalog && !materials && !materialLoadFailed);
  const coatingTime = useLoadingTime(cabinet && !coatings && !coatingLoadFailed);
  const materialEmptyMessage = materialLoadFailed ? "读取板料价格失败，请重新打开选型"
    : materialTime ? "正在读取板料价格 · " + materialTime : grades.length ? "没有匹配的材质"
      : "板料价格库暂无可选材质";
  const doorTitleId = useId();
  const finishErrorId = useId();
  const finishError = problem === "finish" && issueMessage;
  const changedFrom = (key: "material" | "finish" | "color") =>
    f[key] !== savedFields[key] ? savedFields[key] : "";
  const finishes = [noFinish, ...(coatings ?? []).filter(option => option.value !== noFinish.value)];
  const missingFinish = f.finish && !finishes.some(item => item.value === f.finish);
  const originalFinish = missingFinish && (coatingLoadFailed || Boolean(coatings));
  const finishOptions = missingFinish
    ? [...finishes, { value: f.finish, label: originalFinish ? f.finish + "（原记录）" : f.finish, disabled: true }]
    : finishes;
  const bind = (k: SpecKey, previous = "") => {
    const has = Boolean(f.evidence[k]);
    if (!has && !previous) return null;
    const label = k === "frontDoor" && combinedDoor ? "门型"
      : k === "material" && salesAE ? "柜体材质" : labels[k];
    const change = previous && `${label}已修改，原值为${previous}`;
    return (
      <span className="sel-field-tools" key={k}>
        {change && <span className="sel-field-change" role="img" aria-label={change} title={change} />}
        {has && (
          <button
            type="button"
            aria-label={"查看" + label + "依据"}
            title="查看原图依据"
            onClick={() => preview(k)}
          >
            <MapPin size={13} />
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
        type={numeric && !cabinet ? "number" : "text"}
        inputMode={numeric ? "decimal" : undefined}
        step={numeric && !cabinet ? "any" : undefined}
        min={numeric && !cabinet ? 0 : undefined}
        placeholder={placeholder}
        required={(cabinet || sheet) && k === "thickness"}
        value={f[k] ?? ""}
        disabled={readOnly}
        aria-invalid={problem === k}
        onChange={(e) => set(k, numeric ? e.target.value.normalize("NFKC").trim() : e.target.value)}
      />
      {hint(k)}
    </div>
  );
  const selectedMaterial = cabinetValue(f);
  const cabinetChoices = cabinetOptions(materials ?? []);
  const chooseMaterial = salesAE ? (
    <div data-spec="cabinetMaterial" className="sel-field">
      {bind("material", selectedMaterial !== cabinetValue(savedFields) ? savedFields.material : "")}
      <Select label="柜体材质" value={cabinetChoices.some(item => item.value === selectedMaterial) ? selectedMaterial : ""}
        options={cabinetChoices} placeholder={f.material || (materialTime ? "正在读取板料价格" : "选择柜体材质")}
        description={materialLoadFailed ? "读取板料价格失败，请重新打开选型。" :
          materials && !cabinetChoices.length ? "板料价格库暂无可用的柜体材质。" : undefined}
        disabled={readOnly || !cabinetChoices.length} aria-invalid={problem === "material"}
        onValueChange={value => {
          if (!cabinetChoices.some(item => item.value === value)) return;
          const grade = value === "SUS304" || value === "SUS316" ? value : undefined;
          onChange({ ...f, cabinetMaterial: grade ? "stainless" : "cold_rolled", cabinetGrade: grade,
            material: grade ?? "冷轧板", mountMaterial: plate });
        }} />
      {hint("material")}
    </div>
  ) : (
    <div data-spec="material" className="sel-field">
      {bind("material", cabinet ? changedFrom("material") : "")}
      <Combobox label="材质" value={f.material} options={materialOptions}
        placeholder={materialTime ? "读取中 · " + materialTime : "选择材质"}
        emptyMessage={materialEmptyMessage} aria-invalid={problem === "material"} disabled={readOnly}
        onValueChange={value => set("material", value)} />
      {hint("material")}
    </div>
  );
  function chooseSeries(value: string) {
    if (!value && (product || ae)) {
      onChange({ ...f, kind: "", model: "", series: "", variantCode: "", cabinetMaterial: undefined, cabinetGrade: undefined,
        mountMaterial: undefined, doorLock: undefined, innerEquipment: undefined });
      return;
    }
    const option = series.find(item => item.value === value);
    if (!option || option.value === product?.value) return;
    const onlyCode = option.products.length === 1 ? option.products[0].product_code : "";
    const nextCombined = usesCombinedDoorField(option.value);
    const previousDoor = currentDoor === "LEFT_SINGLE" || currentDoor === "RIGHT_SINGLE" ? "SINGLE" : currentDoor;
    const frontDoor = nextCombined
      ? (aeDoors.some(door => door.value === currentDoor) ? currentDoor : "")
      : (onlyCode.match(/_(SINGLE|DOUBLE)$/)?.[1] ?? previousDoor);
    const material: Partial<Specs> = option.value !== "AE" ? {
      cabinetMaterial: undefined, cabinetGrade: undefined, mountMaterial: undefined, doorLock: undefined, innerEquipment: undefined,
    }
      : isSalesAE(savedFields) ? { cabinetMaterial: savedFields.cabinetMaterial, material: savedFields.material,
        mountMaterial: savedFields.mountMaterial, doorLock: savedFields.doorLock ? "stock" : undefined }
      : { cabinetMaterial: "", material: "", mountMaterial: plate };
    onChange({ ...f, cabinetGrade: undefined, ...material, kind: "cabinet", series: option.value, variantCode: option.variant,
      model: nextCombined && !frontDoor ? "" : catalogModel(option, frontDoor),
      frontDoor, rearDoor: nextCombined ? "" : f.rearDoor, unit: "台" });
  }
  const unchangedKind = historical || (f.kind ? kindNames[f.kind] : "");
  const oldOption = !product && unchangedKind ? [{ value: "historical", label: unchangedKind, disabled: true }] : [];
  return (
    <div className="sel-specs" data-kind={f.kind} data-editable={!readOnly || undefined}>
      <div className="sel-grid">
        <div data-spec="kind">
          <Combobox
            label="产品系列" aria-invalid={problem === "kind"}
            value={product?.value ?? (oldOption.length ? "historical" : "")}
            options={[...oldOption, ...series]}
            emptyMessage="没有匹配的产品系列"
            placeholder="选择产品系列"
            disabled={readOnly}
            onValueChange={chooseSeries}
          />
          {catalogOffline && <small className="sel-muted">当前显示已归档的产品目录</small>}
          {hint("kind")}
        </div>
        <div data-spec="quantity">
          <NumberField
            id="selection-quantity"
            label="选型数量"
            locale="zh-CN"
            size="sm"
            min={integerQuantity ? 1 : 0.001}
            max={integerQuantity ? 99999999 : undefined}
            step={integerQuantity ? 1 : 0.001}
            formatOptions={{ minimumFractionDigits: 0, maximumFractionDigits: integerQuantity ? 0 : 3 }}
            textInput={integerQuantity ? { value: f.quantity, invalid: !!quantityError, onChange: text => set("quantity", text) } : undefined}
            value={quantityError ? 1 : Number(f.quantity) || 1}
            disabled={readOnly}
            onValueChange={(v) => set("quantity", String(v))}
          />
          {quantityError ? <small className="sel-field-problem" role="alert">{quantityError}</small> : hint("quantity")}
        </div>
        {cabinet && <DimensionsInput key={productKey} fields={f} onChange={onChange} readOnly={readOnly} problem={problem} issueMessage={issueMessage}
          tools={<>
            <DimensionOrigins fields={f} preview={preview}/>
            {captureSize && <Button type="button" variant="ghost" size="sm" className="dimension-scan"
              title={hasDrawing ? "框住一组宽 × 高 × 深，阅图时可按 D" : "请先上传当前产品的图纸"}
              aria-keyshortcuts="D" aria-pressed={capturing} disabled={readOnly || !hasDrawing} onClick={captureSize}>
              <ScanLine size={15} aria-hidden/>{capturing ? "取消框选" : "框选识别"}<kbd aria-hidden>D</kbd>
            </Button>}
          </>} />}
        {!cabinet && (f.kind || f.material) && (useMaterialCatalog ? chooseMaterial : input("material"))}
        {ae&&f.model==="AE-101"&&<div className="sel-field" data-spec="doorHinge">
          {bind("doorHinge")}
          <Select label={labels.doorHinge} value={f.doorHinge??""} placeholder="选择铰链方向" disabled={readOnly}
            options={[{value:"left",label:"左开门（左铰链）"},{value:"right",label:"右开门（右铰链）"}]}
            onValueChange={v=>set("doorHinge",v)}/>
          {hint("doorHinge")}
        </div>}
        {input("thickness", cabinet ? "箱体料厚（mm）" : "料厚（mm）", true)}
      </div>
      {cabinet && <section className="sel-surface-fields sel-finishes" role="group" aria-label={salesAE ? "柜体材质、表面处理和色号" : "材质、表面处理和色号"}>
        {chooseMaterial}
        {finishError && <small id={finishErrorId} className="sel-field-problem" role="alert">{finishError}</small>}
        <div data-spec="finish" className="sel-field" data-wide={originalFinish || undefined}>
          {bind("finish", changedFrom("finish"))}
          <Combobox label="表面处理" value={f.finish} title={f.finish || undefined} options={finishOptions}
            placeholder={coatingLoadFailed ? "读取失败" : coatingTime ? "读取中 · " + coatingTime : "请选择"}
            emptyMessage="没有匹配的表面处理"
            aria-invalid={problem === "finish"} aria-errormessage={finishError ? finishErrorId : undefined} disabled={readOnly}
            onValueChange={value => set("finish", value)} />
        </div>
        <div data-spec="color" className="sel-field">
          {bind("color", changedFrom("color"))}
          <QuoteColorField value={f.color ?? ""} disabled={readOnly} invalid={problem === "color"}
            onChange={value => set("color", value)} />
        </div>
      </section>}
      {cabinet && <section className="sel-surface-fields" role="group" aria-labelledby={doorTitleId}>
        <h3 id={doorTitleId}>门型</h3>
        {combinedDoor ? <div data-spec="frontDoor" className="sel-field">
          {bind("frontDoor")}
          <Select label="门型" hideLabel
            value={currentDoor === "SINGLE" ? "" : currentDoor} options={aeDoors}
            placeholder={currentDoor === "SINGLE" ? doorOptionLabel(currentDoor, true) : "选择门型"}
            disabled={readOnly} aria-invalid={problem === "frontDoor"} onValueChange={value => set("frontDoor", value)} />
          {hint("frontDoor")}
        </div> : <div className="sel-door-fields">
          {cabinetDoorFields.map(key => <div key={key} data-spec={key} className="sel-field">
            {bind(key)}
            <Select label={labels[key]} value={ae&&key==="frontDoor"?(f.model==="AE-101"?"SINGLE":"DOUBLE"):f[key] ?? ""} options={key === "frontDoor" ? frontDoors : rearDoors}
              placeholder={"选择" + labels[key]} disabled={readOnly||ae&&key==="frontDoor"} onValueChange={value => set(key, value)} />
            {hint(key)}
          </div>)}
        </div>}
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
        {hint("requirements")}
      </div>}
    </div>
  );
}
