"""Read-only order sources for fresh, independently numbered quotation drafts."""
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
import hashlib
import json
from types import SimpleNamespace
import unicodedata
import uuid

import customers
import engineering_stock
import order_work
import price_library
import quote_flow
import sales_mount
from workspace_common import Problem, encoded, need, string, uid


PAGE_SIZE = 15
UPDATED = "历史订单或选型已更新，请刷新后重新选择。"


def _order_rows(desk, customer_id, order_id=None):
    """A customer quotation grant never expands the caller's order visibility."""
    db, company = desk.db, desk.company
    owner = None if desk.admin or desk.supervisor else desk.me
    visible = quote_flow.sales_orders(db, company, owner, team=desk.team if desk.supervisor else None)
    allowed = [order["id"] for order in visible or ()
               if (not order_id or order_id == order["id"])
               and (not customer_id or customer_id == order.get("customerId"))]
    if not allowed:
        return
    sql = f"""SELECT o.id,o.snapshot,o.confirmed_at,o.version_id,v.snapshot AS approved,
                     v.quote_id,{quote_flow.ORDER_OWNER} AS owner,o.direct_contract,
                     json_extract({quote_flow.ORDER_HEADER},'$.customerId') AS customer_id
              {quote_flow.ORDER_JOINS} WHERE o.company=? AND o.id IN (SELECT value FROM json_each(?))
               AND NOT EXISTS (SELECT 1 FROM quote_ledger_states s
                               WHERE s.quote_id=q.id AND s.state='trash')"""
    for row in db.execute(sql + " ORDER BY o.confirmed_at DESC,o.id", (company, encoded(allowed))):
        if not row["customer_id"] or customer_id and row["customer_id"] != customer_id:
            continue  # Never attach a same-name customer by inference.
        try:
            customer, _ = desk.quote_row(row["customer_id"])
            profile = json.loads(customer["data"])
            customers.require_available(profile, assigning=True)
        except Problem as error:
            if error.status not in (403, 404, 409):
                raise
            continue
        yield row, dict(customerId=customer["id"], customer=profile["name"], customerRevision=customer["revision"])


def _direct(db, company, row, order):
    """Direct orders have no approved quote version. Only use their own completed selection."""
    qid = order["selectionId"]
    linked = db.execute("""SELECT 1 FROM quotes q WHERE q.company=? AND q.id=? AND q.owner=?
        AND json_extract(q.header,'$.customerId')=? AND json_extract(q.header,'$.directFlow.documentId')=?
        AND NOT EXISTS (SELECT 1 FROM quote_ledger_states s WHERE s.quote_id=q.id AND s.state='trash')""",
        (company, qid, row["owner"], row["customer_id"], row["direct_contract"] or row["id"])).fetchone()
    if not linked:
        return {}
    lines = db.execute("SELECT id,seed,fields FROM lines WHERE quote_id=? ORDER BY ordinal", (qid,)).fetchall()
    # Split freight rounding can produce two price rows for the same product.
    # Sequential matching must account for every unit before attaching any drawing.
    originals, i = {}, 0
    for line in lines:
        fields, seed = json.loads(line["fields"]), json.loads(line["seed"])
        files = [json.loads(f[0]) for f in db.execute("""SELECT meta FROM files WHERE quote_id=? AND line_id=?
                 AND json_extract(meta,'$.supersededBy') IS NULL ORDER BY rowid""", (qid, line["id"]))]
        left = Decimal(fields["quantity"])
        while left > 0:
            if i >= len(order["lines"]):
                return {}
            item = order["lines"][i]
            if item["name"] != seed["name"] or item.get("unit") != fields["unit"] or not item.get("quantity"):
                return {}
            originals[i] = dict(lineId=line["id"], fields=fields, files=files, revision=seed.get("revisionLabel"))
            left -= Decimal(str(item["quantity"]))
            i += 1
        if left != 0:
            return {}
    return originals if i == len(order["lines"]) else {}


def _originals(db, company, row, order):
    if order.get("selectionId") and not row["version_id"]:
        return _direct(db, company, row, order)
    if not row["approved"]:
        return {}
    approved = json.loads(row["approved"])
    case = SimpleNamespace(db=db, company=company, id=row["id"], lines=order["lines"],
                           approved=row["approved"], version_id=row["version_id"])
    originals = order_work.approved_lines(case, approved)
    selection = {line["key"]: line for line in approved.get("selection", [])}
    for index, original in originals.items():
        originals[index] = {**original, **selection.get(original["lineId"], {})}
    for link in db.execute("""SELECT * FROM order_engineering WHERE company=? AND number=?
                              AND version=? ORDER BY started""", (company, row["id"], row["version_id"])):
        # Reuse only released changes. Pending edits, model jobs and reviews stay with the order.
        if active := order_work.applied_configuration(case, link):
            originals[link["line"]]["fields"] = active[1]
    return originals


def _normalize(text):
    return "".join(unicodedata.normalize("NFKC", text or "").casefold().split())


def _resolve(desk, row, customer, query=""):
    order = json.loads(row["snapshot"])
    if not order.get("lines"):
        return None
    originals = _originals(desk.db, desk.company, row, order)
    search = [row["id"], customer["customer"], order.get("customer"), order.get("name")]
    lines, sources, keys = [], {}, defaultdict(list)
    for index, item in enumerate(order["lines"]):
        original = originals.get(index, {})
        quantity = item.get("quantity")
        if quantity is None:
            # An explicit zero is a cancelled line. Only reconstruct missing net quantities.
            gross = item.get("originalQuantity", original.get("quantity"))
            if gross is not None:
                quantity = float(Decimal(str(gross)) - Decimal(str(item.get("cancelledQuantity", 0))))
                if quantity.is_integer():
                    quantity = int(quantity)
        if not quantity or quantity <= 0:
            continue
        fields = original.get("fields") or {}
        files = {f["id"]: f for f in original.get("files") or [] if not f.get("supersededBy")}
        if original.get("fileId"):
            # Some older versions recorded just the primary drawing.
            primary = original["fileId"]
            files = {primary: files.get(primary) or {"id": primary, "name": original.get("drawing")}, **files}
        key = str(index + 1)
        if original.get("lineId"):
            keys[original["lineId"]].append(key)
        sources[key] = dict(original=original, files=files, fields=fields, item=item)
        drawings = [f["name"] for f in files.values() if f.get("name")]
        search.extend([item["name"], item.get("code"), item.get("erpCode"), item.get("specification"),
                       original.get("drawing"), fields.get("drawingNo"), *drawings])
        # The negotiated order unit price can differ from the approved quote price.
        price = item.get("unitPrice")
        cents = None if price is None else int((Decimal(str(price))*100).quantize(Decimal(1), ROUND_HALF_UP))
        # The order label can use width/depth/height. Show the same axes as the new selection form.
        dimensions = [fields.get(k) for k in ("width", "height", "depth")]
        spec = (" × ".join(map(str, dimensions)) + " mm" if fields.get("kind") == "cabinet" and all(dimensions)
                else item.get("specification") or "")
        lines.append(dict(key=key, name=item["name"], specification=spec,
                          quantity=quantity, unit=item.get("unit") or original.get("unit") or "件",
                          unitPriceCents=cents, drawingNames=drawings, hasSelection=bool(fields.get("kind"))))
    if not lines or query and not any(query in _normalize(part) for part in search):
        return None
    for line in lines:
        source = sources[line["key"]]["fields"].get("accessorySource")
        if source and len(keys[source]) == 1:
            line["requiresKey"] = keys[source][0]
    token = hashlib.sha256(encoded([row["id"], row["version_id"], customer, lines, originals]).encode()).hexdigest()
    summary = dict(id=row["id"], **customer, confirmedOn=row["confirmed_at"], name=order.get("name") or "",
                   token=token, lines=lines)
    return summary, sources, row["quote_id"] or order.get("selectionId")


def search(desk, params):
    query = _normalize(string(params.get("q", [""])[0], 500))
    customer = params.get("customerId", [""])[0]
    name = customers.normalized(string(params.get("customerName", [""])[0], 500))
    offset = params.get("offset", ["0"])[0]
    need(offset.isdecimal() and len(offset) <= 9, "订单分页参数无效。")
    skip = int(offset)
    result = []
    for row, party in _order_rows(desk, uid(customer) if customer else ""):
        if name and customers.normalized(party["customer"]) != name:
            continue
        resolved = _resolve(desk, row, party, query)
        if not resolved:
            continue
        if skip:
            skip -= 1
            continue
        if len(result) == PAGE_SIZE:
            return dict(orders=result, hasMore=True)
        result.append(resolved[0])
    return dict(orders=result, hasMore=False)


def selected(desk, customer_id, request):
    """Re-read the original in the creation transaction. Never accept prices, configurations or file IDs."""
    need(isinstance(request, dict) and set(request) == {"orderId", "token", "lineKeys"},
         "请重新选择历史订单。")
    order_id = string(request["orderId"], 100)
    keys = request["lineKeys"]
    need(order_id and isinstance(keys, list) and 0 < len(keys) <= 1000
         and all(isinstance(key, str) for key in keys) and len(keys) == len(set(keys)), "请选择有效的订单产品。")
    source = next(_order_rows(desk, customer_id, order_id), None)
    need(source, "该订单已取消或没有报价权限，请重新选择。", 404)
    resolved = _resolve(desk, *source)
    need(resolved and resolved[0]["token"] == request["token"], UPDATED, 409)
    order, sources, quote_id = resolved
    ids = {key: str(uuid.uuid4()) for key in keys}
    rows = [line for line in order["lines"] if line["key"] in ids]
    need(len(rows) == len(keys), UPDATED, 409)
    for line in rows:
        src = sources[line["key"]]
        if src["fields"].get("accessorySource"):
            need(line.get("requiresKey") in ids, "独立附件需与对应柜体一起选择。", 409)
        yield dict(line=line, **src, quoteId=quote_id, key=ids[line["key"]],
                   cabinet=ids.get(line.get("requiresKey")))


def current_fields(db, company, source, file_ids):
    """Keep physical choices, resolve active catalogue IDs, and never copy commercial snapshots."""
    fields = dict(source)
    for key in ("salesAssembly", "materialBom", "reviewUnitPriceCents", "accessoryFacePrice",
                "salesPriceSnapshot", "temporaryPrices", "temporaryPriceHistory"):
        fields.pop(key, None)
    evidence = source.get("evidence", {})
    need(all(point.get("file") in file_ids for point in evidence.values()), "原图依据缺少对应文件，请核对订单。", 409)
    fields["evidence"] = {k: dict(p, file=file_ids[p["file"]]) for k, p in evidence.items()}
    if sheets := source.get("sheetStock"):
        current = {}
        for key, part in sheets.items():
            if part.get("id"):
                row = price_library.find(db, company, part["id"])
                part = dict(part, revision=row["revision"])
            current[key] = part
        fields["sheetStock"] = engineering_stock.requested(db, company, current)
    if (fields.get("model") in ("AE_SINGLE", "AE_DOUBLE") and not fields.get("mountMaterial")
            and not fields.get("cabinetMaterial")):
        # Before the distinct plate field, a confirmed sales line recorded the enclosure grade.
        grade = fields.get("material", "").upper()
        family = fields.get("sheetStock", {}).get("body", {}).get("category") or sales_mount.SALES_GRADES.get(grade)
        family = family or next((k for k, v in engineering_stock.CATEGORIES.items() if v == grade), None)
        if family:
            fields.update(cabinetMaterial=family, mountMaterial=sales_mount.DEFAULT_PLATE)
    groups = {kind: [] for kind in price_library.MODEL_KINDS}
    for picks in source.get("catalogParts", {}).values():
        for part in picks:
            row = price_library.find(db, company, part["id"])
            meta = json.loads(row["metadata"])
            need(row["kind"] in groups and part.get("code") == meta.get("code")
                 and part.get("version") == meta.get("version"),
                 f"「{part['name']}」型号已变更，请核对后再引用。", 409)
            groups[row["kind"]].append(dict(id=row["id"], revision=row["revision"], perUnit=part["perUnit"]))
    fields["catalogParts"] = groups
    return fields


def copy_drawings(db, qid, source, file_ids):
    for old, new in file_ids.items():
        where = (source["quoteId"], source["original"]["lineId"], old)
        row = db.execute("SELECT meta FROM files WHERE quote_id=? AND line_id=? AND id=?", where).fetchone()
        need(row, "历史订单原图缺失，请核对后再引用。", 409)
        original, saved = json.loads(row["meta"]), source["files"][old]
        need(not saved.get("sha256") or saved["sha256"] == original.get("sha256"), UPDATED, 409)
        meta = {k: original[k] for k in ("name", "size", "revisionLabel", "sha256", "importPath",
                                       "engineeringSupplement") if k in original}
        db.execute("""INSERT INTO files SELECT ?,?,?,?,content FROM files
                      WHERE quote_id=? AND line_id=? AND id=?""",
                   (new, qid, source["key"], encoded(dict(meta, id=new)), *where))
