import { useEffect, useState } from "react";
import type { CabinetMesh } from "./engineering-board-geometry";
import { assetUrl } from "./price-library-api";

export async function readCabinetMesh(url: string, signal: AbortSignal): Promise<CabinetMesh> {
  const response = await fetch(assetUrl(url), { signal });
  if (!response.ok) throw new Error("此版 CAD 网格暂不可读取。");
  const mesh: CabinetMesh = await response.json();
  if (!Array.isArray(mesh.parts) || !mesh.parts.length) throw new Error("CAD 网格无可显示的零件。");
  return mesh;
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
