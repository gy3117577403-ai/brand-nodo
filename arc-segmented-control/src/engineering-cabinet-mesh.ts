import { useEffect, useState } from "react";
import type { CabinetMesh } from "./engineering-board-geometry";
import { assetUrl, type PriceRecord } from "./price-library-api";
import { meshCache } from "./mesh-cache";

// Archived meshes are immutable under the full project + revision URL. Keep the
// cache in this signed-in tab only, and evict failures, temporary and oversized meshes.
const archived = meshCache<CabinetMesh>(3, 12 * 1024 * 1024);

// Separate from the cabinet cache: a material can change without its URL changing.
const materialMeshes = meshCache<CabinetMesh>(4, 16 * 1024 * 1024);
export const materialMeshKey = (p:PriceRecord) =>
  JSON.stringify([p.id,p.meshUrl,p.version,p.revision,p.fitting?.digest]);

export function readMaterialMesh(p:PriceRecord,signal:AbortSignal,low=false){
  const url=p.meshUrl;
  if(!url)return Promise.reject(new Error("此物料没有可读取的网格。"));
  return materialMeshes(materialMeshKey(p),signal,request=>load(url,request,low));
}

async function load(url: string, signal: AbortSignal, low=false) {
  const response = await fetch(assetUrl(url), { signal, priority:low?"low":"auto" });
  if (!response.ok) throw new Error("此版 CAD 网格暂不可读取。");
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  const mesh: CabinetMesh = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(mesh.parts) || !mesh.parts.length) throw new Error("CAD 网格无可显示的零件。");
  return { mesh, bytes: bytes.byteLength };
}

export async function readCabinetMesh(url: string, signal: AbortSignal): Promise<CabinetMesh> {
  signal.throwIfAborted();
  if (!/\/(cabinet|previews|plate-review)\/\d+\/mesh$/.test(url)) return (await load(url, signal)).mesh;
  return archived(url, signal, request => load(url, request));
}

export function useCabinetMesh(url?: string | null) {
  const [loaded, setLoaded] = useState<{ url: string; mesh?: CabinetMesh; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    readCabinetMesh(url, controller.signal).then(mesh => {
      if (!controller.signal.aborted) setLoaded({ url, mesh });
    }).catch(cause => {
      if (!controller.signal.aborted) setLoaded({ url, error: cause instanceof Error ? cause.message : "读取 CAD 网格失败。" });
    });
    return () => controller.abort();
  }, [url, attempt]);

  const current = loaded?.url === url ? loaded : undefined;
  return {
    mesh: current?.mesh, error: current?.error, loading: Boolean(url && !current),
    retry: () => { setLoaded(undefined); setAttempt(value => value + 1); },
  };
}
