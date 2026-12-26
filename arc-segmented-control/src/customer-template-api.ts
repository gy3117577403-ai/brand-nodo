import { useEffect, useState } from "react";
import { request } from "./customers-api";
import { workspaceApiOrigin } from "./selection-api";

export type CustomerTemplate = { id: string; name: string; size: number; uploadedAt: string };
export const customerTemplateAccept = ".docx,.xlsx,.pdf";
const templatePath = (customerId: string) => "/" + encodeURIComponent(customerId) + "/contract-templates";

export function customerTemplateUrl(customerId: string, templateId: string) {
  return workspaceApiOrigin + "/api/customers" + templatePath(customerId) + "/" + encodeURIComponent(templateId);
}

export async function readTemplateFile(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || !/\.(docx|xlsx|pdf)$/i.test(file.name) || !file.size) {
    throw new Error("请选择 DOCX、XLSX 或 PDF 格式的合同模板。");
  }
  if (file.size > 10 * 1024 * 1024) throw new Error("合同模板文件须在 10 MB 以内。");
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new Error("无法读取合同模板，请重新选择。"));
    reader.readAsDataURL(file);
  });
  return { name: file.name, content };
}

export async function uploadCustomerTemplate(customerId: string, file: File) {
  return request<CustomerTemplate>(templatePath(customerId), "POST", await readTemplateFile(file));
}

export function useCustomerTemplates(customerId?: string) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ customerId: string; templates: CustomerTemplate[]; error?: string }>();
  useEffect(() => {
    if (!customerId) return;
    const controller = new AbortController();
    setState(undefined);
    void request<CustomerTemplate[]>(templatePath(customerId), "GET", undefined, controller.signal).then(
      templates => { if (!controller.signal.aborted) setState({ customerId, templates }); },
      error => {
        if (!controller.signal.aborted) {
          setState({ customerId, templates: [], error: error instanceof Error ? error.message : "无法读取合同模板。" });
        }
      },
    );
    return () => controller.abort();
  }, [customerId, attempt]);
  const current = state?.customerId === customerId ? state : undefined;
  return {
    templates: current?.templates ?? [],
    loading: Boolean(customerId && !current),
    error: current?.error,
    reload: () => setAttempt(value => value + 1),
    add: (template: CustomerTemplate) => setState(previous => {
      if (!customerId || previous?.customerId !== customerId) return previous;
      const templates = [template, ...previous.templates.filter(item => item.id !== template.id)];
      templates.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
      return { ...previous, templates };
    }),
  };
}
