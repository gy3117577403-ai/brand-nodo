"""Customer workflows. Ownership is always an account id, never a staff name."""
from datetime import datetime, timezone
import json

import accounts
import customers
import customer_activity
import customer_retention
from workspace_common import encoded, need, string, uid


class Desk:
    def __init__(self, db, company, actor, owner, role, database=None):
        need(role in ("admin", "sales"), "当前岗位无权访问客户档案。", 403)
        self.db, self.company, self.actor, self.me = db, company, actor, owner
        self.admin = role == "admin"
        self.team = actor.team if actor else ""
        self.supervisor = bool(actor and role == "sales" and actor.can_review_quotes)
        self.pending_quotes = customers.may_quote_unassigned(actor) and actor.id == owner
        self.people = {}
        if actor:
            import staff_business
            bound = {r[0] for r in db.execute("SELECT account_id FROM office_staff_bindings")}
            links = {}
            if bound and database:
                state = staff_business.verified_state(database)
                links, _ = staff_business.verified_links(db, state)
            for row in db.execute("""
                    SELECT a.id,a.name,a.username,a.team,a.role,
                           EXISTS(SELECT 1 FROM office_quote_reviewers r WHERE r.account_id=a.id) AS supervisor
                    FROM office_accounts a WHERE a.active=1 AND a.temporary=0
                    AND NOT EXISTS(SELECT 1 FROM office_administrators m WHERE m.account_id=a.id)
                    AND (? OR a.team=?) ORDER BY a.name,a.id""", (self.admin, self.team)):
                person, department = {}, ""
                if row["id"] in bound:
                    if row["id"] not in links:
                        continue
                    person = state["people"][links[row["id"]]]
                    department = state["units"][person["department"]]["name"]
                self.people[row["id"]] = dict(id=row["id"], name=row["name"], team=row["team"],
                                               account=row["username"], number=person.get("number", ""),
                                               department=department, sales=row["role"] == "sales",
                                               supervisor=bool(row["supervisor"]) and row["role"] == "sales")

    def options(self):
        return dict(admin=self.admin, supervisor=self.supervisor, me=self.me, team=self.team,
                    people=list(self.people.values()))

    def visible(self, row):
        if json.loads(row["data"]).get("trashed"):
            return False
        if self.admin or not self.actor or row["owner"] == self.me:
            return True
        data = json.loads(row["data"])
        if data.get("pendingOwner") and not row["owner"] and not data.get("poolTeam"):
            return True
        return bool(self.team and data.get("poolTeam") == self.team and not data.get("paused"))

    def row(self, key):
        row = self.db.execute("SELECT * FROM customers WHERE company=? AND id=?", (self.company, uid(key))).fetchone()
        need(row and self.visible(row), "找不到此公司的客户档案。", 404)
        return row

    def quote_row(self, key):
        """An individual quotation grant does not open the customer's CRM record."""
        row = self.db.execute("SELECT * FROM customers WHERE company=? AND id=?", (self.company, uid(key))).fetchone()
        need(row, "找不到此公司的客户档案。", 404)
        if self.visible(row):
            return row, False
        data = json.loads(row["data"])
        granted = (self.actor and self.actor.role == "sales" and self.actor.id == self.me
                   and row["owner"] and self.me in data.get("quoteGrants", {}))
        need(granted and not data.get("trashed"), "找不到可用于报价的客户，请核对授权。", 404)
        customers.require_available(data)
        return row, True

    def view(self, row, detail=False):
        c = customers.public(row)
        pool = c.get("poolTeam")
        if pool:
            # Allow-list: a future address, account or custom field must never become public by default.
            claim = c.get("claim") or {}
            applicant = self.people.get(claim.get("id"))
            review = self.supervisor and self.team == pool and not c.get("paused")
            info = {k: c.get(k, "") for k in ("id", "code", "revision", "name", "alias", "region", "category",
                                              "priority", "status", "poolTeam")}
            info.update(ownerId="", paused=bool(c.get("paused")), contacts=[], addresses=[], notes="", taxId="",
                        requested=bool(claim), mine=claim.get("id") == self.me, canReview=review and bool(claim)
                        and claim.get("id") != self.me, canManage=bool(self.actor) and self.admin)
            if claim and (review or self.admin):
                info["claimant"] = applicant["name"] if applicant else "账号已不可用"
                info["requestedAt"] = claim["at"]
            return info
        if detail:
            c = customers.get(self.db, self.company, c["id"])
            if self.actor and not c.get("pendingOwner") and (self.admin or row["owner"] == self.me):
                c["activity"] = customer_activity.read(self, row["id"])
                from quote_flow import sales_orders
                scope = {"team": self.team} if self.admin or self.supervisor else {"owner": self.me}
                c["cancelledOrders"] = sales_orders(self.db, self.company, cancelled_customer=c["id"], **scope) or []
            if (self.admin or c.get("pendingOwner")) and c.get("imported"):
                source = self.db.execute("""SELECT original FROM customer_import_sources
                    WHERE company=? AND customer_id=?""", (self.company, c["id"])).fetchone()
                if source:
                    original = json.loads(source[0])["customer"]
                    c["originalStaff"] = dict(owner=original["业务员"], coordinator=original.get("销售内勤", ""),
                        assistants=list(dict.fromkeys(original["业务员"+str(i)] for i in range(2, 7)
                                                       if original.get("业务员"+str(i)))))
        c["canManage"] = bool(self.actor) and (self.admin or (self.supervisor and c["ownerId"] == self.me))
        if self.actor and c["ownerId"] and not c.get("poolTeam") and (self.admin or c["ownerId"] == self.me):
            grants = json.loads(row["data"]).get("quoteGrants", {})
            c["canGrantQuote"] = not c.get("paused") or bool(grants)
            c["quoteGrants"] = [{"id": who, "name": self.people.get(who, {}).get("name") or name}
                                for who, name in grants.items()]
        c["canAssignPending"] = bool(self.pending_quotes and not c["ownerId"] and c.get("pendingOwner")
                                     and not c.get("paused") and not c.get("poolTeam"))
        c["canOrderPending"] = c["canAssignPending"] and customers.may_order_unassigned(self.actor)
        c["canEdit"] = not c.get("paused") and (self.admin or not self.actor or c["ownerId"] == self.me or bool(c.get("pendingOwner")))
        c["ownerName"] = self.people.get(c["ownerId"], {}).get("name", "")
        if self.actor and self.me == c["ownerId"]:
            c["ownerName"] = self.actor.name
        if detail:
            retention = customer_retention.collect(self, [c]).get(c["id"])
            if retention:
                c["retention"] = retention
        return c

    def directory(self):
        rows = self.db.execute("""SELECT * FROM customers WHERE company=? AND json_extract(data,'$.trashed') IS NULL AND
            (? OR owner=? OR (owner='' AND (json_extract(data,'$.poolTeam')=? OR json_extract(data,'$.pendingOwner')=1)))
            ORDER BY serial DESC""", (self.company, self.admin or not self.actor, self.me, self.team))
        entries = [self.view(r) for r in rows if self.visible(r)]
        retention = customer_retention.collect(self, entries)
        for item in entries:
            if item["id"] in retention:
                item["retention"] = retention[item["id"]]
        return entries

    def save(self, key, raw, *, source=""):
        old = self.row(key) if key else None
        if old:
            need(not json.loads(old["data"]).get("poolTeam"), "请先完成公海认领。", 409)
        else:
            existing = self.db.execute("SELECT * FROM customers WHERE id=?", (uid(raw.get("id")),)).fetchone()
            if existing:
                need(existing["company"] == self.company and self.visible(existing)
                     and (existing["owner"] == self.me or (self.pending_quotes and (self.admin or source) and not existing["owner"]
                          and json.loads(existing["data"]).get("pendingOwner"))),
                     "找不到本人可办理的客户档案。", 404)
                return self.view(existing, True)
        owner = old["owner"] if old else self.me
        team = self.people.get(owner, {}).get("team", self.team)
        allowed = {pid for pid, p in self.people.items() if p["team"] == team}
        pending = old and not owner and json.loads(old["data"]).get("pendingOwner")
        own_only = bool(self.actor and not self.admin and not pending)
        attribution = (self.actor.name if self.actor else self.me) + ((" · " + source) if source else "")
        out = customers.save(self.db, self.company, self.me, raw, updating=bool(key),
                             private=own_only, own_only=own_only, members=allowed, attribution=attribution,
                             pending=bool(not old and self.pending_quotes and (self.admin or source)))
        return self.view(self.row(out["id"]), True)

    def change(self, key, raw):
        row = self.row(key)
        need(self.actor, "请使用工作台账号办理客户归属。", 403)
        need(type(raw.get("revision")) is int and raw["revision"] == row["revision"],
             "档案已被更新，请重新载入后再操作。", 409)
        c = json.loads(row["data"])
        owner, pool = row["owner"], c.get("poolTeam")
        action = raw.get("action")
        if action == "confirmLoss":
            return customer_retention.confirm(self, self.view(row), raw)
        if action in ("tags", "communication", "chatImport"):
            return customer_activity.save(self, row, raw)
        claim = c.get("claim")
        now = datetime.now(timezone.utc).isoformat()
        if action in ("grantQuote", "revokeQuote"):
            need(owner and not pool and (self.admin or owner == self.me),
                 "只有管理员或该客户负责人可以管理报价授权。", 403)
            who = string(raw.get("target"), 100)
            grants = c.setdefault("quoteGrants", {})
            if action == "grantQuote":
                customers.require_available(c)
                person = self.people.get(who)
                need(person and person["sales"] and who != owner, "请选择其他有效销售人员。")
                need(who not in grants, "该销售已获报价授权。", 409)
                grants[who] = person["name"]
                label = "授予报价权限 · " + person["name"]
            else:
                need(who in grants, "该报价授权已撤销，请刷新。", 409)
                label = "撤销报价权限 · " + grants.pop(who)
                if not grants:
                    c.pop("quoteGrants")
        elif action in ("request", "withdraw", "approve", "reject"):
            need(self.actor.role == "sales" and pool and self.team == pool and not c.get("paused"),
                 "该客户不在本组可认领的公海中。", 403)
            if action == "request":
                need(not claim, "该客户已有待审批的申请。", 409)
                need(any(p["supervisor"] and p["id"] != self.me for p in self.people.values()),
                     "当前组暂无其他可审批的销售主管，请联系管理员。", 409)
                c["claim"] = dict(id=self.me, at=now)
                label = "申请认领"
            else:
                need(claim, "这条申请已处理。", 409)
                if action == "withdraw":
                    need(claim["id"] == self.me, "只能撤回本人的申请。", 403)
                    label = "撤回认领"
                else:
                    need(self.supervisor and claim["id"] != self.me, "仅限其他同组销售主管审批。", 403)
                    if action == "approve":
                        target = self.people.get(claim["id"])
                        need(target and target["sales"] and target["team"] == pool, "申请人的岗位已变更，请退回申请。", 409)
                        owner = target["id"]
                        del c["poolTeam"]
                        label = "认领通过"
                    else:
                        label = "退回认领"
                del c["claim"]
        else:
            assign_pending = (action == "assign" and self.pending_quotes and not owner
                              and c.get("pendingOwner") and not pool)
            need(self.admin or assign_pending or (self.supervisor and owner == self.me and not pool),
                 "当前账号无权调整客户归属或状态。", 403)
            need(not claim, "请先处理正在审批的认领申请。", 409)
            if action in ("pause", "resume"):
                need(bool(c.get("paused")) != (action == "pause"), "客户状态已变化，请刷新。", 409)
                c["paused"] = action == "pause"
                label = "停用客户" if c["paused"] else "恢复使用"
            elif action == "release":
                customers.require_available(c, assigning=True)
                team = string(raw.get("team"), 120)
                need(team and any(p["team"] == team and p["supervisor"] for p in self.people.values()),
                     "请选择设有可用销售主管的办理组。")
                c["poolTeam"], owner, label = team, "", "转入公海"
                c["assistants"], c["coordinator"] = [], ""
            else:
                need(action == "assign", "不支持该客户操作。")
                customers.require_available(c, assigning=True)
                target = self.people.get(string(raw.get("target"), 100))
                need(target and target["sales"] and target["id"] != owner, "请选择其他有效的销售账号。")
                owner, label = target["id"], "变更负责人"
                valid = {i for i, p in self.people.items() if i != owner and p["team"] == target["team"]}
                c["assistants"] = [i for i in c.get("assistants", []) if i in valid]
                if c.get("coordinator") not in valid:
                    c["coordinator"] = ""
        if action in ("assign", "release", "approve"):
            c.pop("pendingOwner", None)
            c.pop("quoteGrants", None)
        rev = row["revision"] + 1
        self.db.execute("UPDATE customers SET data=?,owner=?,revision=? WHERE company=? AND id=?",
                        (encoded(c), owner, rev, self.company, key))
        self.db.execute("INSERT INTO customer_changes VALUES(?,?,?,?,?)",
                        (self.company, key, rev, now, encoded([label + " · " + self.actor.name])))
        accounts.audit(self.db, self.me, "客户管理 · " + label, key)
        # Returning the approved record here would give the reviewer access to its contacts.
        messages = {"request": "已提交认领申请，等待同组主管审批", "withdraw": "已撤回认领申请",
                    "approve": "已通过认领申请，客户已分配给申请人", "reject": "已退回认领申请",
                    "release": "客户已转入公海", "assign": "已变更负责人", "pause": "已停用客户",
                    "resume": "客户已恢复使用", "grantQuote": "已授权该销售为此客户报价",
                    "revokeQuote": "已撤销该销售的报价权限"}
        return {"revision": rev, "message": messages[action]}
