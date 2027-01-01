import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Box, RotateCcw } from "lucide-react";
import Button from "./arc/button/button";
import { assetUrl, modelStatus, viewerUrl, type PriceRecord } from "./price-library-api";
import { lockOrientation } from "./lock-catalog-view";
import { catalogMesh } from "./catalog-preview";
import type { CabinetMesh } from "./engineering-board-geometry";

type Mesh = CabinetMesh & { trialView?: "top" };
class StaleModel extends Error {}

function orientation(mesh: Mesh) {
  return mesh.trialView === "top" ? { view: "top" as const } : lockOrientation(mesh);
}
type ActiveViewer = {
  update(mesh: Mesh, open: boolean, paused: boolean, reset: number, options: {
    catalogPreview: true; orientation?: { view: "top" };
  }): void;
  dispose(): void;
};
type AEViewer = { mount(host: HTMLElement): ActiveViewer };
declare global {
  interface Window { nodoDrawAE0573?: AEViewer }
}

let engine: Promise<AEViewer> | undefined;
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

export function ModelViewer({ item, viewportRef, poster, traveling = false, loadingIndicator }: {
  item: PriceRecord;
  loadingIndicator?: ReactNode;
  // The shared library handles interactive sizing. Quote selection stays read-only.
  inspect?: boolean;
  viewportRef?: Ref<HTMLDivElement>;
  poster?: string;
  traveling?: boolean;
}) {
  return <MeshViewport name={item.name} meshUrl={item.meshUrl} poster={poster} loadingIndicator={loadingIndicator}
    emptyLabel={modelStatus[item.modelStatus] || "暂无三维"} viewportRef={viewportRef} traveling={traveling}/>;
}

// Directory details already read the mesh to derive dimensions. Use those same
// parts for the preview, keeping the existing item viewer's lazy path intact.
export function MeshViewport({ name, meshUrl: url, mesh: suppliedMesh, emptyLabel, errorLabel, viewportRef, poster, traveling = false,
  record, controls, onRematch, loadingIndicator, children }: {
  inspect?: boolean;
  children?: ReactNode;
  name: string;
  loadingIndicator?: ReactNode;
  meshUrl: string | null;
  mesh?: Mesh;
  record?: PriceRecord;
  controls?: (reset: () => void, ready: boolean) => ReactNode;
  onRematch?: () => void;
  emptyLabel: string;
  errorLabel?: string;
  viewportRef?: Ref<HTMLDivElement>;
  poster?: string;
  traveling?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<{ viewer: ActiveViewer; mesh: Mesh; reset: number } | null>(null);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<{ busy: boolean; error?: string; stale?: boolean }>({ busy: Boolean(url) });
  const covering = Boolean(poster && !state.stale && (traveling || state.busy || state.error || !url));

  useEffect(() => {
    if (!url || !host.current) return;
    const element = host.current;
    const request = new AbortController();
    setState({ busy: true });
    async function mount() {
      try {
        const [runtime, original] = await Promise.all([
          loadViewer(),
          suppliedMesh ?? fetch(assetUrl(url!), { signal: request.signal }).then(async (response) => {
            if (record && (response.status === 409 || response.status === 403)) {
              throw new StaleModel(response.status === 409 ? "附件模型已更新。" : "当前预览已失效。");
            }
            if (!response.ok) throw new Error("此版三维网格暂不可读取。");
            const data: Mesh = await response.json();
            if (!Array.isArray(data.parts) || !data.parts.length) throw new Error("三维网格无可显示的零件。");
            return data;
          }),
        ]);
        if (request.signal.aborted) return;
        const mesh = record && !suppliedMesh ? catalogMesh(original, record) : original;
        const viewer = runtime.mount(element);
        live.current = { viewer, mesh, reset: 0 };
        viewer.update(mesh, false, false, 0, { catalogPreview: true, orientation: orientation(mesh) });
        setState({ busy: false });
      } catch (error) {
        if (!request.signal.aborted) {
          setState({ busy: false, stale: error instanceof StaleModel,
            error: error instanceof Error ? error.message : "三维模型暂不可用。" });
        }
      }
    }
    void mount();
    return () => {
      request.abort();
      live.current?.viewer.dispose();
      live.current = null;
    };
  }, [url, retry, suppliedMesh, record]);

  const ready = !traveling && !state.busy && !state.error;
  function reset() {
    const model = live.current;
    if (model) model.viewer.update(model.mesh, false, false, ++model.reset,
      { catalogPreview: true, orientation: orientation(model.mesh) });
  }

  return <div className="price-model-block">
    {children}
    <div className="price-viewport" ref={viewportRef} aria-label={name + " 三维视口"}>
      {poster && <img className="price-model-poster" src={poster} alt=""
        data-visible={covering || undefined} data-flying={traveling || undefined} aria-hidden="true" />}
      {url ? <>
        <div className="price-viewport-host" ref={host} data-covered={covering || undefined} />
        {state.busy && <div className="price-viewport-overlay" data-over-poster={Boolean(poster) || undefined}
          role={loadingIndicator ? undefined : "status"}>{loadingIndicator ?? "正在加载三维模型"}</div>}
        {state.error && <div className="price-viewport-overlay" data-over-poster={covering || undefined} role="alert">
          <span>{errorLabel ?? state.error}</span>
          {state.stale && onRematch
            ? <Button type="button" size="sm" variant="secondary" onClick={onRematch}>重新匹配</Button>
            : <Button type="button" size="sm" variant="secondary" onClick={() => setRetry(value => value + 1)}>重试</Button>}
        </div>}
      </> : <div className="price-viewport-overlay" data-over-poster={Boolean(poster) || undefined}>
        <Box size={28} aria-hidden="true" />
        <span>{emptyLabel}</span>
      </div>}
    </div>
    {url && (controls ? controls(reset, ready) : <div className="price-viewport-actions">
      <span>拖动旋转 · 滚轮缩放</span>
      <Button type="button" size="sm" variant="secondary" disabled={!ready} onClick={reset}><RotateCcw size={14} aria-hidden="true" />复位视角</Button>
    </div>)}
  </div>;
}
