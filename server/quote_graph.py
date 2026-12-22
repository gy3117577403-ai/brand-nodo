"""Versioned approval graphs for organization-bound quote reviews.

The quote ledger retains authority over pricing, revision, issue and dispatch. A graph
can only replace the review segment, never create a formal quote itself.
"""
import json
import re

import accounts
import organization
import quote_ledger as ledger
import quote_routing as routing
from workspace_common import encoded, need, string

SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_graph_head(
    company TEXT PRIMARY KEY, revision INTEGER NOT NULL, active INTEGER NOT NULL, draft TEXT);
CREATE TABLE IF NOT EXISTS quote_graph_versions(
    company TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL, published TEXT NOT NULL,
    author TEXT NOT NULL, PRIMARY KEY(company,version));
CREATE TABLE IF NOT EXISTS quote_graph_cases(
    quote_id TEXT PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE, version INTEGER NOT NULL,
    node TEXT NOT NULL, visit INTEGER NOT NULL, original TEXT NOT NULL, path TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS quote_graph_signers(
    quote_id TEXT REFERENCES quote_graph_cases(quote_id) ON DELETE CASCADE, actor TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(quote_id,actor));
CREATE INDEX IF NOT EXISTS quote_graph_tasks ON quote_graph_signers(actor,done,quote_id);
CREATE TABLE IF NOT EXISTS quote_graph_log(
    id INTEGER PRIMARY KEY, quote_id TEXT REFERENCES quotes(id) ON DELETE CASCADE, version INTEGER NOT NULL,
    visit INTEGER NOT NULL, node TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
    action TEXT NOT NULL, note TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS quote_graph_events ON quote_graph_log(quote_id,id);
"""
MODES = dict(single="常规审批", all="会签", any="或签")
KINDS = ("start", "review", "cc", "end")
METHODS = ("order", "condition", "manual")


def head(db, company):
    row = db.execute("SELECT revision,active,draft FROM quote_graph_head WHERE company=?", (company,)).fetchone()
    return dict(revision=row[0], active=row[1], draft=json.loads(row[2]) if row[2] else None) if row else dict(
        revision=0, active=3, draft=None)


def version(db, company, number):
    row = db.execute("SELECT body FROM quote_graph_versions WHERE company=? AND version=?", (company,number)).fetchone()
    need(row, "原审批版本不存在，已停止流转。", 409)
    return json.loads(row[0])


def settings(db, company, state):
    versions = [dict(version=r[0], published=r[1], author=r[2], graph=json.loads(r[3])) for r in db.execute(
        "SELECT version,published,author,body FROM quote_graph_versions WHERE company=? ORDER BY version DESC",
        (company,))]
    cfg = routing.options(db, company, state)
    return dict(**head(db,company), versions=versions, modes=MODES, people=cfg["people"],
                reviewers=cfg["assignees"]["reviewer"], audiences=cfg["audiences"],
                dynamic=routing.DYNAMIC, fields={k:v for k,v in routing.FIELDS.items() if k!="opinion"},
                operators=routing.OPERATORS, numbers=routing.NUMBERS)


def identifier(value):
    need(isinstance(value,str) and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{0,55}",value), "节点或连线标识无效。")
    return value


def check(db, state, graph, *, publish):
    organization.fields(graph, {"name","nodes","edges"})
    title = string(graph.get("name"),60)
    nodes,edges = graph.get("nodes"),graph.get("edges")
    need(title and type(nodes) is list and 2<=len(nodes)<=42 and type(edges) is list and len(edges)<=100,
         "请填写流程名称，最多 40 个中间节点和 100 条连线。")
    members = routing.people(db,state)
    reviewers = routing.operators(db,members)["reviewer"]
    audiences = routing.audiences(state)
    vertices,links = {},{}
    for raw in nodes:
        organization.fields(raw, {"id","type","name","mode","targets","method","back","copies","x","y"})
        key, kind = identifier(raw.get("id")),organization.one(raw.get("type"),KINDS,"节点类型")
        name = string(raw.get("name"),40)
        need(key not in vertices and name and (kind==key if kind in ("start","end") else key not in ("start","end")),
             "请核对节点名称、起点、终点和重复标识。")
        node = dict(id=key,type=kind,name=name,method=organization.one(raw.get("method","order"),METHODS,"流转方式"),
                    mode=organization.one(raw.get("mode","single"),MODES,"审批方式"),
                    back=organization.one(raw.get("back","sales"),("sales","previous","cost","rules"),"退回方式"))
        for pos in ("x","y"):
            coordinate=raw.get(pos,0)
            need(type(coordinate) is int and 0<=coordinate<=10000,"节点位置超出画布。")
            node[pos]=coordinate
        for prop in ("targets","copies"):
            targets = raw.get(prop,[])
            need(type(targets) is list and len(targets)<=50 and all(isinstance(t,str) and 0<len(t)<=120 for t in targets),
                 "请核对节点成员。")
            node[prop]=list(dict.fromkeys(targets))
            if not publish:
                continue
            for target in node[prop]:
                if prop=="targets" and kind=="review":
                    need(target in reviewers or target in audiences or target in ("manager","original"),
                         name+" 的审批人已失效或没有审批资格。")
                else:
                    need(target in members or target in audiences or target in routing.DYNAMIC,
                         name+" 的抄送人已失效。")
        if publish and kind in ("review","cc"):
            need(node["targets"],name+" 尚未指定负责人。")
            if kind=="cc":
                need(node["method"]!="manual","抄送节点自动执行，不能要求收件人手选分支。")
            elif node["mode"]=="single":
                need(len(node["targets"])==1,"常规审批仅能指定一位负责人，多人请用会签或或签。")
        vertices[key]=node
    need("start" in vertices and "end" in vertices, "必须保留送审和批准出口。")
    outgoing={k:[] for k in vertices}
    for raw in edges:
        organization.fields(raw,{"id","from","to","name","mode","conditions"})
        edge_id = identifier(raw.get("id"))
        src,dst = identifier(raw.get("from")),identifier(raw.get("to"))
        need(src in vertices and dst in vertices and src!="end" and dst!="start" and src!=dst and edge_id not in links,
             "连线起止节点或标识无效。")
        need(not any(e["to"]==dst for e in outgoing[src]), "两个节点之间已存在这条连线。")
        rule = dict(name="分支",event="submit",op="manual",mode=raw.get("mode","all"),conditions=raw.get("conditions",[]))
        checked=routing.checked(db,state,[rule])[0]
        edge={"id":edge_id, "from":src, "to":dst, "name":string(raw.get("name"),60) or vertices[dst]["name"],
              "mode":checked["mode"],"conditions":checked["conditions"]}
        outgoing[src].append(edge)
        links[edge_id]=edge
    if publish:
        for key,node in vertices.items():
            choices=outgoing[key]
            need(key=="end" or choices,node["name"]+" 缺少出线。")
            if node["method"]=="order":
                need(len(choices)<=1 and not any(e["conditions"] for e in choices),
                     node["name"]+" 需要改为条件流转或手动选择分支。")
            elif node["method"]=="condition":
                need(all(edge["conditions"] for edge in choices[:-1]),"无条件分支只能排在最后。")
            elif node["method"]=="manual":
                need(len({e["name"] for e in choices})==len(choices),"手动分支的名称不能重复。")
        visited=set()
        def walk(key, seen, reviewed):
            need(key not in seen, "正向连线不能形成循环，请使用节点退回设置。")
            if (key,reviewed) in visited:
                return
            visited.add((key,reviewed))
            need(key!="end" or reviewed, "所有批准路径至少要经过一个人工审批节点。")
            for edge in outgoing[key]:
                walk(edge["to"],seen|{key},reviewed or vertices[key]["type"]=="review")
        walk("start",set(),False)
        need(set(vertices)=={k for k,_ in visited}, "存在无法从提交审批到达的节点。")
    return dict(name=title,nodes=list(vertices.values()),edges=list(links.values()))


def configure(db, company, state, data):
    current=head(db,company)
    need(db.principal.role=="admin","只有管理员可配置报价流程。",403)
    organization.fields(data, {"action","command","revision","graph","version"})
    need(type(data.get("revision")) is int and data["revision"]==current["revision"], "流程版本已变化，请重新打开。",409)
    command=organization.one(data.get("command"),("draft","publish","activate","discard","check"),"流程操作")
    active,draft=current["active"],current["draft"]
    if command in ("draft","publish","check"):
        body=check(db,state,data.get("graph"),publish=command!="draft")
        if command=="check":
            return dict(valid=True)
        if command=="draft":
            draft=body
        else:
            active=db.execute("SELECT COALESCE(MAX(version),3)+1 FROM quote_graph_versions WHERE company=?",
                              (company,)).fetchone()[0]
            db.execute("INSERT INTO quote_graph_versions VALUES(?,?,?,?,?)",
                       (company,active,encoded(body),ledger.timestamp(),db.principal.name))
            draft=None
    elif command=="activate":
        active=data.get("version")
        need(type(active) is int and active>=3,"请选择已发布的版本。")
        if active!=3:
            check(db,state,version(db,company,active),publish=True)
    else:
        draft=None
    db.execute("INSERT OR REPLACE INTO quote_graph_head VALUES(?,?,?,?)",
               (company,current["revision"]+1,active,encoded(draft) if draft else None))
    accounts.audit(db,db.owner,dict(draft="保存流程草稿",publish="发布报价流程",activate="切换报价流程",
                  discard="放弃流程草稿")[command],str(active))
    return head(db,company)


def instance(db,key):
    row=db.execute("SELECT * FROM quote_graph_cases WHERE quote_id=?",(key,)).fetchone()
    if row:
        return {**dict(row),"path":json.loads(row["path"])}


def participants(db,key,*,pending=True):
    sql="SELECT actor FROM quote_graph_signers WHERE quote_id=?"
    return [r[0] for r in db.execute(sql+(" AND done=0" if pending else "")+" ORDER BY rowid",(key,))]


def node_of(graph,key):
    return next(n for n in graph["nodes"] if n["id"]==key)


def available(graph,node,values):
    result=[]
    for edge in graph["edges"]:
        if edge["from"]!=node["id"]:
            continue
        check=all if edge["mode"]=="all" else any
        if not edge["conditions"] or check(routing.matches(c,values) for c in edge["conditions"]):
            result.append(edge)
    return result


def branches(graph,node,values):
    if node["method"]!="manual":
        return []
    choices=available(graph,node,values)
    need(choices,"当前数据没有可选分支，请联系管理员。",409)
    return [dict(id=e["id"],name=e["name"]) for e in choices]


def next_edge(graph,node,values,choice):
    edges=available(graph,node,values)
    need(edges, node["name"]+" 没有符合条件的出线，已停止流转。",409)
    if node["method"]=="manual":
        chosen=next((e for e in edges if e["id"]==choice),None)
        need(chosen,"请选择本次可用的分支。",409)
        return chosen
    need(not choice,"当前节点不允许指定分支。",409)
    return edges[0]


def submit_options(db, row, amount):
    company=row["company"]
    current=head(db,company)
    number=current["active"]
    if number==3:
        return {}
    graph=version(db,company,number)
    return dict(graphVersion=number,branches=branches(graph,node_of(graph,"start"),routing.context(db,row,amount=amount)))


def public(db,row,*,admin=False,can_review=False,show_people=False):
    case=instance(db,row["id"])
    if not case:
        return {}
    key=case["quote_id"]
    graph=version(db,row["company"],case["version"])
    node=node_of(graph,case["node"])
    waiting=participants(db,key)
    total=len(participants(db,key,pending=False))
    result=dict(name=node["name"],version=case["version"],mode=MODES[node["mode"]],remaining=len(waiting),
                total=total,done=total-len(waiting))
    if show_people or admin:
        result["pending"]=[r[0] for r in db.execute("""SELECT a.name FROM quote_graph_signers s JOIN office_accounts a
                           ON s.actor=a.id WHERE quote_id=? AND s.done=0 ORDER BY s.rowid""",(key,))]
    if can_review and (node["mode"]!="all" or len(waiting)==1) and node["method"]=="manual":
        result["branches"]=[dict(id=e["id"],name=e["name"]) for e in available(graph,node,routing.context(db,row))]
        result["manual"]=True
    if admin:
        result["trail"]=[dict(r) for r in db.execute("""SELECT node,visit,at,actor,action,note FROM quote_graph_log
            WHERE quote_id=? ORDER BY id DESC""",(key,))]
    return result


def log(db,case,node,action,note=""):
    db.execute("""INSERT INTO quote_graph_log(quote_id,version,visit,node,at,actor,action,note)
               VALUES(?,?,?,?,?,?,?,?)""",(case["quote_id"],case["version"],case["visit"],node["name"],
                                          ledger.timestamp(),db.principal.name,action,note))
    ledger.log(db,case["quote_id"],action,"",node["name"]+(" · "+note if note else ""))


def update_case(db,case):
    db.execute("INSERT INTO quote_graph_cases VALUES(?,?,?,?,?,?) ON CONFLICT(quote_id) DO UPDATE SET "
               "version=excluded.version,node=excluded.node,visit=excluded.visit,original=excluded.original,path=excluded.path",
               (case["quote_id"],case["version"],case["node"],case["visit"],case["original"],encoded(case["path"])))


def set_reviewer(db,key,actor):
    db.execute("""INSERT INTO quote_member_work(quote_id,reviewer) VALUES(?,?)
                  ON CONFLICT(quote_id) DO UPDATE SET reviewer=excluded.reviewer,revision=revision+1""",(key,actor))


def assignees(db,state,row,case,node,resource):
    from quote_members import candidates
    allowed=candidates(db,state,resource,"reviewer")
    links=staff_links(db,state)
    selected=[]
    for target in node["targets"]:
        if target=="original":
            actor=case["original"] or (next(iter(allowed)) if len(allowed)==1 else "")
            need(actor, node["name"]+" 需要本单指定审批人，请先在报价中选择或配置送审分派规则。",409)
            resolved=[actor]
        else:
            resolved=routing.resolve_targets(state,row,dict(op="cc",targets=[target]),links)
        valid=[a for a in resolved if a in allowed]
        need(valid,node["name"]+" 未找到已授权的有效审批人，请联系管理员。",409)
        selected.extend(valid)
    selected=list(dict.fromkeys(selected))
    need(selected and (node["mode"]!="single" or len(selected)==1),
         "常规审批必须恰好匹配一位有权办理的负责人。",409)
    return selected


def staff_links(db,state):
    from staff_business import verified_links
    return verified_links(db,state)[0]


def copy_to(db,state,row,case,node,targets):
    if not targets:
        return
    links=staff_links(db,state)
    resolved=routing.resolve_targets(state,row,dict(op="cc",targets=targets),links)
    valid=[a for a in resolved if routing.allowed_recipient(db,state,row,a,links)]
    note=f"送达 {len(valid)} 人，跳过 {len(resolved)-len(valid)} 人"
    run=db.execute("INSERT INTO quote_runs(quote_id,at,event,rule,operation,result) VALUES(?,?,?,?,?,?)",
                   (row["id"],ledger.timestamp(),node["name"],"流程 V"+str(case["version"]),"自动抄送",note)).lastrowid
    db.executemany("INSERT INTO quote_cc(run,recipient) VALUES(?,?)",[(run,a) for a in valid])
    log(db,case,node,"节点抄送",note)


def arrive(db,state,row,case,graph,node,resource,values):
    from quote_management import read_row
    key=row["id"]
    db.execute("DELETE FROM quote_graph_signers WHERE quote_id=?",(key,))
    while True:
        case["node"]=node["id"]
        case["visit"]+=1
        update_case(db,case)
        if node["type"]=="end":
            return "end"
        if node["type"]=="cc":
            copy_to(db,state,row,case,node,node["targets"])
            edge=next_edge(graph,node,values,None)
            log(db,case,node,"流程分支",edge["name"])
            node=node_of(graph,edge["to"])
            continue
        actors=assignees(db,state,row,case,node,resource)
        db.executemany("INSERT INTO quote_graph_signers(quote_id,actor) VALUES(?,?)",[(key,a) for a in actors])
        set_reviewer(db,key,actors[0])
        fresh=read_row(db,row["company"],key)
        log(db,case,node,"进入审批节点",MODES[node["mode"]]+" · "+str(len(actors))+" 人")
        copy_to(db,state,fresh,case,node,node["copies"])
        return "review"


def submit(db,state,row,resource,values,payload):
    graph_version=head(db,row["company"])["active"]
    selected=payload.get("graphVersion",3)
    need(type(selected) is int and selected==graph_version,"流程版本已变化，请重新确认送审。",409)
    if graph_version==3:
        need(not payload.get("branch"),"当前流程没有手动分支。",409)
        # A quote returned to sales can be re-submitted under the original rules.
        # Its previous review events remain in the audit log.
        db.execute("DELETE FROM quote_graph_cases WHERE quote_id=?", (row["id"],))
        return False
    graph=version(db,row["company"],graph_version)
    node=node_of(graph,"start")
    edge=next_edge(graph,node,values,payload.get("branch"))
    old=instance(db,row["id"])
    case=dict(quote_id=row["id"],version=graph_version,node="start",original=row["reviewer"] or "",
              visit=old["visit"]+1 if old else 1,path=[])
    update_case(db,case)
    log(db,case,node,"流程分支",edge["name"])
    copy_to(db,state,row,case,node,node["copies"])
    need(arrive(db,state,row,case,graph,node_of(graph,edge["to"]),resource,values)=="review",
         "送审必须经过人工审批。",409)
    return True


def review(db,state,row,resource,payload,opinion,decide):
    key,company=row["id"],row["company"]
    case=instance(db,key)
    pending=participants(db,key)
    if not pending:
        need(not payload.get("branch"),"当前流程没有手动分支。",409)
        return None
    need(case and db.owner in pending,"当前任务已由其他人办理。",409)
    graph=version(db,company,case["version"])
    node=node_of(graph,case["node"])
    decision=organization.one(payload.get("decision"),("approve","return"),"审批结果")
    values=routing.context(db,row)
    cents=ledger.card(db,row)["amountCents"]
    db.execute("DELETE FROM quote_review_feedback WHERE quote_id=?",(key,))
    if decision=="return":
        need(opinion and not payload.get("branch"),"请填写退回意见，退回时不能选择通过分支。")
        log(db,case,node,"节点退回",opinion)
        if node["back"]=="previous" and case["path"]:
            previous=node_of(graph,case["path"].pop())
            db.execute("INSERT OR REPLACE INTO quote_review_feedback VALUES(?,?)",(key,opinion))
            arrive(db,state,row,case,graph,previous,resource,values)
            accounts.audit(db,db.owner,"退回上一审批节点",key)
            routing.notify(db,company,state,key,"sendBack",amount=cents,opinion=opinion)
            return "backReview"
        set_reviewer(db,key,db.owner)
        decide()
        db.execute("DELETE FROM quote_graph_signers WHERE quote_id=?",(key,))
        set_reviewer(db,key,case["original"])
        case["node"]="start"
        update_case(db,case)
        event="reject"
        if node["back"]=="rules":
            if routing.route(db,company,state,key,"reject",amount=cents,opinion=opinion)=="recheck":
                event="returnCost"
        elif node["back"]=="cost":
            from quote_members import candidates
            need(row["costing_account"] in candidates(db,state,resource,"costing"),"原核算人无权办理，请先调整核算人。",409)
            db.execute("UPDATE quote_member_work SET cost_cents=NULL,cost_note='',revision=revision+1 WHERE quote_id=?",(key,))
            event="returnCost"
        routing.notify(db,company,state,key,event,opinion=opinion,amount=cents)
        return event
    if node["mode"]=="all" and len(pending)>1:
        need(not payload.get("branch"),"会签由最后一位办理人选择分支。",409)
        db.execute("UPDATE quote_graph_signers SET done=1 WHERE quote_id=? AND actor=?",(key,db.owner))
        set_reviewer(db,key,next(a for a in pending if a!=db.owner))
        log(db,case,node,"会签通过",f"另有 {len(pending)-1} 人待办理")
        accounts.audit(db,db.owner,"会签通过",key)
        return "waiting"
    edge=next_edge(graph,node,values,payload.get("branch"))
    log(db,case,node,MODES[node["mode"]]+"通过",edge["name"])
    case["path"].append(node["id"])
    step=arrive(db,state,row,case,graph,node_of(graph,edge["to"]),resource,values)
    if step=="review":
        accounts.audit(db,db.owner,"审批节点通过",key)
        routing.notify(db,company,state,key,"second")
        return "next"
    # The native quote service still checks the actor, review round, owner and final price.
    set_reviewer(db,key,db.owner)
    decide()
    routing.notify(db,company,state,key,"approve",amount=cents)
    return "approve"
