"""Order fulfillment ledger. All mutations share order_work's transaction, nonce and version."""
from datetime import date
from decimal import Decimal
import re
import uuid

from quote_flow import required_text
from staff_access import Policy, Resource
import staff_business
from workspace_common import need, string

STEPS = ("下料", "折弯", "焊接", "装配")
ROLES = {"factory": "生产", "inspector": "质检", "dispatcher": "发货"}
EXCEPTIONS = ("拒收", "运输损坏", "数量差异")
SCALE = 1_000_000


def key(prefix):
    return prefix + "-" + uuid.uuid4().hex[:12].upper()


def day(value, label, latest=None):
    text = required_text(value, 10, label)
    try:
        valid = date.fromisoformat(text).isoformat() == text
    except ValueError:
        valid = False
    need(valid, label + "无效。")
    need(not latest or text <= latest, label + "不能晚于" + str(latest) + "。")
    return text


def plus(value, n):
    return date.fromordinal(min(date.max.toordinal(), date.fromisoformat(value).toordinal() + n)).isoformat()


def units(raw):
    text = string(raw, 16)
    need(re.fullmatch(r"[0-9]{1,9}(?:\.[0-9]{1,6})?", text), "数量最多保留六位小数。")
    return int(Decimal(text) * SCALE)


def quantity(value):
    return value / SCALE


def find(rows, ref, label="记录"):
    row = next((r for r in rows if r["id"] == ref), None)
    need(row, label + "不存在，请刷新核对。", 409)
    return row


def item_limits(c):
    result = []
    for line in c.lines:
        amount = Decimal(str(line.get("quantity") or 0)) * SCALE
        if line.get("quantity") is None or not line.get("unit") or amount != int(amount):
            return []
        result.append(int(amount))
    return result if any(result) else []


def totals(c):
    """Linear pass over plan lines, allocations and signed/returned quantities."""
    plans = c.data.get("plans", [])
    lines = [{"ordered": n, "planned": 0, "sent": 0, "accepted": 0} for n in item_limits(c)]
    allocations = {}
    for plan in plans:
        for index, n in plan["parts"].items():
            lines[int(index)]["planned"] += n
            allocations[plan["id"], index] = dict(planned=n, sent=0, accepted=0, pending=0)
    for slip in c.data.get("shipments", []):
        for index, n in slip["parts"].items():
            line, allocated = lines[int(index)], allocations[slip["plan"], index]
            net, accepted = n, 0
            for sign in slip.get("receipts", []):
                if sign["index"] != index:
                    continue
                if sign["kind"] == "签收":
                    accepted += sign["qty"]
                elif sign.get("resolved"):
                    net -= sign["qty"]
                else:
                    allocated["pending"] += sign["qty"]
            for target in (line, allocated):
                target["sent"] += net
                target["accepted"] += accepted
    return lines, allocations


def outstanding(slip, index):
    return slip["parts"].get(index, 0) - sum(
        r["qty"] for r in slip.get("receipts", []) if r["index"] == index)


def partial(c):
    return c.values.get("batchesAllowed") == "是"


def quantities(c, data, limits):
    result = {}
    for i, cap in enumerate(limits):
        raw = data.get(f"qty{i}")
        if raw in (None, ""):
            continue
        amount = units(raw)
        need(amount <= cap, f"第 {i+1} 项超过剩余可用数量。")
        if amount:
            result[str(i)] = amount
    need(result, "请至少填写一项有效数量。")
    if not partial(c):
        need(all(result.get(str(i), 0) == cap for i, cap in enumerate(limits)),
             "此单未允许分批，请填写全部剩余数量。")
    return result


def event(c, stage, title, note="", changes=None):
    c.event(title, note, changes=changes)
    c.data["events"][0]["stage"] = stage


def attachment(c, data, category):
    if not data.get("content"):
        return ""
    from order_work import upload
    return upload(c, {**data, "category": category})


def plan(c, data):
    w = c.data
    rows = w.setdefault("plans", [])
    ref = data.get("ref")
    old = find(rows, ref, "交付计划") if ref else None
    lines, allocations = totals(c)
    limits = [line["ordered"] - line["planned"] + (old["parts"].get(str(i), 0) if old else 0)
              for i, line in enumerate(lines)]
    parts = quantities(c, data, limits)
    new = dict(due=day(data.get("due"), "计划交期", c.values.get("due")),
               address=required_text(data.get("address"), 300, "收货地址"),
               contact=required_text(data.get("contact"), 150, "收货人及电话"),
               parts=parts, updated=c.now, by=c.actor.name)
    if old:
        reason = required_text(data.get("note"), 1500, "调整原因")
        for index in old["parts"]:
            sent = allocations[ref, index]["sent"]
            need(parts.get(index, 0) >= sent, "计划量不能小于已发货量。")
        need(not any(s["plan"] == ref and set(s["parts"]) - set(parts)
                     for s in w.get("shipments", [])), "已有发货履历的产品不能移出本批。")
        changes = [[label, old[k], new[k]] for k, label in (
            ("due", "计划交期"), ("contact", "收货人"), ("address", "收货地址")) if new[k] != old[k]]
        changes.extend([f"第 {i+1} 项", quantity(old["parts"].get(str(i), 0)), quantity(parts.get(str(i), 0))]
                       for i in range(len(lines)) if old["parts"].get(str(i)) != parts.get(str(i)))
        need(changes, "计划没有调整。")
        old.update(new)
        event(c, "交付", "调整交付计划 · " + ref, reason, changes)
    else:
        new["id"] = "PC-" + str(len(rows)+1).zfill(2)
        rows.append(new)
        event(c, "交付", "制定交付计划 · " + new["id"], new["due"] + " · " + new["address"])


def ship(c, data, today):
    w = c.data
    batch = find(w.get("plans", []), data.get("ref"), "交付批次")
    lines, allocations = totals(c)
    parts = quantities(c, data, [batch["parts"].get(str(i), 0) -
                         allocations.get((batch["id"], str(i)), {}).get("sent", 0) for i in range(len(lines))])
    slip = {k: string(data.get(k), 160) for k in ("carrier", "plate", "driver", "waybill")}
    need(slip["carrier"] or slip["plate"] or slip["waybill"], "请填写物流公司、车牌或运单号。")
    boxes = string(data.get("boxes"), 8)
    need(re.fullmatch("[1-9][0-9]{0,7}", boxes), "请填写有效的包装件数。")
    sent = day(data.get("sent"), "发货日期", today)
    need(sent >= c.data["production"]["qualifiedOn"], "发货日期不能早于质检通过日期。")
    target = day(data.get("expected"), "约定签收日期")
    need(target >= sent, "签收日期不能早于发货日期。")
    slip.update(id=key("FH"), plan=batch["id"], parts=parts, boxes=int(boxes), sent=sent,
                expected=target, address=batch["address"], contact=batch["contact"], by=c.actor.name,
                at=c.now, file=attachment(c, data, "交付资料"), receipts=[], note=string(data.get("note"), 1500))
    w.setdefault("shipments", []).append(slip)
    event(c, "交付", "登记发货 · " + slip["id"], batch["id"] + " · " + sent + " · " + slip["waybill"])


def receipt(c, data, today):
    slip = find(c.data.get("shipments", []), data.get("ref"), "发货单")
    index = string(data.get("line"), 8)
    kind = data.get("kind")
    need(kind in ("签收", *EXCEPTIONS), "请选择签收结果。")
    qty = units(data.get("qty"))
    need(qty > 0 and qty <= outstanding(slip, index), "数量不能超过该明细待签收量。")
    when = day(data.get("date"), "签收或异常日期", today)
    need(when >= slip["sent"], "签收日期不能早于发货日期。")
    note = string(data.get("note"), 1500)
    need(kind == "签收" or note, "请填写异常情况。")
    person = required_text(data.get("person"), 100, "签收人或反馈人")
    slip["receipts"].append(dict(id=key("QS"), index=index, kind=kind, qty=qty, date=when, note=note,
                                 person=person, by=c.actor.name, at=c.now, file=attachment(c, data, "交付资料")))
    event(c, "交付", kind + " · " + slip["id"],
          f"第 {int(index)+1} 项 · {quantity(qty):g}{c.lines[int(index)]['unit']} · {person} {note}")
    lines, _ = totals(c)
    if lines and all(line["accepted"] == line["ordered"] for line in lines):
        c.data["delivered"] = c.now
        event(c, "完成", "全部签收", "所有订货明细均已交付。")


def replace(c, data):
    row = find([r for s in c.data.get("shipments", []) for r in s["receipts"]], data.get("ref"), "异常记录")
    need(row["kind"] in EXCEPTIONS and not row.get("resolved"), "该异常已处理。", 409)
    note = required_text(data.get("note"), 1500, "核实结果及补发原因")
    row.update(resolved=c.now, decision=note, reviewer=c.actor.name)
    event(c, "交付", "核实异常并开放补发 · " + row["id"], note)

OPERATOR_RIGHTS = {"factory": ("生产管理", "生产"), "inspector": ("质量管理", "检验"),
                   "dispatcher": ("发货管理", "发货")}


def operator_grants(c):
    # Existing logins receive only their server-side per-order delegation. Never
    # infer a staff identity from an account's name, login, team or request body.
    actor = c.actor
    if (actor.role not in ("sales", "engineering", "admin") or actor.team != c.team
            or c.people.get(actor.id) != actor):
        return {}
    operators = c.data.get("operators", {})
    roles = {key: dict(active=True, scope="指定任务", rights={menu: [op]}, sensitive=[])
             for key, (menu, op) in OPERATOR_RIGHTS.items() if operators.get(key) == actor.id}
    policy = Policy(actor.id, c.company, "", actor.team, roles)
    record = Resource(c.owner, "", c.team, tuple(operators.values()), "", c.company)
    bound = getattr(c.db, "staff_policy", None)
    return {key: actor.id for key in roles if policy.grants(*OPERATOR_RIGHTS[key], record)
            and (not bound or bound.grants(*OPERATOR_RIGHTS[key],
                                           staff_business.order_resource(c, OPERATOR_RIGHTS[key][0])))}


def member(c):
    return bool(operator_grants(c))


def production(c, action, data, today):
    w, who = c.data, c.actor
    p = w.setdefault("production", {})
    if action == "delegate":
        roles = {role: required_text(data.get(role), 100, label + "经办人") for role, label in ROLES.items()}
        need(all(pid in c.people and c.people[pid].team == c.team and
                 c.people[pid].role in ("sales", "engineering", "admin") for pid in roles.values()),
             "请选择本组在岗人员。", 403)
        start, end = day(data.get("start"), "计划开始"), day(data.get("end"), "计划完成")
        need(start <= end, "计划完成不能早于开始。")
        changes = [[ROLES[k], c.name(w.get("operators", {}).get(k, "")), c.name(v)]
                   for k, v in roles.items() if w.get("operators", {}).get(k) != v]
        changes += [[label, p.get(k, ""), v] for k, v, label in (("start", start, "计划开始"), ("end", end, "计划完成"))
                    if p.get(k) != v]
        need(changes, "没有变更。")
        note = string(data.get("note"), 1500)
        need(not w.get("operators") or note, "请填写调整原因。")
        w["operators"] = roles
        p.update(start=start, end=end)
        p.setdefault("state", "waiting")
        p.setdefault("steps", [])
        event(c, "生产", "指派履约经办人", note, changes)
    elif action == "receiveProduction":
        p.update(state="working", started=c.now, receiver=who.name, stepStart=c.now)
        event(c, "生产", "接收生产任务", string(data.get("note"), 1500))
    elif action == "step":
        note = string(data.get("note"), 1500)
        need(p["end"] >= today or note, "请说明延期原因。")
        step = STEPS[len(p["steps"])]
        need(data.get("step") == step, "当前工序已变化，请刷新。", 409)
        p["steps"].append(dict(label=step, started=p["stepStart"], at=c.now, name=who.name, note=note))
        p["stepStart"] = c.now
        if len(p["steps"]) == len(STEPS):
            p.update(state="quality", finished=c.now)
        event(c, "生产", "完成" + step, note)
    else:
        note = required_text(data.get("note"), 1500, "检验结论")
        evidence = attachment(c, data, "交付资料")
        p.setdefault("inspections", []).append(dict(by=who.name, at=c.now, file=evidence,
                                                   note=note, result=data.get("result")))
        if data.get("result") == "通过":
            p.pop("reworkNote", None)
            p.update(state="qualified", qualifiedOn=today, qualified=c.now, inspector=who.name)
        else:
            need(data.get("result") == "退回返工" and data.get("step") in STEPS, "请选择返工工序。")
            pos = STEPS.index(data["step"])
            p.update(state="working", steps=p["steps"][:pos], stepStart=c.now)
            p.pop("finished", None)
            note = "从" + STEPS[pos] + "返工 · " + note
            p["reworkNote"] = note
        event(c, "质量", "检验" + data["result"], note)


def stage(c):
    w = c.data
    p = w.get("production", {})
    ops = w.get("operators", {})
    state = p.get("state")
    if w.get("delivered"):
        return "closed", "全部签收", ""
    if not state:
        return "technical", "技术处理完成", ""
    if state == "waiting":
        return "production", "待生产接收", ops["factory"]
    if state == "working":
        return "production", STEPS[len(p["steps"])] + "中", ops["factory"]
    if state == "quality":
        return "quality", "待质检", ops["inspector"]
    lines, allocations = totals(c)
    if any(x["pending"] for x in allocations.values()):
        return "delivery", "待核实交付异常", ""
    if not lines or not allocations:
        return "delivery", "待交付计划", c.assignee
    if any(x["sent"] < x["planned"] for x in allocations.values()):
        return "delivery", "待发货", ops["dispatcher"]
    if any(x["planned"] < x["ordered"] for x in lines):
        return "delivery", "待补交付计划", c.assignee
    return "delivery", "待签收", c.assignee


PRODUCTION = {"delegate", "receiveProduction", "step", "inspect"}
DELIVERY = {"plan", "ship", "receipt", "replace"}
COMMERCIAL = {"signContract", "installment", "payment", "invoice", "reverse", "complaint", "caseStep"}


def actions(c):
    w, who = c.data, c.actor.id
    result = []
    if not c.active:
        return result
    if c.editor and c.actor.role == "sales":
        result.extend(commercial_actions(c))
    if not c.local or w.get("delivered") or w.get("change") or w.get("externalChanges"):
        return result
    if c.phase in ("approved", "working", "done") and c.editor and c.actor.role == "sales" and item_limits(c):
        result.append("plan")
    if c.phase != "done":
        return result
    if c.actor.role == "sales" and c.permits("订单管理", "指派"):
        result.append("delegate")
    roles = operator_grants(c)
    state = w.get("production", {}).get("state")
    if roles.get("factory") == who and state in ("waiting", "working"):
        result.append("receiveProduction" if state == "waiting" else "step")
    if roles.get("inspector") == who and state == "quality":
        result.append("inspect")
    if state == "qualified":
        _, allocations = totals(c)
        if roles.get("dispatcher") == who and any(a["sent"] < a["planned"] for a in allocations.values()):
            result.append("ship")
        if c.reviewer and c.actor.role == "sales" and any(a["pending"] for a in allocations.values()):
            result.append("replace")
        if (c.actor.role == "sales" and c.permits("订单管理", "登记签收")
                and any(outstanding(s, i) for s in w.get("shipments", []) for i in s["parts"])):
            result.append("receipt")
    return result


def act(c, action, data):
    from order_work import today
    need(action in actions(c), "当前账号或履约进度不允许此操作，请刷新核对。", 403)
    if action in PRODUCTION:
        production(c, action, data, today())
    elif action == "plan":
        plan(c, data)
    elif action == "ship":
        ship(c, data, today())
    elif action == "receipt":
        receipt(c, data, today())
    elif action == "replace":
        replace(c, data)
    else:
        commercial(c, action, data, today())


def progress(c):
    w = c.data
    lines, allocation = totals(c)
    batches = []
    for plan_row in w.get("plans", []):
        parts = {index: allocation[plan_row["id"], index] for index in plan_row["parts"]}
        batches.append({**plan_row, "items": parts, "complete": all(x["accepted"] == x["planned"] for x in parts.values())})
    shipments = [{**s, "remaining": {i: outstanding(s, i) for i in s["parts"]}} for s in w.get("shipments", [])]
    filters = []
    delivery = dict(batches=batches, shipments=shipments, items=lines, scale=SCALE, filters=filters)
    if lines and (batches or c.phase in ("approved", "working", "done")):
        if len({line["unit"] for line in c.lines}) == 1:
            delivery.update(shipped=quantity(sum(x["sent"] for x in lines)),
                            received=quantity(sum(x["accepted"] for x in lines)))
        if w.get("delivered"):
            delivery["status"] = "已签收"
        elif w.get("production", {}).get("state") == "qualified":
            delivery["status"] = stage(c)[1]
        else:
            delivery["status"] = "已排交付计划" if batches else "待交付计划"
        if not w.get("delivered"):
            if any(x["planned"] < x["ordered"] for x in lines):
                filters.append("plan")
            if w.get("production", {}).get("state") == "qualified" and any(
                    a["sent"] < a["planned"] for a in allocation.values()):
                filters.append("ship")
            if shipments and (len(batches) > 1 or len(shipments) > 1 or
                              any(x["sent"] < x["ordered"] or x["accepted"] for x in lines)):
                filters.append("partial")
            if any(any(s["remaining"].values()) for s in shipments):
                filters.append("receipt")
            if any(a["pending"] for a in allocation.values()):
                filters.append("exception")
    if w.get("change"):
        filters.clear()
        delivery["status"] = "变更处理中"
    return delivery


def assigned(db, company, actor):
    """Operational projection only. Delegation never grants access to the source order or quote."""
    from order_work import Order, SOURCE, roster
    people = roster(db)
    results = []
    for row in db.execute(SOURCE + " AND g.team=? AND w.number IS NOT NULL", (company, actor.team)):
        c = Order(db, company, actor, row, people)
        grants = operator_grants(c)
        if not c.active or not grants or c.data.get("delivered"):
            continue
        w = c.data
        shipping = "dispatcher" in grants
        d = progress(c) if shipping else {}
        if shipping:
            d["shipments"] = [{k: s[k] for k in ("id", "parts", "plan", "sent", "expected", "carrier",
                               "plate", "driver", "waybill", "boxes", "address", "contact", "by", "note")
                               if not getattr(db, "staff_policy", None) or k not in ("contact", "address", "note")}
                              for s in d["shipments"]]
        p = w["production"]
        results.append(dict(id=c.id, name=c.values["name"], due=c.values.get("due"),
                       currentNode=stage(c)[1], delivery=d, batchesAllowed=c.values.get("batchesAllowed"),
                       customer=c.values["customer"] if shipping else "",
                       lines=[{k: line.get(k) for k in ("name", "specification", "unit", "quantity", "drawingVersion")}
                              for line in c.lines],
                       work=dict(actor=actor.id, version=c.version, production={k: p[k] for k in
                                 ("start", "end", "state", "steps", "started", "receiver", "stepStart", "finished",
                                  "qualifiedOn", "qualified", "inspector", "reworkNote") if k in p},
                                 roles=[label for k, label in ROLES.items() if k in grants],
                                 ops=[a for a in actions(c) if a in ("receiveProduction", "step", "inspect", "ship")])))
    return {"orders": results}


def amount_limit(c):
    amount = c.values.get("amount")
    return int(Decimal(str(amount)) * 100) if amount is not None else None


def cents(data):
    raw = string(data.get("money"), 18)
    need(re.fullmatch(r"[0-9]{1,14}(?:\.[0-9]{1,2})?", raw) and Decimal(raw) > 0,
         "请输入大于零的金额，最多两位小数。")
    return int(Decimal(raw) * 100)


def financial(c):
    limit = amount_limit(c)
    if limit is None or limit <= 0:
        return None
    w = c.data
    live = [x for x in w.get("entries", []) if not x.get("reversal")]
    payments = sorted((x for x in live if x["kind"] == "payment"), key=lambda x: x["date"])
    paid = sum(x["cents"] for x in payments)
    billed = sum(x["cents"] for x in live if x["kind"] == "invoice")
    periods = []
    consumed = 0
    for row in sorted(w.get("periods", []), key=lambda x: x["due"]):
        n = row["cents"]
        applied = min(max(paid-consumed, 0), n)
        consumed += n
        paid_on = ""
        if applied == n:
            balance = 0
            for entry in payments:
                balance += entry["cents"]
                if balance >= consumed:
                    paid_on = entry["date"]
                    break
        periods.append({**row, "status": "已回款" if applied == n else "部分回款" if applied else "未回款",
                        "amount": n/100, "received": applied/100, "paidOn": paid_on,
                        "ratio": f"{100*n/limit:.1f}%", "unpaid": n-applied})
    due = next((x["due"] for x in periods if x["unpaid"]), "")
    return dict(id=c.id, orderId=c.id, owner=c.owner, ownerName=c.name(c.owner),
                project=c.values["name"], customer=c.values["customer"], payments=periods,
                plannedAmount=limit/100, receivedAmount=paid/100, invoicedAmount=billed/100,
                available=limit-consumed, due=due, paid=paid, billed=billed, total=limit,
                invoiceStatus="已开票" if limit == billed else "部分开票" if billed else "待开票",
                paymentTerms=c.values.get("contract", {}).get("payment", ""))


def commercial_actions(c):
    result = ["complaint"]
    if any(x["status"] != "已关闭" for x in c.data.get("cases", [])):
        result.append("caseStep")
    if c.values.get("contractNumber") and not c.data.get("signature") and not c.values.get("contract", {}).get("signedOn"):
        if c.permits("合同管理", "确认签订"):
            result.append("signContract")
    f = financial(c)
    if f:
        if f["available"]:
            result.append("installment")
        if f["paid"] < f["total"] and c.permits("回款与开票", "登记回款"):
            result.append("payment")
        if f["billed"] < f["total"] and c.permits("回款与开票", "登记开票"):
            result.append("invoice")
        if c.permits("回款与开票", "冲正") and any(not r.get("reversal") for r in c.data.get("entries", [])):
            result.append("reverse")
    return result


def commercial(c, action, data, today):
    w = c.data
    note = string(data.get("note"), 1500)
    stamp = dict(at=c.now, by=c.actor.name, actor=c.actor.id, note=note)
    if action == "signContract":
        when = day(data.get("date"), "签订日期", today)
        need(note or data.get("content"), "请填写签订依据或上传合同。")
        w["signature"] = dict(**stamp, date=when, number=c.values["contractNumber"],
                              file=attachment(c, data, "客户资料"))
        event(c, "销售", "确认合同签订 · " + w["signature"]["number"], when + " " + note)
    elif action == "installment":
        value = cents(data)
        need(value <= financial(c)["available"], "各期计划合计不能超过订单金额。")
        label = required_text(data.get("title"), 80, "分期名称")
        due = day(data.get("due"), "应收日期")
        w.setdefault("periods", []).append(dict(id=key("YS"), name=label, due=due, cents=value, **stamp))
        event(c, "销售", "新增回款计划 · " + label, f"{due} · ¥{value/100:,.2f}")
    elif action in ("payment", "invoice"):
        value = cents(data)
        f = financial(c)
        need(value <= f["total"] - f["paid" if action == "payment" else "billed"], "登记金额超过本单剩余额度。")
        number = required_text(data.get("number"), 100, "凭证号")
        when = day(data.get("date"), "登记日期", today)
        entries = w.setdefault("entries", [])
        need(not any(r["number"].casefold() == number.casefold() and r["kind"] == action and not r.get("reversal")
                     for r in entries), "此凭证已在该订单登记。", 409)
        label = "回款" if action == "payment" else "开票"
        entries.append(dict(id=key("HK" if action == "payment" else "KP"), number=number,
                            **stamp, date=when, kind=action, cents=value, file=attachment(c, data, "客户资料")))
        event(c, "销售", "登记" + label + " · " + number, f"{when} · ¥{value/100:,.2f} {note}")
    elif action == "reverse":
        row = find(w["entries"], data.get("ref"), "原凭证")
        need(not row.get("reversal"), "此记录已冲正。", 409)
        need(note, "请填写冲正原因。")
        row["reversal"] = dict(id=key("CZ"), **stamp, date=today, cents=-row["cents"])
        event(c, "销售", ("冲正回款" if row["kind"] == "payment" else "冲正开票") + " · " + row["number"],
              f"-¥{row['cents']/100:,.2f} · " + note)
    elif action == "complaint":
        issue = required_text(data.get("title"), 180, "问题摘要")
        severity = data.get("severity")
        need(severity in ("高", "中", "低"), "请选择严重度。")
        need(note, "请说明客户反馈。")
        due = day(data.get("due"), "处理期限")
        need(due >= today, "新客诉的处理期限不能早于今天。")
        record = dict(id=key("KS"), orderId=c.id, issue=issue, description=note, severity=severity, due=due,
                      openedOn=today, customer=c.values["customer"], status="待受理", owner=c.actor.id,
                      ownerName=c.actor.name, file=attachment(c, data, "整改资料"), timeline=[])
        w.setdefault("cases", []).append(record)
        case_history(c, record, "登记客诉", note, today)
    else:
        record = find(w["cases"], data.get("ref"), "客诉")
        move = data.get("move")
        choices = {"待受理": {"受理": "处理中"}, "处理中": {"提交验证": "待验证"},
                   "待验证": {"退回处理": "处理中", "客户确认关闭": "已关闭"}}
        need(move in choices.get(record["status"], {}) if isinstance(move, str) else False, "请核对客诉处理状态。", 409)
        need(note, "请填写处理依据。")
        record.update(status=choices[record["status"]][move], owner=c.actor.id, ownerName=c.actor.name)
        case_history(c, record, move, note, today)


def case_history(c, record, label, note, today):
    record["timeline"].append(dict(label=label, date=today, owner=c.actor.name, actor=c.actor.id, done=True, note=note))
    event(c, "销售", label + " · " + record["id"], note)


def risks(c, d, f, today):
    result = []
    w = c.data
    def add(kind, area, ref, deadline, message, level="high", record=None):
        result.append(dict(kind=kind, area=area, ref=ref, due=deadline, text=message, level=level,
                           uid=kind + "." + (record or ref)))

    for task in w.get("tasks", []):
        if task["state"] != "done" and task["deadline"] < today:
            add("技术延期" if task["type"] == "handoff" else "整改延期", "execution", task["id"],
                task["deadline"], task["title"])
    p = w.get("production", {})
    if p and p["state"] in ("waiting", "working") and p["end"] < today:
        add("生产延期", "execution", "production", p["end"], stage(c)[1])
    if not w.get("delivered") and c.active:
        dates = [(b["id"], b["due"]) for b in d["batches"] if not b["complete"]]
        if c.values.get("due") and (not d["batches"] or any(i["planned"] < i["ordered"] for i in d["items"])):
            dates.append(("promise", c.values["due"]))
        for ref, due in dates:
            label = ref if ref != "promise" else "订单承诺交期"
            if due < today:
                add("交付逾期", "execution", ref, due, label)
            elif due <= plus(today, 3):
                add("交付临期", "execution", ref, due, label, "near")
    for s in d["shipments"]:
        if any(s["remaining"].values()) and s["expected"] < today:
            add("签收超期", "execution", s["id"], s["expected"], s["id"])
        for r in s["receipts"]:
            if r["kind"] != "签收" and not r.get("resolved"):
                add("交付异常", "execution", s["id"], r["date"], s["id"] + " · " + r["kind"], record=r["id"])
    if f:
        for row in f["payments"]:
            if row["unpaid"] and row["due"] < today:
                add("回款逾期", "finance", row["id"], row["due"], row["name"] + f" · ¥{row['unpaid']/100:,.2f}")
    for issue in w.get("cases", []):
        if issue["status"] != "已关闭" and (issue["due"] < today or issue["severity"] == "高"):
            add("客诉逾期" if issue["due"] < today else "高优先客诉", "updates", issue["id"], issue["due"], issue["issue"])
    return sorted(result, key=lambda r: (r["level"], r["due"]))


def describe(c, order, work):
    from order_work import today
    w = c.data
    d, f = progress(c), financial(c)
    work.update(ops=actions(c), risks=risks(c, d, f, today()), operators=w.get("operators", {}),
                roster=[{"id": p.id, "name": p.name} for p in c.people.values()
                        if c.reviewer and p.team == c.team and p.role in ("sales", "engineering", "admin")])
    work["operatorNames"] = {k: c.name(v) for k, v in work["operators"].items()}
    order["delivery"] = d
    if f:
        order["finance"] = {**order.get("finance", {}), **f}
    if not work.get("signature") and c.values.get("contract", {}).get("signedOn"):
        work["signature"] = dict(date=c.values["contract"]["signedOn"], by="来源合同", note="按已有签订日期显示。")
    if c.local and c.phase == "done" and w.get("production"):
        order["stage"], label, person = stage(c)
        if not w.get("change"):
            order.update(currentNode=label, currentOwner=person)
        if w.get("delivered"):
            work["actions"] = [a for a in work["actions"] if a in ("comment", "upload", "mark", "tasks", "issue",
                                                                   "supplement", "verify", "rework")]
    if not c.active or not c.editor:
        return
    updated = (w.get("events") or [{}])[0].get("at")
    for row in work["risks"]:
        if row["level"] == "high" and row["kind"] not in ("技术延期", "整改延期"):
            owner = c.actor.id if row["kind"] == "交付异常" and c.reviewer else c.assignee
            work["todos"].append(dict(key=row["area"]+"."+row["ref"], uid=row["uid"], at=updated,
                                 label=row["kind"], person=owner, personName=c.name(owner),
                                 note=row["text"], deadline=row["due"]))
    if c.phase == "done" and c.local and not w.get("delivered") and not w.get("change") and not w.get("externalChanges"):
        code, label, person = stage(c)
        if person == c.actor.id or not person and c.reviewer:
            target = "execution.promise" if code == "delivery" else "execution.production"
            if label == "待签收":
                target = "execution." + next((s["id"] for s in d["shipments"] if any(s["remaining"].values())), "promise")
            if label == "待核实交付异常":
                return  # The actionable risk above already links to the affected dispatch.
            work["todos"].append(dict(key=target, at=updated, label=label if w.get("operators") else "待指派生产与交付",
                                person=c.actor.id, personName=c.actor.name, note=order["name"],
                                deadline=w.get("production", {}).get("end") if code == "production" else c.values.get("due")))
