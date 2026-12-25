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


def amount_in_words(cents):
    digits = "零壹贰叁肆伍陆柒捌玖"
    whole, fraction = divmod(cents, 100)
    groups = []
    while whole:
        whole, part = divmod(whole, 10_000)
        groups.append(part)
    words = ""
    missing_group = False
    for index in reversed(range(len(groups))):
        part = groups[index]
        if not part:
            missing_group = True
            continue
        if words and (missing_group or part < 1_000):
            words += "零"
        part_words = ""
        pending_zero = False
        for digit, unit in zip(f"{part:04d}", "仟佰拾 "):
            if digit == "0":
                pending_zero = bool(part_words)
            else:
                if pending_zero:
                    part_words += "零"
                part_words += digits[int(digit)] + unit.strip()
                pending_zero = False
        words += part_words + ("", "万", "亿", "兆")[index]
        missing_group = False
    jiao, fen = divmod(fraction, 10)
    suffix = (digits[jiao] + "角") if jiao else ("零" if fen and groups else "")
    return (words or "零") + "元" + (suffix + (digits[fen] + "分" if fen else "") or "整")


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
        groups = record.get("orderGroups") or []
        grouped = len(groups) > 1
        due = "按各订单所列日期" if grouped else order.get("due") or record.get("orderDue")
        cents = record.get("amountCents")
        if cents is None and record.get("amount") is not None:
            cents = round(record["amount"] * 100)
        prepayment = record.get("preorder", {}).get("requiredCents")
        terms = record.get("clauseTerms") or {}
        payment = terms.get("payment") or "［预付款、付款期限及开票约定］"
        replace_text(body, {
            "［合同编号］": record["id"],
            "［需方名称］": record.get("customer") or "［需方名称］",
            "［签订日期］": record.get("signedOn") or "［签订日期］",
            "［交货日期］": due or "［交货日期］",
            "［质量标准及双方确认的技术要求］": terms.get("quality") or "［质量标准及双方确认的技术要求］",
            "［交货地点、运输、包装及分批交付约定］": terms.get("delivery") or "［交货地点、运输、包装及分批交付约定］",
            "［检验标准、验收方式、期限及异议处理］": terms.get("acceptance") or "［检验标准、验收方式、期限及异议处理］",
            "［预付款、付款期限及开票约定］": ("约定预付款 ¥" + amount(prepayment) + "。" +
                (terms.get("payment") or "［付款期限及开票约定］") if prepayment is not None else payment),
            "机柜购销合同": "机柜购销合同" if contracts.approval_state(record) == "approved" else "机柜购销合同（草稿）",
        })

        products = body.getElementsByTagName("w:tbl")[0]
        rows = products.getElementsByTagName("w:tr")
        example = rows[1].cloneNode(True)
        total, uppercase = rows[2:]
        products.removeChild(rows[1])
        lines = record.get("lines") or []
        index = 0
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
                set_cell(doc, cell, f"{group['id']}    交货日期 {group['due'] or '—'}    "
                                    f"订单金额 ¥{amount(group['amountCents'])}")
                products.insertBefore(heading, total)
            for line in group["lines"]:
                index += 1
                row = example.cloneNode(True)
                values = (index, line.get("name") or "—", line.get("specification") or "—", line.get("quantity", "—"),
                          line.get("unit") or "—", amount(line["unitPriceCents"]), amount(line["amountCents"]),
                          line.get("note") or "—")
                for cell, value in zip(row.getElementsByTagName("w:tc"), values):
                    set_cell(doc, cell, value)
                products.insertBefore(row, total)
        if not index:
            for cell, value in zip(example.getElementsByTagName("w:tc"), ("—", "见供货附件", "—", "—", "—", "—", "—", "—")):
                set_cell(doc, cell, value)
            products.insertBefore(example, total)
        total_cells = total.getElementsByTagName("w:tc")
        set_cell(doc, total_cells[0], index + 1)
        set_cell(doc, total_cells[6], amount(cents) if cents is not None else "—")
        if freight := record.get("freightCents"):
            set_cell(doc, total_cells[7], f"含运费 {amount(freight)}")
        upper_cells = uppercase.getElementsByTagName("w:tc")
        set_cell(doc, upper_cells[0], index + 2)
        set_cell(doc, upper_cells[1], amount_in_words(cents) if cents is not None else "—")

        terms_field = next(p for p in body.getElementsByTagName("w:p")
                           if any(t.firstChild and t.firstChild.data == "［补充合同条款］" for t in p.getElementsByTagName("w:t")))
        for line in (record.get("terms") or "").splitlines():
            paragraph = terms_field.cloneNode(True)
            replace_text(paragraph, {"［补充合同条款］": line})
            body.insertBefore(paragraph, terms_field)
        body.removeChild(terms_field)

        output = BytesIO()
        with ZipFile(output, "w", ZIP_DEFLATED) as archive:
            for member in source.namelist():
                content = doc.toxml(encoding="utf-8") if member == "word/document.xml" else source.read(member)
                archive.writestr(member, content)
    return output.getvalue()
