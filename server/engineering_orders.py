"""Authoritative product -> workshop revision links for accepted sales orders.

A drawing job belongs to a specific model revision. Reading the dashboard never
creates a project or dispatches CAD. Released sales selections stay immutable.
"""
import hashlib
import json
import uuid
from urllib.parse import urlencode

import engineering_cabinet as cabinet
import engineering_drawings as drawings
import engineering_order_model as model
import workspace_assets
from workspace_common import Problem, need, encoded


SCHEMA = """
CREATE TABLE IF NOT EXISTS order_engineering (
    project TEXT PRIMARY KEY REFERENCES engineering_model_projects(id),
    company TEXT NOT NULL, number TEXT NOT NULL, task TEXT NOT NULL, line INTEGER NOT NULL,
    source TEXT NOT NULL, version TEXT NOT NULL, started TEXT NOT NULL,
    pending INTEGER NOT NULL DEFAULT 1, priority TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
    assembly INTEGER, holes INTEGER, mode TEXT, checked INTEGER, seal TEXT,
    UNIQUE(company,number,task,line), UNIQUE(company,number,task,source),
    FOREIGN KEY(company,number) REFERENCES order_work(company,number)
);
CREATE TABLE IF NOT EXISTS order_engineering_events (
    seq INTEGER PRIMARY KEY, project TEXT NOT NULL REFERENCES order_engineering(project),
    actor TEXT NOT NULL, action TEXT NOT NULL, at TEXT NOT NULL, revision INTEGER NOT NULL, detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS order_engineering_history ON order_engineering_events(project,seq);
"""


def selections(c, task):
    import order_work
    approved = json.loads(c.approved or "{}")
    originals = order_work.approved_lines(c, approved)
    fields = {s["key"]: s.get("fields") or {} for s in approved.get("selection", ()) if s.get("key")}
    for index in task["lines"]:
        line = originals.get(index) or {}
        source = line.get("lineId")
        config = fields.get(source)
        if source and model.supported(config):
            yield index, source, config


def lookup(db, pid):
    return db.execute("SELECT * FROM order_engineering WHERE project=?", (pid,)).fetchone()


def links(c, task):
    return c.db.execute("SELECT * FROM order_engineering WHERE company=? AND number=? AND task=? ORDER BY line",
                        (c.company, c.id, task["id"])).fetchall()


def record(c, pid, revision, action, detail):
    c.db.execute("""INSERT INTO order_engineering_events(project,actor,action,at,revision,detail)
                    VALUES(?,?,?,?,?,?)""", (pid, c.actor.id, action, c.now, revision, encoded(detail)))


def provision(c, task):
    """Called in the receipt transaction, also safe for an explicitly selected active handoff."""
    import order_work
    need(c.local and task["type"] == "handoff" and task["state"] == "active" and
         task["person"] == c.actor.id and order_work.visible_task(c, task), "请由当前技术经办人接收。", 403)
    db = c.db
    existing = {item["line"]:item for item in links(c, task)}
    for index, source, config in selections(c, task):
        if row := existing.get(index):
            need(row["source"] == source and row["version"] == c.version_id, "订单来源已变更，请重新核对工程。", 409)
            db.execute("UPDATE engineering_model_projects SET member=? WHERE id=? AND member<>?",
                       (task["person"], row["project"], task["person"]))
            continue
        pid = str(uuid.uuid4())
        name = f"{c.id} · {index+1} · {c.lines[index].get('name', '')}"
        db.execute("""INSERT INTO engineering_model_projects(id,company,member,name,initial,created)
                      VALUES(?,?,?,?,?,?)""", (pid,c.company,task["person"],name,encoded(model.initial(config)),c.now))
        db.execute("""INSERT INTO order_engineering(project,company,number,task,line,source,version,started)
                      VALUES(?,?,?,?,?,?,?,?)""", (pid,c.company,c.id,task["id"],index,source,c.version_id,c.now))
        record(c, pid, 0, "accept", {"line": index, "source":source})
    return links(c, task)


def project(db, pid):
    return db.execute("SELECT * FROM engineering_model_projects WHERE id=?", (pid,)).fetchone()


def context(db, link, actor):
    import order_work
    need(actor and actor.role == "engineering", "请使用技术岗位。", 403)
    c = order_work.load(db, link["company"], actor, link["number"])
    t = order_work.get_task(c, {"ref":link["task"]})
    need(c.team == actor.team and t["person"] == actor.id and link["line"] in t["lines"]
         and c.version_id == link["version"] and order_work.visible_task(c,t), "当前工程已经转派或无权查看。", 403)
    return c,t


def active(c,t):
    return bool(c.local and c.phase == "working" and t["state"] == "active" and not c.data.get("change"))


def latest(db,pid):
    return db.execute("""SELECT revision,token,state,message,created FROM engineering_project_previews
                         WHERE task_id=? ORDER BY revision DESC LIMIT 1""", (pid,)).fetchone()


def approval_base(db, pid, item):
    """A withdrawn failed build keeps its history. Start the next review on the last working assembly."""
    preview = latest(db, pid)
    if (preview and preview["state"] == "failed" and item
            and (item.get("withdrawn") or item.get("state") in ("pending", "returned"))):
        return db.execute("""SELECT revision,token,state,message,created FROM engineering_project_previews
                             WHERE task_id=? AND state='ready' ORDER BY revision DESC LIMIT 1""",
                          (pid,)).fetchone() or preview
    return preview


def change(db,pid):
    result = db.execute("""SELECT detail FROM order_engineering_events WHERE project=? AND action='change'
                           ORDER BY seq DESC LIMIT 1""", (pid,)).fetchone()
    if not result:
        return None
    change=json.loads(result[0])
    if change["state"]=="approved":
        applied=db.execute("""SELECT revision FROM engineering_project_previews
                            WHERE task_id=? AND revision>? AND state='ready'
                            AND json_extract(payload,'$.draftVersion')=? LIMIT 1""",
                           (pid,change["revision"],change["version"])).fetchone()
        if applied:
            change.update(state="applied",appliedRevision=applied[0])
    return change


def files(db, job):
    return db.execute("""SELECT asset,filename,
                         CASE WHEN typeof(content)='text' THEN CAST(substr(content,?) AS INTEGER)
                              ELSE length(content) END AS size FROM engineering_drawing_files
                         WHERE token=? ORDER BY asset""", (len(workspace_assets.PREFIX) + 1, job["token"])).fetchall()


def allowed_asset(asset):
    return (asset in drawings.EXTRA or asset in {"bundle.zip", "step.step", "holes.csv", "bom.csv"}
            or asset.endswith((".pdf", ".dxf", ".dwg")))


def results(db, pid, job):
    result = []
    for f in files(db, job):
        if allowed_asset(f["asset"]) and f["size"]:
            url = "/api/workspace/order-work?" + urlencode({"engineeringProject":pid,
                        "revision":job["revision"], "asset":f["asset"]})
            result.append({"name": f["filename"], "url":url, "bundle":f["asset"] == "bundle.zip"})
    return sorted(result, key=lambda file: not file["bundle"])


def artifact(db, company, actor, args):
    import order_work
    pid = args["engineeringProject"][0]
    link = lookup(db,pid)
    need(link and link["company"] == company and actor.role=="engineering", "未找到工程成果。", 404)
    c = order_work.load(db,company,actor,link["number"])
    t = next((t for t in c.data.get("tasks",[]) if t["id"]==link["task"]),None)
    need(t and link["line"] in t["lines"], "该工程交接已变化。", 403)
    need((t.get("person")==actor.id and order_work.visible_task(c,t)) or order_work.supervises_task(c,t)
         or (c.phase=="technicalReview" and "approveDrawings" in order_work.fulfillment.actions(c)),
         "无权查看本次成果。", 403)
    rev = link["checked"]
    asset = args.get("asset",[""])[0]
    need(rev and link["version"] == c.version_id and str(rev)==args.get("revision",[""])[0]
         and allowed_asset(asset), "请选择已自检的修订。", 409)
    file = db.execute("""SELECT f.filename,f.content FROM engineering_drawing_files f
        JOIN engineering_drawing_jobs j ON j.token=f.token WHERE j.task_id=? AND j.workspace=1
        AND j.revision=? AND j.state='ready' AND f.asset=?""", (pid,rev,asset)).fetchone()
    need(file, "未找到当前修订的图纸。",404)
    return file["filename"],file["content"],"application/pdf" if asset.endswith(".pdf") else "application/octet-stream"


def status(c, link, include_files=False):
    pid,db = link["project"],c.db
    item = change(db,pid)
    preview = approval_base(db, pid, item)
    state = preview["state"] if preview else "waiting"
    error = link["error"]
    if link["pending"]:
        state="waiting"
    elif error:
        state="failed"
    elif state=="failed":
        error=preview["message"]
    rev = preview["revision"] if preview else 0
    ready = state=="ready"
    job = drawings.lookup(db,pid,rev,True) if ready else None
    title={"waiting":"等待建模","queued":"正在建模","failed":"建模失败","ready":"模型就绪"}[state]
    data = dict(projectId=pid,line=link["line"],name=c.lines[link["line"]].get("name",""),
                state=state,revision=rev,started=link["started"] if not preview or state=="waiting" else preview["created"],
                stage=title,error=error,assembly=ready and link["assembly"]==rev,
                holes=link["mode"] if ready and link["holes"]==rev else "",
                drawings=bool(job and job["state"]=="ready"),checked=ready and link["checked"]==rev)
    if state=="queued" and (exchange:=getattr(db,"cad_exchange",None)):
        for folder in (exchange/preview["token"],exchange/"brand-nodo-openings"/preview["token"]):
            if folder.is_dir():
                label,percent=cabinet.jobs.progress(folder,"model",cabinet.worker_json(folder/"status.json"))
                data.update(stage=label,progress=percent)
                break
    if state=="failed":
        data["canRetry"]=not db.execute("SELECT 1 FROM engineering_project_previews WHERE task_id=? AND state='ready'",(pid,)).fetchone()
    if item:
        data["change"]=item
        if item["state"] == "approved" and state == "failed":
            data["canRetry"] = True
    if include_files and data["drawings"] and data["checked"]:
        data["results"]=results(db,pid,job)
    return data


def task_info(c,t):
    if t["type"]!="handoff":
        return {}
    rows=links(c,t)
    if not rows:
        return {}
    products=[status(c,l,c.actor.role=="engineering") for l in rows]
    paused=any(q.get("pause") and q.get("status")!="resolved" for q in t.get("questions",[]))
    return {"projects":products,"canSubmit":active(c,t) and all(p["checked"] for p in products) and not paused}


def pending_review(c):
    return any((change(c.db,l["project"]) or {}).get("state")=="pending" for t in c.data.get("tasks",[])
               if t["type"]=="handoff" for l in links(c,t))


def guard(db, reference, actor, path, *, writing):
    link=lookup(db,reference)
    if link is None:
        return
    c,t=context(db,link,actor)
    if not writing:
        return
    need(path!=["delete"],"订单工程不能单独删除。",409)
    if path in (["order"],["assembly"],["bom"]):
        return
    need(active(c,t) and not link["checked"],"请先解除自检或核对当前任务状态。",409)
    request = change(db,reference) or {}
    legacy_generation = not request.get("id") and request.get("state") == "approved" and path == ["generate"]
    need(request.get("state") not in ("pending", "approved") or legacy_generation,
         "变更正在审批或应用，请先处理本次申请。",409)
    preview=latest(db,reference)
    need(preview and preview["state"]!="queued", "请等待本次建模完成。",409)


def owner_info(db,reference,actor):
    import order_work
    link=lookup(db,reference)
    c,t=context(db,link,actor)
    info=order_work.task_record(c,dict(t,**task_info(c,t)),include_customer=True)
    current=next(l for l in info["lines"] if l["index"]==link["line"])
    summary=next(p for p in info["task"]["projects"] if p["projectId"]==reference)
    selected=next((f for f in info["work"]["files"] if f["id"]==current.get("fileId")),{})
    state=summary.get("change",{}).get("state")
    edit=active(c,t) and not link["checked"] and summary["state"] in ("ready","failed")
    draft_diff = draft_summary(db,project(db,reference)) if edit else ""
    return dict(number=c.id,task=t["id"],customer=info.get("customer",""),salesperson=info.get("salesperson",""),
                projectId=reference,line=link["line"],name=summary["name"],fileId=current.get("fileId"),
                fileName=selected.get("name",""),quantity=current.get("quantity"),drawingVersion=current.get("drawingVersion"),
                config=current.get("config",{}),parts=current.get("parts",[]),products=info["task"]["projects"],
                requiresChange=bool(draft_diff), changeSummary=draft_diff,
                editable=edit and state not in ("pending","approved"),canEdit=active(c,t),
                canGenerate=edit and state=="approved" and not summary["change"].get("id"))

def seal(db,pid,rev):
    """Identify the verified archive, not a file uploaded to the handoff."""
    job=drawings.lookup(db,pid,rev,True)
    need(job and job["state"]=="ready" and job["archived_at"],"请先生成并归档本版工程图。",409)
    mesh=hashlib.sha256(cabinet.mesh_bytes(db,pid,rev,workspace=True)).hexdigest()
    need(mesh==job["model_hash"],"图纸与工程模型修订不一致，请重新出图。",409)
    manifest=json.loads(job["manifest"] or "[]")
    entries = {r["asset"]: hashlib.sha256(r["content"]).hexdigest() for r in db.execute(
        "SELECT asset,content FROM engineering_drawing_files WHERE token=? ORDER BY asset",
        (job["token"],)) if r["content"]}
    need(manifest and {"bom.csv","holes.csv","step.step","bundle.zip","revision.json",*drawings.EXTRA} <= entries.keys()
         and all(page["key"] + ".dwg" in entries for page in manifest)
         and all(page["key"] + ".dxf" in entries for page in manifest if page["category"] == "flat"),
         "本版图纸、孔位表或零件清单不完整。",409)
    return hashlib.sha256(encoded([pid,rev,mesh,job["token"],manifest,entries]).encode()).hexdigest()


def require_submission(c,t,*,review=False):
    rows=links(c,t)
    expected={i:src for i,src,_ in selections(c,t)}
    if not rows and not t.get("engineeringRequired") and "engineeringSubmission" not in t:
        return  # A handoff already received before order modelling was enabled.
    if not rows and not expected:
        return
    need(not c.data.get("change"),"订单有在途变更，暂不能交审。",409)
    need({l["line"]:l["source"] for l in rows}==expected,"部分产品仍未关联对应的订单工程。",409)
    frozen=[]
    for link in rows:
        pid=link["project"]
        p=status(c,link)
        i=link["line"]+1
        need(p["checked"] and p["assembly"] and p["holes"] and p["drawings"] and
             link["version"]==c.version_id and not project(c.db,pid)["draft"]
             and p.get("change",{}).get("state") not in ("pending","approved"),
             f"第 {i} 项请完成装配核对、开孔确认、工程出图和自检。",409)
        need(seal(c.db,pid,p["revision"])==link["seal"],f"第 {i} 项工程成果已变化，请重新自检。",409)
        frozen.append(dict(line=link["line"],projectId=pid,revision=p["revision"],seal=link["seal"]))
    if review:
        need(t.get("engineeringSubmission")==frozen,"技术成果与送审版本不一致。",409)
    else:
        t["engineeringSubmission"]=frozen


def draft_summary(db,row):
    try:
        return model.change_summary(db,row)
    except Problem:
        # Incomplete drafts are allowed. Generation always validates the actual saved selection.
        return ""


def change_needed(db,row):
    return bool(draft_summary(db,row))


def before_generate(db,row):
    link=lookup(db,row["id"])
    if not link:
        return
    edit=change(db,row["id"]) or {}
    if model.requires_change(db,row):
        need(edit.get("state")=="approved" and edit["version"]==row["draft_version"]
             and edit["summary"]==model.change_summary(db,row),"柜体规格或附件已变化，请先申请变更并等待销售确认。",409)


def decide(c,t,data):
    from engineering_inbox import decide as review
    return review(c,t,data)


def queue_approved(db, pid, item, now):
    """Persist the work in the same transaction as the final order decision."""
    need(item["state"] == "approved" and item["version"] == project(db, pid)["draft_version"],
         "审批版本已更新，请刷新。", 409)
    result = db.execute("""UPDATE order_engineering SET error='',pending=1,priority=?
                         WHERE project=? AND pending=0 AND checked IS NULL""", (now,pid))
    need(result.rowcount == 1, "这次修订已在处理，请刷新。", 409)


def _generate_approved(db, row, item, exchange):
    """The existing generator also revalidates seats, fit, linked holes and stock."""
    import engineering_projects as projects
    import workbench
    active = projects.active_model(db, row, None)
    need(active and active["revision"] == item["revision"] and row["draft"]
         and row["draft_version"] == item["version"] and model.change_summary(db,row) == item["summary"],
         "审批后配置或物料已变，请撤回并重新核对。", 409)
    args = (db, row, None, item["version"], exchange, workbench.standard_parts)
    decision = projects.generate(*args)
    need(decision and decision["state"] == "confirm", "配置已变化，请重新核对本次修订。", 409)
    projects.generate(*args, confirmation=decision["confirmation"])


def act(db,pid,actor,data):
    import order_work
    link=lookup(db,pid)
    need(link,"找不到订单工程。",404)
    c,t=context(db,link,actor)
    need(active(c,t),"请核对任务状态与在途变更。",409)
    p=status(c,link)
    action=data.get("action")
    rev=p["revision"]
    need(type(data.get("revision")) is int and data["revision"]==rev,"模型修订已发生变化，请刷新。",409)
    if action=="priority":
        db.execute("UPDATE order_engineering SET priority=? WHERE project=? AND pending=1",(c.now,pid))
        return
    need(not link["checked"] or action=="unlock","该产品已自检，请先解除自检。",409)
    row=project(db,pid)
    edit=p.get("change",{})
    if action=="retry":
        need(p["state"]=="failed","已有建模任务或模型已就绪。",409)
        need(p["canRetry"],"请从工程内修正草稿后重新生成修订。",409)
        need(edit.get("state") != "pending","请先处理本次变更。",409)
        db.execute("UPDATE order_engineering SET error='',pending=1,started=?,priority=? WHERE project=?",
                   (c.now,c.now,pid))
    elif action=="withdraw":
        need(not edit.get("id") or data.get("changeId") == edit["id"], "变更申请已更新，请刷新。", 409)
        need(edit.get("state") in ("pending","approved") and p["state"]!="queued",
             "当前没有可撤回的变更。",409)
        from engineering_inbox import withdraw
        if edit["state"] == "approved":
            need(p["state"] in ("failed", "ready"), "正在生成新修订，请稍后核对。", 409)
            db.execute("UPDATE order_engineering SET error='',pending=0 WHERE project=?", (pid,))
        return withdraw(c,t,link,edit)
    else:
        need(p["state"]=="ready","请等待当前模型生成。",409)
        need(edit.get("state") not in ("pending","approved"),"请先处理本次配置变更。",409)
        if action=="change":
            reason=order_work.required_text(data.get("reason"),1500,"变更原因")
            need(row["draft"] and row["draft_version"]==data.get("version"),"请保存并核对最新草稿。",409)
            summary=model.change_summary(db,row)
            need(summary,"没有需销售确认的配置变更。")
            from engineering_inbox import submit
            return submit(c,t,link,rev,row,summary,reason,data)
        if action=="unlock":
            db.execute("UPDATE order_engineering SET checked=NULL,seal=NULL WHERE project=?",(pid,))
        else:
            need(not row["draft"],"有暂存更改，请先生成修订或放弃草稿。",409)
            if action=="assembly":
                db.execute("UPDATE order_engineering SET assembly=? WHERE project=?",(rev,pid))
            elif action=="holes":
                mode=data.get("mode")
                need(mode in ("done","none"),"请确认孔位。")
                if mode=="none":
                    payload=db.execute("SELECT payload FROM engineering_project_previews WHERE task_id=? AND revision=?",
                                       (pid,rev)).fetchone()
                    need(not json.loads(payload[0])["parameters"].get("holes"),"本版已有技术开孔，请核对孔位。",409)
                db.execute("UPDATE order_engineering SET holes=?,mode=? WHERE project=?",(rev,mode,pid))
            elif action=="check":
                need(p["holes"] and p["assembly"],"请先核对装配与孔位。",409)
                need(not any(q.get("line")==link["line"] and q.get("status")!="resolved" and q.get("pause")
                             for q in t.get("questions",[])),"请先处理本产品暂停中的疑问。",409)
                db.execute("UPDATE order_engineering SET checked=?,seal=? WHERE project=?",(rev,seal(db,pid,rev),pid))
            else:
                raise Problem(400,"未知工程操作。")
    record(c,pid,rev,action,{"mode":data.get("mode")})


# One transient coordinator per server. Heavy modelling is performed by the
# existing subprocess scheduler; the database and the CAD token survive restart.
def dispatch(db, exchange, cad_root, limit=2):
    import order_work
    import logging
    from types import SimpleNamespace
    with db:
        db.execute("BEGIN IMMEDIATE")
        busy=db.execute("""SELECT p.task_id FROM engineering_project_previews p
                           JOIN order_engineering l ON l.project=p.task_id WHERE p.state='queued'""").fetchall()
        capacity=max(0,limit-len(busy))
        todo=db.execute("""SELECT * FROM order_engineering WHERE pending=1
                         ORDER BY priority DESC,started,line LIMIT ?""",(capacity,)).fetchall()
        for link in todo:
            pid=link["project"]
            error=""
            db.execute("SAVEPOINT order_model")
            try:
                source=db.execute(order_work.SOURCE+" AND o.id=?",(link["company"],link["number"])).fetchone()
                row=project(db,pid)
                case=order_work.Order(db,link["company"],SimpleNamespace(id=row["member"],role="engineering",
                    team=source["team"]),source,{})
                task=next((t for t in case.data["tasks"] if t["id"]==link["task"]),None)
                need(task and active(case,task) and task["person"]==row["member"] and
                     case.version_id==link["version"], "当前交接已变更，请重新核对。",409)
                config=next((f for i,k,f in selections(case,task) if i==link["line"] and k==link["source"]),None)
                need(config,"未找到订单批准配置。",409)
                item = change(db,pid)
                if item and item["state"] == "approved":
                    _generate_approved(db,row,item,exchange)
                else:
                    model.enqueue(db,row,config,exchange)
            except Exception as exc:
                db.execute("ROLLBACK TO order_model")
                if isinstance(exc,Problem):
                    error=exc.message
                else:
                    logging.exception("Cannot queue order model %s",pid)
                    error="无法建立订单模型，请核对工程配置后重试。"
            finally:
                db.execute("RELEASE order_model")
            db.execute("UPDATE order_engineering SET pending=0,error=? WHERE project=?", (error,pid))
    queued=db.execute("""SELECT p.task_id FROM engineering_project_previews p JOIN order_engineering l
                      ON l.project=p.task_id WHERE p.state='queued'""").fetchall()
    for row in queued:
        preview=cabinet.previews(db,row[0],workspace=True)[0]
        cabinet.synchronize(db,preview,exchange,cabinet.worker_state(exchange),workspace=True,cad_root=cad_root)
    return bool(queued or db.execute("SELECT 1 FROM order_engineering WHERE pending=1").fetchone())


def coordinator(path,exchange,cad_root,connect):
    import logging
    import threading
    from contextlib import closing
    lock=threading.Lock()
    wake=threading.Event()
    running=False

    def work():
        nonlocal running
        while True:
            wake.clear()
            try:
                with closing(connect(path)) as db:
                    more=dispatch(db,exchange,cad_root)
            except Exception:
                logging.exception("Failed to dispatch an order model")
                more=True
            with lock:
                if not more and not wake.is_set():
                    running=False
                    return
            wake.wait(2.0)

    def start():
        nonlocal running
        if not exchange:
            return
        with lock:
            wake.set()
            if not running:
                running=True
                threading.Thread(target=work,name="order-cabinet",daemon=True).start()
    return start
