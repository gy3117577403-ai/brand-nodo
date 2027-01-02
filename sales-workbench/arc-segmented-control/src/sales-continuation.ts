import type { PdfViewState } from "./draft-drawing-preview";
import type { Original, SelectionDoc, SelectionLine } from "./selection-api";

export type FinishMode = "stay" | "next" | "return";
export type Filter = "all" | "todo" | "waiting" | "done" | "attention";
export type DeskLine = {
  name: string; drawings: string[]; state: string; confirmed: boolean;
  key?: string; status?: SelectionLine["status"]; revision?: number; updated?: string;
  technical?: "working" | "feedback" | "change"; reason?: string;
  model?: string; series?: string; size?: string; quantity?: string; unit?: string;
  door?: string; material?: string; cabinet?: SelectionLine["fields"]["cabinetMaterial"];
  thickness?: string; grade?: string; finish?: string; color?: string; extras?: number; ae?: boolean;
  originals?: Original[]; revisionLabel?: string;
};

// Per-tab memory. No quote contents, file bodies or prices are persisted here.
type Visit = {
  focus: string; expanded: string; scroll: number; filter: Filter; query: string;
  last?: { key: string; revision?: number };
  position: string;
  drawingViews: Map<string, PdfViewState>; activeFiles: Map<string, string>;
  revisions: Map<string, string>;
  models: Map<string, import("./sales-model-stage").StageMemory>;
};
const visits = new Map<string, Visit>();
// Drawing and camera state is allocated for opened previews only, never for every table row.
const positions = new Map<string, Visit["last"]>();
function positionKey(owner: string, id: string, version?: string) {
  return "nodo:quote-position:" + JSON.stringify([owner, id, version || ""]);
}
export function lastProduct(owner: string, id: string, version?: string) {
  if (!owner || !id) return;
  const position = positionKey(owner, id, version);
  if (!positions.has(position)) {
    let entry: Visit["last"];
    try {
      const last = JSON.parse(sessionStorage.getItem(position) || "null");
      if (typeof last?.key === "string" && Number.isSafeInteger(last.revision))
        entry = { key: last.key, revision: last.revision };
    } catch { /* memory only */ }
    positions.set(position, entry);
  }
  return positions.get(position);
}
export function quoteVisit(owner: string, id: string, version?: string) {
  const key = positionKey(owner, id, version);
  const existing = visits.get(key);
  const state: Visit = existing ?? {
    position: key, last: lastProduct(owner, id, version), focus: "", expanded: "", scroll: 0, filter: "all", query: "",
    drawingViews: new Map(), activeFiles: new Map(), revisions: new Map(), models: new Map()
  };
  visits.delete(key);
  visits.set(key, state);
  if (visits.size > 24) visits.delete(visits.keys().next().value!);
  return state;
}
export function rememberProduct(visit: Visit, row: Pick<SelectionLine, "key" | "revision">) {
  if (visit.last?.key === row.key && visit.last.revision === row.revision) return;
  visit.last = { key: row.key, revision: row.revision };
  positions.set(visit.position, visit.last);
  try { sessionStorage.setItem(visit.position, JSON.stringify(visit.last)); } catch { /* memory only */ }
}
export function validateFiles(visit: Visit, key: string, files: Original[]) {
  const fileId = visit.activeFiles.get(key);
  if (fileId && !files.some(file => file.id === fileId)) visit.activeFiles.delete(key);
  for (const file of files) {
    const fingerprint = [file.sha256, file.revisionLabel, file.size].join("/");
    if (visit.revisions.get(file.id) !== fingerprint) {
      for (const k of visit.drawingViews.keys()) {
        if (k === file.id || k.startsWith(file.id + ":")) visit.drawingViews.delete(k);
      }
    }
    visit.revisions.set(file.id, fingerprint);
  }
}
export function selectable(row: DeskLine) {
  return Boolean(row.key && !row.technical && (row.status === "draft" || row.status === "missing"));
}
export function candidate(lines: DeskLine[], last?: Visit["last"]) {
  const ready = lines.filter(selectable);
  return ready.find(row => row.key === last?.key && row.revision === last?.revision) ??
    ready.find(row => row.state === "已暂存") ?? ready.find(row => row.status !== "missing") ?? ready[0];
}
export function nextProduct(saved: SelectionDoc, current: string) {
  const index = saved.lines.findIndex(row => row.key === current);
  if (index < 0 || saved.lines[index].status !== "confirmed" || saved.review || saved.hasOfficialVersion) return;
  const rest = [...saved.lines.slice(index + 1), ...saved.lines.slice(0, index)];
  return rest.find(row => !row.quoteDisposition && row.status === "draft" && !row.receipt &&
    (!row.engineering || ["done", "superseded"].includes(row.engineering.state)));
}
export function completedCount(doc: SelectionDoc) {
  return doc.lines.filter(row => row.status === "confirmed").length;
}
export function finishMode(owner: string): FinishMode {
  try {
    const mode = localStorage.getItem("nodo:finish-selection:" + owner);
    if (owner && (mode === "next" || mode === "return")) return mode;
  } catch { /* unavailable in private mode */ }
  return "stay";
}
export function rememberMode(owner: string, mode: FinishMode) {
  if (owner) try { localStorage.setItem("nodo:finish-selection:" + owner, mode); } catch { /* session only */ }
}
