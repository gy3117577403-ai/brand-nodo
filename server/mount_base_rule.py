"""AE welded plinth. Only the measured 500 x 250 pattern has drawing evidence."""
from copy import deepcopy
import hashlib
import json
import math

from workspace_common import need, encoded

CODE = "FJ.AE.DZ.500.100.250"
ASSEMBLY = "f91cc18ffdb2546b665b862e795dedd01d962f231bd52b02feccdb7de5d87fc1"
MESH = "33a109e39dc044eecc0f9a75850039e68789111875f242a16ad27c0ac4decf62"
# The reference drawing is for 500 × 250. Cross-size rules are in ae-linkage.
PRINT = dict(width=499, depth=230, height=100, pitchX=378, pitchY=160, square=14)
REFERENCE = {k: v for k, v in PRINT.items() if k != "square"}
METRICS = ("width", "depth", "height", "pitchX", "pitchY")


def defaults():
    return dict(schema=1, x="center", y="back", sample=False,
                **{k: dict(mode="inherit") for k in METRICS})


def validate(r):
    need(type(r) is dict and r.keys()-{"members"}==defaults().keys() and type(r["schema"]) is int and r["schema"]==1
         and r["x"] in ("left","center","right") and r["y"] in ("front","center","back")
         and type(r["sample"]) is bool, "底座定位基准无效。")
    for k in METRICS:
        v=r[k]
        choices=("inherit","fixed") if k=="height" else ("inherit","fixed","inset","deduct")
        need(type(v) is dict and v.get("mode") in choices, "请选择底座尺寸的随动方式。")
        if v["mode"]=="inherit":
            need(set(v)=={"mode"}, "沿用规则无需填写数值。")
            continue
        n=v.get("value")
        need(set(v)=={"mode","value"} and type(n) in (int,float) and math.isfinite(n)
             and n>=0 and (k=="height" or n<=5000) and (n>0 or v["mode"]!="fixed"), "底座尺寸无效。")
    if "members" in r:
        validate_members(r["members"])
    return r


# The two part meshes are the two disjoint six-solid groups of this specific
# source assembly. Their hashes bind the evidence to that version, not a title.
MEMBER_FILES = {
    "one": (".01", "10a0f6026904fb47cbcb716a6ac5728fd30a0e14cc5bd2568e68ed0edfd7cce4",
            {"0e7141d59418a4f44ddda09aa21acf61366856f84ea15ebbb7e63dc54c14a6bd"}),
    "two": (".02", "792a6ac95d9eaa44c3f86d6a1589e52613fce2cdc1797c087f709098f7d2f241",
            {"fbf4f9b3ad6372357f4cd0a5842e41c87c43f810c1a5eb3a690d326f57ebe0f4",
             "d48bd421bc93787dd26ed70bc63e3230fa3bf8e55bbe9135ba29a7e483925bce"})
}


# The archived V1 files stay immutable. Only these exact meshes have the
# 36.7 mm return datum. Each derived digest is from an independent solid
# rebuild with the 14 mm squares centred at 35 mm on the 50 mm returns.
_CORRECTED = {
    "ae-dwg-base-v1": (MESH, "6e12d11bc5b3a76fade019e521fbc2668d63778982bed74fad91818e90a98fb9"),
    "ae-dwg-base-01-v1": (MEMBER_FILES["one"][1], "d42f21af1d28b87142754916104e924f7de037ba7814c5afa8f7e61b3daa25a2"),
    "ae-dwg-base-02-v1": (MEMBER_FILES["two"][1], "2cce831f146fb4c3545b1ed04b2e6ded589fcda6d20c9b166a9da5d7f935df6a"),
}


def current_mesh(asset, data):
    pair = _CORRECTED.get(asset)
    if not pair or hashlib.sha256(data).hexdigest() != pair[0]:
        return data
    model = json.loads(data)
    model.pop("key")
    # Z is depth. Only the two long returns of each weldment carry squares.
    edges = {29.7: 28.0, 43.7: 42.0, 186.3: 188.0, 200.3: 202.0}
    for part in model["parts"]:
        if part["size"][0] != PRINT["width"]-4 or "翻边" not in part["name"]:
            continue
        for vertex in part["vertices"]:
            if vertex[0] in (53.5, 67.5, 431.5, 445.5) and vertex[2] in edges:
                vertex[2] = edges[vertex[2]]
    model["key"] = hashlib.sha256(encoded(model).encode()).hexdigest()
    content = encoded(model).encode()
    need(hashlib.sha256(content).hexdigest() == pair[1], "底座方孔模型校验失败。", 409)
    return content


def members():
    # V1 geometry, expressed in the unrotated plinth frame.
    return dict(front="one", **{k:dict(flange=50, windowWidth=150, windowHeight=50) for k in MEMBER_FILES})


def validate_members(pair):
    need(type(pair) is dict and pair.keys()==members().keys() and pair["front"] in ("one","two"), "请选择一对互补的底座焊件。")
    for k in MEMBER_FILES:
        v=pair[k]
        need(type(v) is dict and set(v)=={"flange","windowWidth","windowHeight"} and
             all(type(n) in (int,float) and math.isfinite(n) and 0<n<=5000 for n in v.values()), "焊件尺寸无效。")


def member_on(pair, side):
    front=pair["front"]
    return pair[front if side in ("front","right") else ("one" if front=="two" else "two")]


def member_clearance(pair,w,d,h,py,*,stock_windows=True):
    # Existing square 14, 2 mm sheet and four Ø4.2 bores. A cover is optional.
    # Check actual feature boundaries only. No additional tolerance is assumed.
    for i,k in enumerate(MEMBER_FILES, 1):
        v=pair[k]
        a,b,f=v["windowWidth"],v["windowHeight"],v["flange"]
        if 2*f>=min(w,d-.3) or f<(d-py)/2+7:
            return f"焊件 {i} 翻边无法容纳方孔或斜接边"
        # A solid or user-cut side has no fixed 150 × 50 cutout. Its real
        # cut and cover, when present, are checked by mount_window_cover.
        if not stock_windows:
            continue
        if a>=min(w,d)-4 or b>=h-4:
            return f"焊件 {i} 窗口超出板面"
        if math.hypot(max(0,80-a/2),max(0,30-b/2))<=2.1:
            return f"焊件 {i} 窗口与盖板固定孔相交"
    return ""


def member_sources(db,company,roots):
    import json
    import mount_reviews
    import price_library
    result={k:False for k in MEMBER_FILES}
    if not roots:
        return result
    for k,(suffix,mesh_id,sheets) in MEMBER_FILES.items():
        rows=db.execute("SELECT id,metadata FROM price_catalog WHERE company=? AND archived=0 "
                        "AND json_extract(metadata,'$.code')=?", (company,CODE+suffix)).fetchall()
        if len(rows)!=1:
            continue
        row=rows[0]
        meta=json.loads(row["metadata"])
        if meta.get("version")!=1 or meta.get("selectable") is not False:
            continue
        try:
            mesh=price_library.asset_path(roots,meta.get("asset"),"mesh")
            if not mesh or hashlib.sha256(mesh.read_bytes()).hexdigest()!=mesh_id:
                continue
            files=mount_reviews.original_files(roots,row["id"],meta)
            result[k]=sheets.issubset({dwg.stem for dwg,_,_ in files if dwg.stem in sheets and
                                       hashlib.sha256(dwg.read_bytes()).hexdigest()==dwg.stem})
        except OSError:
            continue
    return result


def sample(w,d):
    return (w,d)==(500,250)


def resolve(r, w, d, legacy, mm, *, local_height=False):
    """Compute dimensions before placing the four centres. Do not scale a drawing."""
    def metric(key, cabinet, span, original):
        v=r[key]
        if v["mode"]=="inherit":
            return original
        n=v["value"]
        if v["mode"]=="fixed":
            return n
        return mm(span-2*n if v["mode"]=="inset" else cabinet-n)

    width,depth,height,across,along,_ = legacy
    width=metric("width",w,w,width)
    depth=metric("depth",d,d,depth)
    if not local_height:
        height=metric("height",height,height,height)
    across=metric("pitchX",w,width,across)
    along=metric("pitchY",d,depth,along)
    # A deliberate exception, never extrapolated from the 500 x 250 drawing.
    if r["sample"] and sample(w,d) and (width,depth,height)==(499,230,100):
        across,along=PRINT["pitchX"],PRINT["pitchY"]
    x=dict(left=0,center=(w-width)/2,right=w-width)[r["x"]]
    y=dict(front=0,center=(d-depth)/2,back=d-depth)[r["y"]]
    return width,depth,height,across,along,x,y


def envelope(width,depth,height,px,py):
    if min(width,depth)<=180:
        return "底座尺寸不足以布置检修窗口"
    if height<=4:
        return "底座上下两道 2 mm 翻边相碰"
    # 14 mm squares must fit wholly in the 50 mm mitred flange, including
    # the diagonal at each corner. Preserve the earlier limits too.
    x,y=(width-px)/2,(depth-py)/2
    if not (100<=px<=width-100 and 20<=depth-py<=80 and py>14 and x-y>=14):
        return "底座方孔超出翻边或与斜角相交"
    return ""


def evidence(db,company,key,roots):
    import json
    import mount_reviews
    import price_library
    meta=json.loads(db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=?",(company,key)).fetchone()[0])
    need(meta["code"]==CODE, "只支持已绑定的焊接底座。")
    if not roots or meta.get("version")!=1:
        return False, False
    try:
        mesh=price_library.asset_path(roots,meta.get("asset"),"mesh")
        files=mount_reviews.original_files(roots,key,meta)
        return (any(path.stem==ASSEMBLY and hashlib.sha256(path.read_bytes()).hexdigest()==ASSEMBLY
                    for path,_,_ in files),
                bool(mesh and hashlib.sha256(mesh.read_bytes()).hexdigest()==MESH))
    except OSError:
        return False, False


def compare(part,spec):
    if not sample(spec["width"],spec["depth"]):
        return None
    return {k:round(part[k]-PRINT[k],5) for k in METRICS if part[k]!=PRINT[k]}


def review(db,company,data,roots,actor=None,now=None):
    import ae_outfit
    import mount_reviews as reviews
    import mount_editions as editions
    key,scope,_=reviews.target(db,company,data)
    need(scope in ("AE-101:left","AE-101:right") and not data.get("tryScope")
         and not any(k in data for k in ("restore","parameters","placement","confirmRelease","previewMoves")),
         "请选择已适用的底座柜型和门向。")
    import mount_window_cover as covers
    index=reviews.index(db,company)
    case=index[key][scope]
    selection=covers.prepare(db,company,scope,index,data.get("coverTrial"),roots)
    need(type(data.get("revision")) is int and data["revision"]==case["revision"],"底座规则已更新，请重新读取。",409)
    dims=reviews.dimensions(data)
    active=case.get("active") or dict(number=1,version=case["version"],moves={},count=1)
    need(not active.get("placement"), "该底座已有独立安装面，不能覆盖。")
    drawing,mesh=evidence(db,company,key,roots)
    r=validate(data.get("baseRule"))
    if r["sample"] and not active.get("plinth",{}).get("sample"):
        need(drawing, "原始总装图版本不匹配，无法使用样板孔距。")
    moves=data.get("moves")
    need(type(moves) is dict and set(moves)<={"0"}, "每柜只能调整一个底座。")
    # Reject unsupported motion before generating any drilling coordinates.
    reviews.check_moves(dict(modelVersion=case["version"],perUnit=1),moves,case)
    clean={k:v for k,v in moves.items() if any(v)}
    need(not any(clean.get("0",editions.ZERO)[2:5]), "底座须贴合底板外侧，仅支持平移和绕竖轴旋转。")
    edition=dict(number=active["number"]+1,version=case["version"],moves=clean,count=1,plinth=deepcopy(r))
    import mount_profiles
    mount_profiles.preserve(edition, active)
    if active.get("sites"):
        edition["sites"]=deepcopy(active["sites"])
    sheet=reviews.build(db,company,key,scope,dims,edition,covers=selection)
    row=next(row for row in sheet["rows"] if row["id"]==key and not row["depth"])
    reviews.check_moves(row,clean,case)
    editions.validate(row,scope,clean,sheet)
    part=next((p for p in sheet["fixingPlan"]["outfit"]["parts"] if p["item"]==key and p["kind"]=="base"),None)
    need(part, "本规格未生成底座。")
    sheet["reviewPlate"]=ae_outfit.review_plate(sheet,key)
    issues=ae_outfit.installation_check(sheet,key)
    if part.get("issue") and part["issue"] not in issues:
        issues.insert(0,part["issue"])
    if row.get("mountLink",{}).get("issue"):
        issues.append(row["mountLink"]["issue"])
    diff=compare(part,dims) if drawing else None
    if r["sample"] and not drawing:
        issues.append("无法复核原图版本")
    if r["sample"] and sample(dims["width"],dims["depth"]) and diff:
        issues.append("原图孔距仅适用 499 × 230 × 100 mm 底座")
    sources=member_sources(db, company, roots)
    paired=r.get("members",members())
    previous=active.get("plinth",{}).get("members",members())
    modified=[k for k in MEMBER_FILES if paired[k]!=previous[k] or previous["front"]!=paired["front"]]
    if modified and not (drawing and mesh and all(sources.values())):
        issues.append("底座或焊件原始资料缺失、版本不匹配")
    changing_cover=bool(selection and selection["changed"])
    if selection:
        fitted=[p for p in sheet["fixingPlan"]["outfit"]["parts"] if p["kind"]=="cover"]
        if [p.get("side") for p in fitted] != selection["seats"]:
            issues.append("盖板与试装窗口不一致")
        if changing_cover:
            if not selection["seats"]:
                issues.append("请先选一个窗口试装盖板")
            if not (drawing and mesh and selection["source"] and all(sources.values())):
                issues.append("盖板或焊件原始资料不匹配")
    proof=reviews.digest([case["stamp"],active["number"],dims,paired,clean,part,drawing,mesh,sources])
    checked=[k for k in MEMBER_FILES if drawing and mesh and sources[k] and any(
        log["matches"] and log.get("memberCheck",{}).get("role")==k and
        log["memberCheck"].get("proof")==proof for log in case["history"])]
    token=reviews.digest([case["stamp"],case["revision"],dims,edition,part,drawing,mesh,issues,sheet["reviewPlate"],proof,selection])
    # Restoring both members to V1 inside the editor must also clear the
    # change flag on old editions, which have no explicit members property.
    changed=dict(active.get("plinth",defaults()),members=previous)!=dict(r,members=paired) or active["moves"]!=clean
    if actor is None:
        sheet["baseCheck"]=dict(token=token,covers=selection,issues=issues,differences=diff,changed=changed,memberSources=sources,checked=checked,members=paired,
            drawing=PRINT if drawing else None,original=REFERENCE if mesh else None,
            sample=sample(dims["width"],dims["depth"]))
        return sheet
    need(db.in_transaction and data.get("token")==token, "底座试装已变化，请重新核对。",409)
    action=data.get("action")
    need(not active.get("sites") or action not in ("member","confirm"), "安装面已变更，不能沿用原孔位确认。")
    need(action in ("release","confirm","issue","member"), "请选择保存或核对。")
    detail=dict(state="pending",note="",dims=dims,moves=clean,version=case["version"],
                rule=case["rule"],link=case["link"])
    if action!="issue":
        need(not issues, " · ".join(issues[:2]))
    if action=="release":
        need(changed or changing_cover, "规则没有变化。")
        if r["sample"] and not active.get("plinth",{}).get("sample"):
            need(diff=={}, "请先在原规格试装并核对 4 个孔位。")
        if changing_cover:
            update=covers.release(db,company,scope,index[selection["id"]][scope],selection,dims,actor,now)
            if not changed:
                return dict(coverUpdate=update)
        detail.update(edition=edition,baseChange=True)
        if modified:
            detail["memberChanges"]=modified
    else:
        need(not changed and not changing_cover, "请先保存或撤销修改。")
        if action in ("member", "confirm"):
            detail["drawingMatch"] = diff == {}
        if action=="member":
            role=data.get("member")
            need(role in ("one","two") and mesh and drawing and sources[role], "缺少匹配的焊件和总成原始资料。")
            need(diff == {}, "请在柜宽 500、柜深 250 mm 的原规格核对并消除图纸差异。")
            need(role not in checked, "此规格已核对。",409)
            # Append a scoped acknowledgement. Never replace the parent verdict.
            detail.update(kitChange=True, memberCheck=dict(role=role,number=active["number"],proof=proof))
        elif action=="confirm":
            need(mesh and drawing, "缺少匹配的原模型或总装图，不能确认。")
            need(diff == {}, "请在柜宽 500、柜深 250 mm 的原规格核对并消除图纸差异。")
            detail["state"]="confirmed"
            release=next((log for log in case["history"] if log.get("edition")==active and log["matches"]),None)
            if release:
                detail["confirmedRelease"]=release["revision"]
        else:
            note=data.get("note")
            need(type(note) is str and 0<len(note.strip())<=600, "请填写问题。")
            detail.update(state="issue",note=note.strip())
    detail["baseEvidence"]=dict(drawing=ASSEMBLY if drawing else None,mesh=MESH if mesh else None,diff=diff)
    revision=case["revision"]+1
    db.execute("INSERT INTO material_mount_reviews VALUES (?,?,?,?,?,?,?,?)",
               (company,key,scope,revision,case["stamp"],actor,now,encoded(detail)))
    result=dict(detail,actor=actor,created=now,revision=revision,matches=True)
    return dict(coverUpdate=update,baseUpdate=result) if changing_cover else result
