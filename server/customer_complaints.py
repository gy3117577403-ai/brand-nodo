"""Customer complaints that do not refer to a particular order."""

import json

import accounts
import customers
import fulfillment
from quote_flow import current_time
from workspace_common import encoded, need


SCHEMA = """
CREATE TABLE IF NOT EXISTS customer_complaints(
    company TEXT NOT NULL, id TEXT NOT NULL, customer_id TEXT NOT NULL,
    team TEXT NOT NULL, registrar TEXT NOT NULL, document TEXT NOT NULL,
    PRIMARY KEY(company,id), FOREIGN KEY(customer_id) REFERENCES customers(id)
);
CREATE TABLE IF NOT EXISTS customer_complaint_files(
    company TEXT NOT NULL, complaint_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
    mime TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY(company,id),
    FOREIGN KEY(company,complaint_id) REFERENCES customer_complaints(company,id)
);
"""


def customer_for(db, company, actor, customer_id):
    customer = customers.get(db, company, customer_id, owner=actor.id, private=actor.role != "admin")
    need(not customer.get("poolTeam") and not customer.get("pendingOwner") and not customer.get("trashed"),
         "请选择已分配的客户。", 409)
    return customer


class Case:
    def __init__(self, db, company, actor, row, people):
        self.db, self.company, self.actor = db, company, actor
        self.id, self.team, self.people = row["id"], row["team"], people
        self.owner = row["registrar"]
        self.customer_id = row["customer_id"]
        self.source = {"cancelled": False}
        self.values = {"customer": ""}
        self.data = json.loads(row["document"])
        self.now = current_time()

    def event(self, title, note, **_kwargs):
        self.data.setdefault("events", []).insert(0, {
            "title": title, "note": note, "at": self.now, "actor": self.actor.id,
        })

    def directory(self, role):
        return [dict(id=p.id, name=p.name) for p in self.people.values()
                if p.team == self.team and p.role == role]

    def store_file(self, file_id, name, mime, content):
        self.db.execute("INSERT INTO customer_complaint_files VALUES(?,?,?,?,?,?)",
                        (self.company, self.id, file_id, name, mime, content))

    def opted_in(self, record):
        return fulfillment.is_verifier(self, record)

    def can_manage(self):
        return self.actor.role == "admin" or self.actor.role == "sales" and self.actor.id == self.owner

    def public(self, record):
        from order_work import digest

        evidence = {record.get("file"), *record.get("evidence", [])}
        return {
            **record, "orderId": "", "customerOnly": True, "customerId": self.customer_id,
            "version": digest(self.data), "canManage": self.can_manage(),
            "verificationPeople": fulfillment.verification_people(self) if self.can_manage() else {},
            "materials": [{"id": file["id"], "name": file["name"]} for file in self.data.get("files", [])
                          if file["id"] in evidence],
        }


def scoped_rows(db, company, actor):
    return db.execute("""SELECT * FROM customer_complaints WHERE company=?
        AND (?='admin' OR registrar=? OR team=?) ORDER BY id""", (company, actor.role, actor.id, actor.team))


def inbox(db, company, actor, people):
    records = []
    tasks = []
    for row in scoped_rows(db, company, actor):
        case = Case(db, company, actor, row, people)
        record = case.data["cases"][0]
        if case.can_manage():
            records.append(case.public(record))
        if case.opted_in(record):
            tasks.append(case.public(record))
    return records, tasks


def act(db, company, actor, data, action):
    from order_work import digest, roster, today

    people = roster(db)
    if action == "complaint":
        need(actor.role in ("sales", "admin"), "当前账号不能登记客诉。", 403)
        customer = customer_for(db, company, actor, data.get("customerId"))
        owner = people.get(customer.get("ownerId"))
        number = fulfillment.key("KS")
        row = {"id": number, "customer_id": customer["id"], "team": owner.team if owner else actor.team,
               "registrar": actor.id, "document": "{}"}
        db.execute("INSERT INTO customer_complaints VALUES(?,?,?,?,?,?)",
                   (company, number, row["customer_id"], row["team"], actor.id, row["document"]))
        case = Case(db, company, actor, row, people)
        case.values["customer"] = customer["name"]
        fulfillment.commercial(case, action, data, today())
        record = case.data["cases"][0]
        record.update(id=number, orderId="", customerId=customer["id"])
    else:
        need(action in ("caseStep", "caseEvidence", "verifyComplaint"), "该客诉不支持此操作。", 403)
        row = db.execute("SELECT * FROM customer_complaints WHERE company=? AND id=?",
                         (company, data.get("id"))).fetchone()
        need(row, "找不到该客户客诉。", 404)
        case = Case(db, company, actor, row, people)
        record = case.data["cases"][0]
        need(case.opted_in(record) if action == "verifyComplaint" else case.can_manage(),
             "当前账号不能办理此客诉。", 403)
        need(digest(case.data) == data.get("version"), "客诉已有更新，请刷新后再试。", 409)
        if action == "verifyComplaint":
            fulfillment.verify_case(case, record, data, today())
        else:
            fulfillment.commercial(case, action, data, today())
    db.execute("UPDATE customer_complaints SET document=? WHERE company=? AND id=?",
               (encoded(case.data), company, case.id))
    accounts.audit(db, actor.id, "客户客诉 · " + action, case.id)
    return {"saved": True, "id": case.id}


def find_file(db, company, actor, file_id):
    from order_work import roster

    row = db.execute("""SELECT c.*, f.name, f.content, f.mime
        FROM customer_complaint_files f JOIN customer_complaints c ON c.company=f.company AND c.id=f.complaint_id
        WHERE f.company=? AND f.id=?""", (company, file_id)).fetchone()
    if not row:
        return None
    case = Case(db, company, actor, row, roster(db))
    need(case.can_manage() or case.opted_in(case.data["cases"][0]), "找不到可访问的附件。", 404)
    return row["name"], row["content"], row["mime"]
