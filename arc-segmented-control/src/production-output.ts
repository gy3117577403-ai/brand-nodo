import { PDFDocument } from "pdf-lib";
import { productionFont } from "./production-font";
import { lineWidth, paperSize, type ProductionPage } from "./production-paper";

export { readProductionExcel, writeProductionExcel } from "./production-excel";

const pt = 72 / 25.4;
const height = paperSize.height * pt;

async function productionDocument(pages: ProductionPage[], logo: string, title: string) {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator("NODO");
  const image = await doc.embedPng(logo);
  const font = productionFont(doc);
  for (const sheet of pages) {
    const page = doc.addPage([paperSize.width * pt, height]);
    const r = sheet.logo;
    page.drawImage(image, {
      x: r.x * pt, y: height - (r.y + r.height) * pt, width: r.width * pt, height: r.height * pt,
    });
    for (const [x1,y1,x2,y2] of sheet.grid) {
      page.drawLine({
        start: { x: x1 * pt, y: height - y1 * pt }, end: { x: x2 * pt, y: height - y2 * pt },
        thickness: lineWidth * pt,
      });
    }
    for (const t of sheet.texts) {
      font.text(page, t.value, t.x * pt, height - t.y * pt, t.size * pt, t.width * pt, t.bold);
    }
  }
  font.finish();
  return doc;
}

export async function writeProductionPdf(pages: ProductionPage[], logo: string, title: string) {
  return (await productionDocument(pages, logo, title)).save();
}

/** Copy the original vector pages, preserving dimensions, scales and embedded fonts. */
export async function writePrintBookPdf(pages: ProductionPage[], logo: string, title: string, files: ArrayBuffer[], engineeringCount = 9) {
  if (pages.length < 3 || files.length < 4 || ![8, 9, 10, 11].includes(engineeringCount)) throw new Error("生产清单或图纸不完整，无法合并。");
  const doc = await productionDocument(pages, logo, title);
  for (const [i, bytes] of files.entries()) {
    const source = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }).catch(() => {
      throw new Error("归档 PDF 读取失败，请重新下载或核对本版文件。");
    });
    if (source.getPageCount() !== (i === 0 ? engineeringCount : 1) || source.getPages().some(page =>
      !page.node.Contents() || page.getRotation().angle !== 0 || Math.abs(page.getWidth() / pt - 420) > .1 ||
      Math.abs(page.getHeight() / pt - 297) > .1)) {
      throw new Error("图纸页数或纸张不符，请核对本版工程图及装配图。");
    }
    for (const page of await doc.copyPages(source, source.getPageIndices())) doc.addPage(page);
  }
  return doc.save();
}
