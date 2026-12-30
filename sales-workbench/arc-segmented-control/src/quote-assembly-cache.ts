import { useEffect, useState } from "react";
import { materialsChanged } from "./material-management";
import { loadPrices, modelKinds, type ModelContext, type PriceRecord, type QuoteParts } from "./price-library-api";
import { explain, previewQuoteAssembly, readAssemblyVersion, type AssemblyPreview, type DoorLockChoice, type Specs } from "./selection-api";
import { recent, refreshSnapshot, remember, onSnapshotClear } from "./workspace-snapshot";
import { cabinetCategory, cabinetLabel } from "./selection-mount-material";
import { attachmentCategories, attachmentCategory } from "./attachment-categories";
import linkage from "./ae-linkage.json" with { type: "json" };

export const isAssemblyOption = (item?: PriceRecord) =>
  !item?.supplySource || item.code === linkage.liftingRule.code;
export type PartDirectory = { parts: Map<string, PriceRecord>; categories: string[] };
type Props = { context: ModelContext; fields: Specs; revision: number; onChange?: (parts: QuoteParts) => void };

function missingConfiguration(fields: Specs) {
  const { series, model, frontDoor, width, height, depth, material, thickness, quantity } = fields;
  if (!fields.kind || (!series && !model)) return "请先选择产品系列。";
  if ((series && series !== "AE") || (model && !["AE_SINGLE", "AE_DOUBLE"].includes(model))) {
    return "该系列暂未提供已适配的随柜附件。";
  }
  const need = [];
  if (!(Number(width) > 0)) need.push("宽");
  if (!(Number(height) > 0)) need.push("高");
  if (!(Number(depth) > 0)) need.push("深");
  if (frontDoor === "SINGLE" || (!frontDoor && model === "AE_SINGLE")) need.push("单门开向");
  else if (!model || !frontDoor) need.push("门型");
  if (!cabinetLabel(cabinetCategory(fields)) && (!material || fields.cabinetMaterial !== undefined)) need.push("柜体材质");
  if (!(Number(thickness) > 0)) need.push("箱体料厚");
  if (!(Number(quantity) > 0)) need.push("数量");
  return need.length ? "请补充" + need.join("、") + "，系统将自动匹配附件。" : "";
}

// Only the active signed-in document holds prices and preview URLs. The server
// stores the technical match separately, so it survives a reload or a new session.
const directoryKey = "quote:assembly:directory";
const changed = "nodo-assembly-directory-changed";
const cached = (key: string) => key ? recent<AssemblyPreview>(key, Infinity) : undefined;
type Response = { key: string; data?: AssemblyPreview; error?: string };

function assemblyKey(quote:string,line:string,revision:number,fields:Specs,parts?:QuoteParts,lock?:DoorLockChoice,inner?:Specs["innerEquipment"]|null){
  return JSON.stringify([
    "quote:assembly", quote, line, revision, fields.kind, fields.series, fields.model, fields.frontDoor, fields.rearDoor,
    fields.doorHinge, fields.width, fields.height, fields.depth, fields.baseHeight, fields.thickness, fields.panelChoices, fields.sheetStock,
    fields.quantity, fields.unit, fields.material, fields.cabinetMaterial, fields.mountMaterial, lock ?? "stock", inner,
    modelKinds.map(kind => parts?.[kind]?.map(p => [p.id, p.version, p.revision, p.perUnit]) ?? []),
  ]);
}

export function proposedAssembly(quote:string,line:string,revision:number,fields:Specs){
  const key=assemblyKey(quote,line,revision,fields,fields.catalogParts,fields.doorLock,fields.innerEquipment);
  return refreshSnapshot(key,signal=>previewQuoteAssembly(quote,line,revision,fields,signal));
}

export function useAssembly({ context, fields, revision, onChange }: Props, picker?: object) {
  const { quote, line } = context;
  const hint = onChange ? missingConfiguration(fields) : "";
  const keyFor = (parts?: QuoteParts, lock = fields.doorLock, inner: Specs["innerEquipment"] | null = fields.innerEquipment) =>
    !hint && onChange && quote && line ? assemblyKey(quote,line,revision,fields,parts,lock,inner) : "";
  const key = keyFor(fields.catalogParts);
  const [response, setResponse] = useState<Response>();
  const [attempt, setAttempt] = useState(0);
  const current = response?.key === key ? response : { key, data: cached(key) };
  const [updating, setUpdating] = useState("");
  const retry = () => {
    if (key) remember(key, undefined);
    setResponse(undefined);
    setAttempt(n => n + 1);
  };
  useEffect(() => {
    if (!key || !quote || !line) return;
    let active = true;
    const version = new AbortController();
    const load = async () => {
      const saved = cached(key);
      try {
        if (saved?.matchVersion) {
          const status = await readAssemblyVersion(quote, line, revision, fields.model, version.signal);
          if (!active) return;
          if (status.matchVersion === saved.matchVersion) {
            setResponse({ key, data: saved });
            return;
          }
          setUpdating(key);
          window.dispatchEvent(new Event(changed));
        }
        // Do not cancel an in-flight fit when the user moves to another drawing.
        const data = await refreshSnapshot(key, signal => previewQuoteAssembly(quote, line, revision, fields, signal));
        if (active) setResponse({ key, data });
      } catch (error) {
        if (active) setResponse({ key, error: explain(error) });
      } finally {
        if (active) setUpdating("");
      }
    };
    const timer = window.setTimeout(() => void load(), picker || cached(key) ? 0 : 180);
    const recheck = () => setAttempt(n => n + 1);
    window.addEventListener(materialsChanged, recheck);
    const off = onSnapshotClear(recheck);
    return () => {
      active = false;
      version.abort();
      window.clearTimeout(timer);
      window.removeEventListener(materialsChanged, recheck);
      off();
    };
  }, [key, picker, attempt]);
  return { loading: Boolean(key && !current.data && !current.error), refreshing: Boolean(key && updating === key),
    data: current.data, retry, error: current.error,
    accept: (parts: QuoteParts | undefined, data: AssemblyPreview, lock?: DoorLockChoice, inner?: Specs["innerEquipment"] | null) => {
      const next = keyFor(parts, lock, inner);
      if (next) setResponse({ key: next, data: remember(next, data) });
    },
    message: hint || current.data?.message || "" };
}

export function useAssemblyDirectory(active: boolean) {
  const [directory, setDirectory] = useState(() => recent<PartDirectory>(directoryKey, Infinity));
  useEffect(() => {
    if (!active) return;
    let sequence = 0;
    const load = () => {
      const id = ++sequence;
      const signal = new AbortController().signal;
      void Promise.allSettled(modelKinds.map(kind => loadPrices(kind, undefined, signal))).then(results => {
        if (id !== sequence) return;
        const books = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
        const records = books.flatMap(book => book.items);
        const folders = books.flatMap(book => book.materialCatalog?.categories ?? []);
        const categories = attachmentCategories(folders, modelKinds, records.filter(isAssemblyOption).map(attachmentCategory));
        const value = { parts: new Map(records.map(item => [item.id, item])), categories };
        if (books.length === modelKinds.length) remember(directoryKey, value);
        setDirectory(value);
      });
    };
    const saved = recent<PartDirectory>(directoryKey, Infinity);
    if (saved) setDirectory(saved);
    else load();
    window.addEventListener(materialsChanged, load);
    window.addEventListener(changed, load);
    const off = onSnapshotClear(load);
    return () => {
      sequence++;
      off();
      window.removeEventListener(materialsChanged, load);
      window.removeEventListener(changed, load);
    };
  }, [active]);
  return directory;
}

export function usePartDirectory(active: boolean) {
  return useAssemblyDirectory(active)?.parts;
}
