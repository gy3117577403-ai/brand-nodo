import { newRecordId } from "./record-id";
import { useCallback, useEffect, useRef, useState } from "react";
import { workspaceApiOrigin } from "./selection-api";

export type Contact = { id: string; name: string; role: string; phone: string; email: string; isDefault: boolean };
export type Address = { id: string; kind: "main" | "delivery" | "invoice"; label: string; address: string; isDefault: boolean };
export type Customer = {
  id: string; code: string; ownerId: string; revision: number; name: string; alias: string; region: string;
  taxId: string; notes: string; status: string; priority: boolean; contacts: Contact[]; addresses: Address[];
  changes?: { revision: number; at: string; fields: string[] }[];
  profile?: { since?: string; industry?: string; scale?: string; purchasing?: string };
  credit?: { grade?: string; limit?: number; receivable?: number; overdue?: number; terms?: string;
    paymentMethod?: string; invoiceTerms?: string; payments?: { date: string; amount: number; reference?: string }[] };
};
export type PartySnapshot = { name: string; code: string; contact: Contact | null; addresses: Address[] };
export const addressTypes = { main: "主体地址", delivery: "送货地址", invoice: "开票地址" };
export const defaultContact = (c: Customer) => c.contacts.find(p => p.isDefault) ?? (c.contacts.length === 1 ? c.contacts[0] : null);
export const newContact = (): Contact => ({ id: newRecordId(), name: "", role: "", phone: "", email: "", isDefault: false });
export const newCustomer = (name = ""): Customer => ({
  id: newRecordId(), code: "", ownerId: "", revision: 0, name, alias: "", region: "", taxId: "",
  notes: "", status: "跟进中", priority: false, contacts: [], addresses: []
});
export const normalizedName = (text: string) => text.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
export const customerLabel = (c: Customer) => [c.name, c.code, c.region, defaultContact(c)?.name].filter(Boolean).join(" · ");
export const searchTerms = (c: Customer) => [c.name, c.alias, c.code, c.region, ...c.contacts.flatMap(p => [p.name, p.phone, p.email])];
const changed = "brand-nodo.customers.changed";

async function request<T>(url = "", method = "GET", data?: unknown): Promise<T> {
  const res = await fetch(workspaceApiOrigin + "/api/customers" + url, {
    method, cache: "no-store",
    headers: data ? { "Content-Type": "application/json", "X-NODO-Request": "customers" } : undefined,
    body: data ? JSON.stringify(data) : undefined
  }).catch(() => { throw new Error("未连接到客户服务，请恢复连接后重试。"); });
  const result = await res.json().catch(() => null);
  if (!res.ok || result === null) throw new Error(result?.error || "客户服务暂时不可用，请重试。");
  return result;
}

export async function saveCustomer(customer: Customer, allowSameName: boolean) {
  const saved = await request<Customer>(customer.revision ? "/" + customer.id : "", customer.revision ? "PUT" : "POST",
    { ...customer, allowSameName });
  window.dispatchEvent(new Event(changed));
  try { localStorage.setItem(changed, newRecordId()); } catch { /* The server already saved the master record. */ }
  return saved;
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
      if (run === generation.current) setError(e instanceof Error ? e.message : "无法读取客户档案");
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
