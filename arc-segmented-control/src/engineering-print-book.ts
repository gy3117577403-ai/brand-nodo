import type { CabinetDrawingStatus } from "./engineering-api";
import type { ProductionSnapshot } from "./production-revision";
import { formKinds, formPages, formTitles } from "./production-data";
import { planned } from "./production-edit";
import { productionPage } from "./production-paper";

// Same order as the archived engineering PDF. Installation sheets have separate PDFs.
const categories = ["assembly", "weld", "formed", "formed", "formed", "formed", "weld", "formed", "formed"];
const installationCodes = ["AZ-01", "AZ-02", "AZ-03"];

export function hasPrintBook(view: CabinetDrawingStatus) {
  return view.state === "ready" && view.sheets.filter(sheet => sheet.pdf).length === categories.length;
}

export function printBook(view: CabinetDrawingStatus, snapshot: ProductionSnapshot, folder: string) {
  const label = "V" + String(view.revision).padStart(2, "0");
  const engineering = view.sheets.filter(sheet => sheet.pdf);
  const installation = view.sheets.filter(sheet => sheet.category === "installation");
  const drawings = [...engineering, ...installation];
  const files = ["sheets.pdf", ...installation.map(sheet => sheet.key + ".pdf")].map(file => folder + "/" + file);
  if (!hasPrintBook(view) || view.delivery?.revision !== label
    || categories.some((category, i) => engineering[i].category !== category)
    || installation.length !== installationCodes.length || installationCodes.some((code, i) => installation[i].code !== code)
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
  return { title, forms, drawings, files, groups: [
    { name: "生产清单", items: forms }, { name: "工程图", items: engineering }, { name: "装配与定位", items: installation },
  ] };
}

export type PrintBook = ReturnType<typeof printBook>;
