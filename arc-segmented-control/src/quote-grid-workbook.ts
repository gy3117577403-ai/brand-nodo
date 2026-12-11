import ExcelJS from "exceljs";

const maxRows = 200;
const maxColumns = 64;

export async function readQuoteGridWorkbook(source: ArrayBuffer) {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(source);
  } catch {
    throw new Error("无法读取此 Excel 文件。请核对格式后重新选择。");
  }
  const sheet = book.worksheets[0];
  if (!sheet) throw new Error("文件中没有报价工作表。");

  const header = sheet.getRow(1);
  const columns = Math.min(header.cellCount, maxColumns);
  const headers = Array.from({ length: columns }, (_, index) => header.getCell(index + 1).text.trim());
  if (!headers.some(Boolean)) throw new Error("请将字段名填写在第一行。");
  const rows: { line: number; cells: string[] }[] = [];
  sheet.eachRow((row, line) => {
    if (line === 1) return;
    const cells = Array.from({ length: columns }, (_, index) => row.getCell(index + 1).text.trim());
    if (!cells.some(Boolean)) return;
    if (rows.length === maxRows) throw new Error("每次可导入 200 行。请拆分此工作表。");
    rows.push({ line, cells });
  });
  if (!rows.length) throw new Error("此工作表没有可导入的报价行。");
  return { headers: headers.map((name, index) => name || ("第 " + (index + 1) + " 列")), rows };
}

export async function writeQuoteGridWorkbook(
  name: string, headers: string[], rows: (string | number)[][]
) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  for (const [index, title] of headers.entries()) {
    sheet.getColumn(index + 1).width = title === "客户全称" || title === "项目名称" ? 36 : 21;
  }
  const heading = sheet.addRow(headers);
  heading.font = { bold: true, color: { argb: "FF352C48" } };
  heading.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0EBF6" } };
  sheet.addRows(rows);
  const file = await book.xlsx.writeBuffer();
  return new Blob([file], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
