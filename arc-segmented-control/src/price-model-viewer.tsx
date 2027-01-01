import { catalogCover, catalogMesh, missingPreview, previewCaption } from "./catalog-preview";
import { trialDefault, trialKind, type TrialSize } from "./trial-part-preview";
import { PricePlateControls } from "./price-plate-controls";
import { lockOrientation } from "./lock-catalog-view";
import { useEffect, useRef, useState, type Ref, type ReactNode } from "react";
import { Box, PanelsTopLeft, RotateCcw } from "lucide-react";
import Button from "./arc/button/button";
import { modelStatus, viewerUrl, type PriceRecord } from "./price-library-api";
import type { CabinetMesh } from "./engineering-board-geometry";
import { materialMeshKey, readMaterialMesh, readCabinetMesh } from "./engineering-cabinet-mesh";
type DoorInspection = {
  id: number;
  camera: {
    position: [number, number, number];
    target: [number, number, number];
    up: [number, number, number];
    zoom: number;
    fov: number;
    view: "iso";
    reset: number;
  };
};
type ActiveViewer = {
  update(mesh: CabinetMesh, open: boolean, paused: boolean, reset: number, options: {
    catalogPreview: true;
    parts?: { selected: string[]; pick?: (id: string) => void; clear?: () => void };
    orientation?: { restore: DoorInspection } | { view: "top" };
  }): void;
  dispose(): void;
};
type LiveModel = { viewer: ActiveViewer; mesh: CabinetMesh; original?: CabinetMesh; reset: number };
type CabinetControls = {
  doorsOpen: boolean;
  inspectDoor?: number;
  selectedPart?: string | null;
  onPartPick?: (id: string | null) => void;
};
type AEViewer = {
  mount(host: HTMLElement): ActiveViewer;
};
declare global {
  interface Window { nodoDrawAE0573?: AEViewer }
}

let engine: Promise<AEViewer> | undefined;
function updateViewer(model: LiveModel, { doorsOpen, inspectDoor, selectedPart, onPartPick }: CabinetControls) {
  const dimensions = model.mesh.dimensions;
  // View the inside face of the right door from the front-left, using the
  // legacy viewer's camera restore rather than changing its orbit controls.
  const restore: DoorInspection | undefined = doorsOpen && inspectDoor && dimensions ? {
    id: inspectDoor,
    camera: {
      position: [dimensions.width * 0.2, -Math.max(dimensions.width, dimensions.depth) * 1.12, dimensions.height * 1.2],
      target: [dimensions.width * 0.55, -dimensions.width * 0.10, dimensions.height * 0.52],
      up: [0, 0, 1], zoom: 1, fov: 34, view: "iso", reset: model.reset,
    },
  } : undefined;
  model.viewer.update(model.mesh, doorsOpen, false, model.reset, {
    catalogPreview: true,
    orientation: restore ? { restore } :
      "trialView" in model.mesh && model.mesh.trialView === "top" ? { view: "top" } : lockOrientation(model.mesh),
    parts: selectedPart || onPartPick ? {
      selected: selectedPart ? [selectedPart] : [],
      pick: id => onPartPick?.(id),
      clear: () => onPartPick?.(null),
    } : undefined,
  });
}

function loadViewer(): Promise<AEViewer> {
  if (window.nodoDrawAE0573) return Promise.resolve(window.nodoDrawAE0573);
  if (engine) return engine;
  engine = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = viewerUrl;
    script.onload = () => {
      if (window.nodoDrawAE0573?.mount) resolve(window.nodoDrawAE0573);
      else {
        script.remove();
        reject(new Error("三维查看器暂不可用。"));
      }
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("三维查看器暂未连接。"));
    };
    document.head.append(script);
  });
  engine = engine.catch((error) => {
    engine = undefined;
    throw error;
  });
  return engine;
}

// Material records for different finishes can use one immutable mesh.
export function previewKey(item:PriceRecord) {
  return JSON.stringify([item.previewAsset || item.meshUrl || item.id, item.version,
    item.previewKind, trialKind(item), item.fitting?.digest]);
}

// Keep native orbit controls in charge. Capture on the canvas, even if the
// pointer leaves the dialog. Wheel events must not scroll the list behind it.
function containGesture(host:HTMLElement, signal:AbortSignal) {
  host.addEventListener("pointerdown",event=>{
    const canvas=event.target;
    if(!(canvas instanceof HTMLCanvasElement)||event.button>2)return;
    if(!canvas.hasPointerCapture(event.pointerId))canvas.setPointerCapture(event.pointerId);
    if(event.cancelable)event.preventDefault();
  },{signal});
  host.addEventListener("wheel",event=>{
    if(event.cancelable)event.preventDefault();
    event.stopPropagation();
  },{signal,passive:false});
  host.addEventListener("dragstart",event=>event.preventDefault(),{signal});
}

export function ModelViewer({ item, viewportRef, poster, traveling = false, inspect = false, fixedSize }: {
  item: PriceRecord;
  viewportRef?: Ref<HTMLDivElement>;
  poster?: string;
  traveling?: boolean;
  inspect?: boolean;
  fixedSize?: TrialSize;
}) {
  const [size, setSize] = useState<TrialSize>(trialDefault);
  const plate = inspect && item.meshUrl && trialKind(item) === "plate";
  const caption = inspect && item.meshUrl && previewCaption(item);
  return <MeshViewport inspect={inspect} name={item.name} meshUrl={item.meshUrl} record={item} trialSize={fixedSize ?? (plate ? size : undefined)}
    emptyLabel={missingPreview(item) || modelStatus[item.modelStatus] || "暂无三维"}
    viewportRef={viewportRef} poster={catalogCover(item, fixedSize ?? (plate ? size : undefined)) ?? poster} traveling={traveling}>
    {!fixedSize&&plate ? <PricePlateControls size={size} apply={setSize}/> : caption && <span className="pc-model-caption">{caption}</span>}
  </MeshViewport>;
}

export function MeshViewport({ name, meshUrl: url, emptyLabel, errorLabel, viewportRef, poster, traveling = false,
  doorsOpen = false, onToggleDoors, inspectDoor, selectedPart, onPartPick, mesh: suppliedMesh,
  record, trialSize, children, inspect = false }: {
  inspect?: boolean;
  name: string;
  meshUrl: string | null;
  emptyLabel: string;
  errorLabel?: string;
  viewportRef?: Ref<HTMLDivElement>;
  poster?: string;
  traveling?: boolean;
  doorsOpen?: boolean;
  onToggleDoors?: () => void;
  inspectDoor?: number;
  selectedPart?: string | null;
  onPartPick?: (id: string | null) => void;
  mesh?: CabinetMesh;
  record?: PriceRecord;
  trialSize?: TrialSize;
  children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<LiveModel | null>(null);
  const preview = useRef({record, trialSize});
  const controls = useRef<CabinetControls>({ doorsOpen, inspectDoor, selectedPart, onPartPick });
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: Boolean(url) });
  const identity = inspect && record ? previewKey(record) : record ? materialMeshKey(record) : url;
  const covering = Boolean(poster && (traveling || state.busy || state.error || !url));

  useEffect(() => {
    controls.current = { doorsOpen, inspectDoor, selectedPart, onPartPick };
    if (live.current) updateViewer(live.current, controls.current);
  }, [doorsOpen, inspectDoor, selectedPart, onPartPick]);

  // Keep the loaded original and WebGL context when trying another cabinet.
  // No second CAD download, persistent selection or quotation mutation.
  useEffect(() => {
    const previous = preview.current;
    preview.current = {record, trialSize};
    const model = live.current;
    if (model?.original && record && (record.id === previous.record?.id || (inspect && previous.record &&
      previewKey(record)===previewKey(previous.record))) &&
      (trialSize?.width!==previous.trialSize?.width || trialSize?.height!==previous.trialSize?.height)) {
      model.mesh = catalogMesh(model.original, record, trialSize);
      model.reset++;
      updateViewer(model, controls.current);
    }
  }, [record, trialSize, inspect]);

  useEffect(() => {
    if (!url || !host.current) return;
    const meshUrl = url;
    const element = host.current;
    const request = new AbortController();
    if(inspect)containGesture(element,request.signal);
    setState({ busy: true });
    async function mount() {
      try {
        const [runtime, original] = await Promise.all([
          loadViewer(),
          suppliedMesh ?? (record?.meshUrl===meshUrl ? readMaterialMesh(record,request.signal) : readCabinetMesh(meshUrl, request.signal)),
        ]);
        if (request.signal.aborted) return;
        const mesh = suppliedMesh ?? catalogMesh(original, preview.current.record, preview.current.trialSize);
        const viewer = runtime.mount(element);
        live.current = { viewer, mesh, reset: 0, original: preview.current.record ? original : undefined };
        updateViewer(live.current, controls.current);
        setState({ busy: false });
      } catch (error) {
        if (!request.signal.aborted) {
          setState({ busy: false, error: error instanceof Error ? error.message : "三维模型暂不可用。" });
        }
      }
    }
    void mount();
    return () => {
      request.abort();
      live.current?.viewer.dispose();
      live.current = null;
    };
  }, [inspect, retry, suppliedMesh, identity]);

  return <div className="price-model-block">
    {children}
    <div className="price-viewport" ref={viewportRef} aria-label={name + " 三维视口"}>
      {poster && <img className="price-model-poster" src={poster} alt=""
        data-visible={covering || undefined} data-flying={traveling || undefined} aria-hidden="true" />}
      {url ? <>
        <div className="price-viewport-host" ref={host} data-covered={covering || undefined} />
        {state.busy && <div className="price-viewport-overlay" data-over-poster={Boolean(poster) || undefined}
          role="status">正在加载三维模型</div>}
        {state.error && <div className="price-viewport-overlay" data-over-poster={Boolean(poster) || undefined} role="alert">
          <span>{errorLabel ?? state.error}</span>
          <Button size="sm" variant="secondary" onClick={() => setRetry(value => value + 1)}>重试</Button>
        </div>}
      </> : <div className="price-viewport-overlay" data-over-poster={Boolean(poster) || undefined}>
        <Box size={28} aria-hidden="true" />
        <span>{emptyLabel}</span>
      </div>}
    </div>
    {url && <div className="price-viewport-actions">
      <span>拖动旋转 · 滚轮缩放</span>
      <div className="mesh-viewport-buttons">
        {onToggleDoors && <Button size="sm" variant="secondary" aria-pressed={doorsOpen}
          disabled={traveling || state.busy || Boolean(state.error)} onClick={onToggleDoors}>
          <PanelsTopLeft size={14} aria-hidden="true" />{doorsOpen ? "关闭柜门" : "打开柜门"}
        </Button>}
        <Button size="sm" variant="secondary" disabled={traveling || state.busy || Boolean(state.error)} onClick={() => {
          const model = live.current;
          if (model) {
            model.reset += 1;
            updateViewer(model, controls.current);
          }
        }}><RotateCcw size={14} aria-hidden="true" />复位视角</Button>
      </div>
    </div>}
  </div>;
}
