import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import { pdfAssets } from "./selection-api";

export function TemplatePdf({ src, title }: { src: string; title: string }) {
  const pages = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    const container = pages.current!;
    let active = true;
    let loading: PDFDocumentLoadingTask | undefined;

    async function render() {
      const moduleUrl = pdfAssets + "build/pdf.min.mjs";
      const engine: typeof import("pdfjs-dist") = await import(/* @vite-ignore */ moduleUrl);
      if (!active) return;
      engine.GlobalWorkerOptions.workerSrc = pdfAssets + "build/pdf.worker.min.mjs";
      const task = engine.getDocument({
        url: src,
        cMapUrl: pdfAssets + "cmaps/",
        cMapPacked: true,
        standardFontDataUrl: pdfAssets + "standard_fonts/",
        wasmUrl: pdfAssets + "wasm/",
        iccUrl: pdfAssets + "iccs/",
      });
      loading = task;
      const pdf = await task.promise;
      const documentPages = document.createDocumentFragment();

      for (let number = 1; active && number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number);
        if (!active) return;
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${title}第 ${number} 页，共 ${pdf.numPages} 页`);
        await page.render({ canvas, viewport }).promise;
        documentPages.append(canvas);
      }

      if (active) {
        container.replaceChildren(documentPages);
        setStatus("ready");
      }
    }

    void render().catch(() => {
      if (active) setStatus("error");
    });
    return () => {
      active = false;
      void loading?.destroy().catch(() => {});
    };
  }, [src, title]);

  return <section className="document-template-preview" aria-label="单据预览" aria-busy={status === "loading"}>
    {status === "loading" && <p role="status">正在加载预览…</p>}
    {status === "error" && <p role="alert">预览加载失败。请刷新页面，或下载原件查看。</p>}
    <div className="document-template-pages" ref={pages} />
  </section>;
}
