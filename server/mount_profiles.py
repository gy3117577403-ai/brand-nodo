"""Declarative material rules. A version is always addressed by item, door and revision.
Physical seats, quantity dependencies and proposed features have independent meanings.
"""
from copy import deepcopy
import math

from workspace_common import need, Problem
import mount_editions as editions

EMPTY = dict(sizes=[], links=[], holes=[])
AUTOMATIC = {"required", "follow", "fastener"}
AXES = ("width", "height", "depth")
SOURCES = (*AXES, "fixed", "faceWidth", "faceHeight")


def number(value, low=0, high=10000):
    return type(value) in (float, int) and low <= value <= high and math.isfinite(value)


def whole(value, high):
    return type(value) is int and 1 <= value <= high


def polygon(points):
    need(type(points) is list and 3 <= len(points) <= 32 and
         all(type(p) is list and len(p)==2 and all(number(q,-5000,5000) for q in p) for p in points),
         "异形孔需 3–32 个有效轮廓点。")
    need(len({tuple(p) for p in points}) == len(points), "轮廓点不可重复。")

    def cross(a,b,c):
        return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])

    edges = list(zip(points, points[1:] + points[:1]))
    need(abs(sum(cross([0,0],a,b) for a,b in edges)) > 0, "轮廓没有面积。")
    for i,(a,b) in enumerate(edges):
        for c,d in edges[i+1:]:
            if b == c or d == a:
                continue
            if any(max(a[k], b[k]) < min(c[k],d[k]) or max(c[k],d[k]) < min(a[k],b[k]) for k in (0,1)):
                continue
            need(cross(a,b,c)*cross(a,b,d)>0 or cross(c,d,a)*cross(c,d,b)>0, "轮廓不能自交。")


def validate(raw):
    need(type(raw) is dict and set(raw)==set(EMPTY) and all(type(v) is list for v in raw.values())
         and len(raw["sizes"]) <= 3 and len(raw["links"]) <= 24 and len(raw["holes"]) <= 12, "请核对尺寸、配套与孔组。")
    axes, ids = set(), set()
    for dim in raw["sizes"]:
        need(type(dim) is dict and set(dim)=={"axis","source","value","ends","step"} and
             type(dim["axis"]) is int and dim["axis"] in (0,1,2) and dim["axis"] not in axes and
             dim["source"] in SOURCES and number(dim["value"], -5000) and number(dim["ends"]), "请核对变长轴和两端保留量。")
        axes.add(dim["axis"])
        step = dim["step"]
        need(step is None or type(step) is dict and set(step)=={"by","cut","value"} and
             step["by"] in AXES and number(step["cut"],51,5000) and number(step["value"],-5000), "请核对分段条件。")
    for h in raw["holes"]:
        need(type(h) is dict and set(h)=={"type","x","y","width","height","across","vertical","nx","ny","dx","dy","points"}
             and h["type"] in ("circle","rect","polygon") and h["across"] in ("left","center","right")
             and h["vertical"] in ("bottom","center","top") and number(h["width"],0.01) and number(h["height"],0.01)
             and all(number(h[k],-5000,5000) for k in ("x","y")) and
             all(whole(h["n"+k],64) and number(h["d"+k]) and (h["n"+k]==1 or h["d"+k]>0) for k in ("x","y")),
             "请检查孔型、尺寸、数量和孔距。")
        if h["type"]=="polygon":
            polygon(h["points"])
        else:
            need(h["points"]==[], "仅异形孔可指定轮廓。")
    holes=sum(h["nx"]*h["ny"] for h in raw["holes"])
    need(holes <= 128, "单个安装实例最多 128 个孔。")
    for rel in raw["links"]:
        need(type(rel) is dict and set(rel)=={"id","mode","qty","version"} and type(rel["id"]) is str
             and 0<len(rel["id"])<=150 and rel["id"] not in ids and rel["mode"] in ("optional","exclude",*AUTOMATIC)
             and whole(rel["qty"],1000) and (rel["version"] is None or whole(rel["version"],10**9)), "请检查配套件和单件用量，不可重复。")
        ids.add(rel["id"])
        need(rel["mode"]!="fastener" or holes, "按孔配套前请先定义安装孔。")
    return deepcopy(raw)


def physical(recipe):
    return bool(recipe and (recipe["sizes"] or recipe["holes"]))


def install(db, company, items, policy, trial, spec):
    """Make pinned requirements available before standard quantities and prices are calculated."""
    entries = {k:e for k, rev, _, e in editions.releases(db,company) if policy.get(k)==rev} if policy else {}
    if trial:
        entries[editions.key_of(editions.scope_of(spec), trial[0])] = trial[1]
    for ref, entry in entries.items():
        scope, key = ref.split("|")
        if entry.get("profile") and key in items:
            items[key].setdefault("_profiles", {})[scope] = entry["profile"]


def graph(items, spec, pending, assemblies=None):
    """Fold opted-in relations into the existing BOM topological order. No price overrides."""
    scope = editions.scope_of(spec)
    edges = {}
    for key,item in items.items():
        profile = item.get("_profiles", {}).get(scope)
        if not profile:
            continue
        for rule in profile["links"]:
            target=rule["id"]
            # A project assembly owns its subrows and charges. Never add a
            # second top-level line for a child already included by this parent.
            inside = (assemblies or {}).get(key, {}).get("parts", [])
            if rule["mode"] in AUTOMATIC and any(child["id"]==target for child in inside):
                continue
            factor = rule["qty"]
            if rule["mode"]=="fastener":
                factor *= sum(h["nx"]*h["ny"] for h in profile["holes"])
            edges.setdefault(target,[]).append((key,rule,factor))
    # An optional chain can be rooted in a manual selection several levels above.
    for target, relations in edges.items():
        if target in items and any(r["mode"] in AUTOMATIC for _,r,_ in relations):
            pending.setdefault(target,set())
    for target, relations in edges.items():
        if target in pending:
            pending[target].update(k for k,r,_ in relations if r["mode"] in AUTOMATIC and k in pending)
    return edges


def required(relations, amounts):
    return [(k,factor if rule["mode"]=="required" else amounts[k]*factor)
            for k,rule,factor in relations if k in amounts and rule["mode"] in AUTOMATIC]


def conflicts(edges, items, amounts, warnings):
    for target, relations in edges.items():
        for source, rel, _ in relations:
            if source not in amounts:
                continue
            origin = items[source]["name"]
            dest = items.get(target, {}).get("name", target)
            if target not in items or items[target].get("version") != rel["version"]:
                warnings.append(origin+" · 配套件版本已变化，请核对 "+dest)
            elif rel["mode"]=="exclude" and target in amounts:
                warnings.append(origin+" 与 "+dest+" 互斥。")
        wanted = required(relations, amounts)
        if wanted:
            n = sum(q for _,q in wanted)
            if amounts.get(target,0)!=n:
                label=items.get(target,{}).get("name",target)
                warnings.append(f"{label} · 配套需 {n:g} 件，实际 {amounts.get(target,0):g} 件。")


def attach(row):
    entry = row.get("mountEdition", {})
    profile = entry.get("profile")
    fit = row.get("fitting") or {}
    if not physical(profile):
        if (fit.get("datum") or {}).get("profile"):
            row["fitting"]=dict(fit, datum={k:v for k,v in fit["datum"].items() if k!="profile"})
        return
    datum = fit.get("datum") or {}
    need(datum.get("mode")=="fixed" and fit.get("bounds") and not fit.get("placeholder") and not fit.get("canopy"),
         "尺寸和孔组需要有效的固定安装基准，请重新选面。")
    row["fitting"] = dict(fit, datum=dict(datum, profile=profile))


def preserve(entry, old):
    if old and "profile" in old and "profile" not in entry:
        entry["profile"] = deepcopy(old["profile"])


def definitions(db,company,policy,scope):
    return {k.split("|")[1]:e.get("profile",EMPTY) for k,r,_,e in editions.releases(db,company)
            if k.startswith(scope+"|") and policy.get(k)==r}


def verify_links(db, company, key, scope, profile, spec):
    import material_standards as standards
    import material_bom as bom
    from material_catalog import catalog
    info, items = catalog(db,company), standards.inventory(db,company)
    recipes = definitions(db,company,editions.current(db,company),scope)
    recipes[key] = profile
    for rel in profile["links"]:
        target = rel["id"]
        item = items.get(target)
        need(target != key and item and item.get("version")==rel["version"] and bom.compatible(item,spec,info),
             "配套物料已变化、与自身相同或不适用，请重新选择。")
        if rel["mode"] in AUTOMATIC:
            need(item["measure"]=="piece", "自动配套须按件计量。")
    done=set()
    def walk(parent, path):
        need(parent not in path, "配套件不能循环引用。")
        if parent in done:
            return
        for r in recipes.get(parent,EMPTY)["links"]:
            if r["mode"]!="exclude":
                walk(r["id"],path|{parent})
        done.add(parent)
    walk(key,set())


def check_sizes(dims, samples, profile):
    import mount_reviews as reviews
    need(isinstance(samples,list) and 1<=len(samples)<=8, "请保留 1–8 个试装规格。")
    values = [reviews.dimensions({"dims":s}) for s in samples]
    need(values[0] == dims and len({tuple(s[k] for k in AXES) for s in values})==len(values),
         "首项须为当前尺寸，试装规格不可重复。")
    for field in profile["sizes"]:
        step = field["step"]
        if step:
            for n in (step["cut"]-1, step["cut"]):
                sample = dict(dims, **{step["by"]:n})
                if sample not in values:
                    values.append(sample)
    return values


def assess(sheet, key, profile):
    import ae_outfit
    rows = {r["id"]:r for r in sheet["rows"] if not r["depth"]}
    row = rows[key]
    issues=[]
    if row.get("mountLink", {}).get("issue"):
        issues.append(row["mountLink"]["issue"])
    if row.get("seal",{}).get("issue"):
        issues.append(row["seal"]["issue"])
    if row.get("rod",{}).get("issue"):
        issues.append(row["rod"]["issue"])
    import ae_hinges, mount_followers
    if row["code"] in (ae_hinges.HINGE,ae_hinges.TUBE) and (sheet.get("hingePlan") or {}).get("issue"):
        issues.append(sheet["hingePlan"]["issue"])
    if mount_followers.family_for(row):
        issue=mount_followers.check(sheet,key)
        if issue:
            issues.append(issue)
    if row["code"] in ae_outfit.CODES.values() and row["code"] != ae_outfit.CODES["cover"] and not (row.get("fitting") or {}).get("canopy"):
        if not sheet.get("reviewPlate"):
            sheet["reviewPlate"]=ae_outfit.review_plate(sheet,key)
        issues.extend(ae_outfit.installation_check(sheet,key))
    for lock in sheet.get("lockPlan") or []:
        if lock.get("id","").startswith(key+"/") and lock.get("issue"):
            issues.append(lock["issue"])
    if physical(profile):
        instances = row.get("mountLink",{}).get("instances",[])
        if len(instances)!=row["perUnit"] or not all(x.get("profile") for x in instances):
            issues.append("安装基准或变长段未解析")
    counts = []
    for link in profile["links"]:
        r = rows.get(link["id"])
        n = r["perUnit"] if r else 0
        count = link["qty"]
        if link["mode"] in ("follow","fastener"):
            count *= row["perUnit"]
        if link["mode"] == "fastener":
            count *= sum(h["nx"]*h["ny"] for h in profile["holes"])
        if r and r.get("companions") and any(c["id"]==key for c in r["companions"]):
            count=sum(c["count"] for c in r["companions"])
        if link["mode"] in AUTOMATIC and n != count:
            issues.append(f"配套数量应为 {count:g}，当前 {n:g}")
        if link["mode"]=="exclude" and n:
            issues.append("互斥件同时选用")
        counts.append(dict(id=link["id"],count=n))
    return list(dict.fromkeys(issues)), counts


def review(db,company,data,actor=None,now=None):
    import mount_reviews as reviews
    key,scope,_=reviews.target(db,company,data)
    case = reviews.index(db,company).get(key,{}).get(scope)
    need(case and scope in reviews.SCOPES, "请先指定适用柜型。")
    need(scope in reviews.SCOPES and not data.get("tryScope") and not data.get("project") and
         type(data.get("revision")) is int and data["revision"]==case["revision"], "当前装配或规则已更新，请重新读取。",409)
    active=case.get("active") or dict(number=1,version=case["version"],moves={},count=1)
    need(not case.get("newPanel") or active.get("placement"), "请先保存配件安装面。")
    profile=validate(data.get("profile"))
    need(not case.get("blocked") or not actor, "请先处理当前规则的问题标记。")
    dims=reviews.dimensions(data)
    samples=check_sizes(dims,data.get("samples"),profile)
    candidate=deepcopy(active)
    candidate.pop("restore",None)
    candidate["number"]+=1
    if profile!=EMPTY:
        candidate["profile"]=profile
    else:
        candidate.pop("profile",None)
    results=[]
    tokens=[]
    first=None
    for d in samples:
        try:
            base=reviews.build(db,company,key,scope,d,active)
            if not first:
                verify_links(db,company,key,scope,profile,base["spec"])
                root=next(r for r in base["rows"] if not r["depth"] and r["id"]==key)
                candidate["count"]=int(root["perUnit"])
            trial=reviews.build(db,company,key,scope,d,candidate)
            if not first:
                first=trial
            issues,counts=assess(trial,key,profile)
            row=next(r for r in trial["rows"] if r["id"]==key and not r["depth"])
            issues.extend(w for w in trial.get("warnings",[]) if w not in base.get("warnings",[]) and w not in issues)
            proposed=[i.get("profile") for i in row.get("mountLink",{}).get("instances",[]) if i.get("profile")]
            results.append(dict(dims=d,issues=issues,counts=counts,instances=proposed))
            tokens.append(reviews.digest([d,trial["rows"],trial.get("structurePlan"),trial.get("warnings")]))
        except Problem as exc:
            if first is None or exc.status!=422:
                raise
            results.append(dict(dims=d,issues=[exc.message],instances=[],counts=[]))
    signature=reviews.digest([case["stamp"],case["revision"],scope,key,candidate,results,tokens])
    if not actor:
        first["profileCheck"]=dict(token=signature,results=results)
        return first
    need(db.in_transaction and signature==data.get("token"),"试装依据已变化，请刷新后重试。",409)
    need(active.get("profile",EMPTY)!=profile, "规则未变化。")
    need(len(samples)>=2 and not any(r["issues"] for r in results), "请完成两个以上规格核对并处理异常。")
    for dim in profile["sizes"]:
        if dim["source"] in AXES:
            need(len({d[dim["source"]] for d in samples})>1, "试装规格须覆盖变化的柜体尺寸。")
    detail=dict(state="pending",profileChange=True,directRelease=True,note="",dims=dims,
                profileSamples=results,samples=data['samples'],moves=candidate["moves"],version=case["version"],
                rule=case["rule"],link=case["link"],edition=candidate)
    import mount_parents
    host=mount_parents.host_of(candidate)
    if host:
        detail["parents"]=mount_parents.evidence(reviews.index(db,company),scope,key,host)
        need(detail["parents"], "父部件基准不完整。")
    from workspace_common import encoded
    revision=case["revision"]+1
    db.execute("INSERT INTO material_mount_reviews VALUES(?,?,?,?,?,?,?,?)",
               (company,key,scope,revision,case["stamp"],actor,now,encoded(detail)))
    return dict(detail,revision=revision,created=now,actor=actor,matches=True)
