import { trialPrefix, workspaceTransport, workspaceUrl } from "./trial-route";

/** Shared tracker. Browser requests are transient. Only the office can declare a CAD job complete. */
export type Task = {
  id: string; name: string; stage: string; percent: number; elapsed: number; remaining?: number;
  started: number; state: "queued" | "running" | "ready" | "failed" | "cancelled";
  project?: string; revision?: number; activity?: string; type: "model" | "drawing" | "request" | "cost"; local?: boolean; cancellable?: boolean;
  cost?: CostTiming;
};
export type CostTiming = {
  state: "queued" | "running" | "offline" | "failed"; stage: string; started: number;
  updated?: number; remaining?: number; issue?: string;
};
export type Candidate = { name: string; description: string; revision: number; url: string };
export const activeTask = (t: Task) => t.state === "running" || t.state === "queued";
export function duration(value: number) {
  const s = Math.max(0, Math.round(value));
  return s < 60 ? s + " 秒" : Math.floor(s / 60) + " 分 " + String(s % 60).padStart(2, "0") + " 秒";
}

export function taskUrl(task: Task) {
  const next = new URL(workspaceUrl("/project-workbench.html"), location.origin);
  next.searchParams.set("view", "models");
  next.searchParams.set(task.local ? "cabinetProject" : "cabinetTask", task.project!);
  if (task.type === "drawing") {
    next.searchParams.set("cabinetView", "drawings");
    next.searchParams.set("jobRevision", String(task.revision));
  }
  return next.href;
}
const requests = new Map<string, Task>();
const delayedCosts = new Map<string, ReturnType<typeof setTimeout>>();
let revision = 0;
let jobs: Task[] = [];
let updated = Date.now();
let timer = 0;
let loading = false;
let rerun = false;
let mounted = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(cb => cb());
const role = typeof document !== "undefined" && document.querySelector<HTMLMetaElement>('meta[name="nodo-workspace-role"]')?.content;
const enabled = role === "engineering" || role === "admin";
const base = "/api/engineering/jobs";
const nativeFetch = workspaceTransport(globalThis.fetch.bind(globalThis));

type Snapshot = { items: Task[]; engineering: boolean; offline: boolean; notice?: Task };
let state: Snapshot = { items: [], engineering: false, offline: false };
export const snapshot = () => state;
export function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function dismissNotice() { state = { ...state, notice: undefined }; notify(); }
export function costTime(timing: CostTiming, now = Date.now()) {
  const { state, started, updated, remaining } = timing;
  const end = state === "failed" ? updated ?? started : now;
  const elapsed = duration(Math.floor((end - started) / 1000));
  if (state === "failed") return "用时 " + elapsed;
  if (state === "queued") return "已排队 " + elapsed;
  const used = "已用 " + elapsed;
  if (state === "offline") return timing.stage.includes("重连") ? used : used + " · 正在重连";
  if (remaining == null || !Number.isFinite(remaining)) return used;
  // The server estimate applies at the last poll, independently of engineering jobs.
  const left = Math.ceil(remaining - Math.max(0, now - (updated ?? started)) / 1000);
  return used + (left > 0 ? " · 约剩 " + duration(left) : " · 仍在计算");
}
export function taskTiming(task: Task) {
  if (task.cost) return costTime(task.cost);
  const delta = activeTask(task) ? Math.max(0, Math.floor((Date.now() - updated) / 1000)) : 0;
  const elapsed = task.type === "request" ? Math.floor((Date.now() - task.started) / 1000) : task.elapsed + delta;
  const left = (task.remaining ?? 0) - (task.type === "request" ? elapsed : delta);
  if (!activeTask(task)) return "用时 " + duration(elapsed);
  return (task.state === "queued" ? "已排队 " : "已用 ") + duration(elapsed) +
    (task.state === "queued" ? "" : state.offline && task.project ? " · 正在重连" :
      left > 0 ? " · 约剩 " + duration(left) : task.type === "request" ? "" :
      task.remaining != null ? " · 仍在计算" : " · 正在估时");
}
function refresh(patch: Partial<Snapshot> = {}) {
  const items = [...jobs, ...requests.values()].filter(t => !delayedCosts.has(t.id));
  state = { ...state, ...patch, items };
  notify();
}
/** Track the product task across requests without a separate toast for each poll. */
export function reportCostTask(id: string, name = "", timing?: CostTiming) {
  const key = "cost:" + id;
  const previous = requests.get(key);
  const pending = delayedCosts.get(key);
  if (!timing) {
    clearTimeout(pending);
    delayedCosts.delete(key);
    if (requests.delete(key) && pending === undefined) refresh();
    return;
  }
  const failed = timing.state === "failed";
  if (failed && timing.updated == null) timing = { ...timing, updated: Date.now() };
  requests.set(key, { id: key, name: name || "报价成本", type: "cost", started: timing.started, elapsed: 0, percent: 0,
    stage: failed ? timing.issue || timing.stage : timing.stage,
    state: timing.state === "offline" ? "running" : timing.state, cost: timing });
  const wait = 360 - (Date.now() - timing.started);
  if (!failed && wait > 0 && (!previous || pending !== undefined)) {
    if (pending === undefined) delayedCosts.set(key, setTimeout(() => {
      delayedCosts.delete(key);
      refresh();
    }, wait));
    return;
  }
  clearTimeout(pending);
  delayedCosts.delete(key);
  refresh();
}
function schedule(delay: number) {
  if (!mounted || !enabled) return;
  clearTimeout(timer);
  timer = window.setTimeout(sync, delay);
}
export async function api(url: string, body?: object) {
  const response = await nativeFetch(url, {
    cache: "no-store", redirect: "error", credentials: "same-origin",
    ...(body ? { method: "POST", body: JSON.stringify(body), headers: {
      "Content-Type": "application/json", "X-NODO-Request": "engineering",
    } } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.message || data.error || "请求未完成，请重试");
  return data;
}
export async function sync() {
  if (!enabled || !mounted) return;
  if (loading) { rerun = true; return; }
  loading = true;
  try {
    const data = await api(base) as { items: Task[]; engineering: boolean };
    const next = data.items;
    const completed = next.find(task => !activeTask(task) && task.state !== "cancelled" &&
      jobs.some(prev => prev.id === task.id && activeTask(prev)));
    jobs = next;
    updated = Date.now();
    refresh({ engineering: data.engineering, offline: false, ...(completed ? { notice: completed } : {}) });
    schedule(document.hidden ? 15000 : jobs.some(activeTask) ? 1800 : 45000);
  } catch {
    refresh({ offline: true });
    schedule(6500);
  } finally {
    loading = false;
    if (rerun) { rerun = false; schedule(80); }
  }
}
export const candidates = async (): Promise<Candidate[]> => (await api(base + "?batch=1")).candidates || [];
export const cancel = async (task: Task) => { await api(base, { cancel: task.id }); await sync(); };

export function observeTasks() {
  mounted = true;
  void sync();
  const resume = () => { if (!document.hidden) void sync(); };
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
  window.addEventListener("pageshow", resume);
  return () => {
    mounted = false; clearTimeout(timer);
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("online", resume);
    window.removeEventListener("pageshow", resume);
  };
}

/** Delay the indicator, never the request. No fabricated percentages for CPU-bound work. */
export function beginTask(name: string, stage = "处理中") {
  const id = "browser-" + (++revision);
  const task: Task = { id, name, stage, started: Date.now(), type: "request", percent: 0, state: "running", elapsed: 0 };
  const show = setTimeout(() => { requests.set(id, task); refresh(); }, 360);
  return {
    update(value: number, text: string) {
      task.percent = Math.min(99, Math.max(task.percent, Math.floor(value)));
      task.stage = text;
      // Once enough bytes have arrived, estimate the transfer's total duration.
      // Server validation after upload has no reliable byte-based ETA.
      const spent = (Date.now() - task.started) / 1000;
      task.remaining = spent >= 1 && value >= 2 && value < 100 ? Math.round(spent * 100 / value) : undefined;
      if (requests.has(id)) refresh();
    },
    end() { clearTimeout(show); if (requests.delete(id)) refresh(); },
  };
}

function label(path: string, method: string, upload: boolean) {
  if (upload) return "上传文件";
  if (path.endsWith("/cost-stamps")) return "核对成本版本";
  if (path.endsWith("/material-preview")) return "读取板件和辅材";
  if (path.endsWith("/labor-preview")) return "读取计工净重";
  if (/hole-imports/.test(path)) return "识别图纸和孔组";
  if (/takeoff/.test(path)) return "展开与取量";
  if (/assembly|interference|checks/.test(path)) return "检查装配和干涉";
  if (/\.zip$|\.(dwg|dxf|step|xlsx|pdf)$|download|export/.test(path)) return "下载文件";
  if (/mesh|viewport/.test(path)) return "读取三维模型";
  if (/prices?|library|catalog|materials/.test(path)) return method === "GET" ? "读取价格和物料" : "更新物料库";
  if (/quotes?|sales/.test(path)) return method === "GET" ? "读取报价" : "处理报价";
  if (/orders?/.test(path)) return "读取订单资料";
  if (/engineering/.test(path)) return method === "GET" ? "读取工程" : "提交工程";
  return method === "GET" ? "读取工作台" : "保存更改";
}

function trackedCost(path: string) {
  if (path.endsWith("/cost-progress")) return true;
  const match = /^\/api\/selection\/quotes\/([^/]+)\/lines\/([^/]+)\/(material|labor)-preview$/.exec(path);
  if (!match) return false;
  const key = "cost:" + match.slice(1).join(":");
  for (const [id, task] of requests) {
    if ((id === key || id.startsWith(key + ":")) && activeTask(task)) return true;
  }
  return false;
}

// Preserve native Response, abort, redirect, headers and streaming semantics for every caller.
// Transfers with byte counts use the dedicated reader below, not a cloned response body.
if (typeof document !== "undefined" && document.getElementById("nodo-account")) {
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const path = trialPrefix && url.pathname.startsWith(trialPrefix + "/")
      ? url.pathname.slice(trialPrefix.length) : url.pathname;
    if (url.origin !== location.origin || !path.startsWith("/api/") ||
        /\/jobs$|\/workspace\/messages|heartbeat|\/presence|\/events|\/unread|\/notifications|\/session/.test(path)) {
      return nativeFetch(input, init);
    }
    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    // Background catalogue reconciliation and lazy thumbnails have their own
    // retry/fallback state. Never put those reads in front of a user's task.
    if (method === "GET" && init?.priority === "low" && /^\/api\/price-library(?:\/|$)/.test(path)) {
      return nativeFetch(input, init);
    }
    const mutation = method === "POST" && path.startsWith("/api/engineering/");
    const repeated = !mutation && (trackedCost(path) || jobs.some(t => activeTask(t) && t.project && path.includes(t.project)));
    const work = repeated ? undefined : beginTask(label(path, method, init?.body instanceof FormData),
      method === "GET" ? "等待服务响应" : "提交并核对");
    try {
      const response = await nativeFetch(input, init);
      if (mutation && response.ok && /\/(?:drawings|previews|generate|cabinet|plate-review|accept|save|apply)$/.test(path)) schedule(90);
      return response;
    } finally { work?.end(); }
  };
}

export async function downloadBlob(response: Response, name: string) {
  const size = Number(response.headers.get("Content-Length"));
  if (!size || !response.body || response.headers.has("Content-Encoding")) return response.blob();
  const file = beginTask(name, "接收文件");
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  try {
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value as Uint8Array<ArrayBuffer>);
      bytes += value.length;
      file.update(bytes * 100 / size, (bytes / 1048576).toFixed(1) + " / " + (size / 1048576).toFixed(1) + " MB");
    }
    return new Blob(chunks, { type: response.headers.get("content-type") || "" });
  } finally { reader.releaseLock(); file.end(); }
}

// Avoid serializing every revision, BOM and hole set every 1.5s. A slow fallback
// also recovers unfinished legacy jobs or a server that restarted while drawing.
export function followTask(id: string | undefined, signal: AbortSignal, read: () => void) {
  if (signal.aborted) return;
  const tracked = id && mounted && enabled;
  const resume = () => {
    clean();
    if (!signal.aborted) read();
  };
  const fallback = setTimeout(resume, tracked ? 15000 : 1500);
  const stop = subscribe(() => {
    if (tracked && jobs.some(t => t.id === id && !activeTask(t))) resume();
  });
  function clean() {
    clearTimeout(fallback);
    stop();
    signal.removeEventListener("abort", clean);
  }
  signal.addEventListener("abort", clean, { once: true });
  if (tracked && !jobs.some(t => t.id === id && activeTask(t))) schedule(120);
}

/** FormData upload byte counts are only exposed by XHR. Let the browser set its multipart boundary. */
export function upload(url: string, data: FormData, headers: HeadersInit, signal?: AbortSignal) {
  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const xhr = new XMLHttpRequest();
    xhr.open("POST", workspaceUrl(url));
    new Headers(headers).forEach((v, k) => xhr.setRequestHeader(k, v));
    const transfer = beginTask("上传文件", "发送文件");
    const abort = () => xhr.abort();
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total) transfer.update(event.loaded * 100 / event.total,
        event.loaded === event.total ? "服务端核对文件" : "已发送 " + (event.loaded / 1048576).toFixed(1) + " MB");
    };
    xhr.onload = () => {
      if (!xhr.status) { reject(new TypeError("上传已中断")); return; }
      resolve(new Response(xhr.status === 204 ? null : xhr.responseText, { status: xhr.status }));
    };
    xhr.onerror = () => reject(new TypeError("上传未完成"));
    xhr.onabort = () => reject(new DOMException("已取消", "AbortError"));
    xhr.onloadend = () => { transfer.end(); signal?.removeEventListener("abort", abort); };
    signal?.addEventListener("abort", abort, { once: true });
    xhr.send(data);
  });
}
