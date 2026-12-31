import { clearWorkspaceSnapshots, invalidateMaterialScopes, refreshSnapshot } from "./workspace-snapshot";

export class PriceRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export function interrupted(error: unknown) {
  return !(error instanceof PriceRequestError) || error.status === 408 || error.status >= 500;
}

// Limit only the catalogue UI, never a CAD job, pricing calculation or upload.
// Keep the deadline through the body read, including a stalled response stream.
export async function withMaterialDeadline<T>(parent: AbortSignal | null | undefined,
  run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  parent?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parent?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 8000);
  try {
    const result = await run(controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    parent?.throwIfAborted();
    if (controller.signal.aborted) throw new Error("等待超过 8 秒，请检查网络后重试。");
    if (error instanceof TypeError) throw new Error("连接中断，请检查网络后重试。");
    if (error instanceof SyntaxError) throw new Error("物料数据不完整，请重新读取。");
    throw error;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", cancel);
  }
}

export type CatalogRequest = {
  background?: boolean;
  // Only set for a cabinet assignment or its matching undo, never a general restore.
  assignment?: boolean;
};

// Time out this subscriber even if another view started the shared request.
// refreshSnapshot only cancels its transport when the last reader leaves.
export function catalogSnapshot<T>(key: string, read: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal, catalog?: CatalogRequest): Promise<T> {
  return catalog
    ? withMaterialDeadline(signal, reader => refreshSnapshot(key, read, reader))
    : refreshSnapshot(key, read, signal);
}

export function readPrice<T>(url: string, init: RequestInit, catalog?: CatalogRequest): Promise<T> {
  async function request(signal?: AbortSignal | null): Promise<T> {
    const response = await fetch(url, { ...init, signal, cache: "no-store",
      ...(catalog?.background ? { priority: "low" as const } : {}) });
    const data = await response.json().catch(error => {
      if (catalog && response.ok) throw error;
      return {};
    });
    signal?.throwIfAborted();
    if (!response.ok) {
      if (response.status === 409 && catalog?.assignment) invalidateMaterialScopes();
      else if ([401, 403, 409].includes(response.status)) clearWorkspaceSnapshots();
      throw new PriceRequestError(data?.error || "价格资料暂不可用，请重试。", response.status);
    }
    if (catalog && (!data || typeof data !== "object" ||
        (url.endsWith("/mount-directory") && !data.adaptations) ||
        (url.includes("?kind=") && !Array.isArray(data.items)))) {
      throw new Error("物料数据不完整，请重新读取。");
    }
    if (init.method === "PUT" || init.method === "POST" &&
        !/\/(view|simulate|check|preview|mount-trial|mount-features|model-convert|mount-drawings)$/.test(url)) {
      if (catalog?.assignment) invalidateMaterialScopes();
      else clearWorkspaceSnapshots();
    }
    return data;
  }
  return catalog?.assignment ? withMaterialDeadline(init.signal, request) : request(init.signal);
}
