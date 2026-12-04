import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BookUser, ChevronRight, Mail, MapPin, Pencil, Plus, Search, X } from "lucide-react";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import SortableDataTable, { type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { CustomerEditor } from "./customer-editor";
import { addressTypes, defaultContact, newCustomer, normalizedName, searchTerms, useCustomers, type Customer } from "./customers-api";
import "./customers.css";

type WorkDocument = { key: string; customerId: string; code: string; kind: string; subject: string; href: string };
type DirectoryOptions = {
  openInquiry: (c: Customer) => void; select: (id?: string) => void; ownerId: string; ownerName: string;
};
type DirectoryProps = DirectoryOptions & { active: boolean; id: string | null; documents: WorkDocument[] };
function ReadField({ label, value }: { label: string; value?: string }) {
  return <div><dt>{label}</dt><dd>{value || "—"}</dd></div>;
}

function CustomerDetail({ customer: c, documents, owner, openInquiry, edit, close }: {
  customer: Customer; documents: WorkDocument[]; owner: string; openInquiry: () => void; edit: () => void; close: () => void
}) {
  const mainContact = defaultContact(c);
  return <aside className="customer-card customer-profile" aria-label="客户档案">
    <header className="customer-profile-header"><div className="customer-id"><span>{c.code}</span>{c.priority && <strong>重点客户</strong>}
      <button type="button" aria-label="收起客户档案" onClick={close}><X size={16}/></button></div>
      <h2>{c.name}</h2>
      <div className="customer-profile-meta"><span>{c.status}</span>{c.region && <span><MapPin size={13}/>{c.region}</span>}</div>
      <div className="customer-profile-actions"><Button type="button" className="customer-primary" size="sm" onClick={openInquiry}><Plus size={15}/>新建询价</Button>
        <Button type="button" variant="secondary" size="sm" onClick={edit}><Pencil size={14}/>编辑资料</Button></div>
    </header>
    <Tabs defaultValue="overview" className="customer-tabs">
      <TabsList aria-label="客户档案内容"><TabsTrigger value="overview">基本资料</TabsTrigger><TabsTrigger value="contacts">联系人与地址</TabsTrigger><TabsTrigger value="history">业务往来</TabsTrigger></TabsList>
      <TabsContent value="overview"><dl className="customer-facts"><ReadField label="客户简称" value={c.alias}/><ReadField label="销售负责人" value={owner}/>
        <ReadField label="主联系人" value={mainContact?.name}/><ReadField label="联系电话" value={mainContact?.phone}/>
        <ReadField label="地区" value={c.region}/><ReadField label="税号" value={c.taxId}/></dl>
        {c.notes && <section className="customer-notes"><h3>商务备注</h3><p>{c.notes}</p></section>}</TabsContent>
      <TabsContent value="contacts"><h3>联系人</h3>{c.contacts.length ? <ul className="customer-entries">{c.contacts.map(p => <li key={p.id}>
        <div><strong>{p.name}</strong>{p.role && <span>{p.role}</span>}{p.isDefault && <small>主联系人</small>}</div>
        {(p.phone || p.email) && <p>{[p.phone,p.email].filter(Boolean).join(" · ")}</p>}</li>)}</ul> : <p className="customer-muted">暂无联系人</p>}
        <h3>地址</h3>{c.addresses.length ? <ul className="customer-entries">{c.addresses.map(a => <li key={a.id}>
          <div><strong>{a.label || addressTypes[a.kind]}</strong>{a.label && <span>{addressTypes[a.kind]}</span>}{a.isDefault && <small>默认</small>}</div>
          <p>{a.address}</p></li>)}</ul> : <p className="customer-muted">暂无地址</p>}</TabsContent>
      <TabsContent value="history">{documents.length ? <ul className="customer-history">{documents.map(d => <li key={d.key}><a href={d.href}>
        <div><strong>{d.code}</strong><p>{d.subject}</p></div><span>{d.kind}</span><ChevronRight size={15}/></a></li>)}</ul>
        : <div className="customer-detail-empty"><Mail size={20}/><p>暂无关联询价或报价</p></div>}</TabsContent>
    </Tabs>
  </aside>;
}

function CustomerDirectory({ active, id, documents, openInquiry, select, ownerId, ownerName }: DirectoryProps) {
  const { items, error, loaded, reload } = useCustomers(active);
  const [scope, setScope] = useState("all");
  const [term, setTerm] = useState("");
  const [editing, setEditing] = useState<Customer | null>(null);
  const [saved, setSaved] = useState<Customer | null>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!active) setEditing(null); }, [active]);
  const directory = saved && !items.some(item => item.id === saved.id && item.revision >= saved.revision)
    ? [saved, ...items.filter(item => item.id !== saved.id)] : items;
  const selected = directory.find(c => c.id === id);
  const needle = normalizedName(term);
  const filtered = directory.filter(c => (scope === "all" || c.ownerId === ownerId) && searchTerms(c).some(s => normalizedName(s).includes(needle)));
  const owner = (c: Customer) => c.ownerId === ownerId ? ownerName : c.ownerId;
  const columns: DataColumn<Customer>[] = [
    { key: "name", label: "客户", width: "51%", render: (_, c) => <button type="button" className="customer-row-name" data-customer={c.id}
      aria-pressed={id === c.id} onClick={() => { setEditing(null); select(c.id); }}>
      <strong>{c.name}</strong><small>{[c.code, c.region].filter(Boolean).join(" · ")}</small></button> },
    { key: "contacts", label: "主联系人", sortable: false, render: (_,c) => {
      const p = defaultContact(c); return p ? <div className="customer-row-contact">{p.name}<small>{p.phone || p.role}</small></div> : "—";
    } },
    { key: "ownerId", label: "负责人", render: (_,c) => owner(c) }
  ];
  const onSaved = (c: Customer) => { setEditing(null); setSaved(c); select(c.id); void reload(); };
  const close = () => {
    const row = rowsRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    setEditing(null); select(); requestAnimationFrame(() => row?.focus({preventScroll:true}));
  };
  return <div className="customer-frame arc-workbench-theme">
    <header className="customer-page-head"><h1>客户管理</h1><Button type="button" size="md" className="customer-primary"
      onClick={() => setEditing(newCustomer())}><Plus size={17}/>新建客户</Button></header>
    <div className={"customer-layout" + (editing || id ? " customer-split" : "")}>
      <section className="customer-card customer-list" aria-label="客户目录">
        <header className="customer-list-tools"><label className="customer-search"><Search size={16} aria-hidden="true"/>
          <input type="search" aria-label="搜索客户" placeholder="搜索客户、编号或联系人" value={term} onChange={e => setTerm(e.target.value)}/></label>
          <SegmentedControl label="客户范围" value={scope} onValueChange={setScope} options={[{ value:"all",label:"全部" },{ value:"mine",label:"我负责的" }]}/></header>
        {error && <p className="customer-error" role="alert">{error} <button type="button" onClick={() => void reload()}>重试</button></p>}
        {filtered.length > 0 ? <div className="customer-table" ref={rowsRef} onClick={event => {
          if (event.target instanceof Element && !event.target.closest("button, a, input")) {
            event.target.closest("tr")?.querySelector<HTMLButtonElement>("[data-customer]")?.click();
          }
        }}><SortableDataTable rows={filtered} columns={columns} rowKey="id" caption="客户目录" defaultSort={{ key:"name",direction:"asc" }}/></div> :
          <div className="customer-empty"><div className="customer-empty-icon"><BookUser size={25} strokeWidth={1.5}/></div>
            <h2>{!loaded ? error ? "暂时无法读取客户" : "正在读取客户…" : directory.length ? "没有匹配的客户" : "暂无客户档案"}</h2>
            <p>{loaded && !directory.length ? "可在这里建档，也可在新建询价时建立并选用。" : loaded ? "试试客户简称、编号或联系人。" : ""}</p></div>}
      </section>
      {editing ? <aside className="customer-card customer-edit-panel"><CustomerEditor key={editing.id} initial={editing} customers={directory} onSaved={onSaved} onCancel={() => setEditing(null)} onConflict={reload}/></aside> :
        selected ? <CustomerDetail key={selected.id} customer={selected} owner={owner(selected)} documents={documents.filter(d => d.customerId === id)}
          openInquiry={() => openInquiry(selected)} edit={() => setEditing(selected)} close={close}/> :
        id && loaded && <aside className="customer-card customer-detail-empty"><p>找不到此客户档案</p><button type="button" onClick={close}>返回客户目录</button></aside>}
    </div>
  </div>;
}

export function mountCustomerDirectory(host: HTMLElement, options: DirectoryOptions) {
  const root = createRoot(host);
  let current: { id: string | null; documents: WorkDocument[] } = { id:null, documents:[] };
  return (active: boolean, id: string | null, documents: WorkDocument[]) => {
    if (active) current = { id, documents };
    root.render(<CustomerDirectory {...options} active={active} {...current}/>);
  };
}
