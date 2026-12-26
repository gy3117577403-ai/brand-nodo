import { useRef, useState, type ChangeEvent } from "react";
import { Download, Plus } from "lucide-react";
import Button from "./arc/button/button";
import { formatFileSize } from "./arc/file-dropzone/file-dropzone";
import { customerTemplateAccept, customerTemplateUrl, uploadCustomerTemplate, useCustomerTemplates } from "./customer-template-api";

const uploadedDay = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

export function CustomerContractTemplates({ customerId, canEdit }: { customerId: string; canEdit: boolean }) {
  const { templates, loading, error, add, reload } = useCustomerTemplates(customerId);
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [notice, setNotice] = useState("");

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || !canEdit || uploading) return;
    setUploading(true);
    setUploadError("");
    setNotice("");
    try {
      const saved = await uploadCustomerTemplate(customerId, file);
      add(saved);
      if (error) reload();
      setNotice("模板已存入所选客户的模板库。");
    } catch (failure) {
      setUploadError(failure instanceof Error ? failure.message : "无法上传合同模板，请重试。");
    } finally {
      setUploading(false);
    }
  }

  return <div className="document-customer-template-files">
    <div className="crm-check-heading">
      <h3>已上传模板</h3>
      {canEdit && <>
        <input ref={input} type="file" aria-label="选择合同模板" accept={customerTemplateAccept} onChange={upload} hidden />
        <Button type="button" variant="secondary" size="sm" loading={uploading} disabled={loading} onClick={() => input.current?.click()}>
          <Plus size={15} aria-hidden="true"/>上传模板
        </Button>
      </>}
    </div>
    {error ? <p className="customer-error" role="alert">{error} <button type="button" className="customer-text-button" onClick={reload}>重试</button></p>
      : loading ? <p className="customer-muted" role="status">正在读取合同模板…</p>
      : !templates.length ? <p className="customer-muted">暂无合同模板{canEdit ? "。支持 DOCX、XLSX、PDF，单份限 10 MB。" : "。"}</p>
      : <ul className="customer-entries customer-template-files">
        {templates.map(template => <li key={template.id}><div>
          <div><strong>{template.name}</strong><p>{formatFileSize(template.size)} · {uploadedDay.format(new Date(template.uploadedAt))}</p></div>
          <a className="button icon-button" href={customerTemplateUrl(customerId, template.id)} download={template.name}
            aria-label={"下载 " + template.name} title="下载模板"><Download size={16} aria-hidden="true"/></a>
        </div></li>)}
      </ul>}
    {uploadError && <p className="customer-error" role="alert">{uploadError}</p>}
    {notice && <p className="customer-muted" role="status">{notice}</p>}
  </div>;
}
