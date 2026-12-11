import { useEffect, useRef, useState, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { BookUser, Plus, Search } from "lucide-react";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import SortableDataTable, { type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { CustomerEditor } from "./customer-editor";
import { defaultContact, newCustomer, normalizedName, searchTerms, useCustomers, type Customer } from "./customers-api";
import { CustomerProfile, ReadField, displayDate, orderAmount, type CustomerEntry, type WorkDocument, type WorkOrder } from "./customer-profile";
import "./customers.css";

type DirectoryOptions = {
  openInquiry: (c: Customer) => void; openQuote: (c: Customer | undefined, name?: string) => void;
  select: (id?: string) => void; ownerId: string; ownerName: string; directoryHref: string; canUseDirectory?: boolean;
};
type DirectoryProps = DirectoryOptions & {
  active: boolean; id: string | null; documents: WorkDocument[]; orders: WorkOrder[] | null; documentsPending: boolean;
};
const yearKey = new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", year: "numeric" });

function CustomerDirectory({ active, id, documents, orders, openInquiry, openQuote, select, ownerId, ownerName, directoryHref,
  documentsPending, canUseDirectory = true }: DirectoryProps) {
  const { items, error, loaded, reload } = useCustomers(active && canUseDirectory);
  const [scope, setScope] = useState("all");
  const [mine, setMine] = useState(false);
  const [term, setTerm] = useState("");
  const [editing, setEditing] = useState<Customer | null>(null);
  const [saved, setSaved] = useState<Customer | null>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const listScroll = useRef({ top: 0, left: 0 });
  const previousCustomer = useRef(id);
  useEffect(() => { if (!active) setEditing(null); }, [active]);
  useEffect(() => {
    const previous = previousCustomer.current;
    previousCustomer.current = active ? id : null;
    if (active && !id && previous) {
      rowsRef.current?.scrollTo(listScroll.current);
      rowsRef.current?.querySelector<HTMLAnchorElement>(`[data-customer="${CSS.escape(previous)}"]`)
        ?.focus({ preventScroll: true });
    }
  }, [active, id]);
  const masters = saved && !items.some(item => item.id === saved.id && item.revision >= saved.revision)
    ? [saved, ...items.filter(item => item.id !== saved.id)] : items;
  const unfiled = new Map<string, CustomerEntry>();
  const byCustomer = new Map<string, WorkDocument[]>();
  for (const document of documents) {
    const name = normalizedName(document.customerName);
    const key = document.customerId || (name ? "unfiled:" + name : "");
    if (!key) continue;
    const records = byCustomer.get(key);
    if (records) records.push(document);
    else byCustomer.set(key, [document]);
    if (!document.customerId && !unfiled.has(key)) {
      unfiled.set(key, { id:key, name:document.customerName, code:"", ownerId:document.ownerId || "",
        revision:0, alias:"", region:"", taxId:"", notes:"", status:"待建档", priority:false,
        contacts:[], addresses:[], unfiled:true });
    }
  }
  const directory: CustomerEntry[] = [...masters, ...unfiled.values()];
  const documentsFor = (c: CustomerEntry) => byCustomer.get(c.id) ?? [];
  const selected = directory.find(c => c.id === id);
  const needle = normalizedName(term);
  const scoped = directory.filter(c => (!mine || c.ownerId === ownerId) && [...searchTerms(c), ...documentsFor(c).map(item => item.code)].some(s => normalizedName(s).includes(needle)));
  const matchScope = (c: Customer, value: string) => value === "all" || (value === "priority" ? c.priority : c.status === value);
  const filtered = scoped.filter(c => matchScope(c, scope));
  const scopeOptions = [{ value:"all", label:"全部" }, { value:"priority", label:"重点客户" }, { value:"合作中", label:"合作中" }, { value:"跟进中", label:"跟进中" }];
  const currentYear = yearKey.format(new Date());
  const ordersFor = (c: CustomerEntry) => c.unfiled ? null : orders?.filter(order => order.customerId === c.id) ?? null;
  const thisYear = (rows: WorkOrder[] | null) => rows?.filter(order => order.confirmedOn?.slice(0, 4) === currentYear) ?? null;
  const owner = (c: Customer) => c.ownerId === ownerId ? ownerName : c.ownerId;
  function followCustomerLink(event: MouseEvent<HTMLAnchorElement>, customerId?: string) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
    event.preventDefault();
    if (rowsRef.current) listScroll.current = { top: rowsRef.current.scrollTop, left: rowsRef.current.scrollLeft };
    setEditing(null);
    select(customerId);
  }
  const columns: DataColumn<CustomerEntry>[] = [
    { key: "name", label: "客户 / 状态", width: "29%", render: (_, c) => {
      const url = new URL(directoryHref, location.href);
      url.searchParams.set("customer", c.id);
      return <a className="customer-row-name workspace-record-link" data-customer={c.id} href={url.href}
        onClick={event => followCustomerLink(event, c.id)}>
        <strong>{c.name}</strong>{(c.code || c.region) && <small>{[c.code, c.region].filter(Boolean).join(" · ")}</small>}
        <span className="customer-row-tags"><span>{c.status}</span>{c.priority && <span>重点客户</span>}</span>
      </a>;
    } },
    { key: "contacts", label: "主联系人", sortable: false, render: (_,c) => {
      const p = defaultContact(c); return p ? <div className="customer-row-contact">{p.name}<small>{p.phone || p.role}</small></div> : "—";
    } },
    { key: "ownerId", label: "负责人", render: (_,c) => owner(c) || "—" },
    { key: "sales-total", label: "累计成交", sortable:false, render: (_,c) => <span className="tabular customer-amount">{orderAmount(ordersFor(c))}</span> },
    { key: "sales-year", label: "本年成交", sortable:false, render: (_,c) => <span className="tabular customer-amount">{orderAmount(thisYear(ordersFor(c)))}</span> },
    { key: "document-count", label: "订单 / 报价", sortable:false, render: (_,c) => <span className="tabular">{ordersFor(c)?.length ?? "—"} / {documentsFor(c).filter(item => item.kind === "报价").length}</span> },
    { key: "last-order", label: "最近成交", sortable:false, render: (_,c) => displayDate(ordersFor(c)?.map(order => order.confirmedOn ?? "").sort().at(-1)) }
  ];
  const onSaved = (c: Customer) => { setEditing(null); setSaved(c); select(c.id); void reload(); };
  return <div className="customer-frame arc-workbench-theme" onKeyDown={event => {
    if (event.key !== "Escape" || event.defaultPrevented || !id || editing ||
      document.querySelector("dialog[open]") || (event.target instanceof Element &&
        event.target.closest('[role="dialog"], [role="listbox"], [aria-expanded="true"]'))) return;
    event.preventDefault();
    select();
  }}>
    <header className="customer-page-head">
      {selected && !editing ? <nav className="sales-record-path" aria-label="客户位置">
        <a href={directoryHref} onClick={event => followCustomerLink(event)}>客户管理</a><span aria-hidden="true">›</span>
        <strong aria-current="page">{selected.name}</strong>
      </nav> : <h1 className="workspace-title">客户管理</h1>}
      <Button type="button" size="md" className="customer-primary" disabled={!canUseDirectory}
        title={!canUseDirectory ? "当前账号无权新建客户" : undefined} onClick={() => setEditing(newCustomer())}><Plus size={17}/>新建客户</Button>
    </header>
    <div className="customer-layout">
      {!editing && !id && <section className="customer-card customer-list" aria-label="客户目录">
        <header className="customer-list-tools">
          <SegmentedControl variant="workbench" label="客户状态" value={scope} onValueChange={setScope} options={scopeOptions.map(option => ({
            ...option, accessory: <span className="nodo-segment-count tabular">{scoped.filter(c => matchScope(c, option.value)).length}</span>
          }))}/>
          <dl className="customer-metrics"><ReadField label="累计成交" value={orderAmount(orders)}/><ReadField label="本年成交" value={orderAmount(thisYear(orders))}/></dl>
        </header>
        <div className="customer-list-tools">
          <p className="customer-muted" role="status">{filtered.length} / {directory.length} 家客户</p>
          <label className="customer-search"><Search size={16} aria-hidden="true"/>
          <input type="search" aria-label="搜索客户" placeholder="搜索客户、编号或联系人" value={term} onChange={e => setTerm(e.target.value)}/></label>
          <label className="customer-check customer-muted"><input type="checkbox" checked={mine} onChange={event => setMine(event.target.checked)}/>我负责的</label>
        </div>
        {error && <p className="customer-error" role="alert">{error} <button type="button" onClick={() => void reload()}>重试</button></p>}
        {filtered.length > 0 ? <div className="customer-table" ref={rowsRef} onClick={event => {
          if (!event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
            !event.altKey && window.getSelection()?.isCollapsed !== false &&
            event.target instanceof Element && !event.target.closest("button, a, input, select, textarea, label, summary")) {
            event.target.closest("tr")?.querySelector<HTMLAnchorElement>("[data-customer]")?.click();
          }
        }}><SortableDataTable rows={filtered} columns={columns} rowKey="id" caption="客户目录" defaultSort={{ key:"name",direction:"asc" }}/></div> :
          <div className="customer-empty"><div className="customer-empty-icon"><BookUser size={25} strokeWidth={1.5}/></div>
            <h2>{!canUseDirectory ? "当前账号无权查看客户档案"
              : !loaded ? error ? "暂时无法读取客户" : "正在读取客户…" : directory.length ? "没有匹配的客户" : "暂无客户档案"}</h2>
            <p>{loaded && !directory.length ? "可在这里建档，也可在新建询价时建立并选用。" : loaded ? "试试客户简称、编号或联系人。" : ""}</p></div>}
      </section>}
      {editing ? <aside className="customer-card customer-edit-panel"><CustomerEditor key={editing.id} initial={editing} customers={masters} onSaved={onSaved} onCancel={() => setEditing(null)} onConflict={reload}/></aside> :
        selected ? <CustomerProfile key={selected.id} entry={selected} customers={directory} owner={owner(selected)}
          documents={documentsFor(selected)} allDocuments={documents} orders={ordersFor(selected)} allOrders={orders} select={select}
          openInquiry={selected.unfiled ? undefined : () => openInquiry(selected)}
          openQuote={() => selected.unfiled ? openQuote(undefined, selected.name) : openQuote(selected)}
          edit={() => setEditing(selected.unfiled ? newCustomer(selected.name) : selected)}/> :
        id && <aside className="customer-card customer-detail-empty">
          <p role="status">{!canUseDirectory ? "当前账号无权查看客户档案"
            : documentsPending || (!loaded && !error) ? "正在读取客户档案…" : error || "找不到此客户档案"}</p>
          {error && <Button size="sm" variant="secondary" onClick={() => void reload()}>重试</Button>}
          <Button size="sm" variant="ghost" onClick={() => select()}>返回客户目录</Button>
        </aside>}
    </div>
  </div>;
}

export function mountCustomerDirectory(host: HTMLElement, options: DirectoryOptions) {
  const root = createRoot(host);
  let current: { id: string | null; documents: WorkDocument[]; orders: WorkOrder[] | null; documentsPending: boolean } = { id:null, documents:[], orders:null, documentsPending:false };
  return (active: boolean, id: string | null, documents: WorkDocument[], orders: WorkOrder[] | null = null, documentsPending = false) => {
    if (active) current = { id, documents, orders, documentsPending };
    root.render(<CustomerDirectory {...options} active={active} {...current}/>);
  };
}
