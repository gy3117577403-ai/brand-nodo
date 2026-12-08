import { useEffect, useRef, useState, type Ref } from "react";
import { Box, PanelsTopLeft, RotateCcw } from "lucide-react";
import Button from "./arc/button/button";
import { assetUrl, modelStatus, viewerUrl, type PriceRecord } from "./price-library-api";
import type { CabinetFace, CabinetHole, CabinetPoint } from "./engineering-api";

type Mesh = { parts: { id?: string }[]; faces?: CabinetFace[]; dimensions?: { width: number; depth: number; height: number } };
const boardViews = {
  door: "front", door_right: "front", mount: "front", top: "top",
  bottom: "bottom", back: "rear", left: "left", right: "right",
} as const;
type BoardView = typeof boardViews[keyof typeof boardViews];
type HoleOverlay = { holes: CabinetHole[]; active: CabinetHole | null; editing: string | null; issue: string };
type DrillInput = {
  pick: (plane: CabinetPoint | null, surface: CabinetPoint | null, obstructed: boolean) => void;
  edit: (id: string) => boolean;
  move: (u: number, v: number) => void;
};
export type CabinetDrillView = {
  face: CabinetFace | null;
  isolated: boolean;
  overlay: HoleOverlay;
  input?: DrillInput;
};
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
  update(mesh: Mesh, open: boolean, paused: boolean, reset: number, options: {
    catalogPreview: true;
    parts?: { selected: string[]; hidden?: string[]; pick?: (id: string) => void; clear?: () => void };
    orientation?: { view?: BoardView; restore?: DoorInspection };
    holePreview?: HoleOverlay;
    drilling?: DrillInput & { snap: number };
  }): void;
  dispose(): void;
};
type LiveModel = { viewer: ActiveViewer; mesh: Mesh; reset: number; focusedFace?: string };
type CabinetControls = {
  doorsOpen: boolean;
  inspectDoor?: number;
  selectedPart?: string | null;
  onPartPick?: (id: string | null) => void;
  drillView?: CabinetDrillView;
};
type AEViewer = {
  mount(host: HTMLElement): ActiveViewer;
  checkHolePlacement?: (hole: CabinetHole, face: CabinetFace, others: CabinetHole[], editing?: string) => string;
};
declare global {
  interface Window { nodoDrawAE0573?: AEViewer }
}

let engine: Promise<AEViewer> | undefined;
export const legacyHoleIssue = (hole: CabinetHole, face: CabinetFace, others: CabinetHole[]) =>
  window.nodoDrawAE0573?.checkHolePlacement?.(hole, face, others, hole.id) ?? "";

function updateViewer(model: LiveModel, { doorsOpen, inspectDoor, selectedPart, onPartPick, drillView }: CabinetControls) {
  const dimensions = model.mesh.dimensions;
  const focused = drillView?.isolated ? drillView.face : null;
  const view = focused ? boardViews[focused.id as keyof typeof boardViews] : undefined;
  if (model.focusedFace !== focused?.id) {
    model.focusedFace = focused?.id;
    model.reset += 1;
  }
  // View the inside face of the right door from the front-left, using the
  // legacy viewer's camera restore rather than changing its orbit controls.
  const restore: DoorInspection | undefined = !drillView && doorsOpen && inspectDoor && dimensions ? {
    id: inspectDoor,
    camera: {
      position: [dimensions.width * 0.2, -Math.max(dimensions.width, dimensions.depth) * 1.12, dimensions.height * 1.2],
      target: [dimensions.width * 0.55, -dimensions.width * 0.10, dimensions.height * 0.52],
      up: [0, 0, 1], zoom: 1, fov: 34, view: "iso", reset: model.reset,
    },
  } : undefined;
  const drillFace = drillView?.face;
  const hidden = focused ? model.mesh.parts.flatMap(part => part.id && part.id !== focused.part ? [part.id] : []) : undefined;
  model.viewer.update(model.mesh, doorsOpen && !focused, false, model.reset, {
    catalogPreview: true,
    orientation: restore || view ? { restore, view } : undefined,
    holePreview: drillView?.overlay,
    drilling: drillView?.input && { ...drillView.input, snap: 0.1 },
    parts: drillView ? { selected: drillFace ? [drillFace.part] : [], hidden } : selectedPart || onPartPick ? {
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

export function ModelViewer({ item, viewportRef, poster, traveling = false }: {
  item: PriceRecord;
  viewportRef?: Ref<HTMLDivElement>;
  poster?: string;
  traveling?: boolean;
}) {
  return <MeshViewport name={item.name} meshUrl={item.meshUrl}
    emptyLabel={modelStatus[item.modelStatus] || "暂无三维"}
    viewportRef={viewportRef} poster={poster} traveling={traveling} />;
}

export function MeshViewport({ name, meshUrl: url, emptyLabel, viewportRef, poster, traveling = false,
  doorsOpen = false, onToggleDoors, inspectDoor, selectedPart, onPartPick, drillView, onFaces }: {
  name: string;
  meshUrl: string | null;
  emptyLabel: string;
  viewportRef?: Ref<HTMLDivElement>;
  poster?: string;
  traveling?: boolean;
  doorsOpen?: boolean;
  onToggleDoors?: () => void;
  inspectDoor?: number;
  selectedPart?: string | null;
  onPartPick?: (id: string | null) => void;
  drillView?: CabinetDrillView;
  onFaces?: (url: string, faces: CabinetFace[]) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<LiveModel | null>(null);
  const controls = useRef<CabinetControls>({ doorsOpen, inspectDoor, selectedPart, onPartPick, drillView });
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: Boolean(url) });
  const covering = Boolean(poster && (traveling || state.busy || state.error || !url));

  useEffect(() => {
    controls.current = { doorsOpen, inspectDoor, selectedPart, onPartPick, drillView };
    if (live.current) updateViewer(live.current, controls.current);
  }, [doorsOpen, inspectDoor, selectedPart, onPartPick, drillView]);

  useEffect(() => {
    if (!url || !host.current) return;
    const meshUrl = url;
    const element = host.current;
    const request = new AbortController();
    setState({ busy: true });
    async function mount() {
      try {
        const [runtime, mesh] = await Promise.all([
          loadViewer(),
          fetch(assetUrl(meshUrl), { signal: request.signal }).then(async (response) => {
            if (!response.ok) throw new Error("此版三维网格暂不可读取。");
            const data: Mesh = await response.json();
            if (!Array.isArray(data.parts) || !data.parts.length) throw new Error("三维网格无可显示的零件。");
            return data;
          }),
        ]);
        if (request.signal.aborted) return;
        const viewer = runtime.mount(element);
        live.current = { viewer, mesh, reset: 0 };
        updateViewer(live.current, controls.current);
        onFaces?.(meshUrl, Array.isArray(mesh.faces) ? mesh.faces : []);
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
  }, [url, retry, onFaces]);

  return <div className="price-model-block">
    <div className="price-viewport" ref={viewportRef} aria-label={name + " 三维视口"}>
      {poster && <img className="price-model-poster" src={poster} alt=""
        data-visible={covering || undefined} data-flying={traveling || undefined} aria-hidden="true" />}
      {url ? <>
        <div className="price-viewport-host" ref={host} data-covered={covering || undefined} />
        {state.busy && <div className="price-viewport-overlay" data-over-poster={Boolean(poster) || undefined}
          role="status">正在加载三维模型</div>}
        {state.error && <div className="price-viewport-overlay" data-over-poster={Boolean(poster) || undefined} role="alert">
          <span>{state.error}</span>
          <Button size="sm" variant="secondary" onClick={() => setRetry(value => value + 1)}>重试</Button>
        </div>}
      </> : <div className="price-viewport-overlay" data-over-poster={Boolean(poster) || undefined}>
        <Box size={28} aria-hidden="true" />
        <span>{emptyLabel}</span>
      </div>}
    </div>
    {url && <div className="price-viewport-actions">
      <span>{drillView?.input ? "点击板面定位孔中心 · 滚轮缩放" : "拖动旋转 · 滚轮缩放"}</span>
      <div className="mesh-viewport-buttons">
        {onToggleDoors && !drillView?.isolated && <Button size="sm" variant="secondary" aria-pressed={doorsOpen}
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
