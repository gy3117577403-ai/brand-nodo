"""Apply the company contract layout to the Word document converted from Markdown."""

import argparse
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_ROW_HEIGHT_RULE
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor


def format_text(paragraph, size=9.5):
    fmt = paragraph.paragraph_format
    fmt.space_before = Pt(0)
    fmt.space_after = Pt(0)
    fmt.first_line_indent = Pt(0)
    fmt.line_spacing = 1.16
    for run in paragraph.runs:
        run.font.name = "SimSun"
        run.font.size = Pt(size)
        run.font.color.rgb = RGBColor(0, 0, 0)
        run._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), "宋体")


def format_table(table, widths, ruled):
    table.autofit = False
    table._tbl.tblPr.find(qn("w:tblW")).set(qn("w:w"), str(Mm(sum(widths)).twips))
    for column, width in zip(table.columns, widths):
        column.width = Mm(width)
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        border = OxmlElement("w:" + edge)
        border.set(qn("w:val"), "single" if ruled else "nil")
        border.set(qn("w:sz"), "7")
        border.set(qn("w:color"), "000000")
        borders.append(border)
    table._tbl.tblPr.append(borders)
    margins = OxmlElement("w:tblCellMar")
    for edge in ("top", "bottom", "left", "right"):
        margin = OxmlElement("w:" + edge)
        margin.set(qn("w:w"), "52" if edge in ("left", "right") else "24")
        margin.set(qn("w:type"), "dxa")
        margins.append(margin)
    table._tbl.tblPr.append(margins)
    for row in table.rows:
        row._tr.get_or_add_trPr().append(OxmlElement("w:cantSplit"))
        if ruled:
            row.height = Mm(6)
            row.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
        for cell, width in zip(row.cells, widths):
            cell.width = Mm(width)
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            shading = cell._tc.tcPr.find(qn("w:shd"))
            if shading is not None:
                cell._tc.tcPr.remove(shading)
            for paragraph in cell.paragraphs:
                format_text(paragraph, 9)
                paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER if ruled else WD_ALIGN_PARAGRAPH.LEFT


def apply_layout(source, destination):
    document = Document(source)
    section = document.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.left_margin = section.right_margin = Mm(18)
    section.top_margin = Mm(12)
    section.bottom_margin = Mm(14)
    normal = document.styles["Normal"]
    normal.font.name = "SimSun"
    normal.font.size = Pt(9.5)
    normal._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), "宋体")
    for paragraph in document.paragraphs:
        value = paragraph.text
        if value.startswith("需方：") and "合同编号" in value:
            paragraph.text = value.replace("　　合同编号", "\t合同编号", 1)
            paragraph.paragraph_format.tab_stops.add_tab_stop(Mm(174), WD_TAB_ALIGNMENT.RIGHT)
        format_text(paragraph)
        if value == "机柜购销合同":
            format_text(paragraph, 16)
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            paragraph.paragraph_format.space_after = Pt(7)
        elif value.startswith("签订合同日期："):
            paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            paragraph.paragraph_format.space_before = Pt(6)
        elif value.startswith("第一条"):
            paragraph.paragraph_format.keep_with_next = True
        elif value.startswith("第"):
            paragraph.paragraph_format.space_after = Pt(2)
    products, signatures = document.tables
    format_table(products, (11, 51, 42, 10, 10, 12, 15, 23), True)
    totals = products.rows[-1].cells
    amount_label = totals[1].text
    merged = totals[1].merge(totals[-1])
    merged.text = amount_label
    format_text(merged.paragraphs[0], 9)
    merged.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
    signatures.rows[0]._tr.get_or_add_trPr().remove(
        signatures.rows[0]._tr.trPr.find(qn("w:tblHeader"))
    )
    format_table(signatures, (103, 71), False)
    for row in signatures.rows[:-1]:
        for cell in row.cells:
            for paragraph in cell.paragraphs:
                paragraph.paragraph_format.keep_with_next = True
    document.save(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--converter", required=True, type=Path, help="md-to-docx converter path")
    args = parser.parse_args()
    folder = Path(__file__).resolve().parent
    with TemporaryDirectory() as temporary:
        draft = Path(temporary) / "contract.docx"
        subprocess.run([sys.executable, str(args.converter), str(folder / "contract-template.md"),
                        "-o", str(draft)], check=True)
        apply_layout(draft, folder.parent / "server/contract-template.docx")


if __name__ == "__main__":
    main()
