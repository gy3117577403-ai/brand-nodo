"""Administrator actions on the existing quote ledger. No separate quote store."""
from contextlib import closing
import base64
import binascii
import mmap
import tempfile
import shutil
from contextlib import ExitStack
from pathlib import Path
import json
import re
import zipfile
from urllib.parse import parse_qs
from uuid import uuid4

import accounts
import customers
import organization
import quote_customers
import quote_print_files as office
import quote_graph as graph
import quote_routing as routing
import quote_discussion
import quote_import_jobs as jobs
import quote_ledger as ledger
import quote_members as members
import quote_uploads as uploads
import staff_access
import staff_business
import staff_directory
from workspace_common import Problem, encoded, need, string, uid

PROJECT_TYPES = ("钣金", "成套", "起重", "配件与服务")
EDIT = {"subject", "due", "projectType", "requirement", "progress"}
ASSIGN = {"costing", "reviewer"}


def resource(db, company, qid=""):
    return staff_access.Resource(owner=db.owner, team=db.principal.team, author=db.owner,
                                 company=company, project=qid)


def options(db, company, state):
    choices = []
    for customer in customers.directory(db, company, private=True):
        try:
            customers.require_available(customer)
        except Problem:
            continue
        choices.append({k: customer.get(k, "") for k in ("id", "name", "alias", "code")})
    return dict(customers=choices, owner=db.principal.name, types=PROJECT_TYPES,
                assignments=members.roster(db, state, resource(db, company), ASSIGN))


def read_row(db, company, qid):
    row = db.execute("""SELECT q.*, (SELECT team FROM office_quote_teams WHERE quote_id=q.id) AS team,
                  COALESCE(s.state,'active') state, COALESCE(s.revision,0) ledger_revision,
                  s.changed_at, w.costing_account, w.reviewer, w.cost_cents, w.cost_note, w.revision task_revision
                  FROM quotes q LEFT JOIN quote_member_work w ON w.quote_id=q.id
                  LEFT JOIN quote_ledger_states s ON s.quote_id=q.id WHERE q.company=? AND q.id=?""",
                  (company, uid(qid))).fetchone()
    need(row, "未找到报价，请刷新。", 404)
    return row


def editable(db, row):
    from workbench import draft_deletion
    need(row["state"] == "active", "请先恢复报价。", 409)
    quote_customers.draft_only(db, row["company"], row["id"], db.owner)
    need(row["cost_cents"] is None, "此报价已核算，不能覆盖原记录。", 409)
    draft_deletion(db, row["id"])


def describe(db, row, *, detail=False):
    info = ledger.card(db, row)
    head = json.loads(row["header"])
    if row["costing_account"] and (info["stage"] in ("selection", "costing") or
                                   (info["stage"] == "revision" and row["cost_cents"] is None)):
        info["stage"] = "costing" if row["cost_cents"] is None else "costed"
    if head.get("managementStop"):
        info["stage"] = "stopped"
    info["state"] = row["state"]
    # The ledger only discloses line items on one's own drafts and on issued versions.
    own = row["owner"] == db.owner
    allowed = {"costing", "reviewer", "amountCents", "opinion", "recipient"}
    if own:
        allowed |= {"costCents", "costNote", "profitCents", "files"}
    if own or info["approved"]:
        allowed |= {"lines", "unitPrices"}
    # Columns in the full table, Excel output, print and the open record use the same projection.
    values = members.projection(db, row, info, allowed, detail=True)
    if own and not info["approved"]:
        texts = db.execute("SELECT fields FROM lines WHERE quote_id=? ORDER BY ordinal", (row["id"],))
        for line, item in zip(values["lines"], texts):
            line["requirements"] = json.loads(item[0]).get("requirements", "")
    if info["approved"]:
        values["followups"] = [dict(r) for r in db.execute(
            """SELECT recorded_at AS at, note, outcome, line_id IS NULL AS overall FROM quote_followups
               WHERE company=? AND version_id=? ORDER BY rowid DESC""", (row["company"], info["approved"]["id"]))]
    public = {k: info[k] for k in ("id", "code", "customer", "customerAlias", "owner", "subject",
              "stage", "state", "createdAt", "updated", "cabinetQuantity", "lineCount", "submittedAt", "salesOrder")}
    public.update(values, **{k: head.get(k, "") for k in ("projectType", "due", "requirement", "progress")})
    public["stoppedAt"] = head.get("managementStop", {}).get("at", "")
    public.update(unit=head.get("company", ""), changedAt=row["changed_at"], updated=max(
                  info["updated"] or "", head.get("managementUpdated", ""), row["changed_at"] or ""),
                  revision=members.revision(db, row, info), editable=False, owned=own)
    if own:
        try:
            editable(db, row)
            public["editable"] = True
        except Problem as error:
            public["locked"] = error.message
    else:
        public["locked"] = "仅本人可编辑自己的报价草稿。"
    if row["state"] == "trash":
        deletion = db.execute("""SELECT COALESCE(a.name,e.actor) FROM quote_ledger_events e
                 LEFT JOIN office_accounts a ON a.id=e.actor WHERE e.quote_id=? AND e.action='移入回收站'
                 ORDER BY e.id DESC LIMIT 1""", (row["id"],)).fetchone()
        public.update(deletedBy=deletion[0] if deletion else "", deletedAt=row["changed_at"])
    if own and row["state"] != "trash" and values.get("files"):
        public["covers"] = list(members.covers(db, row["id"]))
    if own and values.get("files"):
        grouped = {f"source{i}":[] for i in range(1,5)}
        for f in db.execute("SELECT meta FROM files WHERE quote_id=?", (row["id"],)):
            meta = json.loads(f[0])
            if not meta.get("supersededBy"):
                grouped.get(meta.get("sourceField","source1"), grouped["source1"]).append(meta["name"])
        public.update({k:"、".join(names) for k,names in grouped.items()})
    if detail:
        if info["stage"] == "approval" and db.execute("SELECT 1 FROM quote_gate WHERE quote_id=?", (row["id"],)).fetchone():
            public["approvalStep"] = "复审"
        public["stoppedNode"] = head.get("managementStop", {}).get("stage", "")
        cost_event = db.execute("""SELECT e.recorded_at, a.name FROM quote_ledger_events e
                   LEFT JOIN office_accounts a ON a.id=e.actor WHERE e.quote_id=? AND e.action='完成核算'
                   ORDER BY e.id DESC LIMIT 1""", (row["id"],)).fetchone()
        if cost_event and own:
            public.update(costBy=cost_event[1], costTime=cost_event[0])
        if own and not info["approved"]:
            if public["editable"]:
                public["draftLines"] = draft_lines(db, row["id"])
            public["copyLines"] = [{k: line.get(k, "") for k in ("name","quantity","material","unit","requirements")}
                                   for line in values.get("lines", [])]
        public["versions"] = [{"id": r["id"], "label": "V" + str(r["number"])}
                              for r in ledger.quote_version_rows(db, row["company"], row["id"])]
        if own:
            public["customerId"] = head.get("customerId")
            public["assigned"] = dict(costing=row["costing_account"] or "", reviewer=row["reviewer"] or "")
    if detail:
        parent = db.execute("SELECT parent FROM quote_parent WHERE child=?", (row["id"],)).fetchone()
        if parent:
            public["parentId"] = parent[0]
    if detail or info["stage"]=="approval":
        status = graph.public(db,row,admin=detail,show_people=True)
        if status:
            public["approval"]=status
            if status["remaining"]:
                public["approvalStep"]=status["name"]
                public["reviewer"]="、".join(status["pending"])
    return public


def header_patch(values):
    out = {}
    if "subject" in values:
        out["subject"] = organization.text(values["subject"], 200, True)
    if "due" in values:
        out["due"] = members.due(values["due"])
    if "projectType" in values:
        out["projectType"] = organization.one(values["projectType"], ("", *PROJECT_TYPES), "项目类型")
    if "progress" in values:
        raw = values["progress"]
        need(type(raw) in (str, int) and re.fullmatch(r"(?:100|[0-9]{1,2})?", str(raw)),
             "项目进度请填 0 至 100 的整数，留空表示未填写。")
        out["progress"] = int(raw) if raw != "" else ""
    if "requirement" in values:
        out["requirement"] = string(values["requirement"], 2000)
    return out


def upload_info(f):
    name = string(f.get("name"), 240)
    need(name and not re.search(r'[<>:"/\\|?*\x00-\x1f]', name), "文件名无效。")
    need(Path(name).suffix.lower() in (".pdf",".dwg",".dxf",".stp",".step",".png",".jpg",".jpeg",".webp"),
         "仅支持 PDF、图片或 CAD 原件。")
    size = f.get("size")
    need(type(size) is int and 0 < size <= uploads.SINGLE, "单个文件须非空且不超过 500 MB。")
    return name, size


def uploaded_bytes(f, size):
    if isinstance(f.get("content"), mmap.mmap):
        need(len(f["content"]) == size, "附件大小不符。")
        return f["content"]
    try:
        content = base64.b64decode(f.get("content", ""), validate=True)
    except (ValueError, TypeError, binascii.Error):
        need(False, "附件内容无效。")
    need(len(content) == size, "附件大小不符。")
    return content


def initial_files(uploads, lines):
    need(type(uploads) is list and len(uploads) <= 40, "原始资料最多四组，每组 10 个文件。")
    parts, counts, names = {}, {}, set()
    total = 0
    for i, f in enumerate(uploads):
        organization.fields(f, {"field", "line", "name", "size", "content"})
        field = organization.one(f.get("field"), ("source1", "source2", "source3", "source4"), "原始资料字段")
        index = f.get("line")
        need(type(index) is int and 0 <= index < len(lines), "请为原始资料选择对应产品明细。")
        name, size = upload_info(f)
        counts[field] = counts.get(field, 0)+1
        total += size
        need(total <= 1024*1024*1024 and counts[field] <= 10, "原始资料合计限 1 GB，每组最多 10 个文件。")
        need((field, name.casefold()) not in names, "同一资料字段中有重名附件。")
        names.add((field, name.casefold()))
        parts[str(i)] = uploaded_bytes(f, size)
        lines[index].setdefault("files", []).append(dict(part=str(i), name=name, sourceField=field))
    return parts


def create(db, company, state, data):
    from workbench import register, now
    organization.fields(data, {"action", "id", "values", "files"})
    values = data.get("values")
    organization.fields(values, EDIT | ASSIGN | {"customer", "lines"})
    qid = uid(data.get("id"))
    need(not db.execute("SELECT id FROM quotes WHERE id=?", (qid,)).fetchone(), "报价已存在，请刷新核对。", 409)
    header = header_patch(values)
    need(header.get("subject"), "请填写项目名称。")
    items = values.get("lines")
    need(type(items) is list and 1 <= len(items) <= 100, "请填写 1 至 100 项报价明细。")
    lines = []
    for n, line in enumerate(items, 1):
        organization.fields(line, {"name", "quantity", "unit", "material", "requirements"})
        lines.append(dict(number=n, key=str(uuid4()), name=organization.text(line.get("name"), 150, True),
                          quantity=organization.text(line.get("quantity"), 44, True),
                          unit=organization.text(line.get("unit"), 30, True),
                          material=organization.text(line.get("material"), 60),
                          requirements=string(line.get("requirements"), 500)))
    parts = initial_files(data.get("files", []), lines)
    number = ledger.highest_number(db, company)
    register(db, dict(id=qid, kind="quote", code=f"S{number+1:05d}", ownerId=db.owner, companyId=company,
                      customerId=uid(values.get("customer")), subject=header["subject"], due=header.get("due", ""),
                      createdAt=now(), source="报价管理", lines=lines), parts)
    if data.get("files"):
        ledger.log(db, qid, "导入附件", "", f"新增报价 · {len(data['files'])} 个")
    row = read_row(db, company, qid)
    saved = json.loads(row["header"])
    saved.update(header)
    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(saved), qid))
    members.assignment(db, state, resource(db, company, qid), values)
    routing.on_create(db, company, state, qid)
    return describe(db, read_row(db, company, qid), detail=True)


def draft_lines(db, qid):
    columns = ("name", "quantity", "unit", "material", "requirements")
    result = []
    for row in db.execute("SELECT id,seed,fields,status FROM lines WHERE quote_id=? ORDER BY ordinal", (qid,)):
        seed, fields = json.loads(row["seed"]), json.loads(row["fields"])
        plain = (row["status"] == "draft" and not seed.get("originLineKey")
                 and not any(fields.get(k) for k in ("kind","series","model","materialBom","catalogParts",
                                                    "sheetStock","width","height","depth","extras","evidence")))
        result.append(dict(id=row["id"], editable=plain,
                           **{k: (seed["name"] if k == "name" else fields.get(k) or seed.get(k) or "") for k in columns}))
    return result


def update_lines(db, qid, changes):
    """Limit ledger edits to simple unconfigured drafts. Never remove files or overwrite configured products."""
    from workbench import save_line, line_seed, append_product
    existing = {line["id"]: line for line in draft_lines(db, qid)}
    need(type(changes) is list and 0 < len(changes) <= 100, "请核对产品明细。")
    changed, diffs = set(), []
    labels = dict(name="产品名称", quantity="数量", unit="单位", material="材质", requirements="产品要求")
    columns = set(labels)
    for item in changes:
        organization.fields(item, columns | {"id"})
        new = not item.get("id")
        lid = str(uuid4()) if new else uid(item["id"])
        need(lid not in changed, "不能重复修改同一条明细。")
        changed.add(lid)
        values = {k: string(item.get(k), size) for k, size in
                  (("name", 150), ("quantity", 44), ("unit", 30), ("material", 60), ("requirements", 500))}
        if new:
            append_product(db, qid, dict(values, key=lid))
            diffs.append(["新增产品", "", values["name"]+" × "+values["quantity"]+values["unit"]])
            continue
        need(lid in existing and existing[lid]["editable"], "已选型或关联来源的产品请在原业务中修改。", 409)
        previous = existing[lid]
        diffs.extend([previous["name"] + " · " + labels[k], previous[k], values[k]]
                     for k in labels if str(previous[k]) != values[k])
        current = db.execute("SELECT revision,seed,fields,ordinal FROM lines WHERE quote_id=? AND id=?", (qid,lid)).fetchone()
        seed = json.loads(current["seed"])
        seed.update(values)
        line_seed(seed, current["ordinal"])
        config = json.loads(current["fields"])
        config.update({k: values[k] for k in columns if k != "name"})
        save_line(db, qid, lid, dict(revision=current["revision"], status="draft", fields=config))
        db.execute("UPDATE lines SET seed=? WHERE quote_id=? AND id=?", (encoded(seed), qid, lid))
    ledger.log(db, qid, "修改产品明细", "", f"{len(changed)} 项", changes=diffs)


def edit(db, company, state, data):
    organization.fields(data, {"action", "items", "values", "batch", "changes"})
    values = data.get("values")
    organization.fields(values, EDIT | ASSIGN)
    need(values, "请选择要修改的字段。")
    items = data.get("items")
    need(type(items) is list and 0 < len(items) <= 50000, "每次可处理 1 至 50000 份草稿。")
    patch = header_patch(values)
    seen = set()
    # Atomic even when the last item is a stale version or cannot be edited.
    for item in items:
        organization.fields(item, {"id", "revision"})
        row = read_row(db, company, item.get("id"))
        qid = row["id"]
        need(qid not in seen, "同一报价只能修改一次。")
        seen.add(qid)
        editable(db, row)
        current = describe(db, row)
        need(item.get("revision") == current["revision"], "报价已变化，请刷新后重新核对。", 409)
        if "changes" in data:
            need(len(items) == 1 and not data.get("batch"), "产品明细只能按单份报价编辑。")
            update_lines(db, qid, data["changes"])
        header = json.loads(read_row(db, company, qid)["header"])
        header.pop("draftQuoteGenerated", None)
        header.update(patch, managementUpdated=ledger.timestamp())
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
        members.assignment(db, state, resource(db, company, qid), values, row)
        labels = dict(subject="项目名称", due="最迟报价日期", requirement="报价要求", projectType="项目类型",
                      reviewer="审批人", costing="核算人", progress="项目进度")
        # Keep notes and prices out of team-wide operation history.
        batch = len(items) > 1 or data.get("batch") is True
        diffs = [[labels[k], current.get(k, ""), patch[k]] for k in patch if current.get(k, "") != patch[k]]
        for key in ASSIGN:
            if values.get(key) and not current.get(key):
                member = db.execute("SELECT name FROM office_accounts WHERE id=?", (values[key],)).fetchone()
                diffs.append([labels[key], "", member[0] if member else ""])
        ledger.log(db, qid, "批量修改报价" if batch else "修改报价", "",
                   "、".join(row[0] for row in diffs) or "无字段变化", changes=diffs)
        routing.notify(db, company, state, qid, "edit")
    return dict(saved=len(seen))


def selection(data):
    items = data.get("items")
    need(type(items) is list and 0 < len(items) <= 200, "请选择 1 至 200 份报价。")
    seen = set()
    for item in items:
        organization.fields(item, {"id", "revision"})
        qid = uid(item.get("id"))
        need(qid not in seen, "同一报价只能处理一次。")
        seen.add(qid)
        yield qid, item.get("revision")


def purge(db, company, state, data):
    """Only password-authenticated admins can retire their own unused drafts."""
    from workbench import deleted_draft_token, draft_deletion
    organization.fields(data, {"action", "items", "apply", "confirmation"})
    need(db.principal.role == "admin", "仅管理员可操作。", 403)
    apply = data.get("apply") is True
    if apply:
        need(data.get("confirmation") == "彻底删除", "请再次确认彻底删除。")
    results, ready = [], []
    for qid, revision in selection(data):
        item = dict(id=qid, status="skipped")
        results.append(item)
        try:
            row = read_row(db, company, qid)
            need(row["owner"] == db.owner and row["state"] == "trash", "仅可彻底删除本人回收站中的草稿。", 403)
            need(not row["costing_account"] and not row["reviewer"] and row["cost_cents"] is None,
                 "已有任务分派或核算记录，不能彻底删除。", 409)
            need(not db.execute("SELECT 1 FROM sales_opportunity_quotes WHERE quote_id=?", (qid,)).fetchone(),
                 "关联商机的报价不能彻底删除。", 409)
            head = json.loads(row["header"])
            need(not head.get("originInquiryId") and not (head.get("project") or {}).get("id"),
                 "关联询价或项目的报价不能彻底删除。", 409)
            checked = draft_deletion(db, qid, in_bin=True)
            need(checked["token"] == deleted_draft_token(db, qid), "原始草稿发生变化，请先恢复核对。", 409)
            token = staff_directory.digest(["purge", qid, row["ledger_revision"], checked["token"], db.owner])
            need(revision == (token if apply else describe(db, row)["revision"]), "记录已变化，请刷新后重新核对。", 409)
            ready.append((qid, row["code"]))
            item.update(code=row["code"], status="applied" if apply else "ready", revision=token)
        except Problem as err:
            item.update(reason=err.message)
    if apply:
        need(len(ready) == len(results), "本批数据已变更，未执行删除。请重新核对。", 409)
        for qid, code in ready:
            db.execute("INSERT INTO quote_retired_numbers VALUES(?,?,?,?,?)",
                       (qid, company, code, db.owner, ledger.timestamp()))
            accounts.audit(db, db.principal.id, "彻底删除报价草稿", qid)
            db.execute("""DELETE FROM quote_comment_reads WHERE comment_id IN
                          (SELECT id FROM quote_comments WHERE quote_id=?)""", (qid,))
            for table in ("quote_comments", "draft_drawings", "files", "lines", "office_quote_teams", "quote_member_work",
                          "quote_ledger_events", "quote_ledger_states"):
                db.execute(f"DELETE FROM {table} WHERE quote_id=?", (qid,))
            db.execute("DELETE FROM quotes WHERE id=? AND company=? AND owner=?", (qid, company, db.owner))
    return dict(items=results)


def workflow(db, company, state, data):
    organization.fields(data, {"action", "command", "apply", "items", "from", "to", "reason"})
    labels = {"transfer": "调整负责人", "stop": "结束流程", "resume": "激活流程"}
    cmd = organization.one(data.get("command"), labels, "流程操作")
    apply = data.get("apply") is True
    reason = organization.text(data.get("reason"), 200, apply)
    original, target = string(data.get("from"), 80), string(data.get("to"), 80)
    if cmd == "transfer" and apply:
        need(original and target and original != target, "请核对原负责人和新负责人。")
    result = []
    links, units = staff_business.verified_links(db, state)
    for qid, revision in selection(data):
        out = {"id": qid}
        result.append(out)
        try:
            row = read_row(db, company, qid)
            info = describe(db, row)
            out.update(code=row["code"], stage=info["stage"])
            need(info["revision"] == revision, "报价已更新，请刷新后再处理。", 409)
            need(row["state"] == "active" and row["task_revision"] and (row["owner"] in links or row["owner"] == db.owner),
                 "仅限已进入组织成员办理流程的日常报价。", 409)
            header = json.loads(row["header"])
            stop = header.get("managementStop")
            need(bool(stop) == (cmd == "resume"), "当前流程状态不支持此操作。", 409)
            stage = stop["stage"] if stop else info["stage"]
            need(stage in ("approval", "costing"), "仅可处理待审批或待核算节点。", 409)
            kind, column = ("reviewer", "reviewer") if stage == "approval" else ("costing", "costing_account")
            current = row[column]
            pending = graph.participants(db,qid) if stage=="approval" else []
            if cmd=="transfer" and db.owner in pending:
                current=db.owner
            need(current, "本节点没有指定办理人。")
            name = db.execute("SELECT name FROM office_accounts WHERE id=?", (current,)).fetchone()
            before = name[0] if name else "已离职成员"
            out.update(owner=current, name=before, node=members.STAGES[stage])
            if cmd in ("transfer", "resume"):
                team = db.execute("SELECT team FROM office_quote_teams WHERE quote_id=?", (qid,)).fetchone()
                need(team, "未找到原办理组。")
                dept, crew = units.get(row["owner"], ("", ""))
                resource = staff_access.Resource(row["owner"], dept, team[0], (), row["owner"], company, crew, qid)
                choices = members.candidates(db, state, resource, kind)
                if cmd == "transfer":
                    for selected in graph.participants(db,qid,pending=False):
                        choices.pop(selected,None)
                    choices.pop(current, None)
                    gate = db.execute("SELECT first_reviewer FROM quote_gate WHERE quote_id=?", (qid,)).fetchone()
                    if gate:
                        choices.pop(gate[0], None)
                    out["choices"] = choices
                    need(choices, "同一办理组没有其他已获授权的候选人。")
                    if apply:
                        need(current == original and target in choices, "办理人或授权已改变，请重新核对。", 409)
                else:
                    need(all(actor in choices for actor in (pending or [current])),
                         "原负责人已无本节点权限，请先核实成员授权。", 409)
            out["status"] = "ready"
        except Problem as error:
            out.update(status="skipped", reason=error.message)
            continue
        if not apply:
            continue
        if cmd == "transfer":
            replacement=target if row[column]==current else row[column]
            db.execute(f"UPDATE quote_member_work SET {column}=?, revision=revision+1 WHERE quote_id=?", (replacement, qid))
            db.execute("UPDATE quote_graph_signers SET actor=? WHERE quote_id=? AND actor=? AND done=0",
                       (target,qid,current))
            after = choices[target]
        else:
            if cmd == "stop":
                header["managementStop"] = dict(at=ledger.timestamp(), stage=stage)
            else:
                del header["managementStop"]
            db.execute("UPDATE quote_member_work SET revision=revision+1 WHERE quote_id=?", (qid,))
            before, after = members.STAGES[info["stage"]], members.STAGES[stage if stop else "stopped"]
        header["managementUpdated"] = ledger.timestamp()
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
        ledger.log(db, qid, labels[cmd], before, after + "（" + reason + "）")
        out.update(status="applied")
    return dict(items=result)


def attachments(db, company, state, data, stack):
    organization.fields(data, {"action", "items", "folder"})
    folder = organization.one(data.get("folder"), ("code", "customer", "subject", "original"), "文件夹命名方式")
    def clean(text):
        value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", text).strip(" .")
        return value[:120].rstrip(" .") or "未命名"

    size = count = 0
    stream = stack.enter_context(tempfile.TemporaryFile())
    with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_STORED) as archive:
        for qid, revision in selection(data):
            row = read_row(db, company, qid)
            need(row["owner"] == db.owner and row["state"] != "trash", "只能导出本人可用报价的原件。", 403)
            card = describe(db, row)
            need(revision == card["revision"], "记录已变化，请刷新后重试。", 409)
            prior_count = count
            for item in db.execute("SELECT rowid AS file_row,id,meta,length(content) AS size FROM files WHERE quote_id=?", (qid,)):
                meta = json.loads(item["meta"])
                if meta.get("supersededBy"):
                    continue
                size += item["size"]
                count += 1
                need(size <= uploads.TOTAL and count <= 1000, "单次最多 1000 个文件、1 GB，请分批导出。")
                prefix = "" if folder == "original" else clean(card[folder]) + "/"
                name = prefix + str(count).zfill(3) + "_" + clean(meta["name"])
                if hasattr(db, "blobopen"):
                    with db.blobopen("files", "content", item["file_row"], readonly=True) as source, archive.open(name, "w") as target:
                        shutil.copyfileobj(source, target, length=uploads.CHUNK)
                else:
                    content = db.execute("SELECT content FROM files WHERE quote_id=? AND id=?", (qid, item["id"])).fetchone()[0]
                    archive.writestr(name, content)
            if count > prior_count:
                ledger.log(db, qid, "导出附件", "", str(count - prior_count)+" 个")
    need(count, "未发现可导出的原始附件。")
    stream.flush()
    return stack.enter_context(mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ))



def import_attachments(db, company, state, data):
    """Preview by filename stem. Add originals through the same revisioned line writer as sales."""
    from workbench import add_originals
    organization.fields(data, {"action", "apply", "items", "field", "match", "files"})
    field = organization.one(data.get("field"), ("source1", "source2", "source3", "source4"), "原始资料字段")
    match = organization.one(data.get("match"), ("code", "subject", "customer", "id"), "匹配字段")
    apply = data.get("apply") is True
    files = data.get("files")
    need(type(files) is list and 0 < len(files) <= 1000, "一次请选择 1 至 1000 个附件。")
    by_stem = {}
    for qid, revision in selection(data):
        row = read_row(db, company, qid)
        info = describe(db, row)
        stem = str(info.get(match) or "").strip().casefold()
        by_stem.setdefault(stem, []).append((row, info, revision))
    results, pending, counts, seen = [], {}, {}, set()
    total = 0
    for i, f in enumerate(files):
        organization.fields(f, {"name", "size", "content", "token", "line"})
        result = {"line": i+1, "status": "skipped"}
        results.append(result)
        try:
            name, size = upload_info(f)
            result["name"] = name
            matches = by_stem.get(Path(name).stem.strip().casefold(), [])
            need(matches, "文件名没有匹配的报价。")
            need(len(matches) == 1, "匹配到多条数据，请使用报价编号或 data_id。")
            row, info, version = matches[0]
            qid = row["id"]
            need(info["owned"] and info["editable"], "只能给本人可编辑的草稿导入附件。", 403)
            need(version == info["revision"], "报价已变化，请刷新后重试。", 409)
            lines = list(db.execute("SELECT id,revision,seed FROM lines WHERE quote_id=? ORDER BY ordinal", (qid,)))
            need(lines, "报价没有可关联的明细。")
            result.update(code=row["code"], choices={l["id"]:str(n+1)+" · "+json.loads(l["seed"]).get("name","")
                                                     for n,l in enumerate(lines)})
            stamp = staff_directory.digest([qid, version, field, match, name, size])
            need(not apply or f.get("token") == stamp, "附件或匹配数据已变化，请重新预览。", 409)
            existing = [json.loads(r["meta"]) for r in db.execute("SELECT meta FROM files WHERE quote_id=?", (qid,))]
            active = [r for r in existing if not r.get("supersededBy") and r.get("sourceField", "source1") == field]
            need(len(active) + counts.get(qid, 0) < 10, "此报价的该字段最多存放 10 个文件。")
            ident = (qid, name.casefold())
            need(ident not in seen and all(r["name"].casefold() != ident[1] for r in active),
                 "该字段已有同名附件，请先核对。")
            if apply:
                lid = organization.one(f.get("line"), result["choices"], "报价明细")
                line = next(l for l in lines if l["id"] == lid)
                content = uploaded_bytes(f, size)
                batch = pending.setdefault((qid,lid), dict(revision=line["revision"], files=[], parts={}, results=[]))
                part = str(i)
                batch["parts"][part] = content
                batch["files"].append({"part":part, "name":name})
                batch["results"].append(result)
            total += size
            seen.add(ident)
            counts[qid] = counts.get(qid, 0)+1
            result.update(status="ready", token=stamp)
        except Problem as error:
            result.update(reason=error.message)
    need(total <= uploads.TOTAL, "附件合计不得超过 1 GB，请分批。")
    for (qid,lid), batch in pending.items():
        original = {r[0] for r in db.execute("SELECT id FROM files WHERE quote_id=?", (qid,))}
        add_originals(db, qid, lid, dict(revision=batch["revision"], files=batch["files"]), batch["parts"])
        for f in db.execute("SELECT id,meta FROM files WHERE quote_id=? AND line_id=?", (qid,lid)).fetchall():
            if f["id"] not in original:
                meta = dict(json.loads(f["meta"]), sourceField=field)
                db.execute("UPDATE files SET meta=? WHERE id=?", (encoded(meta), f["id"]))
        ledger.log(db, qid, "导入附件", "", f"项目原始资料{field[-1]} · {len(batch['files'])} 个")
        for result in batch["results"]:
            result["status"] = "applied"
    return dict(items=results)


def print_event(db, company, state, data):
    organization.fields(data, {"action", "items", "kind"})
    kind = organization.one(data.get("kind"), ("系统打印", "自定义模板", "二维码"), "打印类型")
    ids = []
    for qid, revision in selection(data):
        row = read_row(db, company, qid)
        need(describe(db, row)["revision"] == revision, "记录已更新，请刷新后重新选择。", 409)
        ids.append(qid)
    for qid in ids:
        ledger.log(db, qid, "批量打印模板", "", kind + " · 生成打印预览")
    return dict(count=len(ids))

def import_changes(db, company, state, data):
    """Match on quote code. Re-resolve every row before writing, under the management transaction."""
    from workbench import register
    from uuid import UUID, uuid5
    organization.fields(data, {"action", "mode", "batch", "rows", "apply", "costing", "validate"})
    mode = organization.one(data.get("mode"), ("create", "update", "upsert"), "导入方式")
    costing = string(data.get("costing"), 80)
    if costing:
        need(mode != "update", "更新已有数据不能触发流程。")
        need(costing in members.candidates(db, state, resource(db, company), "costing"),
             "请选择当前组织中已授权的核算人员。", 409)
    strict = data.get("validate") is True
    batch = uid(data.get("batch"))
    rows = data.get("rows")
    jobs.check(data)
    apply = data.get("apply") is True
    codes, lines, matched_ids = set(), set(), set()
    results, updates, additions = [], [], {}
    for raw in rows:
        organization.fields(raw, EDIT | {"line", "customer", "code", "data_id", "product", "unit", "quantity", "skip", "token", "newCode"})
        line = raw.get("line")
        need(type(line) is int and 1 < line <= 1_048_576 and line not in lines, "Excel 行号无效。")
        lines.add(line)
        result = dict(line=line, status="skipped")
        results.append(result)
        if apply and raw.get("skip") is True:
            result.update(reason="未纳入本次确认。")
            continue
        try:
            code = string(raw.get("code"), 16).strip().upper()
            result.update(code=code)
            ident = string(raw.get("data_id"), 60)
            need(code or ident or mode != "update", "更新数据需要 data_id 或报价编号。")
            need(not ident or mode != "create", "新增报价请勿指定已有 data_id。")
            need(mode == "create" or not raw.get("newCode"), "此模式不能重新生成编号。")
            need(not code or re.fullmatch(r"S[0-9]{1,15}", code), "报价编号格式无效。")
            need(mode == "create" or not code or code not in codes, "本次导入已有相同编号，请合并后再导入。")
            codes.add(code)
            if ident:
                matched = db.execute("SELECT id, code FROM quotes WHERE company=? AND id=?", (company, uid(ident))).fetchone()
                need(matched, "data_id 对应的报价不存在。")
                need(not code or code == matched["code"], "data_id 与报价编号不一致。")
                result["code"] = matched["code"]
            else:
                matched = code and db.execute("SELECT id FROM quotes WHERE company=? AND code=?", (company, code)).fetchone()
            if mode == "create":
                matched = None
            if matched:
                need(matched["id"] not in matched_ids, "本次已匹配此报价，请合并重复行。")
                matched_ids.add(matched["id"])
            values = header_patch({k: raw[k] for k in sorted(EDIT) if raw.get(k) not in ("", None)})
            if not matched:
                need(mode != "update", "未找到该编号的报价。")
                request = str(uuid5(UUID(batch), f"{company}/{db.owner}/{line}"))
                need(not db.execute("SELECT 1 FROM quotes WHERE id=?", (request,)).fetchone(),
                     "此行已导入，请刷新核对。")
                result.update(operation="新增")
                additions[line] = (raw, values, result, request)
                continue
            result.update(operation="更新")
            record = read_row(db, company, matched["id"])
            need(record["owner"] == db.owner, "仅可更新本人的报价草稿。", 403)
            editable(db, record)
            current = describe(db, record)
            customer = string(raw.get("customer"), 500).strip()
            need(not customer or customer.casefold() == current["customer"].casefold(), "客户全称与原报价不符。")
            patch = {k: v for k, v in values.items() if v != current.get(k)}
            need(patch, "没有可更新的非空字段。")
            item = dict(id=record["id"], revision=current["revision"])
            token = staff_directory.digest([batch, line, mode, item, values, customer, ident, code])
            need(not apply or token == raw.get("token"), "数据已变化，请重新预览。", 409)
            result.update(status="ready", token=token, before={k: current.get(k, "") for k in patch}, after=patch)
            updates.append((result, item, patch))
        except Problem as error:
            result.update(reason=error.message)
    # Use the same customer, line and number checks as a normal Excel import.
    if additions:
        preview = ledger.import_rows(db, company, dict(batch=batch, rows=[a[0] for a in additions.values()]), register, limit=jobs.MAX_ROWS)
        confirmed = []
        for check in preview["items"]:
            raw, values, result, request = additions[check["line"]]
            if check["status"] != "ready":
                result.update(reason=check.get("reason", "无法新增。"))
                continue
            token = staff_directory.digest([mode, check["token"], values, costing, bool(raw.get("newCode"))])
            result.update(duplicate=check.get("duplicate", False))
            if apply and token != raw.get("token"):
                result.update(reason="新增内容或编号已变化，请重新预览。")
                continue
            result.update(status="ready", token=token)
            confirmed.append(dict(raw, token=check["token"]))
        if apply and confirmed:
            created = ledger.import_rows(db, company, dict(batch=batch, rows=confirmed, apply=True), register, limit=jobs.MAX_ROWS)
            for saved in created["items"]:
                _, values, result, request = additions[saved["line"]]
                result.update(saved)
                if saved["status"] == "applied":
                    original = json.loads(read_row(db, company, request)["header"])
                    original.update(values)
                    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(original), request))
                    if costing:
                        members.assignment(db, state, resource(db, company, request), dict(costing=costing))
                        ledger.log(db, request, "导入触发流程", "", "待核算")
                    routing.on_create(db, company, state, request)
    if apply and strict:
        need(all(raw.get("skip") is True or item["status"] in ("ready", "applied")
                 for raw, item in zip(rows, results)), "数据校验未通过，本批未写入，请重新预览。", 409)
    if apply:
        for result, item, patch in updates:
            edit(db, company, state, dict(items=[item], values=patch))
            result.update(status="applied")
    return dict(items=results)

def comment(db, company, state, data):
    return quote_discussion.discussion(db, state, read_row(db, company, data.get("id")), data)


def serve(handler, route, origin, company):
    with ExitStack() as stack:
        return respond(handler, route, origin, company, stack)


def respond(handler, route, origin, company, stack):
    need(staff_directory.available(handler), "请从组织管理进入报价管理。", 403)
    token = accounts.read_token(handler.headers.get("Cookie"))
    need(accounts.is_password_session(token), "请使用管理员账号和密码重新登录。", 403)
    need(handler.command in ("GET", "POST"), "不支持的操作。", 405)
    upload = route.query == "upload=1"
    batch = route.query == "batch=1"
    chunk = route.query == "chunk=1"
    limit = 64 if batch else 34 if upload else 6 if chunk else 1
    data = handler.workspace_post(origin, limit=limit*1024*1024) if handler.command == "POST" else None
    if batch:
        need(data and data.get("action") in ("importChanges", "workbook", "queueImport", "edit"), "仅用于批量读写报价。")
    pending = None
    if upload:
        need(data and data.get("action") in ("importAttachments", "create", "comment", "saveOffice", "previewOffice"), "仅用于原始资料上传。")
    with closing(handler.connect_workspace()) as db, db:
        db.execute("BEGIN IMMEDIATE" if not chunk and data is not None and data.get("action") != "workbook" else "BEGIN")
        need(accounts.session_account(db, token) == db.principal, "登录状态已变化，请重新登录。", 403)
        sync = getattr(handler.server, "history_sync", None)
        if sync and (sync.company != company or sync.path != handler.server.db_path):
            sync = None
        owner = (handler.server.db_path, company, db.owner)
        if chunk:
            need(data, "请选择上传内容。")
            result = uploads.transfer(owner, data)
        elif data is None:
            params = parse_qs(route.query)
            if "historySync" in params:
                need(db.principal.role == "admin", "仅管理员可查看历史同步进度。", 403)
                need(sync, "本机尚未绑定历史报价来源。", 409)
                result = sync.status()
            elif "historyRows" in params:
                from quote_history_import import attachment, list_rows
                need(db.principal.role=="admin","只有管理员可核对历史报价。",403)
                if "file" in params:
                    return handler.reply_file(*attachment(db, company, params["historyRows"][0], params["file"][0]))
                if "revision" in params:
                    version = params["revision"][0]
                    need(version.isascii() and version.isdigit() and len(version) <= 9, "版本号无效。")
                    result = list_rows(db, company, params["historyRows"][0], int(version))
                else:
                    result = list_rows(db, company)
                    result["sync"] = sync.status() if sync else None
            elif "graph" in params:
                result = graph.settings(db,company,staff_business.verified_state(handler.server.db_path))
            elif "office" in params:
                result = office.options(db, company)
            elif "rules" in params:
                result = routing.options(db, company, staff_business.verified_state(handler.server.db_path))
            elif "outputs" in params:
                result = routing.outputs(db, company, params.get("id", [""])[0])
            elif "jobs" in params:
                result = jobs.jobs(db, company, params.get("job", [""])[0])
            elif "cover" in params:
                row = read_row(db, company, params["cover"][0])
                need(row["owner"] == db.owner, "没有封面访问权限。", 403)
                return members.reply_cover(handler, db, row, params)
            elif "comments" in params:
                row = read_row(db, company, params["comments"][0])
                if "file" in params:
                    return handler.reply_file(*quote_discussion.attachment(db, row, params["file"][0]))
                result = quote_discussion.discussion(db, staff_business.verified_state(handler.server.db_path),
                                                     row, before=params.get("before", [""])[0])
            elif "id" in params:
                result = describe(db, read_row(db, company, params["id"][0]), detail=True)
            elif "options" in params:
                result = options(db, company, staff_business.verified_state(handler.server.db_path))
            else:
                ids = db.execute("SELECT id FROM quotes WHERE company=? ORDER BY rowid DESC", (company,))
                result = dict(records=[describe(db, read_row(db, company, r[0])) for r in ids])
                routing.project_tree(db, result["records"])
        elif data.get("action") == "syncHistory":
            need(db.principal.role == "admin", "仅管理员可同步历史报价。", 403)
            need(not route.query and set(data) == {"action"}, "同步范围固定，不接收自选记录或地址。")
            need(sync, "本机尚未绑定历史报价来源。", 409)
            result = sync.start(db.principal, token)
        elif batch and data.get("action") == "workbook":
            result = jobs.workbook(data)
        elif batch and data.get("action") == "queueImport":
            state = staff_business.verified_state(handler.server.db_path)
            data["action"] = "importChanges"
            pending = jobs.start(db, company, data)
            result = dict(job=pending)
        else:
            state = staff_business.verified_state(handler.server.db_path)
            handlers = {"comment": comment, "readComments": comment, "create": create, "edit": edit, "flow": workflow,
                        "graph": graph.configure,
                        "saveOffice": office.handle, "previewOffice": office.handle,
                        "removeOffice": office.handle, "renderOffice": office.handle,
                        "purge": purge, "setParent": routing.set_parent, "saveRules": routing.save,
                        "previewRules": routing.preview, "task": routing.handle_task,
                        "attachments": attachments, "importChanges": import_changes,
                        "importAttachments": import_attachments, "printEvent": print_event}
            action = organization.one(data.get("action"), handlers, "报价操作")
            receipt = jobs.start(db, company, data) if (batch and action == "importChanges" and data.get("apply") is True) else None
            if action in ("create", "importAttachments") and "upload" in data:
                need(upload and (action == "create" or data.get("apply") is True), "请先核对附件。")
                with uploads.consume(owner, data):
                    result = handlers[action](db, company, state, data)
            elif action == "attachments":
                result = attachments(db, company, state, data, stack)
            else:
                result = handlers[action](db, company, state, data)
            if receipt:
                jobs.finish(db, receipt, result)
            need(staff_business.verified_state(handler.server.db_path) == state,
                 "组织权限已变化，请重新核对。", 409)
    if data and data.get("action") == "renderOffice":
        return handler.reply_file(*result)
    if pending:
        jobs.launch(handler.server.db_path, company, handler.principal, token, state, pending, data)
    if isinstance(result, (bytes, mmap.mmap)):
        return handler.reply_file("报价附件.zip", result)
    return handler.reply(200, encoded(result).encode())
