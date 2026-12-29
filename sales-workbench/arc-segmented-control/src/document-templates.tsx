import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, ChevronRight, Download, FileSpreadsheet, FileText, Printer, Truck } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { TemplatePdf } from "./template-pdf";
import { Combobox } from "./arc/combobox/combobox";
import { CustomerContractTemplates } from "./customer-contract-templates";
import { businessFields, useCustomers, type BusinessKey, type Customer } from "./customers-api";
import { maskCustomerNumber, ReadField } from "./customer-profile";
import { trialPrefix } from "./trial-route";
import "./document-templates.css";

type TemplateSection = "quote" | "contract" | "shipment";
type TemplateHref = (section: TemplateSection, preview?: boolean) => string;
type ShipmentTemplate = {
  render: () => string;
  print: (paper: HTMLElement) => void;
};

const templateFiles = trialPrefix + "/sales-workbench/templates/";
const templates = {
  quote: {
    category: "报价单",
    title: "公司报价单模板",
    description: "Excel 空白报价单，包含买卖双方信息、产品明细和合计。",
    icon: FileSpreadsheet,
    download: templateFiles + "company-quote.xlsx",
    filename: "公司报价单模板.xlsx",
    downloadLabel: "下载 Excel",
    preview: templateFiles + "company-quote.pdf",
  },
  contract: {
    category: "合同单",
    title: "公司机柜购销合同模板",
    description: "包含产品明细、合同条款和双方签章栏的 Word 模板。",
    icon: FileText,
    download: trialPrefix + "/api/contracts/company-template",
    filename: "公司机柜购销合同模板.docx",
    downloadLabel: "下载 Word",
    preview: templateFiles + "company-contract.pdf?v=cabinet-contract",
  },
  shipment: {
    category: "发货单",
    title: "公司发货单模板",
    description: "空白发货单，包含发货与收货信息、订货明细、发货要求和装车时间。",
    icon: Truck,
  },
};

const sections = ["quote", "contract", "shipment"] as const;
function templateSection(tab: string | null): TemplateSection {
  return sections.find(section => section === tab) ?? "quote";
}

function TemplateDownload({ section }: { section: Exclude<TemplateSection, "shipment"> }) {
  const { download, downloadLabel, filename } = templates[section];
  return <a className="button document-template-download" href={download} download={filename}>
    <Download size={16} aria-hidden="true" />{downloadLabel}
  </a>;
}

function CompanyPicker({ customers, selectedId, choose, loaded, error, reload }: {
  customers: Customer[];
  selectedId: string;
  choose: (id: string) => void;
  loaded: boolean;
  error: string;
  reload: () => void;
}) {
  return error ? <p className="customer-error" role="alert">{error} <button type="button" className="customer-text-button" onClick={reload}>重试</button></p>
    : !loaded ? <p role="status">正在读取客户…</p>
    : !customers.length ? <p>暂无可查看的公司。</p>
    : <Combobox label="客户" placeholder="搜索客户名称或客户 ID" value={selectedId} onValueChange={choose}
        options={customers.map(customer => ({ value: customer.id, label: [customer.name, customer.code].filter(Boolean).join(" · ") }))}
        emptyMessage="没有匹配的客户" />;
}

function CustomerInvoiceDetails({ customer }: { customer: Customer }) {
  const [revealed, setRevealed] = useState(false);
  return <section className="customer-info-panel document-template-customer" aria-label="公司开票资料">
    <div className="crm-check-heading">
      <h2>{customer.name}</h2>
      {(customer.taxId || customer.business?.bankAccount) && <button type="button" className="customer-text-button"
        onClick={() => setRevealed(value => !value)}>{revealed ? "隐藏完整号码" : "查看完整号码"}</button>}
    </div>
    <dl className="customer-facts">
      <ReadField label="税号" value={maskCustomerNumber(customer.taxId, revealed)}/>
      {(Object.keys(businessFields) as BusinessKey[]).map(key => <ReadField key={key} label={businessFields[key]}
        value={key === "bankAccount" ? maskCustomerNumber(customer.business?.[key], revealed) : customer.business?.[key]}/>)}
    </dl>
  </section>;
}

function CustomerInvoiceLibrary() {
  const { items, loaded, error, reload } = useCustomers(true);
  const [customerId, choose] = useState("");
  const customers = items.filter(customer => !customer.poolTeam);
  const selected = customers.find(customer => customer.id === customerId);
  return <div className="document-templates arc-workbench-theme">
    <h1 className="workspace-title">开票信息</h1>
    <CompanyPicker customers={customers} selectedId={selected?.id ?? ""} choose={choose}
      loaded={loaded} error={error} reload={reload}/>
    {selected && <CustomerInvoiceDetails key={selected.id} customer={selected}/>}
  </div>;
}

function CustomerTemplateLibrary() {
  const { items, loaded, error, reload } = useCustomers(true);
  const [customerId, selectCustomer] = useState("");
  const customers = items.filter(customer => !customer.poolTeam);
  const selected = customers.find(customer => customer.id === customerId);

  return <section className="customer-info-panel document-template-customer" aria-label="客户合同模板">
    <h2>客户合同模板</h2>
    <CompanyPicker customers={customers} selectedId={selected?.id ?? ""} choose={selectCustomer}
      loaded={loaded} error={error} reload={reload}/>
    {selected && <CustomerContractTemplates key={selected.id} customerId={selected.id} canEdit={selected.canEdit === true} />}
  </section>;
}

function DocumentTemplates({ section, preview, hrefFor, navigate, shipment }: {
  section: TemplateSection;
  preview: boolean;
  hrefFor: TemplateHref;
  navigate: (href: string) => void;
  shipment: ShipmentTemplate;
}) {
  const paper = useRef<HTMLDivElement>(null);
  if (preview) {
    const title = templates[section].title;
    return <div className="document-templates arc-workbench-theme">
      <header className="document-template-preview-header">
        <div>
          <a className="document-template-back" href={hrefFor(section)}>
            <ArrowLeft size={15} aria-hidden="true" />返回单据模板
          </a>
          <h1 className="workspace-title">{title}</h1>
        </div>
        {section === "shipment"
          ? <button className="button document-template-download" type="button" onClick={() => {
            const documentNode = paper.current?.querySelector<HTMLElement>(".fo-shipment-document");
            if (documentNode) shipment.print(documentNode);
          }}><Printer size={16} aria-hidden="true" />打印模板</button>
          : <TemplateDownload section={section} />}
      </header>
      {section === "shipment"
        ? <section className="document-template-preview" aria-label="发货单预览">
          <div className="document-template-shipment-paper" ref={paper}
            dangerouslySetInnerHTML={{ __html: shipment.render() }} />
        </section>
        : <TemplatePdf key={section} src={templates[section].preview} title={title} />}
    </div>;
  }

  return <div className="document-templates arc-workbench-theme">
    <h1 className="workspace-title">单据模板</h1>
    <Tabs value={section} onValueChange={value => navigate(hrefFor(templateSection(value)))}>
      <TabsList variant="workbench" aria-label="单据模板分类">
        {sections.map(key => <TabsTrigger key={key} value={key}>{templates[key].category}</TabsTrigger>)}
      </TabsList>
      {sections.map(key => {
        const { icon: Icon, title, description } = templates[key];
        return <TabsContent key={key} value={key}>
          <article className="document-template-card">
            <span className="document-template-icon"><Icon size={22} aria-hidden="true" /></span>
            <div>
              <h2>
                <a className="document-template-link" href={hrefFor(key, true)}>
                  {title}<ChevronRight size={16} aria-hidden="true" />
                </a>
              </h2>
              <p>{description}</p>
            </div>
            {key !== "shipment" && <TemplateDownload section={key} />}
          </article>
          {key === "contract" && <CustomerTemplateLibrary />}
        </TabsContent>;
      })}
    </Tabs>
  </div>;
}

export function mountDocumentTemplates(host: HTMLElement, hrefFor: TemplateHref, navigate: (href: string) => void,
  shipment: ShipmentTemplate) {
  const root = createRoot(host);
  return (visible: boolean, tab: string | null, preview: boolean, invoiceLibrary = false) => root.render(visible
    ? invoiceLibrary ? <CustomerInvoiceLibrary /> : <DocumentTemplates section={templateSection(tab)} preview={preview} hrefFor={hrefFor} navigate={navigate} shipment={shipment} />
    : null);
}
