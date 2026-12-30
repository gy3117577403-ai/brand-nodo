import { costProgress, costStamps, measureLabor, previewLabor, previewMaterialCost, type CostPending,
  type LaborRequest, type LaborResult, type MaterialBreakdown, type SelectionLine, type Specs } from "./selection-api";
import { reportCostTask, type CostTiming } from "./quote-cost-progress";

type Update = (timing: CostTiming, partial?: MaterialBreakdown) => void;
type Labor = LaborResult | { measured: true };
type Stage = "material" | "labor";
type Job<T> = {
  identity: string; key: string; data?: T; timing?: CostTiming; controller: AbortController;
};
export type ProductJob = {
  stamp?: string; material?: Job<MaterialBreakdown>; labor?: Job<Labor>;
};
export type Target = {
  line: SelectionLine; fields: Specs; draft: boolean; grade: string; parent?: SelectionLine; parentDraft?: boolean;
  material: string; labor?: string;
};

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      window.removeEventListener("online", end);
      resolve();
    };
    const timer = window.setTimeout(end, ms);
    signal.addEventListener("abort", end, { once: true });
    window.addEventListener("online", end, { once: true });
  });
}

const offline = (error: unknown) => !navigator.onLine || error instanceof Error && error.message.includes("未连接到选型服务");

type Clock = CostPending["timing"];
type Observer = { ticket: string; signal: AbortSignal; resolve: (clock: Clock) => void;
  reject: (reason: unknown) => void };
const watchers = new Map<string, Observer[]>();

// Batch all cabinets in one small progress query. It contains no specifications, rates or drawings.
function nextClock(quote: string, ticket: string, signal: AbortSignal) {
  return new Promise<Clock>((resolve, reject) => {
    const group = watchers.get(quote);
    const item = { ticket, signal, resolve, reject };
    if (group) { group.push(item); return; }
    const entries = [item];
    watchers.set(quote, entries);
    window.setTimeout(async () => {
      watchers.delete(quote);
      const active = entries.filter(entry => !entry.signal.aborted);
      for (const entry of entries) if (entry.signal.aborted) entry.resolve(undefined);
      if (!active.length) return;
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 15000);
      try {
        const result = await costProgress(quote, [...new Set(active.map(entry => entry.ticket))], controller.signal);
        for (const entry of active) entry.resolve(result[entry.ticket]);
      } catch (error) {
        for (const entry of active) entry.reject(error);
      } finally {
        window.clearTimeout(timeout);
      }
    }, 1750);
  });
}

export async function pollCost<T extends object>(quote: string, request: () => Promise<T | CostPending>, signal: AbortSignal,
  started: number, update: Update): Promise<T> {
  let disconnected = 0;
  let clock: Clock;
  let runningFrom = Date.now();
  while (!signal.aborted) {
    try {
      if (clock?.ticket) {
        clock = await nextClock(quote, clock.ticket, signal);
        if (signal.aborted) break;
      } else {
        clock = undefined;
      }
      let partial: MaterialBreakdown | undefined;
      if (!clock) {
        const result = await request();
        if (signal.aborted) break;
        if (!("pending" in result)) return result;
        clock = result.timing;
        partial = result.partial;
      }
      const now = Date.now();
      if (clock) started = Math.min(started, now - 1000 * clock.elapsed);
      if (clock?.state === "queued") runningFrom = now;
      if (clock?.running != null) runningFrom = now - clock.running * 1000;
      if (now - runningFrom > 300000) throw new Error("取量超时，请重试。");
      update({ state: clock?.state ?? "running", stage: clock?.stage ?? "等待取量", started, updated: now,
        remaining: clock?.remaining }, partial);
      disconnected = 0;
      if (!clock?.ticket) await wait(2300, signal);
    } catch (error) {
      if (signal.aborted) break;
      if (!offline(error) && !(error instanceof Error && error.name === "AbortError")) throw error;
      runningFrom = Date.now();
      update({ state: "offline", stage: "正在重连", started });
      await wait(Math.min(10000, 1000 * 2 ** disconnected++), signal);
    }
  }
  throw new DOMException("已取消", "AbortError");
}

export function loadLabor(quote: string, line: string, input: LaborRequest, signal: AbortSignal, update: Update) {
  return pollCost<LaborResult>(quote, () => previewLabor(quote, line, input, signal), signal, Date.now(), update);
}

// One reader per open quote. Changing tabs and opening dialogs only subscribe to these results.
export class QuoteCostReader {
  private products = new Map<string, ProductJob>();
  private checking?: AbortController;
  private unavailable?: CostTiming;
  private quote: string;
  private notify: () => void;

  constructor(quote: string, notify: () => void) {
    this.quote = quote;
    this.notify = notify;
  }

  current(target: Target): ProductJob {
    if (this.unavailable && this.checking) {
      const pending = { key: "unverified", timing: this.unavailable, controller: this.checking };
      return { material: { ...pending, identity: target.material },
        labor: target.labor ? { ...pending, identity: target.labor } : undefined };
    }
    return this.verified(target);
  }

  private verified(target: Target): ProductJob {
    const jobs = this.products.get(target.line.key);
    return {
      material: jobs?.material?.identity === target.material ? jobs.material : undefined,
      labor: jobs?.labor?.identity === target.labor ? jobs?.labor : undefined,
    };
  }

  private stop(key: string, job: ProductJob, type: Stage) {
    if (!job[type]) return;
    job[type].controller.abort();
    delete job[type];
    reportCostTask(this.quote + ":" + key + ":" + type, "");
  }

  clear() {
    this.checking?.abort();
    this.unavailable = undefined;
    reportCostTask(this.quote + ":verify");
    this.products.forEach((job, key) => {
      this.stop(key, job, "material");
      this.stop(key, job, "labor");
    });
    this.products.clear();
  }

  retry(key: string, type: Stage) {
    const job = this.products.get(key);
    if (job) {
      this.stop(key, job, type);
      job.stamp = undefined;
      this.notify();
    }
  }

  private async run(target: Target, type: Stage, job: Job<MaterialBreakdown | Labor>) {
    const { fields, grade, line, draft, parent, parentDraft } = target;
    const signal = job.controller.signal;
    const taskId = this.quote + ":" + line.key + ":" + type;
    const started = Date.now();
    const update: Update = (timing, partial) => {
      if (signal.aborted) return;
      job.timing = timing;
      if (partial) job.data = partial;
      reportCostTask(taskId, line.name, timing);
      this.notify();
    };
    const selected = draft ? fields : undefined;
    const origin = parent && { key: parent.key, revision: parent.revision, fields: parentDraft ? parent.fields : undefined };
    const material = (partsOnly: boolean) =>
      previewMaterialCost(this.quote, line.key, line.revision, selected, grade, signal, origin, partsOnly);
    try {
      update({ state: "running", started, stage: type === "material" ? "核对用料" : "核对零件净重" });
      let data: MaterialBreakdown | Labor;
      if (type === "material") {
        data = await pollCost<MaterialBreakdown>(this.quote, () => material(false), signal, started, update);
      } else if (line.laborSetting) {
        data = await loadLabor(this.quote, line.key, { ...line.laborSetting, revision: line.revision,
          fields: selected, grade }, signal, update);
      } else {
        data = await pollCost<{ measured: true }>(this.quote, () => measureLabor(this.quote, line.key,
          { revision: line.revision, fields: selected, version: 0 }, signal), signal, started, update);
      }
      if (signal.aborted) return;
      job.data = data;
      job.timing = undefined;
      reportCostTask(taskId, line.name);
      this.notify();
    } catch (err) {
      if (signal.aborted) return;
      // An unavailable flat must never hide a valid assembly/BOM.
      if (type === "material" && !job.data && fields.kind === "cabinet" && !offline(err)) {
        const parts = await material(true).catch(() => undefined);
        if (parts && !("pending" in parts) && !signal.aborted) job.data = parts;
      }
      update({ state: "failed", started: job.timing?.started ?? started, updated: Date.now(), stage: type === "material" ? "板件取量失败" : "零件取量失败",
        issue: err instanceof Error ? err.message : "成本读取失败，请重试。" });
    }
  }

  async sync(targets: Target[]) {
    this.checking?.abort();
    const controller = this.checking = new AbortController();
    const { signal } = controller;
    const known: Record<string, string> = {};
    const active = new Set(targets.map(t => t.line.key));
    for (const [key, job] of this.products) {
      if (!active.has(key)) {
        this.stop(key, job, "material");
        this.stop(key, job, "labor");
        this.products.delete(key);
      }
    }
    if (!targets.length) return;
    for (const target of targets) {
      const job = this.products.get(target.line.key);
      if (job?.stamp && this.verified(target).material && (!target.labor || this.verified(target).labor))
        known[target.line.key] = job.stamp;
    }
    const grades = Object.fromEntries(targets.map(item => [item.line.key, item.grade]));
    const drafts = Object.fromEntries(targets.filter(item => item.draft)
      .map(item => [item.line.key, item.fields]));
    let snapshot: Awaited<ReturnType<typeof costStamps>> | undefined;
    const started = this.unavailable?.state === "offline" ? this.unavailable.started : Date.now();
    let attempts = 0;
    while (!signal.aborted) {
      try {
        snapshot = await costStamps(this.quote, known, grades, drafts, signal);
        break;
      } catch (err) {
        if (signal.aborted) return;
        const retry = offline(err) && attempts < 5;
        this.unavailable = retry ? { started, state: "offline", stage: "正在重连" } :
          { started, state: "failed", stage: "核对失败", updated: Date.now(),
            issue: err instanceof Error ? err.message : "成本核对失败，请重试。" };
        reportCostTask(this.quote + ":verify", "核对成本版本", this.unavailable);
        this.notify();
        if (!retry) return;
        await wait(Math.min(10000, 1000 * 2 ** attempts++), signal);
      }
    }
    if (signal.aborted || !snapshot) return;
    this.unavailable = undefined;
    reportCostTask(this.quote + ":verify");
    for (const target of targets) {
      const { line } = target;
      const row = snapshot.lines[line.key];
      const group = this.products.get(line.key) ?? {};
      this.products.set(line.key, group);
      group.stamp = row?.stamp;
      for (const type of ["material", "labor"] as const) {
        const identity = target[type];
        if (!identity) { this.stop(line.key, group, type); continue; }
        const key = row?.keys[type] ?? snapshot.catalogue;
        const last = group[type];
        const changed = row && (row.revision !== line.revision ||
          (row.originRevision !== undefined && row.originRevision !== target.parent?.revision) ||
          row.laborVersion !== (line.laborSetting?.version ?? 0) ||
          row.coatingVersion !== (line.coatingSetting?.version ?? 0));
        if (!changed && last?.identity === identity && last.key === key) continue;
        this.stop(line.key, group, type);
        const job: Job<MaterialBreakdown | Labor> = { identity, key, controller: new AbortController() };
        if (type === "material") group.material = job as Job<MaterialBreakdown>;
        else group.labor = job as Job<Labor>;
        if (changed) {
          job.timing = { state: "failed", stage: "选型已更新", issue: "选型已更新，请刷新后核对。", started: Date.now(), updated: Date.now() };
        } else if (row?.[type]) job.data = row[type];
        else void this.run(target, type, job);
      }
    }
    this.notify();
  }
}
