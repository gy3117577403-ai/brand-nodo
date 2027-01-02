"""Customer workflows. Ownership is always an account id, never a staff name."""
from collections import Counter
from datetime import datetime, timedelta, timezone
import re
import unicodedata
import json

import accounts
import customers
import customer_activity
import customer_retention
from workspace_common import Problem, encoded, need, string, uid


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
        # Starting a quotation and assigning an owner are distinct permissions.
        c["canStartQuote"] = bool(c["canEdit"] and (not c.get("pendingOwner") or self.pending_quotes or (
            self.actor and self.actor.id == self.me and self.actor.role == "sales" and not self.actor.temporary)))
        c["ownerName"] = self.people.get(c["ownerId"], {}).get("name", "")
        if self.actor and self.me == c["ownerId"]:
            c["ownerName"] = self.actor.name
        if detail:
            retention = customer_retention.collect(self, [c]).get(c["id"])
            if retention:
                c["retention"] = retention
        return c

    def entries(self):
        rows = self.db.execute("""SELECT * FROM customers WHERE company=? AND json_extract(data,'$.trashed') IS NULL AND
            (? OR owner=? OR (owner='' AND (json_extract(data,'$.poolTeam')=? OR json_extract(data,'$.pendingOwner')=1)))
            ORDER BY serial DESC""", (self.company, self.admin or not self.actor, self.me, self.team))
        return [self.view(r) for r in rows if self.visible(r)]

    def directory(self):
        entries = self.entries()
        retention = customer_retention.collect(self, entries)
        for item in entries:
            if item["id"] in retention:
                item["retention"] = retention[item["id"]]
        return entries

    def reassign(self, raw):
        """One explicit recipient. Always use the single-record ACL, revision guard and audit."""
        need(self.db.in_transaction and self.actor, "请使用工作台账号办理客户归属。", 403)
        target, items = string(raw.get("target"), 100), raw.get("items")
        need(self.people.get(target, {}).get("sales"), "目标销售账号已不可用，请重新选择。", 409)
        need(isinstance(items, list) and 0 < len(items) <= 2000, "每次请选择 1 至 2000 家客户。")
        seen, failed = set(), []
        for item in items:
            need(isinstance(item, dict), "客户清单格式无效。")
            key = uid(item.get("id"))
            need(key not in seen and type(item.get("revision")) is int, "清单重复或缺少档案版本。")
            seen.add(key)
            self.db.execute("SAVEPOINT one_assignment")
            try:
                current = self.row(key)
                need(current["owner"] == item.get("ownerId"), "负责人已变化，请核对后重新选择。", 409)
                need(not json.loads(current["data"]).get("poolTeam"), "公海客户请走认领审批。", 409)
                self.change(key, dict(action="assign", target=target, revision=item["revision"]))
            except Problem as exc:
                self.db.execute("ROLLBACK TO one_assignment")
                failed.append(dict(id=key, message=exc.message, status=exc.status))
            finally:
                self.db.execute("RELEASE one_assignment")
        return dict(count=len(seen)-len(failed), failed=failed)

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
                previous = self.people.get(owner, {}).get("name") or ("原负责人" if owner else "待分配")
                owner, label = target["id"], "变更负责人 · " + previous + " → " + target["name"]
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


def directory_key(value):
    return re.sub(r"[\s()-]+", "", unicodedata.normalize("NFKC", value or "").lower())


def list_contact(c):
    active = [p for p in c.get("contacts", []) if not p.get("paused")]
    primary = next((p for p in active if p.get("isDefault")), None)
    name = (primary or next((p for p in active if p.get("name")), {})).get("name", "")
    return name, ("已有主联系人" if primary else "未设主联系人" if active else "暂无联系人")


def index_item(c):
    return {k: c[k] for k in ("id", "name", "category", "region", "code", "poolTeam", "paused",
                               "pendingOwner", "status") if k in c}


def duplicate_hints(entries, query):
    """Do not download the entire directory's contacts when opening the editor."""
    def identity(value):
        return "".join(unicodedata.normalize("NFKC", value).lower().split())

    def phone(value):
        return re.sub(r"^86(?=1\d{10}$)", "", re.sub(r"\D", "", value or ""))

    name = identity(string(query.get("name"), 1024))
    phones = query.get("phones", [])
    need(isinstance(phones, list) and all(isinstance(v, str) for v in phones), "联系人格式无效。")
    numbers = {v for v in phones if len(v) >= 7}
    same, similar, categories = [], [], set()
    for c in entries:
        if c.get("category"):
            categories.add(c["category"])
        if c["id"] == query.get("exclude"):
            continue
        if name and identity(c["name"]) == name:
            primary = [dict(name=p.get("name", ""), isDefault=True) for p in c["contacts"]
                       if p.get("isDefault") and not p.get("paused")]
            same.append(dict(index_item(c), contacts=primary))
        elif numbers and len(similar) < 3 and not (c.get("paused") or c.get("poolTeam")):
            if any(phone(p.get(k)) in numbers for p in c["contacts"] if not p.get("paused")
                   for k in ("mobile", "phone")):
                similar.append(index_item(c))
    return dict(same=same, similar=similar, categories=sorted(categories))


def summary(c):
    fields = ("id", "code", "ownerId", "name", "status", "priority", "region", "revision", "sourceCode",
              "ownerName", "pendingOwner", "poolTeam", "paused", "category", "canManage", "canEdit",
              "canGrantQuote", "quoteGrants", "canReview", "claimant", "requested", "mine", "canAssignPending",
              "canStartQuote", "unfiled", "contactLabel", "ownerLabel", "useLabel", "original", "period", "next")
    out = {k: c[k] for k in fields if k in c and c[k] is not None}
    out["hasActivity"] = bool(c.get("retention"))
    out["primaryName"] = next((p.get("name") for p in c.get("contacts", [])
                               if p.get("isDefault") and not p.get("paused")), "")
    return out


def directory_page(desk, query):
    """Page only authorized rows. Document hints can narrow or annotate, never grant access."""
    import customer_recycle
    intent = string(query.get("intent"), 32) or "page"
    need(intent in ("page", "all", "editor", "profile", "peers", "retry"), "请选择有效的客户视图。")
    if intent == "editor":
        return duplicate_hints(desk.entries(), query)
    if intent == "peers":
        return [dict(index_item(c), profile={"industry": (c.get("profile") or {}).get("industry", "")})
                for c in desk.entries() if not c.get("poolTeam")]

    options = desk.options()
    hidden = set(customer_recycle.hidden_sources(desk))
    options.update(hiddenSources=sorted(hidden), canDistribute=bool(desk.actor and (
        desk.admin or desk.supervisor or desk.pending_quotes)))
    managing = bool(query.get("managing") and options["canDistribute"])
    raw = query.get("drafts", [])
    need(isinstance(raw, list), "待建档单据无效。")
    drafts = {}
    for r in raw:
        need(isinstance(r, list) and len(r) == 3, "待建档单据无效。")
        doc, key, name = (string(v, 2048) for v in r)
        if doc not in hidden and name and key.startswith("unfiled:"):
            drafts.setdefault(key, dict(id=key, name=name, code="", revision=0, ownerId="", region="",
                                        status="待建档", priority=False, unfiled=True))
    if intent == "profile":
        key = string(query.get("focus"), 2048)
        if key.startswith("unfiled:"):
            entry = drafts.get(key)
            if entry:
                entry.update(alias="", taxId="", contacts=[], addresses=[], notes="")
        else:
            entry = desk.view(desk.row(key), True)
            if entry.get("originalStaff"):
                entry["original"] = entry["originalStaff"]["owner"]
        return dict(desk=options, entry=entry)

    # The imported name is only a hint. Never copy it to owner or show it for a protected record.
    originals = {}
    if options["canDistribute"]:
        originals = dict(desk.db.execute("""SELECT customer_id,json_extract(original,'$.customer.业务员')
            FROM customer_import_sources WHERE company=?""", (desk.company,)))
    entries = desk.entries()
    reminders = customer_retention.collect(desk, entries, reminders_only=True)
    recent, matches, due = query.get("recent", []), query.get("linked", []), query.get("due", {})
    need(isinstance(recent, list) and len(recent) <= 8 and isinstance(matches, list)
         and all(isinstance(v, str) for v in matches) and isinstance(due, dict), "客户检索条件无效。")
    linked = set(matches)
    today = datetime.now(customer_retention.BUSINESS_ZONE).date()
    week = (today + timedelta(days=7)).isoformat()
    counts, periods, staff = Counter(), Counter(), Counter()
    fields = {k: set() for k in ("region", "category", "status", "owner", "original")}
    filters = query.get("filters", {})
    need(isinstance(filters, dict), "筛选条件无效。")
    needle = directory_key(string(query.get("term"), 512))
    scope = string(query.get("scope"), 20)
    scopes = ("pending", "assigned", "pool") if managing else (
        "all", "mine", "pending", "pool", "paused", "recent", "requests", "unfiled")
    if scope not in scopes:
        scope = "pending" if managing else "all" if desk.admin or desk.supervisor else "mine"
    period = string(query.get("period"), 12)
    rows = []
    for c in entries + list(drafts.values()):
        key, owner = c["id"], c["ownerId"]
        pool, paused, pending = c.get("poolTeam"), c.get("paused"), c.get("pendingOwner")
        assigned = bool(owner and not (pool or paused or pending))
        if managing and (paused or c.get("unfiled") or not (assigned or pool or pending)
                         or (assigned and not c.get("canManage"))):
            continue
        if assigned and c.get("canManage"):
            staff[owner] += 1
        original = ""
        if not pool and (desk.admin or pending) and c.get("imported"):
            original = str(originals.get(key) or "").strip()
        contact, kind = list_contact(c)
        c.update(original=original, ownerLabel=c.get("ownerName") or ("账号待核对" if owner else ""), contactLabel=contact,
                 useLabel="已停用" if paused else ("认领审批中" if c.get("requested") else "公海")
                 if pool else c.get("status") or "—")
        tags = dict(region=c.get("region"), category=c.get("category"), status=c.get("status"),
                    owner=c["ownerLabel"], original=original, member=owner,
                    priority="重点客户" if c.get("priority") else "普通客户", contact="" if pool else kind)
        for field in fields:
            if tags[field]:
                fields[field].add(tags[field])
        memberships = dict(all=True, mine=assigned and owner == desk.me, assigned=assigned,
                           pending=pending and not paused, pool=pool and not paused, paused=paused,
                           recent=key in recent, unfiled=c.get("unfiled"),
                           requests=c.get("requested") and (desk.admin or c.get("canReview") or c.get("mine")))
        counts.update(k for k in scopes if memberships[k])
        if not memberships[scope] or any(tags.get(k) != v for k, v in filters.items()):
            continue
        if needle and (pool or key not in linked):
            terms = [c.get(k) for k in ("name", "code", "alias", "region", "category", "sourceCode", "ownerLabel")]
            if managing:
                terms.append(original)
            terms.extend(p.get(k) for p in c.get("contacts", []) for k in ("name","phone","mobile","email","department"))
            if not any(needle in directory_key(v) for v in terms if v):
                continue
        reminder = reminders.get(key)
        if reminder is not None:
            c["retention"] = reminder
        last = (reminder or {}).get("manualOn", "")
        planned = c.get("nextFollowupOn") or ""
        dates = [planned if planned > last else "", (reminder or {}).get("manualNext"),
                 customer_retention.business_day(due.get(key)) if isinstance(due.get(key), str) else ""]
        day = "" if paused or pool else min(filter(None, dates), default="")
        bucket = "" if not day else ("late" if day < today.isoformat() else "today" if day == today.isoformat()
                                     else "week" if day <= week else "")
        periods[bucket] += 1
        if not period or bucket == period:
            c.update(period=bucket, next=day)
            rows.append(c)
    if intent == "retry":
        wanted = query.get("keys")
        need(isinstance(wanted, list) and len(wanted) <= 2000 and all(isinstance(k,str) for k in wanted),
             "请重新选择客户。")
        keys = set(wanted)
        return [summary(c) for c in rows if c["id"] in keys]
    column = string(query.get("sort"), 24)
    if scope == "recent" and not column:
        rows.sort(key=lambda c: recent.index(c["id"]))
    else:
        column = column if column in ("original", "region", "useLabel", "ownerLabel", "contactLabel") else "name"
        rows.sort(key=lambda c: ((c.get(column) or "").lower().encode("gb18030"), c["id"]),
                  reverse=query.get("desc") is True)
    if intent == "all":
        need(managing and scope in ("assigned", "pending"), "无权批量分配该范围。", 403)
        selected = [c for c in rows if c.get("canManage") or c.get("canAssignPending")]
        need(len(selected) <= 2000, "超过 2000 家，请按地区或类别分批选择。")
        return [{k:c.get(k, "") for k in ("id","name","revision","ownerId","ownerLabel","original")} for c in selected]
    want = query.get("page", 0)
    need(type(want) is int, "客户页码无效。")
    page = min(max(want, 0), max(0, (len(rows)-1)//30))
    return dict(items=[summary(c) for c in rows[page*30:page*30+30]], desk=options,
                fields={k: sorted(v) for k, v in fields.items()}, counts=counts, periods=periods,
                staff=staff if options["canDistribute"] else {}, page=page, total=len(rows), scope=scope)
