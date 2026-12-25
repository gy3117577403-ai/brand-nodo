"""Versioned AE weld standards for catalog items and the cabinet structure."""
import hashlib
import json

from material_fittings import AE_PROFILE
from workspace_common import encoded, need

# Older workspaces predate the shared trial catalog. Only explicit registration
# may create it, and the schema participates in the same transaction as the row.
TRIAL_CATALOG = """
CREATE TABLE IF NOT EXISTS material_mount_trials(
 company TEXT NOT NULL, item TEXT NOT NULL, family TEXT NOT NULL, revision INTEGER NOT NULL,
 fingerprint TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL, detail TEXT NOT NULL,
 PRIMARY KEY(company,item,family,revision),
 FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
)
"""


def standard():
    structure = AE_PROFILE["structure"]
    return dict(structure["studRule"], threshold=AE_PROFILE["sizing"]["extraStudAt"],
                edge=structure["defaults"]["edge"], end=structure["defaults"]["end"])


def earth_standard():
    structure = AE_PROFILE["structure"]
    return dict(structure["earthRule"], frontPlane=AE_PROFILE["sizing"]["front"],
                front=structure["defaults"]["earthFront"], bottom=structure["defaults"]["earthBase"])


def fingerprint(rule):
    return hashlib.sha256(json.dumps(rule, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def inner_standard():
    source = AE_PROFILE["innerDoor"]
    joint = source["postRule"]["joint"]
    gap = round(joint["pivot"]+joint["seat"]-source["fold"], 2)
    return dict(source["postRule"], **{k:source[k] for k in (
        "codes","edge","fold","postWidth","postDepth","slotDepth","postEnd")},
        gap=gap, recess=round(source["postRule"]["doorFaceGap"]-source["fold"]-gap, 2))


def inner_registered(db, company):
    return _structure_rule(db,company,inner_standard(),"内门立柱",previous={
        (4,"ef3b58a621f8e6406dffaccd34bc5b3bc536e50a52485ca8d8f9ddbb0623f9e7"),
        (3,"a6fce4e3c2739918d92f74abe143630802402cbfb42cd231acceb87f8fe0b11d"),
        (1,"e009f6aed001b87bd020a0a0c69d02ca29f56051e66b24b115f95eef506654bf"),
        (2,"761916114b654e81364a61e78f1546150b5be6ef25f2201524f8024d990eabca")})


def register_inner(db, company, actor, now):
    """Register the trial for the matched inner leaf and handed posts only."""
    rule = inner_standard()
    codes = list(rule["codes"].values())
    found = []
    for raw, in db.execute("SELECT metadata FROM price_catalog WHERE company=? AND archived=0 AND kind='accessory'",(company,)):
        meta=json.loads(raw)
        if meta.get("code") in codes and meta.get("modelCode")==meta["code"] and meta.get("version")==1 and meta.get("mesh"):
            found.append(meta["code"])
    need(sorted(codes)==sorted(found),"请先核对内门板与两款立柱的物料版本。",409)
    return _register_structure(db,company,actor,now,rule,inner_registered)


def earth_registered(db, company):
    return _structure_rule(db,company,earth_standard(),"接地螺柱",previous={
        (1,"60a2b2dae8ce48eccbc6cb939bb0936fa9f5da14b299de440ecc57d7b65df492")})


def _structure_rule(db, company, expected, title, *, previous=None):
    # The wrap is part of the cabinet, with no independent entry in price_catalog.
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='material_mount_structure'").fetchone():
        return None
    row = db.execute("SELECT revision,fingerprint,detail FROM material_mount_structure "
                     "WHERE company=? AND family=? ORDER BY revision DESC LIMIT 1",
                     (company, expected["family"])).fetchone()
    if not row:
        return None
    rule = json.loads(row[2])
    current = row[0] == expected["revision"] and rule == expected
    legacy = previous is not None and (row[0], row[1]) in previous and row[0] < expected["revision"]
    need((current or legacy) and row[1] == fingerprint(rule),
         title+"的规则版本不一致，请核对装配规则库。", 409)
    return rule


def entry_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["entryRule"], "凸台底盖板")


def register_entry(db, company, actor, now):
    return _register_structure(db, company, actor, now, AE_PROFILE["entryRule"], entry_registered)


def flat_entry_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["flatEntryRule"], "普通底盖板")


def register_flat_entry(db, company, actor, now):
    return _register_structure(db, company, actor, now, AE_PROFILE["flatEntryRule"], flat_entry_registered)


def hinge_joint_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["hingeJointRule"], "动静铰链与插销",
                           previous={(1, "b42940a032b91e82b22d99360922e0f9281cea9ba6a39909247dbdae32007e4d")})


def register_hinge_joint(db, company, actor, now):
    from material_standards import AE
    rule = AE_PROFILE["hingeJointRule"]
    tiers = next(p["tiers"] for p in AE["parts"] if p["code"] == rule["fixedCode"])
    need(rule["tiers"] == tiers and rule["trialOnly"] and rule["pending"]
         and rule["scopes"] == AE_PROFILE["outerDoorRule"]["scopes"]
         and rule["inside"] == 26 and rule["defaultLength"] == 25 and rule["alternateLength"] == 21.2,
         "请核对铰链数量、管长与轴耳净距。", 409)
    return _register_structure(db, company, actor, now, rule, hinge_joint_registered)


def foam_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["foamRule"], "门板发泡密封条")


def register_foam(db, company, actor, now):
    rule = AE_PROFILE["foamRule"]
    need(rule["radius"] == 6 and rule["outer"] > rule["radius"] and rule["pending"]
         and rule["blend"] > 0 and rule["inset"] > rule["edge"] > rule["radius"]
         and rule["scopes"] == AE_PROFILE["outerDoorRule"]["scopes"], "请核对门板密封轨迹。", 409)
    return _register_structure(db, company, actor, now, rule, foam_registered)


FOAM_SEAM_V1 = (1, "134b2d6396c1e907d7bee25c001f9089745b694fb9db3145f1b7457400f377c4")

FOAM_SEAM_V2 = (2, "5b2dbb3f4f7352d8bc8184736bd5f5c23ad29b3c24b5bbc52e1eb6ed6db124b0")


def foam_seam_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["foamSeamRule"], "双开门中缝发泡",
                           previous=(FOAM_SEAM_V1, FOAM_SEAM_V2))


def register_foam_seam(db, company, actor, now):
    rule = AE_PROFILE["foamSeamRule"]
    base, door = foam_registered(db, company), outer_door_registered(db, company)
    need(base and door and rule["scopes"] == ["AE-202"] and rule["pending"]
         and rule["radius"] == base["radius"] == 6 and rule["rightInset"] == 15
         and rule["rightOpen"] is True and rule["leftOpen"] is True
         and rule["lapWidth"] == door["lap"] and rule["doorEnd"] == door["endGap"]
         and rule["lapWidth"] - rule["bend"] >= 2*rule["radius"]
         and rule["seat"] == door["lapDepth"] - door["standardGauge"]
         and abs(rule["end"] - (17.5 + (9**2 - 2**2)**.5)) < 1e-7,
         "请核对双门搭边与端部让位。", 409)
    return _register_structure(db, company, actor, now, rule, foam_seam_registered)


def foam_for(db, company, double):
    base = foam_registered(db, company)
    meeting = foam_seam_registered(db, company) if base and double else None
    return dict(base, meeting=meeting) if meeting else base


def door_brace_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["doorBraceRule"], "弯角件")


LOCK_BRACE_V1 = (1, "b5131544e15cc575acca9402d398d275ee16f20570a09a33c5cd9ba54fcf57e1")


LOCK_BRACE_V2 = (2, "383f52aa44370cfaed253c0fa81f936c73ec0ccff0f1de0c64994901720909f5")


LOCK_BRACE_V3 = (3, "c197f4d48846fdd1502261cd79ab0c6b255b185f8bf53863890819254d252466")


def lock_brace_review_basis(rule, *, double=False):
    """Only the MS821 mechanism changed in V4. Keep the last MS813 review identity."""
    if double:
        if rule and rule["revision"] == 4:
            guide = dict(rule["guide"], clearance=1)
            for key in ("rodEnd", "stroke", "sliderLength", "fitPending"):
                guide.pop(key, None)
            previous = dict(rule, revision=3, guide=guide)
            if fingerprint(previous) == LOCK_BRACE_V3[1]:
                return previous
        return rule
    if rule and rule["revision"] in (2, 3, 4):
        previous = dict(rule, revision=1, double=dict(rule["double"],
                        MS813=dict(edge=35, end=50, hinge=55, latch=55)))
        previous.pop("guide", None)
        if fingerprint(previous) == LOCK_BRACE_V1[1]:
            return previous
    return rule


def lock_brace_registered(db, company):
    # Only known published versions may remain active before explicit registration.
    return _structure_rule(db, company, AE_PROFILE["lockBraceRule"], "门锁与弯角件",
                           previous=(LOCK_BRACE_V1, LOCK_BRACE_V2, LOCK_BRACE_V3))


def register_lock_brace(db, company, actor, now):
    rule = AE_PROFILE["lockBraceRule"]
    guide, defaults = rule["guide"], AE_PROFILE["defaults"]
    need(guide["rodEnd"] == defaults["topGap"] == defaults["bottomGap"]
         and guide["stroke"] > 0 and guide["sliderStart"] + guide["sliderLength"] == AE_PROFILE["rodGuide"]["length"]
         and guide["fitPending"], "请核对 MS821 的杆端位置、行程与滑块尺寸。", 409)
    brace = door_brace_registered(db, company)
    need(brace and rule["scopes"] == brace["scopes"] and rule["pending"],
         "请先核对弯角件原图版本与柜型。", 409)
    for cabinet, model in (("single", "AE-101"), ("double", "AE-202")):
        for kind, edges in AE_PROFILE["lockEdges"].items():
            item = rule[cabinet][kind]
            need(item["edge"] == edges[model] and min(item["latch"], item["hinge"]) > 0
                 and (item["end"] > 0 if kind == "MS813" else item["end"] == 0),
                 "请核对锁边、端距与两侧弯角件定位。", 409)
    return _register_structure(db, company, actor, now, rule, lock_brace_registered)


def mount_plate_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["mountPlateRule"], "安装板")


def register_mount_plate(db, company, actor, now):
    plate = AE_PROFILE["mountPlateRule"]
    stud = registered(db, company)
    size = AE_PROFILE["sizing"]
    need(stud and stud["family"] == plate["studFamily"]
         and plate["widthTrim"] == size["mountWidth"] and plate["heightTrim"] == size["mountHeight"]
         and plate["side"] + plate["widthTrim"]/2 == stud["edge"]
         and plate["end"] + plate["heightTrim"]/2 == stud["end"]
         and plate["lip"] == AE_PROFILE["structure"]["defaults"]["lip"]
         and plate["foldAbove"] == size["foldAbove"]
         and plate["slotWidth"] == 10 and plate["arcInset"] == 2.5,
         "安装板与 M8 焊点或缺口基准不一致。")
    return _register_structure(db, company, actor, now, plate, mount_plate_registered)


def door_strip_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["doorStripRule"], "门安装条")


def register_door_strip(db, company, actor, now):
    rule = AE_PROFILE["doorStripRule"]
    brace = door_brace_registered(db, company)
    need(brace and rule["scopes"] == brace["scopes"] and rule["pitch"] == brace["pitch"] == 25
         and rule["end"] * 2 + 461 == 477 and rule["defaultRows"] == [0]
         and rule["slotWidth"] > brace["bore"] and rule["relief"] > rule["end"] + brace["width"],
         "请先核对弯角件版次和安装条固定槽。", 409)
    return _register_structure(db, company, actor, now, rule, door_strip_registered)


def register_door_brace(db, company, actor, now):
    rule = AE_PROFILE["doorBraceRule"]
    # These dimensions are fixed by the existing formed part and the flat pattern.
    # Refuse to register a different manufacturing revision as the same trial.
    template = dict(perLeaf=2, seamExtra=35, width=12, depth=15, thickness=1.5, holeOffset=1,
                    pitch=25, bore=4.2, minMargin=32.5, endInset=6.5, endBore=6, pending=True)
    need(all(rule[k] == v for k,v in template.items())
         and AE_PROFILE["panels"]["brace"] == {"inset":rule["inset"], "end":rule["end"]}
         and rule["scopes"] == AE_PROFILE["outerDoorRule"]["scopes"],
         "弯角件基准与门板或原模型不符，请核对图纸。", 409)
    return _register_structure(db, company, actor, now, rule, door_brace_registered)


def outer_door_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["outerDoorRule"], "外门板")


def register_outer_door(db, company, actor, now):
    rule = AE_PROFILE["outerDoorRule"]
    sizes = AE_PROFILE["sizing"]
    need(rule["sideGap"] * 2 == sizes["leafTrim"] == rule["middleGap"]
         and rule["endGap"] * 2 == sizes["heightTrim"]
         and rule["limit"] == AE_PROFILE["hingeAxis"]["previewLimit"]
         and rule["active"] == "right" and 0 < rule["lead"] < rule["limit"],
         "外门板门缝或开门顺序与整柜模型不符。", 409)
    return _register_structure(db, company, actor, now, rule, outer_door_registered)


def door_lift_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["liftRule"], "门提升器 TS015",previous={
        (1,"7975d773ff6567f978a689e8f61d9519812f3a5c4e6d33f17d02a5a89cd2cc44")})


def register_door_lift(db, company, actor, now):
    rule = AE_PROFILE["liftRule"]
    rows = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND archived=0 AND kind='auxiliary'", (company,))
    match = [m for raw, in rows if (m := json.loads(raw)).get("code") == rule["code"]]
    need(len(match) == 1 and match[0].get("modelCode") == rule["code"] and match[0].get("mesh")
         and match[0].get("version") == rule["modelVersion"] and match[0].get("asset") == "ae-ts015-v2"
         and rule["height"] > rule["slot"] > rule["bore"] > rule["hardware"]["diameter"]
         and rule["hardware"]["count"] == 2 and rule["hardware"]["length"] >= rule["standOff"] + rule["thickness"] + rule["hardware"]["nutHeight"]
         and rule["scopes"] == AE_PROFILE["outerDoorRule"]["scopes"]
         and rule["perLeaf"] == 1 and rule["pending"] and rule["pitch"] + rule["bore"] < rule["width"]
         and rule["bottom"] + rule["doorEnd"] - rule["drop"] == rule["frameTop"]
         and rule["depth"] / 2 + rule["standOff"] > rule["wheel"] / 2,
         "请核对 TS015 门提升器的规格、滚轮位置与装配规则。", 409)
    return _register_structure(db, company, actor, now, rule, door_lift_registered)


def stay_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["stayRule"], "门限位器 2519.000",
                           previous={(1, "c465dc01c0169ad0755e28bb6302214b8fe516068e54ab0245d754b100e13b66")})


def register_stay(db, company, actor, now):
    rule = AE_PROFILE["stayRule"]
    rows = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND archived=0 AND kind='auxiliary'", (company,))
    match = [m for raw, in rows if (m := json.loads(raw)).get("code")==rule["code"]]
    need(len(match)==1 and match[0].get("modelCode")==rule["code"] and match[0].get("mesh")
         and match[0].get("version")==rule["modelVersion"] and match[0].get("asset")=="ae-dwg-stop-2519-v2"
         and rule["revision"]==2 and rule["perLeaf"]==2 and rule["ends"]==["top","bottom"]
         and rule["slot"]==[24,134] and rule["scopes"]==AE_PROFILE["outerDoorRule"]["scopes"],
         "请先核对 2519.000 门限位器模型与试装规则。",409)
    return _register_structure(db, company, actor, now, rule, stay_registered)


def rail_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["railRule"], "AE 箱深度扩展轨",
                           previous={(1, "61cb7dd207c042c27b01e527cac6d22568506dd09d44b275b6a7194d9faa12b8")})


def register_rail(db, company, actor, now):
    rule = AE_PROFILE["railRule"]
    rails = AE_PROFILE["interior"]["rails"]
    rows = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND archived=0 AND kind='accessory'", (company,))
    models = [m["code"] for raw, in rows if (m := json.loads(raw)).get("code") in rails
              and m.get("version")==rule["modelVersion"] and m.get("mesh") and m.get("selectable")
              and m.get("modelCode")==m["code"]]
    bend = rule["bend"]
    need(sorted(models)==sorted(rails) and sorted(rails.values())==rule["lengths"]
         and bend["radius"] == 3 and bend["sheet"] == 1.5 and rule["rearStart"] == 30.117
         and rule["front"]+rule["rear"]==rule["deduct"]==23 and rule["lampCount"]==2
         and rule["scopes"]==AE_PROFILE["outerDoorRule"]["scopes"], "请先核对四款深度扩展轨及模型版本。", 409)
    return _register_structure(db, company, actor, now, rule, rail_registered)


def wall_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["wallRule"], "背板壁挂件",
                           previous={(1, "f9122609039cc5a12463093f8816fe88b982c8ddbaba8373f6fdf0f05eefba84")})


def register_wall(db, company, actor, now):
    import ae_wall
    rule = AE_PROFILE["wallRule"]
    rows = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND archived=0 AND kind='accessory'", (company,))
    codes = [v["code"] for raw, in rows if (v := ae_wall.variant(json.loads(raw), rule))]
    need(sorted(codes) == sorted(v["code"] for v in rule["variants"]), "请核对三款壁挂件及模型版本。", 409)
    return _register_structure(db, company, actor, now, rule, wall_registered)


def outfit_fastener_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["outfitFastenerRule"], "防雨顶与底座紧固组件",
                           previous={(1, "552c1758f1d8636009ac76aa09fa44ee411caec7abd3b2301f4c529370421e46")})


def register_outfit_fastener(db, company, actor, now):
    import ae_outfit, mount_base_rule
    rule = AE_PROFILE["outfitFastenerRule"]
    roof, base = rule["roof"], rule["base"]
    cage = base["cage"]
    need(rule["scopes"] == AE_PROFILE["outerDoorRule"]["scopes"] and rule["pending"] and rule["count"] == 4
         and (roof["bolt"]["diameter"], base["bolt"]["diameter"]) == (6, 8)
         and roof["bore"] == ae_outfit.DEFAULT["weld"]["diameter"] == ae_outfit.DEFAULT["slope"]["diameter"]
         and base["bore"] == ae_outfit.DEFAULT["base"]["diameter"]
         and roof["seal"]["inner"] < roof["bore"] < roof["seal"]["contact"]
         and cage["square"] == mount_base_rule.PRINT["square"] and cage["min"] <= base["flangeGauge"] == 2 <= cage["max"]
         and base["seatDrop"] == cage["gauge"] == 0.6
         and cage["nutHeight"] + 2*cage["gauge"] <= cage["installedHeight"] == 10.4
         and cage["neck"] < cage["square"] < cage["nutWidth"], "请核对防雨顶、底座和紧固件的配合尺寸。", 409)
    return _register_structure(db, company, actor, now, rule, outfit_fastener_registered)


def base_window_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["baseWindowRule"], "底座开口与盖板",
                           previous={(1, "a9e914496e8522054f83edfb9ed08ae25d2a958561e53dc5d7a97be47bece307")})


def register_base_window(db, company, actor, now):
    import ae_outfit, material_standards
    rule = AE_PROFILE["baseWindowRule"]
    items = material_standards.inventory(db, company)
    ae_outfit.prepare_plinth(items, "AE-202", rule)
    codes = [i["code"] for i in items.values() if i.get("plinthTrial")]
    need(sorted(codes) == sorted(ae_outfit.CODES[k] for k in ("base", "cover"))
         and rule["scopes"] == AE_PROFILE["outerDoorRule"]["scopes"] and rule["pending"]
         and (rule["baseHeight"], rule["cornerOffset"], rule["coverMargin"]) == (100, 5, 15)
         and (rule["pitchX"], rule["pitchY"], rule["bore"]) == (160, 60, 4.2)
         and (rule["coverWidth"], rule["coverHeight"], rule["coverBore"], rule["coverGauge"]) == (180, 80, 6, 1.5),
         "请核对底座与盖板版本及孔距。", 409)
    return _register_structure(db, company, actor, now, rule, base_window_registered)


def lifting_registered(db, company):
    return _structure_rule(db, company, AE_PROFILE["liftingRule"], "M12 吊环",
                           previous={(1, "f81ab8339088af6585065764485fefbd80b993e54ef2e8fb00c78e568d7bb21b")})


def register_lifting(db, company, actor, now):
    import ae_lifting
    rule = AE_PROFILE["liftingRule"]
    rows = [json.loads(row[0]) for row in db.execute(
        "SELECT metadata FROM price_catalog WHERE company=? AND archived=0 AND kind IN ('accessory','auxiliary')", (company,))]
    catalog = [m for m in rows if ae_lifting.eligible(m, rule) and m.get("mesh")]
    eyes = [m["specification"] for m in catalog if m["code"] == rule["code"]]
    need(sorted(eyes) == ["不锈钢配置", "普钢配置"] and len(catalog) == 3, "请先核对两档 M12 吊环与加强板模型。", 409)
    return _register_structure(db, company, actor, now, rule, lifting_registered)


def register_earth(db, company, actor, now):
    """Only an explicit registration can create a cabinet-level rule."""
    return _register_structure(db,company,actor,now,earth_standard(),earth_registered)


def _register_structure(db, company, actor, now, rule, read):
    need(db.in_transaction, "请在装配规则事务中登记结构件。")
    existing = read(db, company)
    if existing == rule:
        return existing
    db.execute("""CREATE TABLE IF NOT EXISTS material_mount_structure(
        company TEXT NOT NULL, family TEXT NOT NULL, revision INTEGER NOT NULL, fingerprint TEXT NOT NULL,
        actor TEXT NOT NULL, created TEXT NOT NULL, detail TEXT NOT NULL, PRIMARY KEY(company,family,revision))""")
    db.execute("INSERT INTO material_mount_structure(company,family,revision,fingerprint,actor,created,detail) "
               "VALUES(?,?,?,?,?,?,?)", (company,rule["family"],rule["revision"],fingerprint(rule),actor,now,encoded(rule)))
    return read(db,company)


def registered(db, company):
    # Older catalogs have no trial table. Reads must not initialize it or create materials.
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='material_mount_trials'").fetchone():
        return None
    expected = standard()
    rows = db.execute(
        "SELECT t.revision,t.fingerprint,t.detail,p.metadata,p.archived FROM material_mount_trials t "
        "JOIN price_catalog p ON p.company=t.company AND p.id=t.item "
        "WHERE t.company=? AND t.family=? ORDER BY t.revision DESC LIMIT 2",
        (company, expected["family"])).fetchall()
    if not rows:
        return None
    revision, stamp, detail, metadata, archived = rows[0]
    need(not archived and json.loads(metadata).get("code") == expected["host"] and
         (len(rows) == 1 or rows[1][0] < revision), "请核对安装板种焊螺柱的归属和版本。", 409)
    rule = json.loads(detail)
    need(revision == expected["revision"] and stamp == fingerprint(rule) and rule == expected,
         "安装板种焊螺柱的规则版本不一致，请核对装配规则库。", 409)
    return rule


def register(db, company, actor, now):
    """Explicit catalog operation inside a caller-owned transaction. No release or project edits."""
    need(db.in_transaction, "请在装配规则事务中登记螺柱。")
    rule = standard()
    existing = registered(db, company)
    if existing:
        return existing
    matches = [key for key, raw in db.execute(
        "SELECT id,metadata FROM price_catalog WHERE company=? AND archived=0 AND kind='accessory'", (company,))
        if json.loads(raw).get("code") == rule["host"]]
    need(len(matches) == 1, "请核对标准安装板档案。", 409)
    db.execute(TRIAL_CATALOG)
    db.execute("INSERT INTO material_mount_trials(company,item,family,revision,fingerprint,actor,created,detail) "
               "VALUES(?,?,?,?,?,?,?,?)", (company, matches[0], rule["family"], rule["revision"],
                                          fingerprint(rule), actor, now, encoded(rule)))
    return registered(db, company)
