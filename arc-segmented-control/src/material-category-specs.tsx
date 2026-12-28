import { useEffect, useState, type ReactNode } from "react";
import { Box, Pencil, RotateCcw } from "lucide-react";
import Button from "./arc/button/button";
import { parameter,weights } from "./assembly-mass";
import { catalogMeasure } from "./assembly-physical";
import { assetUrl, loadPrices, modelStatus, type PriceList, type PriceRecord } from "./price-library-api";
import { specificationLabel } from "./material-specification";
import { recent } from "./workspace-snapshot";
import { readCabinetMesh } from "./engineering-cabinet-mesh";
import type { CabinetMesh } from "./engineering-board-geometry";
import { MeshViewport } from "./price-model-viewer";
import { catalogModelNote } from "./inner-panel-preview";
import { catalogCover, inspectionMesh, missingPreview } from "./catalog-preview";
import { trialLockModel } from "./lock-catalog-view";
import type { Entry, Item } from "./material-directory";
import "./material-category-specs.css";

function targets(item: Item, entries: Entry[]) {
  return item.targets.map(key => {
    if (key === "*") return "通用";
    const model = entries.find(e => e.key === key);
    if (!model) return key;
    const parent = entries.find(e => e.key === model.parent);
    return [parent?.name, model.name].filter(Boolean).join(" · ") +
      (model.status !== "active" || (parent && parent.status !== "active") ? "（停用）" : "");
  }).join("、") || "待指定";
}

type Part = { valid?: boolean; volume?: number; thickness?: number; solids?: number };
type Preview = { record?: PriceRecord; mesh?: CabinetMesh; failed?: boolean };
const number = new Intl.NumberFormat("zh-CN",{maximumFractionDigits:3, useGrouping:false});
const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const display = (n: number) => n < 0.001 ? "<0.001" : number.format(n);

function Field({name, children}: {name: string; children: ReactNode}) {
  return <tr><th scope="row">{name}</th><td>{children}</td></tr>;
}

// Use only dimensions explicitly identified in a specification. An unsuffixed
// model number or the first value of a size triple is not a nominal length.
function NominalData({item}: {item: Item}) {
  const spec = item.specification.normalize("NFKC");
  const length = spec.match(/长度\s*([\d.]+\s*mm)\b/i)?.[1]
    ?? item.name.match(/^接地编织带\s+([\d.]+\s*mm)$/i)?.[1];
  const pitch = spec.match(/孔距\s*([\d.]+(?:\s*[×x]\s*[\d.]+)?\s*mm)\b/i)?.[1];
  const ring = item.name === "吊环加强板" && spec.match(
    /^[Φφ⌀]\s*([\d.]+)\s*[×x]\s*[Φφ⌀]\s*([\d.]+)\s*[×x]\s*[\d.]+\s*mm$/i
  );
  return <>
    {length && <Field name="标注长度">{length}</Field>}
    {pitch && <Field name="标注孔距">{pitch}</Field>}
    {ring && <Field name="外径 / 孔径">Φ{ring[1]} / Φ{ring[2]} mm</Field>}
  </>;
}

function Geometry({mesh, record}: {mesh?: CabinetMesh; record?: PriceRecord}) {
  const parts = (mesh?.parts ?? []) as Part[];
  const d = mesh?.dimensions;
  const dimensions = d && [d.width,d.depth,d.height].every(positive) ? [d.width,d.depth,d.height] : undefined;
  const data=record?catalogMeasure({code:record.code,kind:record.kind,material:record.material??"",
    modelVersion:record.version??undefined},parts):undefined;
  // The model may be a simplified assembly. Never substitute its bounding box
  // for solid volume or apply a guessed density to a mix of materials.
  const volume = parts.length && parts.every(p => p.valid === true && positive(p.solids) && positive(p.volume))
    ? parts.reduce((sum,p) => sum + p.volume!, 0) : undefined;
  return <>
    {dimensions && <Field name="模型外形"><span>{dimensions.map(display).join(" × ")} mm</span>
      <small>{trialLockModel(mesh) ? "宽 × 高 × 深" : "宽 × 深 × 高"}</small></Field>}
    {dimensions && <Field name="外形最长边">{display(Math.max(...dimensions))} mm</Field>}
    <Field name="材质">{data?.material}</Field>
    <Field name="模型板厚">{data?.gauge}</Field>
    {positive(volume) && <Field name="模型体积">{display(volume / 1000)} cm³</Field>}
    <Field name="单重">{data&&weights(data,1)[0][1]}</Field>
    {parts.length > 0 && <Field name="模型组成">{parts.length} 个部件{record?.version ? " · V" + record.version : ""}</Field>}
    {record?.unit && <Field name="计量单位">{record.unit}</Field>}
    {record?.modelNote && <Field name="模型说明">{catalogModelNote(record)}</Field>}
  </>;
}

type Props = {
  item: Item; entries: Entry[]; onEdit?: () => void; destination?: string; compact?: boolean;
};
export function MaterialSpecs({item, entries, onEdit, destination, compact}: Props) {
  const [loaded, setLoaded] = useState<Preview>();
  const [attempt, retry] = useState(0);
  const current = entries.find(e => e.kind === "category" && e.name === item.category);
  useEffect(() => {
    if (compact) return;
    const controller = new AbortController();
    const {signal} = controller;
    async function load() {
      try {
        const cache = !attempt && recent<PriceList>("price:" + item.kind);
        const list = cache || await loadPrices(item.kind, undefined, signal);
        const record = list.items.find(r => r.id === item.id && r.kind === item.kind);
        if (!record || record.code !== item.code || record.name !== item.name || record.specification !== item.specification) {
          throw new Error("stale");
        }
        const raw = record.meshUrl ? await readCabinetMesh(record.meshUrl,signal) : undefined;
        const mesh = raw && inspectionMesh(raw, record);
        if (!signal.aborted) setLoaded({record,mesh});
      } catch {
        if (!signal.aborted) setLoaded({failed:true});
      }
    }
    void load();
    return () => controller.abort();
  }, [item, compact, attempt]);
  const {record, mesh} = loaded ?? {};
  return <div className="ms-specs">
    {!compact && <div className="ms-model">
      {record?.meshUrl && record.modelNote?.startsWith("图纸预览") && <span className="ms-source">图纸简模</span>}
      {record ? <MeshViewport key={record.id} name={record.name} meshUrl={record.meshUrl} mesh={mesh}
        emptyLabel={missingPreview(record) || modelStatus[record.modelStatus] || "暂无三维模型"}
        poster={catalogCover(record) ?? (!record.meshUrl && record.imageUrl ? assetUrl(record.imageUrl) : undefined)}/>
        : <div className="ms-state" role={loaded?.failed ? "alert" : "status"}>
          <Box size={22} aria-hidden="true"/>{loaded?.failed ? "三维资料暂不可用" : "正在读取模型…"}
          {loaded?.failed && <Button type="button" size="sm" variant="secondary" onClick={() => { setLoaded(undefined); retry(n => n+1); }}>
            <RotateCcw size={14}/>重试</Button>}
        </div>}
    </div>}
    <table aria-label="物料参数"><tbody>
      <Field name="物料编码">{item.code}</Field>
      <Field name="规格型号">{parameter(specificationLabel(item))}</Field>
      <Field name="适用柜型">{targets(item, entries)}</Field>
      <Field name="所属分类"><div className="ms-assigned">
        <span>{item.category || "未分类"}{current?.status === "disabled" && "（已停用）"}</span>
        {onEdit && <Button type="button" variant="ghost" size="sm" onClick={onEdit}><Pencil size={13}/>修改分类</Button>}
      </div></Field>
      {destination && <Field name="建议分类"><strong>{destination}</strong></Field>}
      {!compact && <><NominalData item={item}/><Geometry record={record} mesh={mesh}/></>}
    </tbody></table>
  </div>;
}
