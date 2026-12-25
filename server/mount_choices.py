"""Scoped installation preferences. Preview and matching never write a preference."""
import json
import re

import ae_controls
import ae_interior
import ae_outfit
import mount_reviews as reviews
from workspace_common import need

SCHEMA = """CREATE TABLE IF NOT EXISTS material_ae_defaults(
 company TEXT NOT NULL, item TEXT NOT NULL, scope TEXT NOT NULL, binding TEXT NOT NULL,
 choice TEXT NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL, updated TEXT NOT NULL,
 PRIMARY KEY(company,item,scope), FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
)"""
FACES = {"left": "左侧", "right": "右侧", "top": "顶部", "bottom": "底部",
         "front": "前面", "back": "后面"}


def descriptor(code, fit, scope, book, case):
    """Only advertise axes the corresponding physical assembly adapter can apply."""
    def select(kind, label, base, pairs):
        return dict(kind=kind, label=label, base=base,
                    options=[dict(value=v, label=t) for v, t in pairs])

    def rule(name):
        r = book.get(name) or {}
        return r if scope in r.get("scopes", ()) else {}

    wall = rule("wallRule")
    if wall.get("revision", 0) >= 2 and any(v["code"] == code for v in wall["variants"]):
        return select("wall", "安装方向", wall["defaultDirection"],
                      [("vertical", "上下安装"), ("horizontal", "左右安装")])
    if code == rule("stayRule").get("code") and book["stayRule"]["revision"] >= 2:
        ends = [("both", "上下"), ("top", "仅上"), ("bottom", "仅下")]
        if scope == "AE-202":
            return dict(select("stay", "安装位置", "both", ends + [("none", "不装")]), perLeaf=True)
        return select("stay", "安装位置", "both", ends)
    if code == ae_controls.CATALOG["lamp"]:
        return select("lamp", "灯具固定", "weld", [("weld", "灯支架"), ("strip", "安装条"), ("rail", "扩展轨")])
    if scope == "AE-202":
        if code == ae_controls.CATALOG["sensor"]:
            return select("sensor", "安装门扇", "both", [("left", "左门"), ("right", "右门"), ("both", "双门")])
        if code == rule("liftRule").get("code"):
            return select("lift", "安装门扇", "both", [("left", "左门"), ("right", "右门"), ("both", "双门")])
        if fit.get("template") == "box" and not (case.get("active") or {}).get("sites"):
            face = fit.get("rules", {}).get(scope, {}).get("face")
            if face in ("left", "right"):
                return select("box", "安装门扇", face, [("left", "左门"), ("right", "右门")])
    if code == rule("doorStripRule").get("code"):
        r = book["doorStripRule"]
        return dict(kind="strip", label="安装条高度", base=r["defaultRows"][0], step=r["pitch"])
    if code == rule("hingeJointRule").get("tubeCode"):
        r = book["hingeJointRule"]
        return select("tube", "动铰链管长", str(r["defaultLength"]),
                      [(str(v), f"{v:g} mm") for v in (r["defaultLength"], r["alternateLength"])])
    if code == ae_outfit.CODES["base"] and rule("baseWindowRule"):
        return dict(kind="plinth", label="底座尺寸", base="standard", rule=ae_outfit.DEPTH)
    if code == ae_outfit.CODES["cover"] and rule("baseWindowRule"):
        sides = book["baseWindowRule"]["sides"]
        return select("cover", "底座开孔面", sides[0], [(v, FACES[v]) for v in sides])
    if (code in ae_interior.RAILS and rule("railRule")) or code == ae_interior.LAMP:
        faces = rule("railRule").get("faces", ae_interior.FACES)
        return select("face", "安装面", ae_interior.default_position(code, 0)["face"],
                      [(v, FACES[v]) for v in faces])
    post = rule("innerPostRule")
    if code == post.get("codes", {}).get("leaf") and post.get("doorFaceGap"):
        return dict(kind="inner", label="立柱距外门外表面", base=post["doorFaceGap"], step=1)
    if code == rule("studRule").get("host") and rule("mountPlateRule"):
        return dict(kind="plate", label="安装板尺寸", base="standard")


def validate(spec, value):
    need(spec, "当前物料没有可切换的装配方式。")
    kind = spec["kind"]
    if spec.get("perLeaf"):
        ends = value.split(":") if isinstance(value, str) else []
        allowed = {v["value"] for v in spec["options"]}
        need(len(ends) in (1, 2) and set(ends) <= allowed and set(ends) != {"none"},
             "请至少保留一处限位器。")
        if len(set(ends)) == 1:
            return ends[0]
    elif kind == "strip":
        need(type(value) is int and -400 <= value <= 400, "请按排孔间距调整安装条。")
    elif kind == "inner":
        need(type(value) in (int, float) and 0 < value <= 10000, "请输入有效的立柱距离。")
    elif kind == "plinth":
        if value != "standard":
            need(isinstance(value, str) and re.fullmatch(r"(back|center|front):[0-9]{1,4}(?:\.[0-9]{1,2})?", value),
                 "请选择底座定位基准并填写进深。")
            anchor, depth = value.split(":")
            setting = ae_outfit.depth_setting(dict(anchor=anchor, depth=float(depth)))
            return f'{anchor}:{setting["depth"]:g}'
    elif kind == "plate":
        need(isinstance(value, str) and (value == "standard" or
             re.fullmatch(r"[1-9][0-9]{0,3}x[1-9][0-9]{0,3}", value)), "请填写安装板宽、高。")
    else:
        need(any(v["value"] == value for v in spec["options"]), "当前装配规则不支持该选项。")
    return value


def attach(db, company, book, records, cases, adaptations, editing):
    old = {}
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='material_ae_defaults'").fetchone():
        old = {(k, scope): (binding, choice, rev) for k, scope, binding, choice, rev in db.execute(
            "SELECT item,scope,binding,choice,revision FROM material_ae_defaults WHERE company=?", (company,))}
    for key, record in adaptations.items():
        item, fit = records[key]
        for scope in record["available"]:
            case = cases[key][scope]
            spec = descriptor(item["code"], fit, scope, book, case)
            if not spec:
                continue
            binding = reviews.digest([company, key, item["version"], scope, case["stamp"],
                                      (case.get("active") or {}).get("number"), spec])
            stamp, raw, rev = old.get((key, scope), ("", "", 0))
            spec["value"] = json.loads(raw) if binding == stamp else spec["base"]
            spec["token"] = reviews.digest([binding, rev, record["managementVersion"]])
            if key == editing:
                spec["_binding"] = binding
            record.setdefault("quick", {})[scope] = spec


def save(db, company, data, actor, now):
    from mount_directory import directory
    from mount_match import preview
    need(set(data) == {"kind", "task", "id", "scope", "revision", "token", "choice", "dims", "stamp", "ruleRevision"}
         and data["task"] == "set" and isinstance(data["id"], str) and isinstance(data["scope"], str), "请重新打开装配预览。")
    key, scope = data["id"], data["scope"]
    book = directory(db, company, editing=key)
    q = book["adaptations"].get(key, {}).get("quick", {}).get(scope)
    need(q and q["token"] == data["token"], "装配默认值或规则已更新，请重新打开后再试。", 409)
    value = validate(q, data["choice"])
    # Recalculate on the server. A client must not save an impossible row or an invalid mounting face.
    preview(db, company, dict(operation="matchPreview", id=key, scope=scope, dims=data["dims"],
                              stamp=data["stamp"], revision=data["ruleRevision"], choice=value), book=book)
    db.execute(SCHEMA)
    db.execute("""INSERT INTO material_ae_defaults(company,item,scope,binding,choice,revision,actor,updated)
                  VALUES(?,?,?,?,?,1,?,?) ON CONFLICT(company,item,scope) DO UPDATE SET binding=excluded.binding,
                  choice=excluded.choice,revision=revision+1,actor=excluded.actor,updated=excluded.updated""",
               (company, key, scope, q["_binding"], json.dumps(value), actor, now))
    return dict(id=key, scope=scope, choice=value)
