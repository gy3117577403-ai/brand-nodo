"""Populate the company Word contract template with the saved contract snapshot."""

from decimal import Decimal
from io import BytesIO
from pathlib import Path
from xml.dom.minidom import parseString
from zipfile import ZIP_DEFLATED, ZipFile

import contracts


MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
TEMPLATE = Path(__file__).with_name("contract-template.docx")


def amount(cents):
    return f"{Decimal(cents) / 100:,.2f}"


def replace_text(root, values):
    for node in root.getElementsByTagName("w:t"):
        if not node.firstChild:
            continue
        value = node.firstChild.data
        for placeholder, replacement in values.items():
            value = value.replace(placeholder, replacement)
        node.firstChild.data = value


def set_cell(document, cell, value):
    nodes = cell.getElementsByTagName("w:t")
    if nodes and nodes[0].firstChild:
        nodes[0].firstChild.data = str(value)
        for extra in nodes[1:]:
            if extra.firstChild:
                extra.firstChild.data = ""
        return
    run = document.createElement("w:r")
    text = document.createElement("w:t")
    text.appendChild(document.createTextNode(str(value)))
    run.appendChild(text)
    cell.getElementsByTagName("w:p")[0].appendChild(run)


def render(record):
    with ZipFile(TEMPLATE) as source:
        doc = parseString(source.read("word/document.xml"))
        body = doc.getElementsByTagName("w:body")[0]
        order = record.get("relatedOrder") or {}
        quote = record.get("sourceQuote") or {}
        quote_label = " ".join(filter(None, (record.get("sourceQuoteNumber"), quote.get("version"))))
        groups = record.get("orderGroups") or []
        grouped = len(groups) > 1
        if grouped:
            quote_label = "、".join(dict.fromkeys(
                f"{group['sourceQuote']['code']} {group['sourceQuote']['version']}" for group in groups
            ))
        order_label = "、".join(group["id"] for group in groups) if grouped else (
            order.get("id") or record.get("sourceOrderId") or "—"
        )
        due = "按各订单所列日期" if grouped else order.get("due") or record.get("orderDue")
        signed = record.get("signedOn") or ""
        cents = record.get("amountCents")
        if cents is None and record.get("amount") is not None:
            cents = round(record["amount"] * 100)
        replace_text(body, {
            "［合同编号］": record["id"],
            "［项目名称］": record.get("project") or "［项目名称］",
            "［买方单位全称］": record.get("customer") or "［买方单位全称］",
            "［报价编号及版本］": quote_label or "—",
            "［订单编号，适用时填写］": order_label,
            "［年］年［月］月［日］日": signed or "［年］年［月］月［日］日",
            "¥［金额］元": "¥" + amount(cents) + "元" if cents is not None else "¥［金额］元",
            "［含于合同价／另计金额：　］": f"已计入合同价 ¥{amount(record['freightCents'])}"
                 if record.get("freightCents") else "［含于合同价／另计金额：　］",
            "［约定发货日期或起算条件及周期］": due or "［约定发货日期或起算条件及周期］",
        })
        if contracts.approval_state(record) != "approved":
            replace_text(body, {"设备销售合同": "设备销售合同（草稿）"})

        products = body.getElementsByTagName("w:tbl")[2]
        rows = products.getElementsByTagName("w:tr")
        example = rows[1].cloneNode(True)
        for row in rows[1:]:
            products.removeChild(row)
        lines = record.get("lines") or []
        for group in groups if grouped else [{"lines": lines}]:
            if grouped:
                heading = example.cloneNode(True)
                cells = list(heading.getElementsByTagName("w:tc"))
                cell = cells[0]
                properties = cell.getElementsByTagName("w:tcPr")[0]
                span = doc.createElement("w:gridSpan")
                span.setAttribute("w:val", str(len(cells)))
                properties.appendChild(span)
                for extra in cells[1:]:
                    heading.removeChild(extra)
                set_cell(doc, cell, f"{group['id']}    承诺交期 {group['due'] or '—'}    "
                                    f"订单金额 ¥{amount(group['amountCents'])}")
                products.appendChild(heading)
            for index, line in enumerate(group["lines"], 1):
                row = example.cloneNode(True)
                values = (index, line.get("name") or "—", line.get("specification") or "—", line.get("unit") or "—",
                          line.get("quantity", "—"), amount(line["unitPriceCents"]), amount(line["amountCents"]),
                          line.get("note") or "—")
                for cell, value in zip(row.getElementsByTagName("w:tc"), values):
                    set_cell(doc, cell, value)
                products.appendChild(row)
        if not lines:
            for cell, value in zip(example.getElementsByTagName("w:tc"), ("—", "见供货附件", "—", "—", "—", "—", "—", "—")):
                set_cell(doc, cell, value)
            products.appendChild(example)

        if terms := record.get("terms"):
            # Insert saved terms in the main body before the signature section.
            signatures = next(p for p in body.getElementsByTagName("w:p")
                              if any(t.firstChild and t.firstChild.data == "九、双方签章" for t in p.getElementsByTagName("w:t")))
            for line in ["补充合同条款", *terms.splitlines()]:
                paragraph = doc.createElement("w:p")
                run = doc.createElement("w:r")
                text = doc.createElement("w:t")
                text.appendChild(doc.createTextNode(line))
                run.appendChild(text)
                paragraph.appendChild(run)
                body.insertBefore(paragraph, signatures)

        output = BytesIO()
        with ZipFile(output, "w", ZIP_DEFLATED) as archive:
            for member in source.namelist():
                content = doc.toxml(encoding="utf-8") if member == "word/document.xml" else source.read(member)
                archive.writestr(member, content)
    return output.getvalue()
