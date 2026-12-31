"""Versioned part prices. A restore is a new revision, never a rewrite of an old quote."""
import json
from datetime import datetime, timezone

from workspace_common import encoded, need, string

SCHEMA = """
CREATE TABLE IF NOT EXISTS material_price_changes(
 company TEXT NOT NULL, item TEXT NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL,
 created TEXT NOT NULL, before_value TEXT NOT NULL, after_value TEXT NOT NULL,
 PRIMARY KEY(company,item,revision),
 FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
);
"""


def unit_basis(kind, price, basis):
    """Resolve current material rates without rewriting frozen quotes or CAD revision links."""
    if kind in ("accessory", "auxiliary") and price and basis in ("业务价", "参考价"):
        return "业务价"
    return basis


def method(meta):
    return "metre" if meta.get("measure") == "metre" else meta.get("pricing", "fixed")


def set_method(meta, details):
    mode = details.get("pricing", method(meta))
    need(mode in ("fixed", "metre", "spec"), "请选择计价方式。")
    need(mode != "spec" or meta["specification"], "按规格计价需要填写档案规格。")
    if (mode == "metre") != (meta.get("measure") == "metre"):
        need(details.get("confirmUnit") is True, "计量单位发生变化，请重新确认单价。")
        if mode == "metre":
            meta.update(pieceUnit=meta["unit"], unit="米", measure="metre")
        else:
            meta.update(unit=meta.pop("pieceUnit", "件"), measure="piece")
    if "pricing" in details:
        meta["pricing"] = mode


def snapshot(row):
    meta = json.loads(row["metadata"])
    return dict(salesPrice=meta.get("salesPrice"), price=row["price"], basis=row["basis"], note=row["note"], unit=meta["unit"],
                pricing=method(meta), specification=meta.get("specification", ""))


def log(db, old, new, actor):
    db.execute("INSERT INTO material_price_changes VALUES (?,?,?,?,?,?,?)",
               (old["company"], old["id"], new["revision"], actor,
                datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
                encoded(snapshot(old)), encoded(snapshot(new))))


def history(db, company, key, allowed):
    import price_library as prices
    row = prices.find(db, company, key)
    need(row["kind"] in prices.MODEL_KINDS and row["kind"] in allowed, "当前岗位无权查看调价记录。", 403)
    return [dict(revision=r["revision"], actor=r["actor"], created=r["created"],
                 before=json.loads(r["before_value"]), after=json.loads(r["after_value"]))
            for r in db.execute("SELECT * FROM material_price_changes WHERE company=? AND item=? "
                                "ORDER BY revision DESC", (company, key))]


def apply(db, company, data, actor, allowed):
    import price_library as prices
    if "kit" in data:
        return prices.ae_kits.update(db, company, data, actor, allowed)
    rows = data.get("rows")
    need(db.in_transaction and isinstance(rows, list) and 1 <= len(rows) <= 500, "每批可录入 1–500 个价格。")
    seen = set()
    for entry in rows:
        need(isinstance(entry, dict), "单价格式无效。")
        key = string(entry.get("id"), 120)
        need(key and key not in seen, "存在重复的物料。")
        seen.add(key)
        row = prices.find(db, company, key)
        need(row["kind"] in prices.MODEL_KINDS and row["kind"] in allowed, "当前岗位无权维护该价格。", 403)
        prices.check_revision(row, entry)
        meta = json.loads(row["metadata"])
        if "undo" in entry:
            # Undo only this actor's latest write, and never roll back a concurrent edit.
            need(type(entry["undo"]) is int and entry["undo"] == row["revision"], "价格已变化。", 409)
            event = db.execute("SELECT before_value,after_value FROM material_price_changes "
                               "WHERE company=? AND item=? AND revision=? AND actor=?",
                               (company, key, row["revision"], actor)).fetchone()
            need(event, "没有可撤销的本次录价。", 409)
            old, new = (json.loads(value) for value in event)
            need(all(old.get(k) == new.get(k) for k in ("unit", "pricing", "specification")),
                 "规格已变更，请从档案记录处理。", 409)
            change = dict(old, revision=row["revision"], details={"salesPrice": old.get("salesPrice")})
        elif "restore" in entry:
            revision = entry["restore"]
            need(type(revision) is int, "请选择要恢复的调价记录。")
            source = db.execute("SELECT before_value FROM material_price_changes WHERE company=? AND item=? "
                                "AND revision=?", (company, key, revision)).fetchone()
            need(source, "调价记录不存在。", 404)
            old = json.loads(source[0])
            if old["price"] and not old["note"]:
                old["note"] = f"恢复至版本 V{revision} 变更前的档案"
            change = dict(old, revision=row["revision"], details=dict(
                specification=old["specification"], pricing=old["pricing"], confirmUnit=True, **({"salesPrice": old["salesPrice"]} if "salesPrice" in old else {})))
        elif "salesPrice" in entry:
            need("price" not in entry and isinstance(entry["salesPrice"], str) and entry["salesPrice"].strip(),
                 "请单独录入有效面价。")
            change = dict(revision=row["revision"], details={"salesPrice": entry["salesPrice"]})
        else:
            need(isinstance(entry.get("price"), str) and entry["price"].strip(), "批量录价不能清空原价。")
            change = dict(revision=row["revision"], price=entry["price"], basis="业务价",
                          note=entry.get("note"), details=dict(specification=meta.get("specification", ""),
                          pricing=entry.get("pricing", method(meta)), confirmUnit=entry.get("confirmUnit")))
        prices.update_price(db, company, key, change, allowed_kinds=allowed, actor=actor, restoring="restore" in entry or "undo" in entry)
    return dict(count=len(seen))
