import { newRecordId } from "./record-id";
import { useCallback, useEffect, useRef, useState } from "react";
import { workspaceApiOrigin } from "./selection-api";

export type Contact = { id: string; name: string; role: string; decisionRole?: string; phone: string; email: string; isDefault: boolean;
  needsName?: boolean; mobile?: string; department?: string; fax?: string; sourceId?: string; notes?: string; paused?: boolean };
export type Address = { id: string; kind: "main" | "delivery" | "invoice"; label: string; address: string; isDefault: boolean;
  postalCode?: string; contactIds?: string[] };
export const businessFields = {
  invoiceTitle:"开票抬头", invoicePhone:"开票电话", bank:"开户银行", bankAccount:"银行账号", bankAddress:"银行地址",
  taxMethod:"计税方式", taxRate:"增值税税率（%）", paymentMethod:"付款方式", creditTerm:"信用期限（含单位）",
  creditLimit:"信用额度（元）", statementDay:"每月对账日"
};
export type BusinessKey = keyof typeof businessFields;
export type Member = { id:string; name:string; account:string; number:string; department:string; team:string; sales:boolean; supervisor:boolean };
export type DirectoryOptions = { admin:boolean; supervisor:boolean; hiddenSources?: string[]; me:string; team:string; people:Member[] };
export const accountLabel = (p:Member) => [p.name, p.number ? "工号 "+p.number : "账号 "+p.account,
  p.department, p.team].filter(Boolean).join(" · ");
export const memberLabel = (desk:DirectoryOptions | undefined, id?:string) =>
  id ? desk?.people.find(p=>p.id===id)?.name || "待核对" : "";
export type Customer = {
  retention?: import("./customer-retention").Retention;
  activity?: import("./customer-activity").Activity;
  cancelledOrders?: import("./customer-profile").WorkOrder[];
  id: string; code: string; ownerId: string; revision: number; name: string; alias: string; region: string;
  legalRepresentative?: string; groupName?: string; customerGrade?: string; nextFollowupOn?: string;
  taxId: string; notes: string; status: string; priority: boolean; contacts: Contact[]; addresses: Address[];
  imported?:boolean; pendingOwner?:boolean; originalStaff?:{owner:string; assistants:string[]; coordinator:string};
  sourceCode?:string; category?:string; sourceDepartment?:string; paused?:boolean; poolTeam?:string;
  assistants?:string[]; coordinator?:string; ownerName?:string; business?:Partial<Record<BusinessKey,string>>;
  requested?:boolean; mine?:boolean; canReview?:boolean; claimant?:string; requestedAt?:string;
  canStartQuote?:boolean; canManage?:boolean; canAssignPending?:boolean; canOrderPending?:boolean; canEdit?:boolean;
  canGrantQuote?: boolean; quoteGrants?: { id: string; name: string }[];
  changes?: { revision: number; at: string; fields: string[] }[];
  profile?: { since?: string; industry?: string; scale?: string; purchasing?: string };
  credit?: { grade?: string; limit?: number; receivable?: number; overdue?: number; terms?: string;
    paymentMethod?: string; invoiceTerms?: string; payments?: { date: string; amount: number; reference?: string }[] };
};
export function customerNextFollowup(customer: Customer, quoteDates: (string | null | undefined)[] = []) {
  if (customer.paused || customer.poolTeam) return "";
  const manual = customer.activity?.records.reduce<{at:string; next?: string | null} | undefined>(
    (last, r) => r.source === "manual" && (!last || Date.parse(r.at) > Date.parse(last.at)) ? r : last, undefined);
  const last = manual && Number.isFinite(Date.parse(manual.at))
    ? new Date(Date.parse(manual.at) + 28800000).toISOString().slice(0, 10) : customer.retention?.manualOn;
  const planned = customer.nextFollowupOn;
  // A completed contact supersedes its previous reminder. A quotation keeps its own deadline.
  const dates = [planned && (!last || planned > last) ? planned : "", manual?.next ?? customer.retention?.manualNext, ...quoteDates];
  return dates.map(value => value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "").filter(Boolean).sort()[0] ?? "";
}
export function followupDates(docs: import("./customer-profile").WorkDocument[]) {
  return docs.filter(row => row.kind.includes("报价") && !row.signedAt &&
    !["输单","赢单","已签章","已转订单","已转销售订单","已取消","已作废"].includes(row.status || ""))
    .map(row => row.followup?.nextAt);
}
export type PartySnapshot = { name: string; code: string; contact: Contact | null; addresses: Address[] };
export const addressTypes = { main: "主体地址", delivery: "收货地址", invoice: "开票地址" };
export const defaultContact = (c: Customer) => c.contacts.find(p => p.isDefault && !p.paused) ?? null;
export const available = (c:Customer) => !c.paused && !c.poolTeam && !c.pendingOwner;
export const assignedStatus = (c:Customer) => c.paused ? "已停用" : c.poolTeam ? c.requested ? "认领审批中" : "公海" : c.pendingOwner ? "待分配" : c.status || "已分配";
export const ownership = (c:Customer) => c.poolTeam ? c.requested ? "认领审批中" : "公海" :
  c.pendingOwner ? "待分配" : c.ownerId && c.ownerName ? "已分配" : "待核对";
export const newContact = (): Contact => ({ id: newRecordId(), name: "", role: "", phone: "", email: "", isDefault: false });
export const newCustomer = (name = ""): Customer => ({
  id: newRecordId(), code: "", ownerId: "", revision: 0, name, alias: "", region: "", taxId: "",
  notes: "", status: "跟进中", priority: false, contacts: [], addresses: []
});
export const normalizedName = (text: string) => text.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
export const customerLabel = (c: Customer) => [c.name, c.code, c.region, defaultContact(c)?.name].filter(Boolean).join(" · ");
export const searchTerms = (c: Customer) => [c.name, c.alias, c.code, c.region, c.category || "", c.sourceCode || "",
  c.ownerName || "", ...c.contacts.flatMap(p => [p.name, p.phone, p.mobile || "", p.email, p.department || ""])];
export const quotable = (c:Customer) => !c.paused && !c.poolTeam;
export const changed = "brand-nodo.customers.changed";

export async function request<T>(url = "", method = "GET", data?: unknown, signal?:AbortSignal): Promise<T> {
  const file = data instanceof File;
  const res = await fetch(workspaceApiOrigin + "/api/customers" + url, {
    method, cache: "no-store", signal,
    headers: data ? { "Content-Type": file ? "application/octet-stream" : "application/json", "X-NODO-Request": "customers" } : undefined,
    body: file ? data : data ? JSON.stringify(data) : undefined
  }).catch(() => { throw new Error("未连接到客户服务，请恢复连接后重试。"); });
  const result = await res.json().catch(() => null);
  if (!res.ok || result === null) throw new Error(result?.error || "客户服务暂时不可用，请重试。");
  return result;
}

export async function saveCustomer(customer: Customer, allowSameName: boolean) {
  const saved = await request<Customer>(customer.revision ? "/" + customer.id : "", customer.revision ? "PUT" : "POST",
    { ...customer, allowSameName });
  notifyChanges();
  return saved;
}

export function notifyChanges() {
  window.dispatchEvent(new Event(changed));
  try { localStorage.setItem(changed, newRecordId()); } catch { /* Cross-tab refresh is optional. */ }
}
export const directoryOptions = () => request<DirectoryOptions>("/options");
export type Preflight = {customers:number; contacts:number; staffChecked:boolean; warnings:boolean;
  totals:Record<string,number>; counts:Record<string,number>; totalIssues:number;
  locations:Record<string,{sheet:string; rows:number[]}>;
  issues:{sheet:string;row:number;issue:string}[]};
export const preflight = (file:File, signal:AbortSignal) => request<Preflight>("/preflight","POST",file,signal);
export async function act(c:Customer, action:string, target:string) {
  const result = await request<{message:string}>("/"+c.id+"/action","POST",{action, target, team:target, revision:c.revision});
  notifyChanges();
  return result.message;
}

export type CustomerRef = Pick<Customer,"id"|"name"|"code"|"revision"> & {unfiled?:boolean; sources?:string[]};
export type RemovedCustomer = CustomerRef & {at:string; by:string};
export const readRecycle = (signal:AbortSignal) => request<RemovedCustomer[]>("/recycle","GET",undefined,signal);
const refs = (items:CustomerRef[]) => items.map(({id,revision,unfiled,name,sources})=>unfiled?{id,revision,unfiled,name,sources}:{id,revision});
export const previewRemoval = (items:CustomerRef[],signal:AbortSignal) =>
  request<{affected:{id:string;linked:boolean;claim:boolean}[]}>("/recycle","POST",{action:"preview",items:refs(items)},signal);
export async function moveCustomers(action:"trash"|"restore", items:CustomerRef[]) {
  const {count} = await request<{count:number}>("/recycle","POST",{action,items:refs(items)});
  notifyChanges();
  return count;
}

export const readCustomer = (id: string) => request<Customer>("/" + encodeURIComponent(id));

export function useCustomers(active: boolean) {
  const [items, setItems] = useState<Customer[]>([]);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const run = ++generation.current;
    try {
      const result = await request<Customer[]>();
      if (run === generation.current) { setItems(result); setError(""); setLoaded(true); }
    } catch (e) {
      if (run === generation.current) {
        setItems([]); setLoaded(false);
        setError(e instanceof Error ? e.message : "无法读取客户档案");
      }
    }
  }, []);
  useEffect(() => {
    if (!active) return;
    void reload();
    const sync = (e: Event) => { if (!(e instanceof StorageEvent) || e.key === changed || e.key === null) void reload(); };
    window.addEventListener(changed, sync);
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    return () => {
      generation.current++;
      window.removeEventListener(changed, sync);
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
    };
  }, [active, reload]);
  return { items, error, loaded, reload };
}
