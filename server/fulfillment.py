"""Order fulfillment ledger. All mutations share order_work's transaction, nonce and version."""
from datetime import date, datetime
from decimal import Decimal
import json
import re
import uuid

from quote_flow import required_text
from contracts import review_allows_signing, review_document
from staff_access import Policy, Resource
import staff_business
from workspace_common import need, string

STEPS = ("下料折弯", "焊接", "喷涂", "装配")
LEGACY_STEPS = ("下料", "折弯", "焊接", "装配")
ARRIVAL_STATES = ("未到货", "已到货", "到货异常")


def process_steps(production):
    if production.get("processVersion") == 2 or production.get("state") in (None, "planning", "waiting"):
        return STEPS
    return LEGACY_STEPS


def stock_ready(c):
    production = c.data.get("production", {})
    return production.get("state") == "qualified" and (
        production.get("processVersion") != 2 or bool(production.get("stockedOn")))
ROLES = {"factory": "生产", "inspector": "质检", "dispatcher": "发货"}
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


def commitment_limits(c):
    limits = item_limits(c)
    for batch in c.data.get("commitments", {}).get("confirmed", []):
        for index, amount in batch["parts"].items():
            limits[int(index)] -= amount
    return limits


def can_confirm_delivery(c):
    commitments = c.data.get("commitments")
    return bool(c.local and c.editor and c.permits("订单管理", "编辑") and
                not c.data.get("change") and not c.data.get("externalChanges") and c.phase != "review" and
                (commitments or (c.phase in ("draft", "returned", "approved") and not c.data.get("tasks")
                                 and not c.data.get("plans") and not c.data.get("production"))) and
                any(commitment_limits(c)))


def confirm_delivery(c, data):
    old = c.data.get("commitments")
    limits = commitment_limits(c)
    due = data.get("due")
    parts = quantities(c, data, limits, confirmation=True)
    need(bool(due) == bool(parts), "请同时填写承诺交期和本批确认数量。")
    need(parts or not old, "请填写本批确认数量。")
    remaining = any(n > parts.get(str(i), 0) for i, n in enumerate(limits))
    book = old or {"confirmed": [], "nextNumber": 1}

    def issue_number():
        number = f"{c.id}-{book['nextNumber']:02d}"
        book["nextNumber"] += 1
        return number

    if parts:
        due = day(due, "承诺交期")
        number = (book.get("pending") if not remaining else None) or issue_number()
        book["confirmed"].append({"id": number, "due": due, "parts": parts, "at": c.now, "by": c.actor.name})
        changes = [[c.lines[int(i)]["name"], quantity(limits[int(i)]), quantity(limits[int(i)] - n)]
                   for i, n in parts.items()]
        c.event("确认子订单交期 · " + number, due, changes=changes)
    if remaining:
        if not book.get("pending"):
            book["pending"] = issue_number()
    else:
        book.pop("pending", None)
    if not parts:
        c.event("登记交期待定 · " + book["pending"])
    c.data["commitments"] = book
    c.data.setdefault("fields", {})["batchesAllowed"] = "是"


def commitment_dates(c):
    dates = {}
    for batch in c.data.get("commitments", {}).get("confirmed", []):
        for index in batch["parts"]:
            i = int(index)
            dates[i] = min(batch["due"], dates.get(i, batch["due"]))
    return dates


def production_capacity(c):
    if book := c.data.get("commitments"):
        return {batch["id"]: batch["parts"] for batch in book["confirmed"]}
    parts = {str(i): count for i, count in enumerate(item_limits(c)) if count}
    return {c.id: parts} if parts else {}


def scheduled_quantities(c):
    production = c.data.get("production", {})
    if "plannedQuantities" in production:
        return production["plannedQuantities"]
    if not c.data.get("commitments") and (production.get("start") or production.get("end")):
        # A saved legacy plan covered every line of an undivided order.
        return production_capacity(c)
    return {}


def scheduled_products(c):
    totals = [0] * len(c.lines)
    for parts in scheduled_quantities(c).values():
        for index, count in parts.items():
            totals[int(index)] += count
    return [quantity(count) for count in totals]


def planning_batches(c):
    saved = scheduled_quantities(c)
    dates = {batch["id"]: batch["due"] for batch in c.data.get("commitments", {}).get("confirmed", [])}
    planned = bool(saved or c.data.get("production", {}).get("start"))
    return [{"id": key, "due": dates.get(key, ""), "parts": parts, "planned": saved.get(key, {}), "saved": planned}
            for key, parts in production_capacity(c).items()]


def save_production_quantities(c, p, data):
    before = scheduled_quantities(c)
    capacity = production_capacity(c)
    if not capacity:
        return []
    keys = {f"productionQty{index}_{line}": (batch, line, maximum)
            for index, (batch, parts) in enumerate(capacity.items()) for line, maximum in parts.items()}
    submitted = {key: value for key, value in data.items() if key.startswith("productionQty")}
    if submitted:
        need(submitted.keys() <= keys.keys(), "排产产品已变化，请刷新核对。", 409)
        planned = {}
        for key, raw in submitted.items():
            batch, line, maximum = keys[key]
            count = units(raw) if raw not in (None, "") else 0
            need(count <= maximum, "排产数量不能超过该批次的订单数量。")
            if count:
                planned.setdefault(batch, {})[line] = count
        need(planned, "请填写至少一项排产数量。")
    else:
        planned = before or capacity
    p["plannedQuantities"] = planned

    changes = []
    for batch, parts in capacity.items():
        previous = before.get(batch, {})
        current = planned.get(batch, {})
        for index in parts:
            old, new = previous.get(index, 0), current.get(index, 0)
            if old != new:
                changes.append([f"{batch} · {c.lines[int(index)]['name']} 排产数量", quantity(old), quantity(new)])
    return changes


def commitment_view(c):
    book = c.data.get("commitments")
    if not book:
        return None
    plans = c.data.get("plans", [])
    shipments = c.data.get("shipments", [])
    _, allocations = totals(c)
    planned = scheduled_quantities(c)
    rows = []
    for batch in book["confirmed"]:
        linked = [plan for plan in plans if plan.get("commitment") == batch["id"]]
        ids = {plan["id"] for plan in linked}
        counts = {}
        for index, ordered in batch["parts"].items():
            parts = [allocations[plan["id"], index] for plan in linked if index in plan["parts"]]
            counts[index] = {"ordered": ordered,
                             **{field: sum(part[field] for part in parts) for field in ("planned", "sent", "accepted")}}
        rows.append({**batch, "items": counts, "productionParts": planned.get(batch["id"], {}),
                     "shipmentDates": [slip["sent"] for slip in shipments if slip["plan"] in ids]})
    limits = commitment_limits(c)
    if book.get("pending") and any(limits):
        rows.append({"id": book["pending"], "due": "", "parts": {str(i): n for i, n in enumerate(limits) if n}})
    return {"rows": rows, "remaining": [quantity(n) for n in limits]}


def totals(c):
    """Linear pass over plan lines, allocations and signed/returned quantities."""
    plans = c.data.get("plans", [])
    lines = [{"ordered": n, "planned": 0, "sent": 0, "accepted": 0} for n in item_limits(c)]
    allocations = {}
    for plan in plans:
        for index, n in plan["parts"].items():
            lines[int(index)]["planned"] += n
            allocations[plan["id"], index] = dict(planned=n, sent=0, accepted=0)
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
            for target in (line, allocated):
                target["sent"] += net
                target["accepted"] += accepted
    return lines, allocations


def has_shipped(c):
    return bool(c.data.get("shipments") or c.data.get("delivered"))


def shipping_complete(c, lines=None):
    if c.data.get("delivered"):
        return True
    if not c.data.get("shipments"):
        return False
    if lines is None:
        lines, _ = totals(c)
    return bool(lines) and all(line["sent"] >= line["ordered"] for line in lines)


def partial(c):
    return c.values.get("batchesAllowed") == "是"


def quantities(c, data, limits, *, confirmation=False):
    result = {}
    for i, cap in enumerate(limits):
        raw = data.get(f"qty{i}")
        if raw in (None, ""):
            continue
        amount = units(raw)
        need(amount <= cap, f"第 {i+1} 项超过剩余可用数量。")
        if amount:
            result[str(i)] = amount
    need(result or confirmation, "请至少填写一项有效数量。")
    if not confirmation and not partial(c):
        need(all(result.get(str(i), 0) == cap for i, cap in enumerate(limits)),
             "此单未允许分批，请填写全部剩余数量。")
    return result


def event(c, stage, title, note="", changes=None, *, system=False):
    c.event(title, note, changes=changes, system=system)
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
    commitment = None
    if c.data.get("commitments"):
        commitment = find(c.data["commitments"]["confirmed"], old.get("commitment") if old else data.get("commitment"),
                          "已确认交期的子订单")
        left = commitment["parts"].copy()
        for current in rows:
            if current is not old and current.get("commitment") == commitment["id"]:
                for index, amount in current["parts"].items():
                    left[index] -= amount
        limits = [min(cap, left.get(str(i), 0)) for i, cap in enumerate(limits)]
    parts = quantities(c, data, limits)
    new = dict(due=day(data.get("due"), "计划发货日期", commitment["due"] if commitment else c.values.get("due")),
               address=required_text(data.get("address"), 300, "收货地址"),
               contact=required_text(data.get("contact"), 150, "收货人及联系方式"),
               parts=parts, updated=c.now, by=c.actor.name)
    if commitment:
        new["commitment"] = commitment["id"]
    if old:
        reason = required_text(data.get("note"), 1500, "调整原因")
        for index in old["parts"]:
            sent = allocations[ref, index]["sent"]
            need(parts.get(index, 0) >= sent, "计划量不能小于已发货量。")
        need(not any(s["plan"] == ref and set(s["parts"]) - set(parts)
                     for s in w.get("shipments", [])), "已有发货履历的产品不能移出本批。")
        changes = [[label, old[k], new[k]] for k, label in (
            ("due", "计划发货日期"), ("contact", "收货人及联系方式"), ("address", "收货地址")) if new[k] != old[k]]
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
    loading_at = string(data.get("loadingAt"), 16)
    if loading_at:
        try:
            valid_time = datetime.fromisoformat(loading_at).isoformat(timespec="minutes") == loading_at
        except ValueError:
            valid_time = False
        need(valid_time, "请填写有效的装车日期和时间。")
    slip.update(supplier=string(data.get("supplier"), 160), shippingContent=string(data.get("shippingContent"), 200),
                dispatchAddress=string(data.get("dispatchAddress"), 240), dispatchContact=string(data.get("dispatchContact"), 160),
                shippingRequirements=string(data.get("shippingRequirements"), 1500), loadingAt=loading_at)
    production = c.data["production"]
    need(stock_ready(c), "请先登记成品实际入库。")
    need(sent >= (production.get("stockedOn") or production["qualifiedOn"]), "发货日期不能早于入库日期。")
    if production.get("processVersion") == 2:
        need(slip["waybill"], "请填写物流单号。")
    slip.update(id=key("FH"), plan=batch["id"], parts=parts, boxes=int(boxes), sent=sent,
                address=batch["address"], contact=batch["contact"], by=c.actor.name, arrivalStatus=ARRIVAL_STATES[0],
                at=c.now, file=attachment(c, data, "交付资料"), receipts=[], note=string(data.get("note"), 1500))
    w.setdefault("shipments", []).append(slip)
    event(c, "交付", "登记发货 · " + slip["id"], batch["id"] + " · " + sent + " · " + slip["waybill"])
    if shipping_complete(c):
        w["delivered"] = c.now
        event(c, "完成", "全部发货", "所有订货明细的发货数量已齐。")

OPERATOR_RIGHTS = {"factory": ("生产管理", "生产"), "inspector": ("质量管理", "检验"),
                   "dispatcher": ("发货管理", "发货")}


QUEUE_RIGHTS = {"technicalDispatcher": ("技术交接", "分配"), "technicalReviewer": ("技术交接", "审核"), "planner": ("生产管理", "排产"), **OPERATOR_RIGHTS}
QUEUE_STAGE = {"planner": "planning", "factory": "waiting", "inspector": "quality", "dispatcher": "qualified"}


def role_resource(c, key):
    menu, _ = QUEUE_RIGHTS[key]
    if c.data.get("operators", {}).get(key) == c.actor.id:
        return staff_business.order_resource(c, menu)
    return staff_business.department_task_resource(c, menu)


def drawing_grant(c, key, designer):
    """An assigned drawing belongs to its designer's verified department."""
    policy = c.db.staff_policy
    if designer not in c.people or c.people[designer].team != c.team or designer not in policy.units:
        return False
    department, crew = policy.units[designer]
    target = Resource(c.owner, department, c.team, (designer,), designer, c.company, crew, c.id)
    return bool(policy.grants(*QUEUE_RIGHTS[key], target))


def department_grants(c, key):
    policy = getattr(c.db, "staff_policy", None)
    if policy:
        target = role_resource(c, key)
        if not target:
            return False
        if key == "technicalReviewer":
            authors = {t["person"] for t in c.data.get("tasks", []) if t["type"] == "handoff"}
            # Review covers the full order. Check the real department of
            # every assigned designer, even on a multi-product handoff.
            return bool(authors) and all(drawing_grant(c, key, author) for author in authors)
        roles = policy.grants(*QUEUE_RIGHTS[key], target)
        return bool(roles) and (key != "planner" or bool(policy.grants("生产管理", "生产", target)))
    return c.actor.username in getattr(c.db, "preview_fulfillment", {}).get(key, ())


def route_to_production(c):
    w = c.data
    if (not c.local or not c.team or w.get("phase") != "done" or w.get("production") or shipping_complete(c)
            or w.get("technicalApproval", {}).get("state") != "approved"):
        return False
    w.update(production={"state": "planning", "steps": [], "processVersion": 2}, automaticFulfillment=True)
    event(c, "生产", "自动转入生产排期", system=True)
    return True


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
    grants = {key: actor.id for key in roles if policy.grants(*OPERATOR_RIGHTS[key], record)
              and (not bound or bound.grants(*OPERATOR_RIGHTS[key],
                                             staff_business.order_resource(c, OPERATOR_RIGHTS[key][0])))}
    if c.local and c.phase == "technicalReview" and any(
            task["type"] == "handoff" and task.get("person") == actor.id for task in c.data.get("tasks", [])):
        return grants
    if c.local and c.phase == "technicalReview" and department_grants(c, "technicalReviewer"):
        grants["technicalReviewer"] = actor.id
    if c.data.get("automaticFulfillment") and not shipping_complete(c):
        state = c.data.get("production", {}).get("state")
        for key, available in QUEUE_STAGE.items():
            if state == available and not operators.get(key) and department_grants(c, key):
                grants[key] = actor.id
    return grants


def member(c):
    return bool(operator_grants(c))


def derived_latest_start(due, start, end):
    if due and start and end:
        duration = (date.fromisoformat(end) - date.fromisoformat(start)).days
        return plus(due, -duration)
    return ""


def production_plan_fields(c, p, data, start, end):
    priority = string(data.get("priority") or p.get("priority") or "正常", 10)
    need(priority in ("加急", "正常"), "请选择有效的排产优先级。")
    ready = day(data.get("materialReadyOn") or p.get("materialReadyOn"), "预计齐套日期")
    due = c.values.get("due")
    saved_manual = p.get("latestStart") if p.get("latestStartManual") is not False else ""
    manual_latest = data.get("latestStart", saved_manual)
    missing = string(data.get("missingMaterials"), 1500) if "missingMaterials" in data else "\n".join(p.get("missingMaterials", []))
    if priority == "加急":
        required_text(data.get("note"), 1500, "加急或插单原因")
        revised = day(data.get("promisedDue") or due, "确认后的交货日期")
        need(end <= revised, "计划完成不能晚于确认后的交货日期。")
        if revised != due:
            need(not any(not batch["complete"] and batch["due"] > revised for batch in progress(c)["batches"]),
                 "存在晚于新交货日期的未发齐批次，请先调整发货安排。")
            c.data.setdefault("fields", {})["due"] = revised
            c.values["due"] = revised
            event(c, "生产", "加急排产同步交货日期", string(data.get("note"), 1500), [["交货日期", due or "", revised]])
    if p.get("start") and p["start"] != start:
        p.pop("materialVerifiedAt", None)
    due = c.values.get("due")
    latest = day(manual_latest, "最晚开工日期", due) if manual_latest else derived_latest_start(due, start, end)
    p.update(priority=priority, materialReadyOn=ready, latestStart=latest, latestStartManual=bool(manual_latest),
             missingMaterials=list(dict.fromkeys(line.strip() for line in missing.splitlines() if line.strip())))


def production(c, action, data, today):
    w, who = c.data, c.actor
    p = w.setdefault("production", {})
    if action == "scheduleProduction":
        start, end = day(data.get("start"), "计划开工日期"), day(data.get("end"), "计划完成")
        need(start <= end, "计划完成不能早于开始。")
        production_plan_fields(c, p, data, start, end)
        changes = save_production_quantities(c, p, data)
        p.update(start=start, end=end, state="waiting", processVersion=2)
        w.setdefault("operators", {})["planner"] = who.id
        event(c, "生产", "保存生产排期", string(data.get("note"), 1500),
              [["计划开工日期", "", start], ["计划完成", "", end], *changes])
    elif action == "recordMaterials":
        ready = day(data.get("materialReadyOn"), "预计齐套日期")
        missing = string(data.get("missingMaterials"), 1500)
        p.update(materialReadyOn=ready, missingMaterials=list(dict.fromkeys(
            line.strip() for line in missing.splitlines() if line.strip())))
        p.pop("materialVerifiedAt", None)
        event(c, "生产", "更新齐套评估", ready + (" · " + missing if missing else ""))
    elif action == "delegate":
        roles = {role: required_text(data.get(role), 100, label + "经办人") for role, label in ROLES.items()}
        need(all(pid in c.people and c.people[pid].team == c.team and
                 c.people[pid].role in ("sales", "engineering", "admin") for pid in roles.values()),
             "请选择本组在岗人员。", 403)
        start, end = day(data.get("start"), "计划开工日期"), day(data.get("end"), "计划完成")
        need(start <= end, "计划完成不能早于开始。")
        changes = [[ROLES[k], c.name(w.get("operators", {}).get(k, "")), c.name(v)]
                   for k, v in roles.items() if w.get("operators", {}).get(k) != v]
        changes += [[label, p.get(k, ""), v] for k, v, label in (("start", start, "计划开工日期"), ("end", end, "计划完成"))
                    if p.get(k) != v]
        if p.get("state") in (None, "planning", "waiting"):
            changes += save_production_quantities(c, p, data)
        need(changes, "没有变更。")
        note = string(data.get("note"), 1500)
        need(not w.get("operators") or note, "请填写调整原因。")
        if p.get("state") in (None, "planning", "waiting"):
            production_plan_fields(c, p, data, start, end)
            p["processVersion"] = 2
        w.setdefault("operators", {}).update(roles)
        p.update(start=start, end=end)
        if p.get("state") in (None, "planning"):
            p["state"] = "waiting"
        p.setdefault("steps", [])
        event(c, "生产", "调整履约分工与计划", note, changes)
    elif action == "receiveProduction":
        need(data.get("materialVerified") == "yes", "请先复核实物物料已到位。")
        p.update(processVersion=2, materialVerifiedAt=c.now, materialVerifiedBy=who.name, missingMaterials=[])
        w.setdefault("operators", {}).setdefault("factory", who.id)
        p.update(state="working", started=c.now, receiver=who.name, stepStart=c.now)
        event(c, "生产", "接收生产任务", string(data.get("note"), 1500))
    elif action == "recordCoatingDispatch":
        p["coatingDispatchedAt"] = c.now
        event(c, "生产", "登记喷涂送出", string(data.get("note"), 1500))
    elif action == "step":
        note = string(data.get("note"), 1500)
        need(p["end"] >= today or note, "请说明延期原因。")
        sequence = process_steps(p)
        step = sequence[len(p["steps"])]
        need(data.get("step") == step, "当前工序已变化，请刷新。", 409)
        p["steps"].append(dict(label=step, started=p["stepStart"], at=c.now, name=who.name, note=note))
        p["stepStart"] = c.now
        if len(p["steps"]) == len(sequence):
            p.update(state="quality", finished=c.now)
        event(c, "生产", "完成" + step, note)
    elif action == "receiveQuality":
        w.setdefault("operators", {}).setdefault("inspector", who.id)
        p.update(qualityStarted=c.now, qualityReceiver=who.name)
        event(c, "质量", "接收质检任务", string(data.get("note"), 1500))
    elif action == "stock":
        when = day(data.get("stockedOn"), "实际入库日期", today)
        need(when >= p["qualifiedOn"], "实际入库日期不能早于质检通过日期。")
        p.update(stockedOn=when, stockedAt=c.now, stockedBy=who.name)
        event(c, "入库", "登记成品入库", when)
    else:
        w.setdefault("operators", {}).setdefault("inspector", who.id)
        note = required_text(data.get("note"), 1500, "检验结论")
        evidence = attachment(c, data, "交付资料")
        p.setdefault("inspections", []).append(dict(by=who.name, at=c.now, file=evidence,
                                                   started=p.get("qualityStarted", c.now),
                                                   receivedBy=p.get("qualityReceiver", who.name),
                                                   note=note, result=data.get("result")))
        if data.get("result") == "通过":
            p.pop("reworkNote", None)
            p.update(state="qualified", qualifiedOn=today, qualified=c.now, inspector=who.name)
        else:
            sequence = process_steps(p)
            need(data.get("result") == "退回返工" and data.get("step") in sequence, "请选择返工工序。")
            pos = sequence.index(data["step"])
            if "喷涂" in sequence and pos <= sequence.index("喷涂"):
                p.pop("coatingDispatchedAt", None)
            p.update(state="working", steps=p["steps"][:pos], stepStart=c.now)
            p.pop("finished", None)
            p.pop("qualityStarted", None)
            p.pop("qualityReceiver", None)
            note = "从" + sequence[pos] + "返工 · " + note
            p["reworkNote"] = note
        event(c, "质量", "检验" + data["result"], note)


def stage(c):
    w = c.data
    p = w.get("production", {})
    ops = w.get("operators", {})
    state = p.get("state")
    if shipping_complete(c):
        return "closed", "全部发货", ""
    if not state:
        label = "待技术主管审核图纸" if c.phase == "technicalReview" else "技术处理完成"
        return "technical", label, ""
    if state == "planning":
        return "production", "待安排生产计划", ""
    if state == "waiting":
        return "production", "待生产接收", ops.get("factory", "")
    if state == "working":
        return "production", process_steps(p)[len(p["steps"])] + "中", ops["factory"]
    if state == "quality":
        return "quality", "质检中" if p.get("qualityStarted") else "待接收质检", ops.get("inspector", "")
    if state == "qualified" and not stock_ready(c):
        return "quality", "待入库", ops.get("inspector", "")
    return "delivery", "待发货", ops.get("dispatcher", "") if w.get("automaticFulfillment") else ops.get("dispatcher", c.assignee)


DRAWING_REVIEW = {"approveDrawings", "returnDrawings"}
PRODUCTION = {"delegate", "scheduleProduction", "recordMaterials", "receiveProduction", "recordCoatingDispatch",
              "step", "receiveQuality", "inspect", "stock", *DRAWING_REVIEW}
DELIVERY = {"plan", "ship", "recordArrival", "confirmDelivery"}
COMMERCIAL = {"signContract", "installment", "payment", "invoice", "reverse", "complaint", "caseStep", "caseEvidence"}


def actions(c):
    w, who = c.data, c.actor.id
    result = []
    sales_operator = c.actor.role == "sales"
    if (not c.source.get("cancelled") and w.get("shipments") and (
            operator_grants(c).get("dispatcher") == who or
            (c.editor and sales_operator and c.permits("发货管理", "发货")))):
        result.append("recordArrival")
    if not c.active:
        if c.source.get("stage") == "closed" and not c.source["cancelled"] and c.editor and sales_operator:
            return [*result, *commercial_actions(c)]
        return result
    if c.editor and sales_operator:
        result.extend(commercial_actions(c))
        if can_confirm_delivery(c):
            result.append("confirmDelivery")
    if not c.local or shipping_complete(c) or w.get("change") or w.get("externalChanges"):
        return result
    if c.phase in ("approved", "working", "technicalReview", "done") and c.editor and sales_operator and item_limits(c) and c.permits("订单管理", "编辑"):
        result.append("plan")
    if c.phase == "technicalReview" and operator_grants(c).get("technicalReviewer") == who:
        result.extend(("approveDrawings", "returnDrawings"))
    if c.phase != "done":
        return result
    if sales_operator and c.permits("订单管理", "指派"):
        result.append("delegate")
    roles = operator_grants(c)
    state = w.get("production", {}).get("state")
    if roles.get("planner") == who and state in ("planning", "waiting"):
        result.extend(("scheduleProduction", "recordMaterials"))
    if roles.get("factory") == who and state in ("waiting", "working"):
        result.append("receiveProduction" if state == "waiting" else "step")
        if state == "working":
            production = w["production"]
            current = len(production["steps"])
            if process_steps(production)[current:current + 1] == ("喷涂",) and not production.get("coatingDispatchedAt"):
                result.append("recordCoatingDispatch")
    if roles.get("inspector") == who and state == "quality":
        if not w["production"].get("qualityStarted"):
            result.append("receiveQuality")
        result.append("inspect")
    if state == "qualified" and not w["production"].get("stockedOn") and (
            roles.get("inspector") == who or roles.get("dispatcher") == who):
        result.append("stock")
    if stock_ready(c):
        _, allocations = totals(c)
        if roles.get("dispatcher") == who:
            if "plan" not in result and item_limits(c) and not (getattr(c.db, "staff_policy", None)
                    and not c.db.staff_policy.grants("发货管理", "备货", role_resource(c, "dispatcher"))):
                result.append("plan")
            if any(a["sent"] < a["planned"] for a in allocations.values()):
                result.append("ship")
    return result


def act(c, action, data):
    from order_work import today
    need(action in actions(c), "当前账号或履约进度不允许此操作，请刷新核对。", 403)
    if action in DRAWING_REVIEW:
        from order_work import review_technical_drawings
        review_technical_drawings(c, data, action == "approveDrawings")
    elif action in PRODUCTION:
        production(c, action, data, today())
    elif action == "confirmDelivery":
        from order_work import update_commitment_tasks
        confirm_delivery(c, data)
        update_commitment_tasks(c)
    elif action == "plan":
        plan(c, data)
    elif action == "ship":
        c.data.setdefault("operators", {}).setdefault("dispatcher", c.actor.id)
        ship(c, data, today())
    elif action == "recordArrival":
        slip = find(c.data.get("shipments", []), data.get("ref"), "发货单")
        status = string(data.get("arrivalStatus"), 20)
        need(status in ARRIVAL_STATES, "请选择有效的到货状态。")
        note = string(data.get("note"), 1500)
        need(status != "到货异常" or note, "请填写到货异常说明。")
        arrived = day(data.get("arrivedOn"), "实际到货日", today()) if status == "已到货" else None
        need(not arrived or arrived >= slip["sent"], "到货日期不能早于发货日期。")
        slip.update(arrivalStatus=status, arrivedOn=arrived, arrivalNote=note, arrivalUpdatedAt=c.now)
        event(c, "交付", "更新到货状态 · " + slip["id"], status + (" · " + note if note else ""))
    else:
        commercial(c, action, data, today())


def progress(c):
    w = c.data
    lines, allocation = totals(c)
    batches = []
    for plan_row in w.get("plans", []):
        parts = {index: allocation[plan_row["id"], index] for index in plan_row["parts"]}
        batches.append({**plan_row, "items": parts, "complete": all(x["sent"] >= x["planned"] for x in parts.values())})
    shipments = w.get("shipments", [])
    filters = []
    complete = shipping_complete(c, lines)
    delivery = dict(batches=batches, shipments=shipments, items=lines, scale=SCALE, filters=filters,
                    complete=complete, hasShipped=has_shipped(c))
    if lines and (batches or c.phase in ("approved", "working", "technicalReview", "done")):
        if len({line["unit"] for line in c.lines}) == 1:
            delivery.update(shipped=quantity(sum(x["sent"] for x in lines)),
                            received=quantity(sum(x["accepted"] for x in lines)))
        if complete:
            delivery["status"] = "全部发货"
        elif w.get("production", {}).get("state") == "qualified":
            delivery["status"] = stage(c)[1]
        else:
            delivery["status"] = "已安排发货" if batches else "未安排发货"
        if not complete:
            if any(x["planned"] < x["ordered"] for x in lines):
                filters.append("plan")
            if stock_ready(c):
                filters.append("ship")
            if shipments and any(x["sent"] < x["ordered"] for x in lines):
                filters.append("partial")
    if w.get("change"):
        filters.clear()
        delivery["status"] = "变更处理中"
    return delivery


def production_files(c, grants=None):
    if not c.active:
        return []
    state = c.data.get("production", {}).get("state")
    accepted = {"planning": "planner", "waiting": "factory", "working": "factory", "quality": "inspector"}
    roles = operator_grants(c) if grants is None else grants
    key = "technicalReviewer" if c.phase == "technicalReview" else accepted.get(state)
    if key not in roles:
        return []
    ids = {file for task in c.data.get("tasks", []) if task["type"] == "handoff" and task["state"] == "done"
           for file in task["files"]}
    return [{"id": file["id"], "name": file["name"]} for file in c.data.get("files", [])
            if file["id"] in ids and file["current"] and file["category"] == "技术资料"]


def assigned(db, company, actor):
    """Operational projection only. Delegation never grants access to the source order or quote."""
    from order_work import Order, roster, technical_cases
    people = roster(db)
    results = []
    for row in technical_cases(db, company, actor):
        c = Order(db, company, actor, row, people)
        grants = operator_grants(c)
        if not c.active or not grants:
            continue
        w = c.data
        shipping = "dispatcher" in grants
        if shipping_complete(c) and not (shipping and w.get("shipments")):
            continue
        d = progress(c) if shipping else {}
        if shipping:
            d["shipments"] = [{k: s[k] for k in ("id", "parts", "plan", "sent", "carrier",
                               "plate", "driver", "waybill", "boxes", "address", "contact", "by", "note",
                               "arrivalStatus", "arrivedOn", "arrivalNote", "supplier", "shippingContent",
                               "dispatchAddress", "dispatchContact", "shippingRequirements", "loadingAt") if k in s
                               if not getattr(db, "staff_policy", None) or k not in
                               ("contact", "address", "note", "dispatchContact", "shippingRequirements")}
                              for s in d["shipments"]]
        p = w.get("production", {})
        drawing_deadlines = [task.get("drawingDeadline") or task["deadline"] for task in w.get("tasks", [])
                             if task["type"] == "handoff" and task.get("deadline")]
        stage_code, label, owner = stage(c)
        stage_ops = {"technical": DRAWING_REVIEW, "production": {"scheduleProduction", "recordMaterials", "receiveProduction", "recordCoatingDispatch", "step"},
                     "quality": {"receiveQuality", "inspect", "stock"}, "delivery": {"plan", "ship", "recordArrival"},
                     "closed": {"recordArrival"}}
        ops = stage_ops.get(stage_code, set()) if stage_code not in ("delivery", "closed") or shipping else set()
        results.append(dict(id=c.id, name=c.values["name"], due=c.values.get("due"),
                       stage=stage_code, currentNode=label, currentOwner=owner,
                       updated=(w.get("events") or [{}])[0].get("at"),
                       delivery=d, batchesAllowed=c.values.get("batchesAllowed"),
                       deliveryCommitments=commitment_view(c) if shipping else None,
                       productionQuantities=scheduled_products(c),
                       customer=c.values["customer"] if shipping else "",
                       lines=[{k: line.get(k) for k in ("name", "specification", "unit", "quantity", "drawingVersion")}
                              for line in c.lines],
                       work=dict(actor=actor.id, version=c.version, technicalFiles=production_files(c, grants),
                                 technicalApproval=w.get("technicalApproval"), drawingDeadline=min(drawing_deadlines, default=""),
                                 planningBatches=planning_batches(c) if "planner" in grants else [],
                                 production={**{k: p[k] for k in
                                 ("start", "end", "state", "steps", "started", "receiver", "stepStart", "finished", "coatingDispatchedAt",
                                  "qualifiedOn", "qualified", "inspector", "reworkNote", "qualityStarted",
                                  "qualityReceiver", "processVersion", "priority", "latestStart", "latestStartManual", "materialReadyOn",
                                  "missingMaterials", "materialVerifiedAt", "stockedOn", "stockedAt", "stockedBy") if k in p},
                                  "stepNames": process_steps(p)},
                                 roles=[label for k, label in {"technicalReviewer": "图纸审核", "planner": "生产排期", **ROLES}.items() if k in grants],
                                 ops=[a for a in actions(c) if a in ops])))
    return {"orders": results}


def amount_limit(c):
    amount = c.values.get("amount")
    return int(Decimal(str(amount)) * 100) if amount is not None else None


def cents(data):
    raw = string(data.get("money"), 18)
    need(re.fullmatch(r"[0-9]{1,14}(?:\.[0-9]{1,2})?", raw) and Decimal(raw) > 0,
         "请输入大于零的金额，最多两位小数。")
    return int(Decimal(raw) * 100)


def collection_status(received, expected):
    return "已收齐" if received >= expected else "部分收款" if received else "未收款"


def financial(c):
    from order_work import today

    limit = amount_limit(c)
    if limit is None or limit <= 0:
        return None
    w = c.data
    live = [x for x in w.get("entries", []) if not x.get("reversal")]
    payments = sorted((x for x in live if x["kind"] == "payment"), key=lambda x: x["date"])
    paid = sum(x["cents"] for x in payments)
    billed = sum(x["cents"] for x in live if x["kind"] == "invoice")
    receipts = []
    received_cents = 0
    for payment in payments:
        end = received_cents + payment["cents"]
        receipts.append((received_cents, end, payment))
        received_cents = end
    periods = []
    consumed = 0
    as_of = date.fromisoformat(today())
    for row in sorted(w.get("periods", []), key=lambda x: x["due"]):
        n = row["cents"]
        started = consumed
        consumed += n
        applied = min(max(paid-started, 0), n)
        allocated = [entry for first, end, entry in receipts if first < consumed and end > started]
        latest = allocated[-1]["date"] if allocated else ""
        overdue_days = max(0, (as_of - date.fromisoformat(row["due"])).days) if applied < n and row.get("due") else 0
        reconciliation = row.get("reconciliation")
        receipt_ids = [entry["id"] for entry in allocated]
        verified = reconciliation and reconciliation.get("received") == applied/100 and reconciliation.get("receiptIds") == receipt_ids
        reconciliation_status = ("已核对" if verified else "待复核") if reconciliation else row.get("reconciliationStatus", "未核对")
        periods.append({**row, "reconciliationStatus": reconciliation_status, "status": "已回款" if applied == n else "部分回款" if applied else "未回款",
                        "amount": n/100, "received": applied/100, "paidOn": latest if applied == n else "",
                        "receiptIds": receipt_ids, "latestReceiptOn": latest,
                        "receiptNumbers": list(dict.fromkeys(entry["number"] for entry in allocated if entry.get("number"))),
                        "collectionStatus": collection_status(applied, n),
                        "overdueStatus": "已逾期" if overdue_days else "未逾期" if row.get("due") or applied >= n else None,
                        "overdueDays": overdue_days,
                        "ratio": f"{100*n/limit:.1f}%", "unpaid": n-applied})
    unallocated = [{"id": entry["id"], "number": entry["number"], "date": entry["date"],
                    "cents": end-max(consumed, first)}
                   for first, end, entry in receipts if end > consumed]
    due = next((x["due"] for x in periods if x["unpaid"]), "")
    overdue = any(row["overdueDays"] for row in periods)
    return dict(id=c.id, orderId=c.id, owner=c.owner, ownerName=c.name(c.owner),
                project=c.values["name"], customer=c.values["customer"], customerId=c.customer_id, payments=periods, unallocatedReceipts=unallocated,
                plannedAmount=limit/100, receivedAmount=paid/100, invoicedAmount=billed/100,
                available=limit-consumed, due=due, paid=paid, billed=billed, total=limit,
                invoiceStatus="已开票" if billed >= limit else "待开票",
                paymentStatus="已回款" if paid >= limit else "部分回款" if paid else "未回款",
                collectionStatus=collection_status(paid, limit),
                overdueStatus="已逾期" if overdue else "未逾期" if due or paid >= limit else None,
                paymentTerms=c.values.get("contract", {}).get("payment", ""))


def complaint_actions(c):
    result = ["complaint"]
    if any(x["status"] != "已关闭" for x in c.data.get("cases", [])):
        result.extend(("caseStep", "caseEvidence"))
    return result


def commercial_actions(c):
    result = complaint_actions(c)
    if (c.active and c.values.get("contractNumber") and not c.data.get("signature")
            and not c.values.get("contract", {}).get("signedOn")):
        if c.permits("合同管理", "确认签订") and review_allows_signing(c.db, c.company, c.values["contractNumber"]):
            result.append("signContract")
    f = financial(c)
    if f:
        if c.active and f["available"]:
            result.append("installment")
        if c.active and f["paid"] < f["total"] and c.permits("回款与开票", "登记回款"):
            result.append("payment")
        from order_work import current_invoice_approval
        approval = current_invoice_approval(c, f)
        invoice_ready = c.source.get("stage") == "closed" or (
            has_shipped(c) if approval else shipping_complete(c)
        )
        if (invoice_ready and f["billed"] < f["total"] and (not approval or approval["state"] == "approved")
                and c.permits("回款与开票", "登记开票")):
            result.append("invoice")
        if c.permits("回款与开票", "冲正") and any(
                not r.get("reversal") and (c.active or r["kind"] == "invoice") for r in c.data.get("entries", [])):
            result.append("reverse")
    return result


def verification_people(c):
    operators = c.data.get("operators", {})
    departments = {
        "销售": c.directory("sales"),
        "技术": c.directory("engineering"),
        **{department: [{"id": person, "name": c.name(person)}]
           for role, department in ROLES.items()
           if (person := operators.get(role)) in c.people and c.people[person].team == c.team},
    }
    finance_people = {entry.get("actor") for entry in c.data.get("entries", [])
                      if entry.get("kind") in ("invoice", "payment")}
    departments["财务"] = [{"id": p.id, "name": p.name} for p in c.people.values()
                          if p.id in finance_people and p.team == c.team]
    return {department: people for department, people in departments.items() if people}


COPY_DEPARTMENTS = ("销售", "技术", "生产", "质检", "发货", "财务")
DEPARTMENT_ALIASES = {"工厂": "生产", "质量": "质检", "交付": "发货"}
ORDER_STAGE_DEPARTMENTS = {"sales": "销售", "technical": "技术", "production": "生产",
                           "quality": "质检", "delivery": "发货"}


def complaint_department(value):
    return DEPARTMENT_ALIASES.get(value, value)


def close_copy(c, department, registrar):
    departments = {}
    def include(name, person):
        name = complaint_department(name)
        if name not in COPY_DEPARTMENTS:
            return
        people = departments.setdefault(name, set())
        if person in c.people and (c.people[person].team == c.team or person == c.owner):
            people.add(person)

    include("销售", c.owner)
    include("销售", registrar)
    include(department, c.actor.id)
    for entry in c.data.get("events", []):
        include(entry.get("stage"), entry.get("actor"))
    for task in c.data.get("tasks", []):
        if task.get("state") != "waiting":
            include("生产" if task.get("department") == "工厂" else "技术", task.get("person"))
    include(ORDER_STAGE_DEPARTMENTS.get(c.source.get("stage")), c.source.get("currentOwner"))
    production = c.data.get("production") or {}
    for role, people_worked in (
        ("factory", production.get("started") or production.get("steps")),
        ("inspector", production.get("qualityStarted") or production.get("inspections")),
        ("dispatcher", c.data.get("shipments")),
    ):
        if people_worked:
            include(ROLES[role], c.data.get("operators", {}).get(role))

    for entry in c.data.get("entries", []):
        if entry.get("kind") in ("invoice", "payment"):
            include("财务", entry.get("actor"))

    return {"departments": [name for name in COPY_DEPARTMENTS if name in departments],
            "recipients": sorted(set().union(*departments.values()))}


def case_notices(db, company, actor):
    rows = db.execute("""
        SELECT json_extract(item.value,'$.id') AS id, w.number AS number,
               json_extract(item.value,'$.verificationResult.at') AS closed_at,
               json_extract(item.value,'$.verification.department') AS department,
               json_extract(item.value,'$.closeCopy.departments') AS departments
        FROM order_work w, json_each(w.document,'$.cases') AS item
        WHERE w.company=? AND json_extract(item.value,'$.status')='已关闭'
          AND EXISTS (SELECT 1 FROM json_each(item.value,'$.closeCopy.recipients') WHERE value=?)
        ORDER BY closed_at DESC, id DESC LIMIT 50
    """, (company, actor.id))
    return [dict(id=f"complaint-closed:{row['id']}", title="客诉已结案 · " + row["id"],
                 description=row["number"] + " · " + row["department"] + "已记录客户确认",
                 detail="抄送部门　" + "、".join(json.loads(row["departments"] or "[]")),
                 time=row["closed_at"][:10], updated=row["closed_at"], tone="success")
            for row in rows]


def is_verifier(c, record):
    return (not c.source["cancelled"] and c.team == c.actor.team
            and record.get("status") == "待验证"
            and (record.get("verification") or {}).get("person") == c.actor.id)


def verification_inbox(db, company, actor):
    from order_work import ORDER_TEAM, Order, SOURCE, digest, roster
    people = roster(db)
    tasks, managed = [], []
    can_manage = actor.role in ("sales", "admin") and not getattr(db, "staff_policy", None)
    clause = " AND json_array_length(w.document, '$.cases') > 0" if can_manage else """
        AND EXISTS (SELECT 1 FROM json_each(w.document, '$.cases') AS item
        WHERE json_extract(item.value, '$.status')='待验证'
        AND json_extract(item.value, '$.verification.person')=?)"""
    params = (company, actor.team) if can_manage else (company, actor.team, actor.id)
    for row in db.execute(SOURCE + f" AND {ORDER_TEAM}=?" + clause + " ORDER BY o.id", params):
        c = Order(db, company, actor, row, people)
        if c.source["cancelled"]:
            continue
        for record in c.data.get("cases", []):
            if can_manage and c.editor:
                managed.append(record)
            if is_verifier(c, record):
                evidence_ids = set(record.get("evidence", [])) | {record.get("file")}
                files = [{"id": file["id"], "name": file["name"]} for file in c.data.get("files", [])
                         if file["id"] in evidence_ids]
                tasks.append({
                    **{k: record.get(k) for k in ("id", "orderId", "issue", "description", "severity", "due", "openedOn",
                                                  "updated", "status", "verification", "channel", "rootCause",
                                                  "responsibleDepartment", "responsibility", "measures")},
                    "openedAt": record.get("openedAt") or next(
                        (item.get("at") for item in c.data.get("events", [])
                         if item.get("title") == "登记客诉 · " + record["id"]), None),
                    "version": c.version,
                    "materials": files,
                })
    from customer_complaints import inbox
    customer_cases, customer_tasks = inbox(db, company, actor, people)
    return {"tasks": tasks + customer_tasks, "customerCases": customer_cases,
            "managedVersion": digest(managed), "notices": case_notices(db, company, actor)}


def verify_case(c, record, data, today):
    need(is_verifier(c, record), "当前账号不是这条客诉的待验证责任人。", 403)
    result = data.get("result")
    need(result in ("pass", "return"), "请选择验证结果。")
    note = required_text(data.get("note"), 1500, "验证说明")
    department = record["verification"]["department"]
    if result == "pass":
        responsible = complaint_department(record.get("responsibleDepartment") or department)
        need(department == responsible, "请先把结案责任人调整为责任部门人员。", 409)
        customer_contact = required_text(data.get("confirmedBy"), 100, "客户确认人")
        confirmation_date = day(data.get("confirmedOn"), "客户确认日期", today)
        need(confirmation_date >= (record.get("openedOn") or confirmation_date), "客户确认日期不能早于客诉登记日期。")
        channel = required_text(data.get("confirmedVia"), 50, "客户确认方式")
        need(channel in ("电话", "邮件", "微信", "书面签收", "其他"), "请选择有效的客户确认方式。")
        record.update(status="已关闭", owner=c.actor.id, ownerName=c.actor.name, responsibleDepartment=responsible,
                      verificationResult=dict(by=c.actor.id, at=c.now, note=note,
                                              customer=dict(contact=customer_contact, date=confirmation_date, channel=channel)),
                      closeCopy=close_copy(c, department, record.get("registeredBy") or record.get("owner")))
        label = "客户确认，客诉结案"
        note = f"客户确认 · {customer_contact} · {confirmation_date} · {channel} · {note}"
    else:
        record["status"] = "处理中"
        record.pop("verification", None)
        label = "验证未通过，退回处理"
    case_history(c, record, label, note, today, department=department)


def commercial(c, action, data, today):
    w = c.data
    note = string(data.get("note"), 1500)
    stamp = dict(at=c.now, by=c.actor.name, actor=c.actor.id, note=note)
    if action == "signContract":
        when = day(data.get("date"), "签订日期", today)
        need(note or data.get("content"), "请填写签订依据或上传合同。")
        number = c.values["contractNumber"]
        file = attachment(c, data, "客户资料")
        row = c.db.execute("SELECT snapshot FROM contract_documents WHERE company=? AND id=?", (c.company, number)).fetchone()
        if row:
            document = json.loads(row["snapshot"])
            review_document(c.db, c.company, c.actor, {"id": number, "action": "sign", "signedOn": when,
                "revision": document.get("review", {}).get("revision", 0), "note": note or "已上传双方签章件"})
        w["signature"] = dict(**stamp, date=when, number=number, file=file)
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
        if action == "invoice":
            need(value == f["total"] - f["billed"], "开票金额须等于本单全部未开票金额。")
        else:
            need(value <= f["total"] - f["paid"], "登记金额超过本单剩余额度。")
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
        need(c.active or row["kind"] == "invoice", "已归档订单仅可冲正开票凭证。", 403)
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
        channel = string(data.get("channel"), 80) or "客户反馈"
        customer_id = getattr(c, "customer_id", None)
        if data.get("customerId") and hasattr(c, "editor"):
            from customer_complaints import customer_for
            from customers import normalized
            customer = customer_for(c.db, c.company, c.actor, data["customerId"])
            need(customer["id"] == customer_id if customer_id else
                 normalized(customer["name"]) == normalized(c.values["customer"]),
                 "关联订单与所选客户不一致。", 409)
            customer_id = customer["id"]
        record = dict(id=c.id if not hasattr(c, "editor") else key("KS"), orderId=c.id, customerId=customer_id, issue=issue, description=note, severity=severity, due=due, channel=channel,
                      openedOn=today, openedAt=c.now, customer=c.values["customer"], status="待受理",
                      owner=c.actor.id, registeredBy=c.actor.id,
                      ownerName=c.actor.name, file=attachment(c, data, "整改资料"), timeline=[])
        w.setdefault("cases", []).append(record)
        case_history(c, record, "登记客诉", note, today)
    else:
        record = find(w["cases"], data.get("ref"), "客诉")
        need(record["status"] != "已关闭", "客诉已完成，处理记录已归档。", 409)
        if action == "caseEvidence":
            file_id = attachment(c, data, "整改资料")
            need(file_id, "请选择要上传的证据附件。")
            record.setdefault("evidence", []).append(file_id)
            case_history(c, record, "补充附件证据", note or "已添加客诉附件", today)
            return
        move = data.get("move")
        choices = {"待受理": {"受理": "处理中"}, "处理中": {"保存处理记录": "处理中", "提交验证": "待验证"},
                   "待验证": {"调整验证责任": "待验证"}}
        need(move in choices.get(record["status"], {}) if isinstance(move, str) else False, "请核对客诉处理状态。", 409)
        if move in ("保存处理记录", "提交验证"):
            fields = {"rootCause": "根因分析", "responsibleDepartment": "责任部门", "measures": "纠正或预防措施",
                      "responsibility": "责任判定"}
            for field, label in fields.items():
                if field in data:
                    value = string(data[field], 1500)
                    if move == "提交验证" and field != "responsibility":
                        need(value, f"请填写{label}。")
                    record[field] = value
            if not note and move == "保存处理记录":
                note = "已更新根因、责任与措施。"
            elif not note and all(record.get(key) for key in ("rootCause", "responsibleDepartment", "measures")):
                note = "已提交根因、责任部门与纠正措施。"
        need(note, "请填写处理依据。")
        if move in ("提交验证", "调整验证责任"):
            department = complaint_department(string(data.get("verifyDepartment") or data.get("responsibleDepartment"), 100))
            responsible = complaint_department(string(data.get("responsibleDepartment"), 100)
                                                or record.get("responsibleDepartment") or department)
            need(department == responsible, "请选择责任部门的结案经办人。")
            person = string(data.get("verifyPerson"), 100)
            candidate = next((p for p in verification_people(c).get(department, []) if p["id"] == person), None)
            need(candidate, "请选择有效的责任部门和结案经办人。")
            record["responsibleDepartment"] = responsible
            record["verification"] = dict(department=department, person=person, personName=candidate["name"])
            note += " · 结案责任：" + department + " / " + candidate["name"]
        if move != "调整验证责任":
            record.update(owner=c.actor.id, ownerName=c.actor.name)
        record["status"] = choices[record["status"]][move]
        case_history(c, record, move, note, today)


def case_history(c, record, label, note, today, *, department="销售"):
    record["updated"] = c.now
    record["timeline"].append(dict(label=label, date=today, owner=c.actor.name, actor=c.actor.id, done=True, note=note))
    event(c, department, label + " · " + record["id"], note)


def risks(c, d, f, today):
    result = []
    w = c.data
    def add(kind, area, ref, deadline, message, level="high"):
        result.append(dict(kind=kind, area=area, ref=ref, due=deadline, text=message, level=level,
                           uid=kind + "." + ref))

    for task in w.get("tasks", []):
        if task["state"] != "done" and task["deadline"] and task["deadline"] < today:
            add("技术延期" if task["type"] == "handoff" else "整改延期", "execution", task["id"],
                task["deadline"], task["title"])
    p = w.get("production", {})
    if p.get("state") in ("waiting", "working") and p.get("end") and p["end"] < today:
        add("生产延期", "execution", "production", p["end"], stage(c)[1])
    if not d["complete"] and c.active:
        dates = [(b["id"], b["due"]) for b in d["batches"] if not b["complete"]]
        if c.values.get("due") and (not d["batches"] or any(i["planned"] < i["ordered"] for i in d["items"])):
            dates.append(("promise", c.values["due"]))
        for ref, due in dates:
            label = ref if ref != "promise" else "订单交货日期"
            if due < today:
                add("交付逾期", "execution", ref, due, label)
            elif due <= plus(today, 3):
                add("交付临期", "execution", ref, due, label, "near")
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
    work["ops"].extend(action for action in ("confirmProductionOrder", "recordProductionBlocker")
                       if action in work["actions"])
    work["operatorNames"] = {k: c.name(v) for k, v in work["operators"].items()}
    if any(action in work["ops"] for action in ("scheduleProduction", "delegate")):
        work["planningBatches"] = planning_batches(c)
    order["productionQuantities"] = scheduled_products(c)
    if production := w.get("production"):
        work["production"] = {**production, "stepNames": process_steps(production)}
    work["technicalFiles"] = production_files(c)
    if "caseStep" in work["ops"]:
        work["verificationPeople"] = verification_people(c)
    order["delivery"] = d
    if d["complete"]:
        work["delivered"] = w.get("delivered") or True
    if f:
        order["finance"] = {**order.get("finance", {}), **f}
    if not work.get("signature") and c.values.get("contract", {}).get("signedOn"):
        work["signature"] = dict(date=c.values["contract"]["signedOn"], by="来源合同", note="按已有签订日期显示。")
    if c.local and c.phase == "done" and w.get("production"):
        order["stage"], label, person = stage(c)
        if not w.get("change"):
            order.update(currentNode=label, currentOwner=person)
        if d["complete"]:
            work["actions"] = [a for a in work["actions"] if a in ("comment", "upload", "mark", "tasks", "issue",
                                                                   "supplement", "verify", "rework")]
    if not c.active or not c.editor:
        return
    updated = (w.get("events") or [{}])[0].get("at")
    for row in work["risks"]:
        if row["level"] == "high" and row["kind"] not in ("技术延期", "整改延期"):
            owner = c.assignee
            work["todos"].append(dict(key=row["area"]+"."+row["ref"], uid=row["uid"], at=updated,
                                 label=row["kind"], person=owner, personName=c.name(owner),
                                 note=row["text"], deadline=row["due"]))
    if c.phase == "done" and c.local and not d["complete"] and not w.get("change") and not w.get("externalChanges"):
        code, label, person = stage(c)
        if person == c.actor.id or not person and c.reviewer and not w.get("automaticFulfillment"):
            target = "execution.promise" if code == "delivery" else "execution.production"
            work["todos"].append(dict(key=target, at=updated, label=label if w.get("operators") else "待指派生产与交付",
                                person=c.actor.id, personName=c.actor.name, note=order["name"],
                                deadline=w.get("production", {}).get("end") if code == "production" else c.values.get("due")))
