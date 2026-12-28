import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { pdfAssets } from "./selection-api";

export type Rotation = 0 | 90 | 180 | 270;
export type DrawingRegion = { x: number; y: number; width: number; height: number };
export type OriginalSource = PDFDocumentProxy | ImageBitmap;
export type OriginalPage = PDFPageProxy | ImageBitmap;
export const wholePage: DrawingRegion = { x: 0, y: 0, width: 1, height: 1 };

export async function readOriginal(url: string, name: string, signal: AbortSignal): Promise<OriginalSource> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("原图读取失败，请检查连接后重试。");
  if (!/\.pdf$/i.test(name)) {
    const image = await createImageBitmap(await response.blob());
    if (signal.aborted) image.close();
    signal.throwIfAborted();
    signal.addEventListener("abort", () => image.close(), { once: true });
    return image;
  }
  const moduleUrl = pdfAssets + "build/pdf.min.mjs";
  const [bytes, engine] = await Promise.all([
    response.arrayBuffer(), import(/* @vite-ignore */ moduleUrl) as Promise<typeof import("pdfjs-dist")>,
  ]);
  signal.throwIfAborted();
  engine.GlobalWorkerOptions.workerSrc = pdfAssets + "build/pdf.worker.min.mjs";
  const loading = engine.getDocument({
    data: new Uint8Array(bytes), useSystemFonts: true, enableXfa: false,
    cMapUrl: pdfAssets + "cmaps/", cMapPacked: true, standardFontDataUrl: pdfAssets + "standard_fonts/",
    iccUrl: pdfAssets + "iccs/", wasmUrl: pdfAssets + "wasm/",
  });
  signal.addEventListener("abort", () => { void loading.destroy().catch(() => {}); }, { once: true });
  return loading.promise;
}

export function pageSize(page: OriginalPage, rotation: Rotation) {
  if ("getViewport" in page) {
    const { width, height } = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
    return { width, height };
  }
  return rotation % 180 ? { width: page.height, height: page.width } : { width: page.width, height: page.height };
}

// Always render from the source, never from the on-screen canvas. The same scale is
// applied to both axes, even when only a small rotated detail is selected.
export async function renderRegion(page: OriginalPage, rotation: Rotation, region: DrawingRegion,
  longest: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const { width, height } = pageSize(page, rotation);
  const extent = Math.max(width * region.width, height * region.height);
  const scale = Math.min(longest / extent, "getViewport" in page ? Infinity : 1);
  const result = document.createElement("canvas");
  result.width = Math.max(1, Math.round(width * scale * region.width));
  result.height = Math.max(1, Math.round(height * scale * region.height));
  const x = width * scale * region.x, y = height * scale * region.y;
  if ("getViewport" in page) {
    const task = page.render({ canvas: result,
      viewport: page.getViewport({ scale, rotation: (page.rotate + rotation) % 360, offsetX: -x, offsetY: -y }),
      background: "white" });
    const cancel = () => task.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try { await task.promise; } finally { signal.removeEventListener("abort", cancel); }
  } else {
    const ctx = result.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, result.width, result.height);
    ctx.translate(width * scale / 2 - x, height * scale / 2 - y);
    ctx.rotate(rotation * Math.PI / 180);
    ctx.scale(scale, scale);
    ctx.drawImage(page, -page.width / 2, -page.height / 2);
  }
  signal.throwIfAborted();
  return result;
}

export async function capturePng(page: OriginalPage, rotation: Rotation, region: DrawingRegion,
  name: string, number: number, signal: AbortSignal) {
  const base = name.replace(/\.[^.]+$/, "").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 128);
  for (const edge of [3000, 2400, 1800, 1280]) {
    const image = await renderRegion(page, rotation, region, edge, signal);
    const blob = await new Promise<Blob | null>(resolve => image.toBlob(resolve, "image/png"));
    signal.throwIfAborted();
    if (!blob || Math.min(image.width, image.height) < 8) throw new Error("选区太小，请扩大框选范围。");
    if (blob.size <= 5 * 1024 * 1024) return new File([blob], base + "-P" + number + "-" + rotation + "°-孔组.png", { type: "image/png" });
  }
  throw new Error("选区文件超过 5 MB，请分组框选。");
}
