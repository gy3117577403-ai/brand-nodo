import { useEffect, useState } from "react";
import type { CabinetMesh } from "./engineering-board-geometry";
import { assetUrl } from "./price-library-api";

// Archived meshes are immutable under the full project + revision URL. Keep the
// cache in this signed-in tab only, and evict failures, temporary and oversized meshes.
const cache = new Map<string, { data: Promise<CabinetMesh>; size: number }>();
const maxBytes = 12 * 1024 * 1024;

async function load(url: string, signal?: AbortSignal): Promise<CabinetMesh> {
  const response = await fetch(assetUrl(url), { signal });
  if (!response.ok) throw new Error("此版 CAD 网格暂不可读取。");
  const mesh: CabinetMesh = await response.json();
  if (!Array.isArray(mesh.parts) || !mesh.parts.length) throw new Error("CAD 网格无可显示的零件。");
  const entry = cache.get(url);
  if (entry) {
    const bytes = Number(response.headers.get("Content-Length"));
    entry.size = !response.headers.has("Content-Encoding") && bytes > 0 ? bytes : maxBytes + 1;
    let total = Array.from(cache.values()).reduce((sum, item) => sum + item.size, 0);
    for (const [key, item] of cache) {
      if (total <= maxBytes && cache.size <= 3) break;
      total -= item.size;
      cache.delete(key);
    }
  }
  return mesh;
}

export async function readCabinetMesh(url: string, signal: AbortSignal): Promise<CabinetMesh> {
  signal.throwIfAborted();
  if (!/\/(cabinet|previews|plate-review)\/\d+\/mesh$/.test(url)) return load(url, signal);
  if (!cache.has(url)) {
    const data = load(url).catch(error => {
      if (cache.get(url)?.data === data) cache.delete(url);
      throw error;
    });
    cache.set(url, { data, size: 0 });
  }
  const value = await cache.get(url)!.data;
  signal.throwIfAborted();
  return value;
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
