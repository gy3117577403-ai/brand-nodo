"""Versioned welded canopy internals, in the local frame of the assembly.
The outer mounting pattern is an input. Internal edits never write cabinet holes.
"""
from copy import deepcopy
import hashlib
import json
import math

from workspace_common import need

ROLES = ("lid", "left", "right")
NAMES = dict(lid="防雨顶板", left="左固定板", right="右固定板")


def defaults():
    # Exact legacy visual profile. A measured part profile is an explicit edit.
    plate = dict(across="holes", edge=7.5, offset=0, fold="out", bearing="bottom",
                 lengthMode="parent", length=222, end=24, along="center",
                 firstMode="center", first=51, pitchMode="parent", pitch=120,
                 slotWidth=10.5, slotLength=12.5, height=17, width=36,
                 gaugeMode="parent", gauge=1.5)
    return dict(lid=dict(gaugeMode="parent", gauge=1.5, notch=45),
                left=dict(plate), right=dict(plate))


def validate(rules):
    enums = dict(bearing=("bottom", "top"), across=("holes", "edge"), fold=("in", "out"), lengthMode=("parent", "fixed", "trim"),
                 along=("center", "front", "rear"), firstMode=("center", "front"),
                 pitchMode=("parent", "fixed"), gaugeMode=("parent", "fixed"))
    template = defaults()
    need(isinstance(rules, dict) and rules.keys() == template.keys(), "请选择完整的防雨顶总成。")
    for role, part in rules.items():
        need(isinstance(part, dict) and part.keys() == template[role].keys(), "请补齐内部装配规则。")
        for key, v in part.items():
            if key in enums:
                need(v in enums[key], "安装基准或方向无效。")
            else:
                lower = -5000 if key == "offset" else 0
                need(type(v) in (int, float) and lower <= v <= 5000 and math.isfinite(v),
                     NAMES[role]+"尺寸无效。")
                need(v > 0 or key in ("edge", "end", "offset", "first"), NAMES[role]+"尺寸应大于零。")
    return rules


def resolve(p, rules, turn=0):
    """Keep instance ids stable in the installed view, including a 180 degree turn."""
    w, d, px, py = (p[k] for k in ("width", "depth", "pitchX", "pitchY"))
    lid = rules["lid"]
    t = p.get("skin", 1.5) if lid["gaugeMode"] == "parent" else lid["gauge"]
    low = p.get("low", 25)
    issues = []
    if t >= min(low, w/2, d/2, 18) or not 8 < lid["notch"] < d:
        issues.append("防雨顶板厚度或切口超出折边范围")
    plates = []
    for role, side in (("left", -1), ("right", 1)):
        r = rules[role]
        sign = -side if turn == 2 else side
        width, height, offset = r["width"], r["height"], r["offset"]
        length = (r["length"] if r["lengthMode"] == "fixed" else d-2*r["end"]
                  if r["lengthMode"] == "trim" else p.get("supportLength", d-48))
        g = p.get("supportGauge", p.get("skin", 1.5)) if r["gaugeMode"] == "parent" else r["gauge"]
        pitch = py if r["pitchMode"] == "parent" else r["pitch"]
        first = (length-pitch)/2 if r["firstMode"] == "center" else r["first"]
        start = dict(front=r["end"], rear=d-length-r["end"], center=(d-length)/2)[r["along"]]
        edge = (w-px-width)/2-offset if r["across"] == "holes" else r["edge"]
        center = edge+width/2
        gap = round(center+offset-(w-px)/2, 6)
        dy = round(start+first-(d-py)/2, 6)
        dy2 = round(start+first+pitch-(d+py)/2, 6)
        sw, sl = r["slotWidth"], r["slotLength"]
        errors = []
        if length <= 0 or min(edge-t, start, d-start-length) < -1e-7:
            errors.append("固定板超出顶盖内边")
        if height <= g or height > low-t or width <= g:
            errors.append("折边高度或板厚不合适")
        if (width/2-abs(offset) <= sw/2 or min(first, length-first-pitch) <= sl/2 or
                pitch <= sl or width/2+(offset if r["fold"]=="out" else -offset) <= sw/2+g):
            errors.append("槽孔越界或与折边重叠")
        if gap or dy or dy2:
            errors.append(f"与总成孔中心差 横向 {gap:g} · 首孔 {dy:g} · 末孔 {dy2:g} mm")
        if sw < p.get("holeDiameter", 0) or sl < p.get("holeDiameter", 0):
            errors.append("槽孔小于总成安装孔")
        issues += [NAMES[role]+" · "+error for error in errors]
        # Geometry is authored before the outer turn. The first slot is measured
        # from the installed door edge, irrespective of that rotation.
        y = d-start-length if turn == 2 else start
        first_local = length-first-pitch if turn == 2 else first
        plates.append(dict(role=role, left=center-width/2 if sign<0 else w-center-width/2,
            front=y, edge=edge, end=start, first=first, localFirst=first_local, pitch=pitch,
            length=length, width=width, height=height, gauge=g, offset=offset,
            slotX=width/2-sign*offset, slotWidth=sw, slotLength=sl,
            bearing=r["bearing"], lip=sign if r["fold"]=="out" else -sign, error=[gap,dy,dy2]))
    if sum(q["width"]+q["edge"] for q in plates) > w:
        issues.append("左右固定板重叠")
    return dict(skin=t, notch=lid["notch"], plates=plates, issues=issues)


def inherit(target, source):
    if source and source.get("sites"):
        target["sites"] = deepcopy(source["sites"])
    if source and source.get("roofKit"):
        target["roofKit"] = deepcopy(source["roofKit"])
        target["roofKit"].pop("parentRelease", None)


def reference(db, company, key, roots):
    """Resolve both V1 models independently. No positional inference from a product name."""
    import price_library
    import ae_outfit
    import mount_reviews as reviews
    code = ae_outfit.CODES["weld"]
    models = {}
    for row in db.execute("SELECT id,metadata FROM price_catalog WHERE company=? AND archived=0 AND "
                          "json_extract(metadata,'$.code') IN (?,?,?)", (company,code,code+".01",code+".02")):
        meta = json.loads(row["metadata"])
        if meta["code"] == code and row["id"] != key:
            continue
        if meta["code"] != code and meta.get("selectable") is not False:
            continue
        need(meta["code"] not in models, "防雨顶内含件存在重复型号，请核对版本。")
        path = price_library.asset_path(roots, meta.get("asset"), "mesh")
        need(path and meta.get("version")==1, "防雨顶或内含件缺少匹配的 V1 模型。")
        files = reviews.original_files(roots, row["id"], meta)
        models[meta["code"]] = (row["id"], meta, hashlib.sha256(path.read_bytes()).hexdigest(),
                               [dwg.stem for dwg, _, _ in files])
    need(len(models)==3, "缺少防雨顶板或顶盖固定板的原件模型。")
    refs = [dict(id=mid, code=k, version=m["version"], digest=h) for k,(mid,m,h,_) in sorted(models.items())]
    return refs, sorted(file for _,_,_,files in models.values() for file in files)


def review(db, company, data, roots, actor=None, now=None):
    import mount_reviews as reviews
    import roof_drawing
    need(not data.get("tryScope") and (actor is None or db.in_transaction), "请在已适用的总成内修改。")
    need(not any(k in data for k in ("moves","parameters","placement","restore","confirmRelease")),
         "内部规则不能改写总成安装位置。")
    key, scope, source = reviews.target(db, company, data)
    need(source.get("template") and roots and scope != "reference", "当前总成未绑定防雨顶子件。")
    case = reviews.index(db, company)[key][scope]
    need(type(data.get("revision")) is int and data["revision"] == case["revision"], "总成规则已更新，请刷新。", 409)
    refs, sheets = reference(db, company, key, roots)
    need(sheets==sorted(roof_drawing.SHEETS), "原图版本不匹配，不能套用 400 × 250 样板。",409)
    dims = reviews.dimensions(data)
    active = case.get("active") or dict(number=1, version=case["version"], moves={}, count=1)
    return roof_drawing.review(db,company,data,roots,case,refs,active,dims,actor,now)
