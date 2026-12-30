"""Price-workbench views over the same rates used by costing. No price copies in the pickers."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json

import material_directory as directory
import price_library as prices
import sales_coating
import selection_foundation as foundation
import series_catalog as series
import sheet_rates
from workspace_common import encoded, need, string

SCHEMA = """
CREATE TABLE IF NOT EXISTS foundation_events(
 id INTEGER PRIMARY KEY, company TEXT NOT NULL, owner TEXT NOT NULL, actor TEXT NOT NULL,
 created TEXT NOT NULL, kind TEXT NOT NULL, action TEXT NOT NULL, token TEXT NOT NULL,
 changes TEXT NOT NULL, reversed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS foundation_event_idx ON foundation_events(company,kind,id);
"""
ACTIONS = {"save": "保存档案", "enable": "启用", "disable": "停用", "delete": "删除",
           "price": "改价", "order": "调整顺序", "undo": "撤销"}
CONFLICT = "基础库或单价已变化，请刷新后重新核对。"


def _rates(db, company):
    rows = db.execute("SELECT * FROM price_catalog WHERE company=? AND kind IN ('sheet','coating') "
                      "AND archived=0 ORDER BY id", (company,)).fetchall()
    aliases = sheet_rates.equivalents(r for r in rows if r["kind"] == "sheet")
    excluded = {k for keys in aliases.values() for k in keys}
    index = {}
    for row in rows:
        if row["id"] in excluded:
            continue
        meta = prices.metadata_for(row)
        if row["kind"] == "sheet":
            key = ("material", foundation.canonical("material", meta.get("code") or meta["category"]))
        else:
            name = meta["specification"]
            key = (("color", name[len(prices.COLOR_PREFIX):]) if name.startswith(prices.COLOR_PREFIX)
                   else ("finish", foundation.canonical("finish", name)))
        index.setdefault(key, []).append(row)
    return index


def _token(db, company):
    def revisions(table, fields, extra=""):
        return [tuple(r) for r in db.execute(f"SELECT {fields} FROM {table} WHERE company=? {extra} ORDER BY 1,2",
                                              (company,))]
    return directory.digest([series._revision(series._entries(db, company)),
                             revisions("selection_foundation", "kind,code,revision"),
                             revisions("price_catalog", "id,revision,archived", "AND kind IN ('sheet','coating')")])


def _row(kind, item, index, sheets, rates):
    code = item["code"]
    target = item.get("rate") or code
    matches = index.get((kind, target), [])
    row = dict(item, amount="", basis="", note="", issue="", category="", density="", condition="",
               conflict=len(matches) > 1, shared=target != code)
    if kind == "finish" and code == "无":
        return dict(row, amount="0")
    if row["conflict"]:
        return dict(row, issue="价格冲突")
    if matches:
        current = matches[0]
        meta = prices.metadata_for(current)
        row.update(basis=current["basis"], note=current["note"], effective=meta.get("effectiveFrom") or "",
                   rateRevision=current["revision"], category=meta.get("category") or "",
                   density=str(meta.get("density") or ""), condition=meta.get("supplyCondition") or "")
    if kind == "material":
        grade = (meta.get("code") or "") if matches else ""
        row.update(grade=grade or code)
        rate, issue = sheet_rates.resolve(sheets, grade, category=sheet_rates.identity(meta)[0],
                                          condition=row["condition"]) if matches else (None, "")
    elif kind == "color" and not item.get("surcharge"):
        return row
    else:
        name = prices.COLOR_PREFIX + code if kind == "color" else target
        rate = rates.get(name)
    if rate and rate.get("unitPrice") is not None:
        row.update(amount=format(Decimal(str(rate["unitPrice"])), "f"))
    else:
        row["issue"] = "待补价" if not matches else "价格未生效"
    return row


def _catalog(db, company, owner, raw, editable, allowed):
    book = series.listing(db, company, owner, raw, editable)
    index = _rates(db, company)
    sheets, rates = sheet_rates.load(db, company), sales_coating._rates(db, company)
    groups = book.pop("foundations")
    for kind, key in index:
        if kind == "material" and key and not any(r["code"] == key for r in groups[kind]):
            mount = key in ("SGCC", "镀锌板")
            groups[kind].append(foundation._row(key, "镀锌板" if mount else key, gauges=[], mountOnly=mount,
                                                priceOnly=True))
    for kind, records in groups.items():
        groups[kind] = [_row(kind, row, index, sheets, rates) for row in records]
    return dict(groups=groups, families=book["rows"], revision=book["revision"], token=_token(db, company),
                canPrice=[kind for kind in ("sheet", "coating") if kind in allowed], editable=editable)


def _references(db, company, kind, code):
    """Only return whether documents exist. Never include quote/customer data."""
    if kind == "series":
        info = series.details(db, company, code)
        preset = series._entries(db, company)[code]["preset"]
        return dict(used=info["used"], links=(["系统预置"] if preset else []) +
                    ([f"{info['parts']} 项物料"] if info["parts"] else []),
                    children=len(series._models(series._entries(db, company), code)))
    groups = foundation.tables(db, company)
    links = []
    if kind == "material":
        links.extend(r["name"] for r in series._entries(db, company).values()
                     if r["kind"] == "family" and r["status"] != "deleted" and
                     code in r.get("selection", {}).get("materials", ()))
        if code in (*foundation.MATERIALS, "SGCC", "镀锌板"):
            links.append("板件配置")
    if kind == "finish" and code in ("无", *prices.COATING_FINISHES):
        links.append("喷涂计算")
    if kind in ("material", "finish"):
        target = "finish" if kind == "material" else "color"
        links.extend(v["label"] for v in groups[target].values() if code in v["allow"])
        if kind == "finish":
            links.extend(v["label"] for k, v in groups["finish"].items() if k != code and v["rate"] == code)
    sources = [("lines l JOIN quotes q ON l.quote_id=q.id", "q.company", "l.fields"),
               ("costing_receipts c JOIN quotes q ON c.quote_id=q.id", "q.company", "c.snapshot"),
               ("quote_versions", "company", "snapshot"), ("engineering_tasks", "company", "packet"),
               ("engineering_model_projects", "company", "initial"),
               ("engineering_model_projects", "company", "draft")]
    # Match a complete JSON value, not e.g. RAL70 inside RAL7035.
    needle = encoded(code).replace(" ", "")
    used = any(db.execute(f"SELECT 1 FROM {table} WHERE {tenant}=? AND "
                          f"instr(replace(upper({field}),' ',''),upper(?))>0 LIMIT 1",
                          (company, needle)).fetchone() for table, tenant, field in sources)
    return dict(used=used, links=links)


def _history(db, company, kind, code):
    rows = db.execute("""SELECT actor,created,action,c.value FROM foundation_events e,json_each(e.changes) c
                         WHERE company=? AND kind=? AND json_extract(c.value,'$.code')=?
                         ORDER BY e.id DESC LIMIT 40""", (company, kind, code))
    history = []
    for actor, stamp, action, raw in rows:
        change = json.loads(raw)
        history.append(dict(actor=actor, stamp=stamp, action=action, before=change.get("oldPrice"),
                            after=change.get("newPrice"), basis=change.get("basis")))
    return history


def _write_series(db, company, actor, stamp, entries, updated, items, title):
    changes = directory.difference(entries, updated, items, {})
    need(changes, "没有需要保存的更改。")
    batch = db.execute("INSERT INTO material_batches(company,actor,created,action,changes) VALUES(?,?,?,?,?)",
                       (company, actor, stamp, title, "[]")).lastrowid
    directory.write(db, company, batch, changes)
    return batch


def _series(db, company, actor, stamp, action, keys, data, raw):
    entries = series._entries(db, company)
    if action in ("save", "order"):
        form = data.get("form")
        need(isinstance(form, dict), "请填写系列档案。")
        last = db.execute("SELECT max(batch) FROM material_directory_log WHERE company=?", (company,)).fetchone()[0]
        key = series.maintain(db, company, dict(form, action=action), raw, actor, stamp)
        batch = db.execute("SELECT max(batch) FROM material_directory_log WHERE company=?", (company,)).fetchone()[0]
        need(last != batch, "没有需要保存的更改。")
        return [dict(code=key, batch=batch)]
    need(action in ("enable", "disable", "delete") and all(
        k in entries and entries[k]["kind"] == "family" and entries[k]["status"] != "deleted"
        and k not in series.LEGACY for k in keys), "请重新选择系列。")
    items = directory.read_items(db, company)
    updated = deepcopy(entries)
    if action == "delete":
        key = keys[0]
        need(not entries[key]["preset"] and key not in directory.referenced_cabinets(db, company, entries)
             and not directory.related(entries[key], items) and not series._models(entries, key),
             "该系列为系统预置或仍有引用，请改用停用。", 409)
        updated[key]["status"] = "deleted"
    else:
        for key in keys:
            row = updated[key]
            profile, _ = series._profile(row, series._products(raw, key), series._models(entries, key))
            need(action != "enable" or profile["doors"], "请先为系列设置可用门型。")
            if action == "enable":
                row["status"] = "active"
            row["selection"] = dict(row.get("selection", {}), enabled=action == "enable")
    batch = _write_series(db, company, actor, stamp, entries, updated, items, ACTIONS[action] + "产品系列")
    return [dict(code=k, batch=batch) for k in keys]


def _write_rate(db, company, kind, code, entry, op, old, event, allowed, actor):
    group = "sheet" if kind == "material" else "coating"
    need(group in allowed, "当前账号不能维护该单价。", 403)
    need(kind != "finish" or (code in prices.COATING_FINISHES and entry["rate"] == code),
         "请在对应的表面处理档案中改价。")
    need(kind != "color" or entry.get("surcharge"), "请先启用色号附加价。")
    terms = dict(kind=group, price=op.get("price"), basis=op.get("basis"), note=op.get("note"))
    if kind == "material" and "sheet" in op:
        spec = op["sheet"]
        need(isinstance(spec, dict), "请核对板料规格。")
        old_meta = prices.metadata_for(old) if old else {}
        category = spec.get("category")
        effective = string(spec.get("effectiveFrom"), 10)
        today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
        need(not effective or effective <= today, "单价立即生效，请勿使用未来日期。")
        grade = (old_meta.get("code") if old else "SECC" if code == "冷轧板" else code)
        need(category == (old_meta.get("category") if old else
                          "冷轧板" if code == "冷轧板" else "不锈钢板" if code in foundation.MATERIALS else category),
             "请保留原有材质类别。")
        terms["details"] = dict(category=category, code=grade, density=spec.get("density"),
                                supplyCondition=old_meta.get("supplyCondition", ""),
                                effectiveFrom=spec.get("effectiveFrom", ""))
    if old:
        event.update(oldPrice=old["price"], previousBasis=old["basis"], previousNote=old["note"])
        if "details" in terms:
            meta = prices.metadata_for(old)
            event["priorSheet"] = {k: meta.get(k) for k in ("density", "effectiveFrom")}
        row = prices.update_price(db, company, old["id"], dict(terms, revision=old["revision"]),
                                  allowed_kinds=allowed, actor=actor)
    else:
        if kind != "material":
            terms["details"] = dict(specification=code if kind == "finish" else prices.COLOR_PREFIX + code)
        need("details" in terms, "请先填写板材类别和密度。")
        row = prices.create_price(db, company, terms, allowed_kinds=allowed)
        event["createdRate"] = True
    event.update(rateId=row["id"], newPrice=row["price"], basis=row["basis"])


def _store(db, company, kind, code, record, actor, stamp):
    db.execute("""INSERT INTO selection_foundation VALUES(?,?,?,?,1,?,?)
                  ON CONFLICT(company,kind,code) DO UPDATE SET entry=excluded.entry,
                  revision=selection_foundation.revision+1,actor=excluded.actor,updated=excluded.updated""",
               (company, kind, code, encoded(record), actor, stamp))


def _change(db, company, actor, stamp, kind, code, action, op, groups, index, editable, allowed):
    entry = groups[kind].get(code)
    matches = index.get((kind, code), [])
    old = matches[0] if matches else None
    need(entry or (action == "save" and editable) or (kind == "material" and old and action == "price"),
         "档案不存在，请刷新。", 409)
    event = dict(code=code)
    before = entry
    if action == "price" and kind == "color" and not entry.get("surcharge"):
        need(editable and op.get("activate") is True and "price" in op,
             "首次启用附加价需要管理员确认。", 403)
        op = dict(op, entry=dict(entry, surcharge=True))
        action = "save"
    deleting = action == "delete"
    need(not ("price" in op and action not in ("save", "price")), "请单独提交改价。")
    if action in ("enable", "disable", "delete", "save"):
        need(editable, "仅管理员可维护选型档案。", 403)
        if deleting:
            refs = _references(db, company, kind, code)
            need(not refs["used"] and not refs["links"], "此档案已有引用，请保留记录并停用。", 409)
            entry = dict(entry, active=False, deleted=True)
            _store(db, company, kind, code, entry, actor, stamp)
        else:
            new = op.get("entry") if action == "save" else dict(entry, active=action == "enable")
            need(isinstance(new, dict) and foundation.canonical(kind, string(new.get("code"), 40)) == code,
                 "请核对档案编码。")
            if kind == "color" and new.get("surcharge") and not (before or {}).get("surcharge"):
                need(not old or "price" in op, "请核对原有附加价后再启用。", 409)
            foundation.maintain(db, company, dict(kind=kind, entry=new), actor, stamp)
            entry = foundation.tables(db, company)[kind][code]
        event["fields"] = {field: val for field, val in (before or {}).items()
                           if field != "revision" and entry.get(field) != val}
        if not before:
            event["createdEntry"] = True
        if deleting:
            event["fields"]["deleted"] = False
    else:
        need(action == "price" and "price" in op, "请填写新单价。")
    if deleting or (kind == "color" and before and before.get("surcharge") and not entry["surcharge"]):
        if old:
            need(len(matches) == 1, "存在多份价格，请先核对冲突。", 409)
            prices.archive_price(db, company, old["id"], dict(revision=old["revision"]), allowed_kinds=allowed)
            event.update(retiredRate=old["id"], oldPrice=old["price"])
    elif "price" in op:
        need(len(matches) <= 1, "存在多份价格，请先核对冲突。", 409)
        _write_rate(db, company, kind, code, entry, op, old, event, allowed, actor)
    return event


def _undo(db, company, owner, actor, stamp, token, data, editable, allowed):
    batch = data.get("batch")
    need(type(batch) is int, "请选择本次操作。")
    row = db.execute("SELECT * FROM foundation_events WHERE company=? AND owner=? AND id=?",
                     (company, owner, batch)).fetchone()
    need(row and row["token"] == token and not row["reversed"] and row["action"] != ACTIONS["undo"],
         "档案已变化，不能撤销覆盖后续操作。", 409)
    kind = row["kind"]
    changes = json.loads(row["changes"])
    if kind == "series":
        need(editable, "仅管理员可撤销系列操作。", 403)
        entries, items = series._entries(db, company), directory.read_items(db, company)
        log = directory.load_log(db, company, changes[0]["batch"])
        updated = directory.reverse(db, company, entries, items, log)
        _write_series(db, company, actor, stamp, entries, updated, items, "撤销系列维护")
    else:
        groups = foundation.tables(db, company, retired=True)
        for event in changes:
            code = event["code"]
            if "fields" in event:
                need(editable, "仅管理员可撤销档案操作。", 403)
                target = dict(groups[kind][code], **event["fields"])
                if event.get("createdEntry"):
                    refs = _references(db, company, kind, code)
                    need(not refs["used"] and not refs["links"], "新增档案已被使用，无法直接撤销。", 409)
                    target.update(deleted=True, active=False)
                _store(db, company, kind, code, target, actor, stamp)
            if "retiredRate" in event:
                need(("sheet" if kind == "material" else "coating") in allowed, "无权撤销该改价。", 403)
                db.execute("UPDATE price_catalog SET archived=0,revision=revision+1 WHERE company=? AND id=?",
                           (company, event["retiredRate"]))
            if "rateId" in event:
                current = prices.find(db, company, event["rateId"])
                if event.get("createdRate"):
                    prices.archive_price(db, company, current["id"], dict(revision=current["revision"]),
                                         allowed_kinds=allowed)
                else:
                    prior = dict(revision=current["revision"], price=event["oldPrice"],
                                 basis=event["previousBasis"], note=event["previousNote"])
                    if "priorSheet" in event:
                        prior["details"] = {**prices.metadata_for(current), **event["priorSheet"]}
                    prices.update_price(db, company, current["id"], prior, allowed_kinds=allowed, actor=actor)
    db.execute("UPDATE foundation_events SET reversed=1 WHERE company=? AND id=?", (company, batch))
    return kind, [dict(code=c["code"], oldPrice=c.get("newPrice"), newPrice=c.get("oldPrice"),
                       basis=c.get("previousBasis")) for c in changes]


def handle(db, company, owner, actor, stamp, raw, data, editable, allowed):
    task = data.get("task")
    need(isinstance(task, str) and task in ("read", "details", *ACTIONS), "基础库操作无效。")
    db.execute("BEGIN" if task in ("read", "details") else "BEGIN IMMEDIATE")
    if task == "read":
        return _catalog(db, company, owner, raw, editable, allowed)
    kind = data.get("kind")
    need(kind in ("series", *foundation.KINDS), "请选择基础库。")
    if task == "details":
        need(editable or ("sheet" if kind == "material" else "coating") in allowed and kind != "series",
             "无权查看此记录。", 403)
        code = string(data.get("code"), 64)
        return dict(**_references(db, company, kind, code), history=_history(db, company, kind, code))
    token = _token(db, company)
    need(data.get("token") == token, CONFLICT, 409)
    if task == "undo":
        kind, changes = _undo(db, company, owner, actor, stamp, token, data, editable, allowed)
    else:
        ops = data.get("ops")
        need(isinstance(ops, list) and 0 < len(ops) <= 200 and all(isinstance(op, dict) for op in ops),
             "每次请选择 1 至 200 项。")
        need(len(ops) == 1 or task in ("enable", "disable", "price"), "请逐项操作。")
        keys = [string(op.get("code"), 64) for op in ops]
        need(len(set(keys)) == len(keys), "同一档案不能重复提交。")
        if kind == "series":
            need(editable, "仅管理员可维护产品系列。", 403)
            changes = _series(db, company, actor, stamp, task, keys, data, raw)
        else:
            groups = foundation.tables(db, company)
            index = _rates(db, company)
            need(all(k and k == foundation.canonical(kind, k) for k in keys), "请核对档案编码。")
            changes = [_change(db, company, actor, stamp, kind, k, task, op, groups, index, editable, allowed)
                       for k, op in zip(keys, ops)]
    batch = db.execute("""INSERT INTO foundation_events(company,owner,actor,created,kind,action,token,changes)
                          VALUES(?,?,?,?,?,?,?,?)""", (company, owner, actor, stamp, kind, ACTIONS[task],
                                                      _token(db, company), encoded(changes))).lastrowid
    return dict(batch=batch, codes=[c["code"] for c in changes], title=ACTIONS[task])
