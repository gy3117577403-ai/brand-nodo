import type { PartySnapshot } from "./customers-api";
import type { Specs } from "./selection-api";

export type IntakeKind = "quote" | "inquiry";
export type InquiryType = "常规" | "投标";
export type BidTracking = { deadline: string; opening: string; submitted?: string; result?: string; lossReason?: string };
export interface IntakeLine {
  key: string;
  number: number;
  originLineKey?: string;
  name: string;
  quantity: string;
  unit: string;
  material: string;
  thickness: string;
  requirements: string;
  revision: string;
  files: File[];
  selectionFields?: Specs;
}
export interface IntakeSource { id: string; name: string; customer?: string }
export type QuoteOpportunity = {
  id: string;
  project: string;
  tender?: Pick<BidTracking, "deadline" | "opening"> & { url?: string };
};
export interface DraftInput {
  requestId: string;
  pendingLink?: boolean;
  kind: IntakeKind;
  originInquiryId?: string;
  originOpportunityId?: string;
  inquiryType?: InquiryType;
  bid?: BidTracking;
  companyId: string;
  ownerId: string;
  company: string;
  owner: string;
  customer: string;
  customerId?: string | null;
  contactId?: string | null;
  customerSnapshot?: PartySnapshot;
  customerCreatedForQuote?: boolean;
  source: string;
  project: IntakeSource | null;
  due: string;
  lines: IntakeLine[];
  drawingAssignments?: { drawingId: string; lineKey: string }[];
}
interface DraftRecord extends DraftInput { key: number; createdAt: string; officialCode?: string }
const storeName = "drafts";

type Workspace = Pick<DraftInput, "company" | "owner" | "companyId" | "ownerId">;

function openDatabase(workspace: Workspace): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("brand-nodo.quote-intake", 2);
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion === 0) {
        const records = db.createObjectStore(storeName, { keyPath: "key", autoIncrement: true });
        records.createIndex("requestId", "requestId", { unique: true });
        records.createIndex("workspace", ["companyId", "ownerId"]);
        return;
      }
      const records = request.transaction!.objectStore(storeName);
      records.deleteIndex("workspace");
      records.createIndex("workspace", ["companyId", "ownerId"]);
      const cursor = records.openCursor();
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        const draft = item.value;
        if (!draft.companyId && !draft.ownerId && draft.company === workspace.company && draft.owner === workspace.owner) {
          item.update({ ...draft, companyId: workspace.companyId, ownerId: workspace.ownerId });
        }
        item.continue();
      };
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

export async function saveIntake(input: DraftInput): Promise<DraftRecord> {
  const db = await openDatabase(input);
  try {
    return await new Promise<DraftRecord>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const records = tx.objectStore(storeName);
      const lookup = records.index("requestId").get(input.requestId);
      let saved: DraftRecord;
      lookup.onsuccess = () => {
        const existing: DraftRecord | undefined = lookup.result;
        if (existing) {
          saved = existing;
          if (existing.companyId === input.companyId && existing.ownerId === input.ownerId
              && existing.kind === "quote" && input.kind === "quote" && existing.lines.length === 0
              && (input.lines.length > 0 || (existing.pendingLink && input.pendingLink))) {
            saved = { ...existing, ...input };
            records.put(saved);
          }
          return;
        }
        const data = { ...input, createdAt: new Date().toISOString() };
        const add = records.add(data);
        add.onsuccess = () => { saved = { ...data, key: Number(add.result) }; };
      };
      tx.oncomplete = () => resolve(saved);
      tx.onabort = () => reject(tx.error || new Error("无法保存草稿"));
    });
  } finally { db.close(); }
}

export async function loadIntake(workspace: Workspace): Promise<DraftRecord[]> {
  const db = await openDatabase(workspace);
  try {
    return await new Promise<DraftRecord[]>((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).index("workspace").getAll([workspace.companyId, workspace.ownerId]);
      request.onsuccess = () => resolve(request.result.filter((item: DraftRecord) => !item.pendingLink).reverse());
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export type LinkedParty = Required<Pick<DraftInput, "customer" | "customerId" | "contactId" | "customerSnapshot">>
  & Pick<DraftInput, "customerCreatedForQuote">;

// Publish the reserved number only after the server has committed the customer and its link.
// Read the latest record in the same write transaction to preserve files and lines edited in another tab.
export async function updateIntakeParty(workspace: Workspace, requestId: string, party: LinkedParty) {
  const db = await openDatabase(workspace);
  try {
    return await new Promise<DraftRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const drafts = tx.objectStore(storeName);
      const lookup = drafts.index("requestId").get(requestId);
      let updated: DraftRecord | undefined;
      lookup.onsuccess = () => {
        const draft: DraftRecord | undefined = lookup.result;
        if (draft?.kind === "quote" && draft.companyId === workspace.companyId && draft.ownerId === workspace.ownerId) {
          updated = { ...draft, ...party };
          delete updated.pendingLink;
          drafts.put(updated);
        }
      };
      tx.oncomplete = () => resolve(updated);
      tx.onabort = () => reject(new Error("草稿未能写入此浏览器，请检查存储空间后重试。"));
    });
  } finally { db.close(); }
}

export async function forgetQuoteDraft(workspace: Workspace, requestId: string, onlyPending = false) {
  const db = await openDatabase(workspace);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const drafts = tx.objectStore(storeName);
      const lookup = drafts.index("requestId").get(requestId);
      lookup.onsuccess = () => {
        const draft: DraftRecord | undefined = lookup.result;
        if (draft?.kind === "quote" && draft.companyId === workspace.companyId && draft.ownerId === workspace.ownerId && (!onlyPending || draft.pendingLink)) {
          drafts.delete(draft.key);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function rememberQuoteCode(record: DraftRecord, code: string) {
  if (record.kind !== "quote" || record.officialCode === code || !record.key) return;
  if (!record.officialCode && asSalesDraft(record).id === code) return;
  const db = await openDatabase(record);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      const request = store.get(record.key);
      request.onsuccess = () => {
        const existing: DraftRecord | undefined = request.result;
        if (existing?.requestId === record.requestId && existing.officialCode !== code) {
          store.put({ ...existing, officialCode: code });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export function asSalesDraft(record: DraftRecord) {
  const first = record.lines[0];
  const attachments = record.lines.flatMap(line => line.files.map(file => ({ file: file.name, revision: line.revision })));
  const sameUnit = first && record.lines.every(line => line.unit === first.unit);
  const quantity = sameUnit ? record.lines.reduce((sum, line) => sum + Number(line.quantity), 0) : null;
  return {
    id: record.officialCode ?? ((record.kind === "quote" ? "S" : "XJ-") + String(record.key + (record.kind === "quote" ? 43 : 0)).padStart(5, "0")),
    isTask: true, stage: "selection", version: null, unitPrice: null,
    inquiryReceivedAt: record.kind === "inquiry" ? record.createdAt : null,
    customer: record.customer || "客户待补录",
    subject: record.project?.name || first?.name || "待补报价明细",
    product: first?.name ?? "",
    specification: [first?.material, first?.thickness && first.thickness + " mm"].filter(Boolean).join(" · ") || "待确认",
    quantity, quantityLabel: quantity === null ? record.lines.length + " 项明细" : new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 15 }).format(quantity) + " " + first.unit,
    drawing: attachments[0] ?? null, updated: record.createdAt, intake: record
  };
}
export type SalesDraft = ReturnType<typeof asSalesDraft>;
