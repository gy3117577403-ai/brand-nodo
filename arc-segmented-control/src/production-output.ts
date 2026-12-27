import { PDFDocument } from "pdf-lib";
import { productionFont } from "./production-font";
import { lineWidth, paperSize, type ProductionPage } from "./production-paper";

export { readProductionExcel, writeProductionExcel } from "./production-excel";

const pt = 72 / 25.4;
const height = paperSize.height * pt;

export async function writeProductionPdf(pages: ProductionPage[], logo: string, title: string) {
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
  return doc.save();
}
