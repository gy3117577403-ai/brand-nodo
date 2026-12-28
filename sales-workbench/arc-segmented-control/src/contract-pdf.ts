import { pdfAssets } from "./selection-api";
import { readTemplateFile } from "./customer-template-api";

async function openPdf(source: { data: Uint8Array } | { url: string }) {
  const moduleUrl = pdfAssets + "build/pdf.min.mjs";
  const engine: typeof import("pdfjs-dist") = await import(/* @vite-ignore */ moduleUrl);
  engine.GlobalWorkerOptions.workerSrc = pdfAssets + "build/pdf.worker.min.mjs";
  return engine.getDocument({ ...source, useSystemFonts: true, enableXfa: false,
    cMapUrl: pdfAssets + "cmaps/", cMapPacked: true, standardFontDataUrl: pdfAssets + "standard_fonts/",
    wasmUrl: pdfAssets + "wasm/", iccUrl: pdfAssets + "iccs/" });
}

export async function readContractPdf(file: File) {
  if (!/\.pdf$/i.test(file.name) || !file.size || file.size > 10 * 1024 * 1024) {
    throw new Error("请选择不超过 10 MB 的合同 PDF。");
  }
  const data = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(data.subarray(0, 5)) !== "%PDF-") throw new Error("请选择有效的 PDF 文件。");
  const task = await openPdf({ data });
  try {
    const doc = await task.promise;
    await doc.getPage(1);
    if (doc.numPages > 1) await doc.getPage(doc.numPages);
  } catch {
    throw new Error("无法打开合同，请选择完整且未加密的 PDF。");
  } finally {
    await task.destroy();
  }
  return readTemplateFile(file);
}

// Keep the original download independent from the on-screen preview.
export function renderContractPdf(host: HTMLElement, url: string) {
  const message = document.createElement("p");
  message.setAttribute("role", "status");
  message.textContent = "正在读取 PDF…";
  host.replaceChildren(message);
  let disposed = false;
  let loading: import("pdfjs-dist").PDFDocumentLoadingTask | undefined;
  const pages = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) {
        pages.unobserve(target);
        queue = queue.then(() => draw(target as HTMLElement));
      }
    }
  }, { rootMargin: "600px" });
  let queue = Promise.resolve();
  async function draw(frame: HTMLElement) {
    if (disposed || !loading || !frame.isConnected) return;
    try {
      const pdf = await loading.promise;
      const page = await pdf.getPage(Number(frame.dataset.page));
      if (disposed) return;
      const { width, height } = page.getViewport({ scale: 1 });
      const scale = Math.min(1600 / width, Math.sqrt(3000000 / (width * height)), 8000 / height);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute("aria-label", "合同第 " + frame.dataset.page + " 页");
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
      if (!disposed) {
        frame.style.aspectRatio = "auto";
        frame.replaceChildren(canvas);
      }
    } catch {
      if (!disposed) frame.textContent = "此页无法显示，请下载原件查看。";
    }
  }
  void (async () => {
    loading = await openPdf({ url });
    if (disposed) { await loading.destroy(); return; }
    const pdf = await loading.promise;
    if (disposed) return;
    message.textContent = "共 " + pdf.numPages + " 页";
    for (let i = 1; i <= pdf.numPages; i++) {
      const frame = document.createElement("div");
      frame.dataset.page = String(i);
      frame.style.aspectRatio = "210 / 297";
      const caption = document.createElement("p");
      caption.textContent = "第 " + i + " / " + pdf.numPages + " 页";
      host.append(frame, caption);
      pages.observe(frame);
    }
  })().catch(() => { if (!disposed) message.textContent = "PDF 预览失败，请下载原件查看。"; });
  const observer = new MutationObserver(() => {
    if (host.isConnected) return;
    disposed = true;
    observer.disconnect();
    pages.disconnect();
    void loading?.destroy();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
