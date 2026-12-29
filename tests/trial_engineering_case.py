"""Exercise an isolated AE sales order through drawing review and production planning.

The caller supplies authenticated HTTP sessions for the trial seats. This case has
no database, CAD worker, account setup, or fallback to a live service of its own.
"""

from datetime import datetime, timedelta, timezone
from time import monotonic, sleep
from urllib.parse import urlencode
from uuid import uuid4


ORDERS = "/api/quote-flow/orders"
WORK = "/api/workspace/order-work"
PROJECTS = "/api/engineering/model-projects"
ENGINEERING = {"X-NODO-Request": "engineering"}
DIMENSIONS = {"width": 400, "height": 570, "depth": 250}


def _require(condition, message):
    if not condition:
        raise AssertionError(message)


def _one(rows, label):
    rows = list(rows)
    _require(len(rows) == 1, f"{label}应有一项，实际 {len(rows)} 项")
    return rows[0]


def _order(call, order):
    item = _one((r for r in call("sales", ORDERS)["orders"] if r["id"] == order["orderId"]), "测试订单")
    source = item["sourceQuote"]
    _require(item["work"]["actor"] == item["owner"] == "trial-sales"
             and source["quoteId"] == order["quoteId"]
             and ("versionId" not in order or source["versionId"] == order["versionId"]),
             "订单与测试销售岗位或报价版本不符")
    return item


def _inbox(call, seat, number, state):
    inbox = call(seat, WORK)
    entry = _one((r for r in inbox["items"] if r["id"] == number and r["task"]["type"] == "handoff"), "技术交接")
    _require(entry["task"]["state"] == state, f"技术任务应处于 {state}，实际 {entry['task']['state']}")
    return inbox, entry


def _act(call, seat, entry, action, **values):
    work = entry["work"]
    _require(work["actor"] == "trial-" + seat, "技术办理岗位与测试身份不符")
    data = dict(id=entry["id"], actor=work["actor"], version=work["version"],
                nonce=str(uuid4()), action=action, **values)
    saved = call(seat, WORK, data, headers={"X-NODO-Request": "sales-workspace"})
    _require(saved.get("saved"), f"订单操作 {action} 未保存")


def _receive(call, order):
    number = order["orderId"]
    inbox, entry = _inbox(call, "lead", number, "awaitingSupervisor")
    line = _one(entry["lines"], "AE 单门箱")
    _require(inbox["supervisor"] and float(line["quantity"]) == 1
             and all(float(line["config"][k]) == v for k, v in DIMENSIONS.items()),
             "技术主管未收到已选型的 400×570×250 单台订单")
    ref = entry["task"]["id"]
    _require(order.get("taskId", ref) == ref, "技术主管收到的交接任务与销售放单记录不符")
    _act(call, "lead", entry, "acceptTechnical", ref=ref)
    inbox, entry = _inbox(call, "lead", number, "awaitingAssignment")
    task = entry["task"]
    _require(task["id"] == ref and task["supervisor"] == "trial-lead"
             and any(p["id"] == "trial-engineer" for p in inbox["designers"]), "缺少可分配的试用设计岗")
    deadline = (datetime.now(timezone(timedelta(hours=8))).date() + timedelta(days=1)).isoformat()
    due = task.get("commitmentDue") or task["deadline"]
    if due:
        deadline = min(deadline, due[:10])
    _act(call, "lead", entry, "assignTechnical", ref=ref, person="trial-engineer",
         drawingDeadline=deadline + "T15:30")
    _, entry = _inbox(call, "engineer", number, "waiting")
    _require(entry["task"]["id"] == ref and entry["task"]["person"] == "trial-engineer"
             and entry["task"]["drawingDeadline"] == deadline + "T15:30", "技术任务分配结果不符")
    _act(call, "engineer", entry, "take", ref=ref)
    _, entry = _inbox(call, "engineer", number, "active")
    product = _one(entry["task"].get("projects", []), "接收后自动建立的订单工程")
    _require(entry["task"]["id"] == ref and product["line"] == line["index"], "订单工程来源不匹配")
    return ref, product["projectId"]


def _wait_ready(read, label):
    # Match the CAD subprocess time limit, including time to verify and archive.
    until = monotonic() + 3750
    while True:
        data, job = read()
        if job["state"] == "ready":
            return data
        detail = job.get("error") or job.get("message") or job.get("stage") or job["state"]
        _require(job["state"] in {"waiting", "queued", "running"}, f"{label}失败，{detail}")
        _require(monotonic() < until, f"{label}已超时，{detail}")
        sleep(2)


def _model(call, base, number, ref, pid):
    def read():
        data = call("engineer", base)
        _require(data["worker"] != "unconfigured", "试用工程未配置独立 CAD 计算队列")
        info = data["order"]
        _require(info["number"] == number and info["task"] == ref and info["projectId"] == pid,
                 "工程与分配的订单任务不一致")
        job = _one(info["products"], "订单工程")
        # Owner information is read after the preview, so a background archive
        # can become visible here one request earlier than the mesh URL.
        if job["state"] == "ready" and data["activeRevision"] != job["revision"]:
            return data, {"state": "waiting", "stage": "同步生效修订"}
        return data, job

    data = _wait_ready(read, "订单建模")
    preview = data["workingPreview"]
    revision = data["activeRevision"]
    _require(preview["state"] == "ready" and revision == preview["revision"]
             and preview["model"] == "AE-101" and preview["dimensions"] == DIMENSIONS,
             "已归档三维版本、型号或尺寸不一致")
    mesh = call("engineer", f"{base}/previews/{revision}/mesh", headers={"Accept-Encoding": "identity"})
    _require(mesh["dimensions"] == DIMENSIONS and any(p.get("vertices") and p.get("triangles")
                                                      for p in mesh["parts"]), "未读取有效三维网格")
    bom = call("engineer", base + "/bom", {"revision": revision}, headers=ENGINEERING)
    _require(bom["spec"]["model"] == "AE-101" and bom["units"] == 1 and bom["rows"]
             and bom["rows"] == preview["materialBom"]["rows"]
             and all(bom["spec"][k] == v for k, v in DIMENSIONS.items()), "三维与同版 BOM 不一致")
    return revision, bom["revision"], len(bom["rows"]), len(mesh["parts"])


def _draw(call, path, revision, bom_revision):
    start = call("engineer", path)
    _require(start["canGenerate"], start.get("generationBlock") or "当前修订不能发起新出图")
    call("engineer", path, {}, method="POST", headers=ENGINEERING)

    def read():
        data = call("engineer", path)
        return data, data

    data = _wait_ready(read, "工程出图")
    archive = _one((v for v in data["versions"] if v["current"]), "生效出图修订")
    sheets = data["sheets"]
    _require(data["revision"] == archive["revision"] == revision and archive["archivedAt"]
             and archive["sheetCount"] == len(sheets) and sheets and all(s["dwg"] for s in sheets),
             "工程图未完整归档到当前修订")
    delivery = data["delivery"]
    _require(delivery["revision"] == f"V{revision:02}" and delivery["bomRevision"] == bom_revision
             and delivery["cabinet"] == "AE-101" and delivery["size"] == [400, 570, 250]
             and delivery["qty"] == 1 and delivery["rows"], "出图交付明细与三维、BOM 不一致")
    return sheets


def _review(call, order, ref, pid, revision, sheets):
    number = order["orderId"]
    _, entry = _inbox(call, "engineer", number, "active")
    _require(entry["task"]["id"] == ref and entry["task"]["canSubmit"], "自检后仍不能提交工程成果")
    _act(call, "engineer", entry, "finish", ref=ref, note="试用验收，装配、孔位和本版图纸已核对")
    _, entry = _inbox(call, "lead", number, "done")
    task = entry["task"]
    submission = _one(task["engineeringSubmission"], "已提交的工程成果")
    _require(task["id"] == ref and task["reviewOnly"] and submission["projectId"] == pid
             and submission["revision"] == revision and submission["seal"], "主管审图版本与自检版本不符")
    files = _one(task["projects"], "主管审图工程")["results"]
    # Use the supervisor's restricted handoff links, not the designer's project endpoints.
    for asset, magic in (("sheets.pdf", b"%PDF-"), (sheets[0]["key"] + ".dwg", b"AC10")):
        path = WORK + "?" + urlencode(dict(engineeringProject=pid, revision=revision, asset=asset))
        _require(any(item["url"] == path for item in files), f"主管审图缺少 {asset}")
        _require(call("lead", path, raw=True).startswith(magic), f"主管无法读取有效的 {asset}")
    queue = call("lead", WORK + "?assigned=1")
    item = _one((r for r in queue["orders"] if r["id"] == number), "待审图订单")
    _require("approveDrawings" in item["work"]["ops"] and item["work"]["technicalApproval"]["state"] == "pending",
             "主管未获得本次审图待办")
    _act(call, "lead", item, "approveDrawings", customerConfirmed="yes", note="试用验收，模拟客户确认及主管审图")
    result = _order(call, order)
    work = result["work"]
    review = work["technicalApproval"]
    _require(review["state"] == "approved" and review["reviewer"] and review.get("customerConfirmedAt"),
             "审图或客户确认未保存")
    _require(work["phase"] == "done" and work["production"]["state"] == "planning"
             and result["stage"] == "production" and work["automaticFulfillment"], "未自动转到生产待排期")
    return result["currentNode"], bool(review.get("customerConfirmedAt"))


def run(call, order):
    """Take a newly approved trial order as far as the production planning queue."""
    item = _order(call, order)
    _require(item["work"]["phase"] == "working", "请先在销售端完成订单审批和技术交接")
    ref, pid = _receive(call, order)
    base = PROJECTS + "/" + pid
    revision, bom_revision, rows, parts = _model(call, base, item["id"], ref, pid)

    def confirm(action, **fields):
        data = dict(action=action, revision=revision, **fields)
        info = call("engineer", base + "/order", data, headers=ENGINEERING)
        product = _one(info["products"], "本版工程核对结果")
        _require(product["projectId"] == pid and product["revision"] == revision, "核对时工程修订发生变化")
        return product

    _require(confirm("assembly")["assembly"], "装配确认未保存")
    _require(confirm("holes", mode="done")["holes"] == "done", "孔位确认未保存")
    preview = f"{base}/previews/{revision}"
    sheets = _draw(call, preview + "/drawings", revision, bom_revision)
    forms = call("engineer", preview + "/production")
    _require(forms["units"] == 1 and not forms["stale"] and {"cut", "parts", "spray"} <= forms["book"].keys(),
             "同版生产清单不完整")
    checked = confirm("check")
    _require(checked["drawings"] and checked["checked"], "图纸归档或工程自检未完成")
    node, confirmed = _review(call, order, ref, pid, revision, sheets)
    return dict(orderId=item["id"], taskId=ref, projectId=pid, revision=revision,
                meshParts=parts, bomRows=rows, sheetCount=len(sheets),
                productionRows={k: len(v["rows"]) for k, v in forms["book"].items()},
                customerConfirmed=confirmed, currentNode=node, productionState="planning")
