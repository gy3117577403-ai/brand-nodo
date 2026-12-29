import type { CabinetDrawingStatus } from "./engineering-api";
import type { ProductionSnapshot } from "./production-revision";
import { formKinds, formPages, formTitles } from "./production-data";
import { planned } from "./production-edit";
import { productionPage } from "./production-paper";

// Engineering sheets share one archived PDF. Every AZ sheet, including a
// continuation, has its own PDF and stays in the installation directory.
export const isEngineeringPage = (sheet: CabinetDrawingStatus["sheets"][number]) =>
  sheet.category !== "installation" && !!sheet.pdf;

function completeInstallations(rows: CabinetDrawingStatus["sheets"]) {
  let base = 0, page = 0;
  for (const row of rows) {
    const code = /^AZ-0([123])(?:-(\d+))?$/.exec(row.code);
    if (!code) return false;
    if (!code[2]) {
      if (Number(code[1]) !== base + 1) return false;
      base++; page = 1;
    } else if (Number(code[1]) !== base || Number(code[2]) !== ++page) return false;
  }
  return base === 3;
}

export function hasPrintBook(view: CabinetDrawingStatus) {
  if (view.state !== "ready" || !view.downloads.some(item => item.url.endsWith("/sheets.pdf"))) return false;
  const pages = view.sheets.filter(isEngineeringPage);
  // Each leaf adds one weld and one formed drawing. Only the optional
  // brace sheet can be absent from the end of the engineering section.
  const leaves = view.delivery?.cabinet === "AE-202" || pages.length >= 10 ? 2 : 1;
  if (leaves === 2 && view.delivery?.cabinet === "AE-101") return false;
  const categories = ["assembly", "weld", "formed", "formed", "formed", "formed",
    ...Array.from({length: leaves}, () => ["weld", "formed"]).flat()];
  if (pages.length === categories.length + 1) categories.push("formed");
  return pages.length === categories.length && categories.every((category, i) => pages[i].category === category);
}

export function printBook(view: CabinetDrawingStatus, snapshot: ProductionSnapshot, folder: string) {
  const label = "V" + String(view.revision).padStart(2, "0");
  const engineering = view.sheets.filter(isEngineeringPage);
  const installation = view.sheets.filter(sheet => sheet.category === "installation");
  const drawings = [...engineering, ...installation];
  const files = ["sheets.pdf", ...installation.map(sheet => sheet.key + ".pdf")].map(file => folder + "/" + file);
  if (!hasPrintBook(view) || view.delivery?.revision !== label || !completeInstallations(installation)
    || new Set(drawings.map(sheet => sheet.key)).size !== drawings.length
    || drawings.some(sheet => sheet.paper !== "A3" || sheet.preview !== folder + "/" + sheet.key + ".svg")
    || engineering.some(sheet => sheet.pdf !== folder + "/" + sheet.key + ".pdf")
    || files.some(url => view.downloads.filter(item => item.url === url).length !== 1)) {
    throw new Error("整套图纸不全或修订不一致，请重新读取本版图纸。");
  }
  if (snapshot.stale) throw new Error("本版归档有变化，请先重新生成生产清单并核对差异。");

  // Only the latest saved view of this revision (or its automatic view for version 0).
  // In particular, never substitute an imported workbook or the unedited automatic rows.
  const book = snapshot.book;
  const forms = formKinds.flatMap(kind => {
    const form = book[kind];
    if (!form || form.kind !== kind || form.revision !== view.revision || form.units !== snapshot.units
      || form.cabinet !== book.spray.cabinet || form.size !== book.spray.size || form.order !== book.spray.order) {
      throw new Error("三张生产清单缺失或与工程修订不一致，请核对本版清单。");
    }
    if (form.rows.some(row => row.reuse && planned(row.per, snapshot.units, row.reuse) == null)) {
      throw new Error(formTitles[kind] + "利旧量超出理论量，请编辑核对后再打印。");
    }
    const count = formPages(form);
    return Array.from({ length: count }, (_, i) => ({
      name: formTitles[kind] + (count > 1 ? ` · ${i + 1}/${count}` : ""), page: productionPage(form, i),
    }));
  });
  const { order, cabinet, size } = book.spray;
  const title = [cabinet, size, order, label, "整套图纸"].filter(Boolean).join("-");
  return { title, forms, drawings, files, engineeringCount: engineering.length, groups: [
    { name: "生产清单", items: forms }, { name: "工程图", items: engineering }, { name: "装配与定位", items: installation },
  ] };
}

export type PrintBook = ReturnType<typeof printBook>;
