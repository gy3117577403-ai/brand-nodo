import type { PDFDocumentProxy } from "pdfjs-dist";
import { degrees, PDFDocument } from "pdf-lib";
import { paintNotes, type Notes } from "./drawing-notes";
import { normalTurn, type PageViews } from "./drawing-view";

// Only the transparent note layer is rasterized. Keep vector linework, fonts and page boxes intact.
export async function annotatedPdf(pdf: PDFDocumentProxy, views: PageViews, notes: Notes, includeMarks = true) {
  const copy = await PDFDocument.load(await pdf.getData(), { updateMetadata: false });
  const pages = copy.getPages();
  for (const [i, page] of pages.entries()) {
    const delta = await views.rotationFor(i + 1);
    const base = normalTurn(page.getRotation().angle);
    const items = includeMarks ? notes.read(i + 1) : [];
    if (items.length) {
      const {x,y,width,height} = page.getCropBox();
      const swap = base % 180 !== 0;
      const w = swap ? height : width, h = swap ? width : height;
      const canvas = document.createElement("canvas");
      const factor = Math.min(3, 4096 / Math.max(w,h), Math.sqrt(8500000 / (w * h)));
      canvas.width = Math.max(1, Math.round(w * factor));
      canvas.height = Math.max(1, Math.round(h * factor));
      paintNotes(canvas, items, 0);
      const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new Error("批注图层生成失败。")), "image/png"));
      const layer = await copy.embedPng(await png.arrayBuffer());
      page.drawImage(layer, {
        x: x + (base === 90 || base === 180 ? width : 0),
        y: y + (base === 180 || base === 270 ? height : 0),
        width: w, height: h, rotate: degrees(base),
      });
    }
    page.setRotation(degrees(normalTurn(base + delta)));
  }
  return copy.save();
}

export function savePdf(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function printDrawing(pdf: PDFDocumentProxy, views: PageViews, notes: Notes, output: Window) {
  const doc = output.document;
  const styles = doc.createElement("style");
  styles.textContent = "@page{margin:0}@page landscape{size:landscape}@page portrait{size:portrait}" +
    "body{margin:0}.landscape{page:landscape}.portrait{page:portrait}img{display:block;width:100%;max-height:100vh;object-fit:contain;break-after:page}img:last-child{break-after:auto}";
  doc.head.append(styles);
  for (let number = 1; number <= pdf.numPages; number++) {
    if (output.closed) return;
    const page = await pdf.getPage(number);
    const angle = await views.rotationFor(number);
    const viewport = page.getViewport({ scale: 1.75, rotation: page.rotate + angle });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, intent: "print" }).promise;
    if (notes.visible && notes.read(number).length) {
      const marks = document.createElement("canvas");
      marks.width = canvas.width; marks.height = canvas.height;
      paintNotes(marks, notes.read(number), angle);
      canvas.getContext("2d")!.drawImage(marks, 0, 0);
    }
    const image = doc.createElement("img");
    image.className = viewport.width > viewport.height ? "landscape" : "portrait";
    image.src = canvas.toDataURL();
    await image.decode();
    doc.body.append(image);
  }
  output.focus();
  output.print();
}
