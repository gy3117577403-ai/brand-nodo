"""Company unit prices for measured AE supplies. No model, sales SKU or new price table."""
import json
from decimal import Decimal
from datetime import datetime, timedelta, timezone

import ae_linkage
import mount_stud_rule
import price_library
import sales_supplies
from workspace_common import encoded, need


def definitions():
    for key, rule, unit in (
        ("foam", ae_linkage.PROFILE["foamRule"], "米"),
        ("stud", mount_stud_rule.standard(), "根"),
        ("earth", mount_stud_rule.earth_standard(), "根"),
    ):
        yield dict(key=key, name=rule["name"], specification=rule["code"], unit=unit,
                   measure="metre" if unit == "米" else "piece", code="")


def _resolve(db, company, spec, catalog):
    # Match by exactly the selectors used on an installation. Do not create
    # a shadow price if an existing purchasing record already owns this rate.
    found = sales_supplies._match(spec, catalog, rate_only=True)
    if len(found) > 1:
        return None, "匹配到多个单价，请先核对原物料"
    if found:
        item, = found
        if item["kind"] not in ("assemblyRate", "auxiliary") or item.get("unit") != spec["unit"]:
            return None, "原档案类型或单位不同，请先核对物料"
        if (item.get("effectiveFrom") or "") > datetime.now(timezone(timedelta(hours=8))).date().isoformat():
            return None, "已有未生效单价，请先核对原档案"
        return price_library.find(db, company, item["id"]), ""
    key = "ae-rate-" + spec["key"] + "-" + spec["specification"]
    if db.execute("SELECT 1 FROM price_catalog WHERE company=? AND id=?", (company, key)).fetchone():
        return None, "原档案已归档或规格变更，请先核对"
    meta = dict(name=spec["name"], specification=spec["specification"], unit=spec["unit"],
                measure=spec["measure"], category="装配辅材", selectable=False, code="", modelCode="",
                version=None, asset=None, mesh=False, thumbnail=False, effectiveFrom="")
    return dict(id=key, company=company, kind="assemblyRate", metadata=encoded(meta),
                price=None, basis="业务价", note="", revision=0), ""


def listing(db, company, *, catalog=None, details=False):
    if catalog is None:
        catalog = sales_supplies.current_catalog(db, company)
    rows = []
    for spec in definitions():
        row, issue = _resolve(db, company, spec, catalog)
        ready = bool(row and row["price"] and price_library.MONEY.fullmatch(str(row["price"]))
                     and Decimal(row["price"]) > 0 and row["basis"] in price_library.BASIS)
        view = dict(spec, issue=issue, ready=ready)
        if details and row:
            changes = db.execute(
                """SELECT revision,created,before_value,after_value FROM material_price_changes
                   WHERE company=? AND item=? ORDER BY revision DESC LIMIT 8""", (company, row["id"]))
            view.update(id=row["id"], revision=row["revision"], price=row["price"],
                        history=[dict(revision=r, date=date, before=json.loads(a).get("price"),
                                      after=json.loads(b).get("price")) for r, date, a, b in changes])
        rows.append(view)
    return rows


def save(db, company, data, actor):
    need(db.in_transaction, "请在调价事务中保存。")
    spec = next((s for s in definitions() if s["key"] == data.get("assemblyRate")), None)
    need(spec, "装配物料不存在。", 404)
    price = price_library.normalized_price(data.get("price"), False)
    current, issue = _resolve(db, company, spec, sales_supplies.current_catalog(db, company))
    need(current and current["id"] == data.get("id"), issue or "单价档案已变化，请重新打开。", 409)
    price_library.check_revision(current, data)
    if current["price"] == price and current["basis"] == "业务价":
        return dict(count=0, rows=listing(db, company, details=True))
    key = current["id"]
    if current["revision"] == 0 and current["kind"] == "assemblyRate":
        db.execute("""INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision)
                      VALUES(?,?,'assemblyRate',?,?,'业务价','',1)""",
                   (company, key, current["metadata"], price))
    else:
        updated = db.execute("""UPDATE price_catalog SET price=?,basis='业务价',revision=revision+1
                                WHERE company=? AND id=? AND archived=0 AND revision=?""",
                             (price, company, key, current["revision"]))
        need(updated.rowcount == 1, "单价已变化，请重新打开。", 409)
    price_library.price_changes.log(db, current, price_library.find(db, company, key), actor)
    return dict(count=1, rows=listing(db, company, details=True))
