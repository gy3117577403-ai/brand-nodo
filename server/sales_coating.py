"""AE cabinet coating. Only engineering sheet developments enter this ledger."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import json

import price_library


MOUNT_CHOICES = {"off": "不喷塑", "follow": "随柜体", **{k: k for k in price_library.COATING_FINISHES}}
CENT = Decimal("0.01")


def _rates(db, company):
    """Do not cache mutable prices with the CAD geometry."""
    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    choices = {}
    for raw, price, basis, revision in db.execute(
        "SELECT metadata,price,basis,revision FROM price_catalog WHERE company=? AND kind='coating' AND archived=0",
        (company,)
    ):
        meta = json.loads(raw)
        finish = meta.get("specification")
        effective = meta.get("effectiveFrom") or ""
        if (not finish or meta.get("unit") != "㎡" or effective > today or basis not in price_library.BASIS
                or not price_library.MONEY.fullmatch(str(price)) or Decimal(price) <= 0):
            continue
        choices.setdefault(finish, []).append((basis == "业务价", effective, revision, Decimal(price), basis))
    rates = {}
    for finish, entries in choices.items():
        official, date, revision, price, basis = max(entries)
        if any(row[:2] == (official, date) and row[3] != price for row in entries):
            rates[finish] = dict(issue="同一纹理的喷涂单价不一致，请核对价格库")
            continue
        source = " · ".join(filter(None, ("喷涂价格库", finish, basis, date, f"V{revision}")))
        rates[finish] = dict(unitPrice=price, basis=basis, source=source)
    return rates


def calculate(db, company, cuts, finish, setting, quantity, source, links=None):
    # Reuse the same revision and blank dimensions as material cost, never its
    # density, stock allowance or accessory rows (their coating stays in supplies).
    mode = setting.get("mode", "off")
    finish = (finish or "").strip()
    if finish in ("不喷塑", "不喷涂"):
        finish = "无"
    if finish == "桔纹":
        finish = "橘纹"
    mount = {"off": "无", "follow": finish}.get(mode, mode)
    links = links or {}
    extra_area = Decimal(0)
    extra_incomplete = False
    rates = _rates(db, company)
    rows = []
    area = subtotal = Decimal(0)
    priced = 0
    for cut in cuts:
        texture = mount if cut["key"] == "mount" else finish
        follows = (cut["key"] != "mount" or mode == "follow") and texture not in ("无", "")
        row = {key: cut[key] for key in ("key", "name", "length", "width", "quantity")}
        row.update(finish=texture, active=texture != "无", area=None, unitPrice=None, amount=None, basis="")
        rows.append(row)
        if cut.get("review") or not cut["length"] or not cut["width"]:
            if follows:
                extra_incomplete = True
            if row["active"]:
                row["issue"] = cut.get("review") or "板件展开待确认"
            else:
                row["amount"] = 0
            continue
        # One developed side, in square metres per cabinet. Keep full precision
        # until rounding the line amount, including the actual number of rails.
        size = Decimal(str(cut["length"])) * Decimal(str(cut["width"])) * cut["quantity"] / 1_000_000
        row["area"] = float(size)
        if not row["active"]:
            row["amount"] = 0
            continue
        area += size
        if follows:
            extra_area += size
        target = links.get("texture", texture) if follows else texture
        rate = None if target.startswith(price_library.COLOR_PREFIX) else rates.get(target)
        if not rate:
            row["issue"] = "缺少匹配的喷涂单价" if texture else "请选择表面处理"
            continue
        if "issue" in rate:
            row.update(rate)
            continue
        amount = (size * rate["unitPrice"]).quantize(CENT, rounding=ROUND_HALF_UP)
        row.update(unitPrice=float(rate["unitPrice"]), amount=float(amount), basis=rate["basis"], source=rate["source"])
        subtotal += amount
        priced += 1
    # A designated special colour is charged once per cabinet, without counting its area twice.
    if links.get("extra") and (extra_area or extra_incomplete):
        code = links["extra"]
        rate = rates.get(code)
        row = dict(key="color_extra", name="色号附加费", finish=code[len(price_library.COLOR_PREFIX):],
                   active=True, quantity=1, length=None, width=None, area=float(extra_area),
                   unitPrice=None, amount=None, basis="")
        if extra_incomplete:
            row.update(area=None, issue="喷涂面积待确认")
        elif not rate or "issue" in rate:
            row["issue"] = (rate or {}).get("issue", "色号附加费待补价")
        else:
            amount = (extra_area * rate["unitPrice"]).quantize(CENT, rounding=ROUND_HALF_UP)
            row.update(unitPrice=float(rate["unitPrice"]), amount=float(amount), basis=rate["basis"], source=rate["source"])
            subtotal += amount
            priced += 1
        rows.append(row)
    complete = bool(rows) and all(row["amount"] is not None for row in rows)
    trial = any(row["unitPrice"] is not None and row["basis"] != "业务价" for row in rows)
    return dict(mode=mode, version=setting.get("version", 0), finish=finish, area=float(area), rows=rows,
                subtotal=float(subtotal) if complete or priced else None, complete=complete, trial=trial,
                quantity=quantity, total=float(subtotal * quantity) if complete else None, source=source)
