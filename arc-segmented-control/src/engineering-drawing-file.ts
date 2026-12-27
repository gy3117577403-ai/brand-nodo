import { downloadBlob } from "./work-progress";

/** A drawing response must be an actual attachment, never a sign-in page or an API error. */
export type DrawingFormat = "DWG" | "ZIP" | "PDF";

function attachmentName(header: string, format: DrawingFormat) {
  const encoded = /(?:^|;)\s*filename\*=utf-8''([^;]+)/i.exec(header)?.[1];
  const plain = /(?:^|;)\s*filename="?([^";]+)/i.exec(header)?.[1];
  let name: string | undefined;
  try { name = encoded ? decodeURIComponent(encoded.trim()) : plain?.trim(); } catch { name = plain; }
  if (!/^attachment(?:;|$)/i.test(header) || !name || !name.toUpperCase().endsWith("." + format)
    || /[\\/:*?"<>|\u0000-\u001f]/.test(name)) throw new Error("文件名或附件类型异常，请重新读取图纸。");
  return name;
}

export async function readDrawingFile(url: string, format: DrawingFormat, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: "same-origin", cache: "no-store", redirect: "error" });
  if (response.status === 401) throw new Error("登录已失效，请重新登录后下载。");
  if (response.status === 403) throw new Error("当前账号无权下载此图纸。");
  if (response.status === 404) throw new Error("此修订的图纸暂不可用，请重新读取。");
  if (response.status !== 200) throw new Error("未能取得文件，请重试。");
  const name = attachmentName(response.headers.get("Content-Disposition") ?? "", format);
  const file = await downloadBlob(response, "下载 " + format);
  const length = response.headers.get("Content-Length");
  if (!file.size || (length && !response.headers.has("Content-Encoding") && Number(length) !== file.size)) {
    throw new Error("文件接收不完整，请重试。");
  }
  const prefix = await file.slice(0, 6).text();
  if ((format === "DWG" && !/^AC10\d\d$/.test(prefix))
    || (format === "ZIP" && !prefix.startsWith("PK\u0003\u0004"))
    || (format === "PDF" && !prefix.startsWith("%PDF-"))) {
    throw new Error("收到的文件格式与图纸不符，请重试。");
  }
  // Compressed and streamed responses may not supply the decoded file length.
  if (format === "PDF" && !(await file.slice(-1024).text()).trimEnd().endsWith("%%EOF")) {
    throw new Error("文件接收不完整，请重试。");
  }
  return { file, name };
}

export function saveDrawingFile(file: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    // Revoking during the click can cancel the hand-off in embedded browsers.
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
}
