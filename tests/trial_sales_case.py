"""Run the sandbox sales case through the normal HTTP handlers with no database access."""
import base64
import json
from io import BytesIO
from zipfile import ZipFile
from datetime import datetime, timedelta, timezone
from uuid import uuid4


QUOTES = "/api/selection/quotes"
COSTING = "/api/quote-technical-costing"
VERSIONS = "/api/quote-flow/versions"
CONTRACTS = "/api/contracts"
ORDERS = "/api/quote-flow/orders"
ORDER_WORK = "/api/workspace/order-work"


def _new_quote(call, header):
    boundary = uuid4().hex
    parts = [
        f'--{boundary}\r\nContent-Disposition: form-data; name="quote"\r\n\r\n'.encode(),
        json.dumps(header).encode(),
        f'\r\n--{boundary}\r\nContent-Disposition: form-data; name="p"; filename="AE-101-A1.pdf"\r\n'
        'Content-Type: application/pdf\r\n\r\n'.encode(),
        call("sales", "/api/workspace/trial-documents/drawing", raw=True),
        f"\r\n--{boundary}--\r\n".encode(),
    ]
    return call("sales", QUOTES, b"".join(parts), headers={
        "X-NODO-Request": "selection", "Content-Type": f"multipart/form-data; boundary={boundary}",
    })


def run(call):
    """Create a fresh fictional case, leaving the approved order for the technical supervisor."""
    seats = {seat: call(seat, "/api/workspace/build")["actor"]
             for seat in ("sales", "supervisor", "lead", "engineer")}
    if any(actor != "trial-" + seat for seat, actor in seats.items()):
        raise AssertionError("仅允许在独立演练工作区运行销售验收。")

    def send(seat, path, data, route="sales-workspace", method=None):
        return call(seat, path, data, method=method, headers={"X-NODO-Request": route})

    now = datetime.now(timezone(timedelta(hours=8)))
    today = now.date().isoformat()
    due = (now.date() + timedelta(days=14)).isoformat()
    qid, lid, customer = (str(uuid4()) for _ in range(3))
    name = "演练客户" + qid[:8]
    send("sales", "/api/customers", {"id": customer, "name": name}, "customers")
    quote = _new_quote(call, dict(
        kind="quote", companyId="nodo", ownerId=seats["sales"], id=qid, customerId=customer, customer=name,
        subject="单门箱全流程演练", createdAt=now.isoformat(), due=due, source="内部演练",
        lines=[dict(key=lid, number=1, name="AE-101 单门箱", quantity="1", unit="台",
                    material="SPCC", thickness="1.5", revisionLabel="A1",
                    files=[{"name": "AE-101-A1.pdf", "part": "p"}])],
    ))
    assert quote["id"] == qid and quote["customerId"] == customer
    path = f"{QUOTES}/{qid}"

    def selection(suffix, data, method=None):
        return send("sales", path + suffix, data, "selection", method)

    fields = dict(kind="cabinet", series="AE", model="AE_SINGLE", frontDoor="LEFT_SINGLE", rearDoor="PANEL",
                  width="400", height="570", depth="250", quantity="1", unit="台", material="SPCC",
                  thickness="1.5", finish="平光", cabinetMaterial="cold_rolled", catalogParts={})
    quote = selection("/lines/" + lid, dict(revision=quote["lines"][0]["revision"], status="confirmed",
                                             fields=fields), "PUT")
    line = quote["lines"][0]
    assert line["fields"]["salesAssembly"]["scope"] == "AE-101:left"

    # Sales assigns the engineer directly. Production handoff later uses the supervisor's separate queue.
    request = send("sales", COSTING, dict(quoteId=qid, fields=["重量"], person=seats["engineer"]))["request"]
    task_path = COSTING + "/" + request["id"]
    task = call("engineer", task_path)
    assert task["state"] == "working" and task["canEdit"] and task["products"][0]["id"] == lid
    assert task["products"][0]["files"][0]["id"] == line["files"][0]["id"]
    results = {lid: {"0": "16.67"}}
    completed = send("engineer", task_path, dict(action="complete", revision=task["revision"], results=results))
    feedback = call("sales", COSTING + "?quote=" + qid)["request"]
    assert completed["state"] == feedback["state"] == "done" and feedback["results"] == results

    ref = dict(key=lid, revision=line["revision"])
    priced = selection("/calculate-sales", dict(lines=[dict(ref, fields=line["fields"], factor=1)]))
    assert priced["total"] > 0
    output = quote.get("draftQuoteOutput", {}).get("revision", 0)
    generated = selection("/quote-generated", dict(signature="演练报价核对", lines=[ref], outputRevision=output))
    draft = selection("/submit-review", dict(outputRevision=output, orderNature="INTERNAL",
                      generatedAt=generated["draftQuoteGenerated"]["at"],
                      lines=[dict(ref, factor=1, configuration=line["fields"])]))
    assert draft["review"]["status"] == "approval"
    review_path = "/api/workspace/reviews/" + qid
    returned = send("supervisor", review_path, dict(round=draft["review"]["round"], decision="return",
                                                    reason="演练复核单价"))
    assert returned["status"] == "revision"
    returned_line = call("sales", path)["lines"][0]
    revised_price = returned_line["unitPriceCents"] - 1
    assert revised_price > 0
    revised = selection("/lines/" + lid, dict(revision=returned_line["revision"], status="confirmed",
                         fields=returned_line["fields"], unitPriceCents=revised_price), "PUT")
    assert revised["review"]["ready"]
    revision = dict(round=revised["review"]["round"], outputRevision=revised["draftQuoteOutput"]["revision"],
                    lines=[dict(key=lid, revision=revised["lines"][0]["revision"])])
    sheet = selection("/revision-quote-sheet", revision)
    assert sheet["sheet"]["amountCents"] == revised_price
    submitted = selection("/resubmit-review", dict(revision, generationId=sheet["generationId"], orderNature="INTERNAL"))
    assert submitted["review"]["status"] == "approval"
    approved = send("supervisor", review_path, dict(round=revision["round"], decision="approve"))
    assert approved["status"] == "approved"

    version, = [v for v in call("sales", VERSIONS) if v["quoteId"] == qid]
    assert version["amountCents"] == revised_price and version["ownerId"] == seats["sales"]
    vid = version["id"]

    def follow(action, **data):
        return send("sales", f"{VERSIONS}/{vid}/{action}", data, "quote-flow")

    # These are in-workspace receipts only. No message is sent to a customer.
    follow("dispatch", occurredAt=version["approvedAt"], channel="other", recipient="演练客户")
    won = follow("followups", id=str(uuid4()), outcome="won", note="演练确认本版报价")
    assert won["versionOutcome"] == "won" and won["lines"][0]["lineId"] == lid
    cid = follow("contract", template="company")["contractId"]
    word = call("sales", CONTRACTS + "/export?id=" + cid, raw=True)
    with ZipFile(BytesIO(word)) as content:
        assert b"TEST-HT-" in content.read("word/document.xml")

    def contract(seat):
        return next(c for c in call(seat, CONTRACTS)["contracts"] if c["id"] == cid)

    for seat, action, expected in (("sales", "submit", "pending"), ("supervisor", "approve", "approved")):
        current = contract(seat)
        review = send(seat, CONTRACTS + "/review", dict(id=cid, action=action, revision=current["review"]["revision"]))
        assert review["contract"]["review"]["state"] == expected

    def preorder(seat, action, **data):
        view = contract(seat)["preorderView"]
        return send(seat, CONTRACTS + "/preorder", dict(id=cid, action=action, revision=view["revision"], **data))

    preorder("sales", "attachSignature", signedOn=today,
             file=dict(name="演练双方签章.pdf", content=base64.b64encode(call("sales", "/api/workspace/trial-documents/signature", raw=True)).decode("ascii")))
    preorder("supervisor", "checkSignature")
    reference = "TRIAL-" + qid
    preorder("sales", "recordPayment", amountCents=revised_price, receivedOn=today, reference=reference)
    view = contract("sales")["preorderView"]
    assert view["authorized"] and view["canGenerate"] and view["receivedCents"] == revised_price
    oid = preorder("sales", "generateOrder", due=due)["orderId"]

    def order(seat):
        return next(o for o in call(seat, ORDERS)["orders"] if o["id"] == oid)

    pending = order("supervisor")
    work = pending["work"]
    assert pending["sourceQuote"]["versionId"] == vid and work["phase"] == "review"
    assert work["actor"] == seats["supervisor"] and "approve" in work["actions"]
    send("supervisor", ORDER_WORK, dict(id=oid, action="approve", actor=work["actor"],
                                        version=work["version"], nonce=str(uuid4())))
    work = order("sales")["work"]
    if "confirmProductionOrder" in work["actions"]:
        send("sales", ORDER_WORK, dict(id=oid, action="confirmProductionOrder", actor=work["actor"],
                                      version=work["version"], nonce=str(uuid4()),
                                      funding="预付款已到账", note=reference))
        work = order("sales")["work"]
    assert work["phase"] == "working"
    handoff, = [item for item in call("lead", ORDER_WORK)["items"] if item["id"] == oid]
    assert handoff["task"]["state"] == "awaitingSupervisor"
    return dict(quoteId=qid, lineId=lid, versionId=vid, contractId=cid, orderId=oid, taskId=handoff["task"]["id"])
