"""AE revision bill. One quantity owner per item; render geometry never determines demand."""
from collections import defaultdict
from ae_bom_integrity import INNER_PRICED, annotate_kits, bind_stay, has_assembly_owner, inner_kit_spec
import hashlib
import math
import re
import json
from pathlib import Path


def digest(data):
    return hashlib.sha256(data).hexdigest()


def fingerprint(data):
    return digest(json.dumps(data, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode())[:10].upper()


def number(n):
    return round(float(n), 4)


def group_key(key):
    if key.startswith("strip_"):
        return "strip"
    if key.startswith("brace"):
        return "brace"
    if key.startswith(("stud_", "earth_")):
        return "stud"
    if key.startswith("hinge_"):
        return "tube"
    return key


def collect_kits(sheet):
    for name in ("structurePlan", "fixingPlan"):
        plan = sheet.get(name) or {}
        yield name, plan
        for key, sub in plan.items():
            if isinstance(sub, dict) and key != "config" and ("kits" in sub or "issues" in sub or sub.get("pending")):
                yield key, sub


def lock_hole_ids(plan):
    """A reused drawing cut belongs to the lock but is not machined again."""
    return {h["id"] for h in plan.get("holes", ())} | set(plan.get("reused", ()))


def door_cut_ids(pieces):
    return {key: {h["id"] for h in pieces[key].get("holes", ()) if h.get("cutStatus") != "outside"}
            for key in ("door", "door_right") if key in pieces}


def lock_needs_review(plan, ids, door_cuts):
    return bool(plan.get("issue") or (door_cuts is not None and
                ids - door_cuts.get(plan.get("face", "door"), set())))


def outer_hinge(row, fixed_code):
    """Inner-door kits can share the SKU but have their own axis."""
    return (row.get("code") == fixed_code and row.get("key", "").startswith("item/")
            and not row.get("depth"))


def equipment_mode(sheet, p, door_cuts=None):
    ident = p["item"]
    if p.get("mount"):
        return "简化占位 · 待核" if p.get("placeholder") else "仅定位 · "+{
            "axis":"同轴", "through":"穿板", "pair":"两点连接", "fixed":"板面固定"}[p["mode"]]
    if p["type"] == "lock":
        group = next((g for g in sheet.get("lockPlan", []) if g["id"] == p["id"]), {})
        pending = group.get("check") and not group.get("confirmed")
        ids = lock_hole_ids(group)
        if not ids:
            return "仅定位 · 核对锁扣" if pending else "仅定位 · 未开锁孔"
        hints = []
        reused = dict.fromkeys(group.get("reused", ()))
        fresh = dict.fromkeys(h["id"] for h in group.get("holes", ()) if h["id"] not in reused)
        if fresh:
            hints.append("开孔 " + "、".join(fresh))
        if reused:
            hints.append("沿用原孔 " + "、".join(reused))
        if lock_needs_review(group, ids, door_cuts):
            hints.append("锁孔与定位待核")
        if pending:
            hints.append("锁扣待核")
        return " · ".join(hints)
    if p["type"] in ("ring", "wall", "plate"):
        seat = p.get("seat") or {}
        return ("关联 " + seat["holeId"]) if seat.get("holeId") else (
            "沿用原孔" if seat.get("source") == "native" else "仅定位")
    if p["type"] == "hinge":
        sides = sheet.get("hingePlan", {}).get("sides")
        return {"installed": "安装侧结构孔", "both": "双侧预留", "none": "仅定位"}.get(sides, "按本版结构图")
    if p["type"] == "box":
        cfg = sheet.get("structurePlan", {}).get("fastening", {})
        option = next((r["option"] for r in cfg.get("boxes", []) if r["option"]["id"] == ident
                       and r["option"]["index"] == p["index"]), {})
        return "固定待核" if cfg.get("pending") else (
            "仅定位" if option.get("mode", "locate") == "locate" else "种焊" if option.get("mode") == "weld" else "螺钉固定")
    return ""


def parameter(value):
    """Blank an absent physical value without suppressing independent review notes."""
    text = (value or "").strip()
    if not text or re.fullmatch(r"[-—–/]|0(?:\.0+)?(?:\s*(?:kg|mm))?|待核对?|(?:材料|材质|板厚)?待确认|未提供|未指定|未填写|图纸未注明|暂无数据|未单列|未知|未注明|多材质", text):
        return ""
    if any(word in text for word in ("估算", "推测", "图纸待核", "（图示）")):
        return ""
    return text


def confirmed_mass(kg, source):
    return (source in ("CAD 净体积", "原始 STEP 净体积", "盖板净体积", "弯角件图签")
            and type(kg) in (float, int) and 0 < kg < float("inf"))


def material_density(mat):
    """Engineering stock density in g/cm³, shared by net mass and developed blanks."""
    grade = (mat.get("grade") or "").upper().replace(" ", "")
    rho = {"cold_rolled": 7.85, "galvanized": 7.85}.get(mat.get("category"))
    if mat.get("category") == "stainless":
        if grade in {"304", "SUS304", "SUS304L", "AISI304", "AISI304L", "06CR19NI10", "304L"}:
            rho = 7.93
        elif grade in {"316", "316L", "SUS316", "SUS316L", "AISI316", "AISI316L", "06CR17NI12MO2"}:
            rho = 7.98
    return rho


def native_measure(part):
    """Use the actual solid after machining, in mm³. No finish or stock allowance."""
    rho = material_density(part.get("material") or {})
    volume = part.get("volume")
    fields = {}
    if part.get("size") and all(math.isfinite(v) and v > 0 for v in part["size"]):
        fields["size"] = " × ".join(f"{round(v, 4):g}" for v in part["size"]) + " mm"
    if (part.get("thickness") or 0) > 0 and math.isfinite(part["thickness"]):
        fields["gauge"] = f'{part["thickness"]:g} mm'
    if rho and type(volume) in (float, int) and 0 < volume < float("inf") and part.get("valid", True) and not part.get("placeholder"):
        fields.update(kg=volume*rho/1e6, source="CAD 净体积")
    return fields


def attach_measurements(rows, scene, mesh, qty, brace_profile=None):
    # Measurements annotate existing references. No additional line, price or
    # stock consumption is created. A partial kit never gets a partial weight.
    sources = {p["id"]: native_measure(p) for p in mesh["parts"] if not p.get("accessoryId")}
    for piece in scene["placements"]:
        if piece.get("measure"):
            sources[piece["id"]] = piece["measure"]
    for row in rows:
        if brace_profile and row.get("part") == "brace":
            # Drawing weights only. A trial solid cannot fill an unsigned value.
            row["gauge"] = f'{brace_profile["thickness"]:g} mm'
            if (kg := brace_profile["unitKg"]) is not None:
                row.update(unitKg=kg, cabinetKg=number(kg*row["per"]), totalKg=number(kg*row["total"]),
                           massSource="弯角件图签")
            continue
        if row["key"].startswith("kit/entry/") and row["unit"] == "块" and scene.get("entry"):
            items = [scene["entry"]] * int(row["per"])
        else:
            items = [sources.get(point["id"]) for point in row["points"]]
        if not items or not all(items):
            continue
        first = items[0]
        for key, dest in (("material", "material"), ("size", "installedSize"), ("gauge", "gauge")):
            value = parameter(first.get(key))
            if value and not row.get(dest) and all(parameter(item.get(key)) == value for item in items):
                row[dest] = value
        source = first.get("source")
        if len(items) == row["per"] and all(
                item.get("source") == source and confirmed_mass(item.get("kg"), source) for item in items):
            # Distinct verified leaves retain their actual sum internally. The
            # workbook only publishes weights for a row with a common unit mass.
            per_cabinet = sum(item["kg"] for item in items)
            row.update(cabinetKg=per_cabinet, totalKg=per_cabinet*qty, massSource=source)
            if all(abs(item["kg"]-first["kg"]) < 1e-7 for item in items):
                row["unitKg"] = first["kg"]


def bill_instances(sheet, placements, strips):
    for row in sheet["rows"]:
        # bind_stay can restore a selected stay even without a controls kit.
        if row.get("assemblyRole") == "stay" and (sheet.get("stayRule") or {}).get("code") == row["code"]:
            continue
        if has_assembly_owner(sheet, row, strips):
            continue  # Counted by the actual CAD primitive or linked controls kit.
        pieces = [] if row["depth"] else placements.pop(row["id"], [])
        variants = row.get("coverSizes")
        if not variants:
            yield row, pieces
            continue
        # Match by local face rather than by render order (including mirrored doors).
        faces = [side for group in variants for side in group["sides"]]
        if (len(faces) != row["perUnit"] or len(set(faces)) != len(faces)
                or sorted(faces) != sorted(p.get("windowSide", "") for p in pieces)):
            raise ValueError("底座盖板的板面与清单数量不符，请重新生成。")
        for group in variants:
            yield dict(row, path=row["path"]+"/"+group["sides"][0], **group), [
                p for p in pieces if p["windowSide"] in group["sides"]]


def build_bill(request, mesh, scene):
    sheet = request["materialBom"]
    qty = request.get("quantity", sheet["units"])
    if qty <= 0 or qty != sheet["units"]:
        raise ValueError("工程台数与物料版次不符")
    rows, issues, links, parts = [], [], {}, {}
    spec, core = sheet["spec"], sheet.get("structurePlan") or {}
    revision = request["parameters"]["revision"]
    def add(key, kind, name, code, size, mat, per, unit, source, area, note="", **fields):
        no = f"{len(rows)+1:02}"
        row = dict(key=key, no=no, kind=kind, name=name, code=code, spec=parameter(size), material=parameter(mat),
                   per=number(per), total=number(per*qty), unit=unit, source=source, area=area,
                   note=note, points=[], docs=[], **fields)
        rows.append(row)
        return row

    def warn(row, reason, action="assembly"):
        msg = dict(no=row["no"] if row else "", text=reason, action=action)
        if msg not in issues:
            issues.append(msg)

    def place(row, p, point, side, mode=""):
        code = row["code"] or "KIT"
        index = len(row["points"])+1
        row["points"].append(dict(id=p["id"], side=side, mode=mode, xyz=[round(v,3) for v in point]))
        p.update(no=row["no"], label=f'AE-{row["no"]}-{code}-{index}')
        links[p["id"]] = row["no"]

    # A machining instance and its kit describe the same stud. Group equivalent
    # parts by local shape, independent of origin. Never collapse different hole layouts.
    groups = {}
    brace = (core.get("panels") or {}).get("brace") or {}
    trial = brace.get("endPending")
    profile = brace.get("profile")
    hp = sheet.get("hingePlan") or {}
    joint = hp.get("joint")
    for p in mesh["parts"]:
        ident, name = p["id"], p["name"]
        if p.get("accessoryId"):
            parts[p["accessoryId"]] = p
            continue
        group = group_key(ident)
        lo, hi = p["bounds"]
        center = [(a+b)/2 for a,b in zip(lo,hi)]
        material = p.get("material") or {}
        mat = " · ".join(filter(None, (material.get("name"),material.get("grade"))))
        size = " × ".join(f"{round(b-a,2):g}" for a,b in zip(lo,hi))+" mm"
        code = p.get("code") or ""
        if group=="brace" and profile:
            if (code != profile["code"] or abs(hi[2]-lo[2]-profile["length"])>.01
                    or p.get("thickness") != profile["thickness"]):
                raise ValueError("弯角件图号、长度或板厚与试装配置不符")
            mat = profile["material"]
            size = f'{profile["width"]:g} × {profile["depth"]:g} × {profile["length"]:g} mm'
        if group=="strip":
            strips=core["panels"]["strips"]
            rule=core["doorStripRule"]
            if abs(hi[0]-lo[0]-strips["length"])>.01:
                raise ValueError("门安装条长度与弯角件孔距不符")
            mat=rule["material"]
            code=rule["code"]
        bought_tube = group == "tube" and "25" in name
        if bought_tube and any(r["code"] == "30209000002" for r in sheet["rows"]):
            parts[ident] = p
            continue
        if group == "stud":
            size = code
        elif group == "mount" and core:
            mat = mat or (core.get("mountPlateRule") or {}).get("material", "")
            size = f'{core["width"]:g} × {core["height"]:g} × {p["thickness"]:g} mm'
        elif p.get("thickness"):
            size += f' · t{p["thickness"]:g}'
        ref = None
        if group == "mount":
            # Origin is not a fabrication dimension. Slots and through cuts are.
            x,z = core.get("origin", [lo[0],lo[2]])
            ref = [core.get("folded"),sorted((round(px-x,3),round(pz-z,3)) for px,pz in core.get("studs",[]))]
        if group not in ("strip","stud","tube") and (group!="brace" or (p.get("holes") and not profile)):
            shape = sorted(tuple(round(x-o,3) for x,o in zip(v,lo)) for v in p["vertices"])
            ref = [ref,shape]
        mark = fingerprint([code,mat,size,ref])
        if mark not in groups:
            group_name = "门板" if group in ("brace","door","door_right","tube") else "箱体"
            kind = "采购" if group=="stud" else "自制"
            display = "门板加强件" if group=="brace" else name.lstrip("左右") if group=="tube" else name
            note = "仅列用量" if group=="stud" else "按本版加工图核对"
            if group=="brace" and trial:
                display = "弯角件"
                note = f'端孔 Ø{brace["endBore"]:g} 试装待核'

            row = add("cad/"+ident, kind, display,
                      code, size, mat, 0, "根" if group=="stud" or (group=="brace" and trial) else "件",
                      "结构",group_name,note,
                      mark=mark, part=group)
            if group=="brace" and profile:
                row.update(source="手选", note=f'{profile["profile"]} 型 · {profile["count"]} 孔 · 试装待核，暂停加工')
            if group=="strip":
                row.update(name=rule["name"],area="门板",unit="根",source="手选",note="随弯角件孔距 · 紧固件待核",
                           spec=f'{strips["length"]:g} × {rule["width"]} × {rule["depth"]} mm · t{rule["thickness"]}')
            if group=="tube" and joint:
                if abs(hi[2]-lo[2]-joint["length"]) > .01:
                    raise ValueError("动铰链管长度与试装规则不符")
                row.update(name="动铰链管", spec=f'{joint["length"]:g} mm · t1.5', unit="根",
                           kind="采购" if bought_tube else "自制", source="手选" if joint["manual"] else "联动",
                           note=f'上下各 {joint["endGap"]:g} mm · 凸焊贴合待核', charge=False)
            groups[mark] = row
        row = groups[mark]
        row["per"] += 1
        row["total"] = number(row["per"]*qty)
        place(row,p,center,{"door":"左门" if spec["doors"]==2 or spec["hinge"]=="left" else "右门",
                            "door_right":"右门"}.get(p.get("group"),"箱体"),
              "种焊" if group=="stud" else "实体中心")
    if brace.get("perUnit") and sum(r["per"] for r in rows if r.get("part")=="brace") != brace["perUnit"]:
        raise ValueError("弯角件数量与门板装配规则不符")
    placements = defaultdict(list)
    for p in scene["placements"]:
        placements[p["item"]].append(p)
    reasons = {c["item"]:c["reason"] for c in scene["issues"]}
    door_cuts = door_cut_ids({p["id"]: p for p in mesh["parts"]})
    strips = any(row.get("part") == "strip" for row in rows)
    for r, instances in bill_instances(sheet, placements, strips):
        item, code = r["id"], r["code"]
        kind = "自制" if r["kind"]=="accessory" else "采购"
        note = []
        if r.get("mountEdition"):
            note.append("装配规则 V"+str(r["mountEdition"]["number"]))
        size = parameter(r.get("specification"))
        if r.get("modelStatus") == "pending":
            note.append("模型待核")
        if (r.get("fitting") or {}).get("placeholder"):
            note.append("简化占位 · 禁止作为加工依据")
        if r.get("rod"):
            rod = r["rod"]
            if rod.get("length"):
                size += f' · 装配长度 {rod["length"]:g} mm'
        if r["depth"]:
            note.append("总成子件")
        area = "门板" if instances and instances[0]["type"] in ("box","lock","short","long","hinge") else "箱体"
        if instances and instances[0].get("mount")=="door":
            area="门板"
        mat = "" if code == "FJ.AE.HDXBGJ" and r.get("modelVersion") == 1 else r.get("material")
        row = add("item/"+r["path"],kind,r["name"],code,size,mat,r["perUnit"],r["unit"],
                  r["source"],area," · ".join(note),item=item,depth=r["depth"],model=r.get("modelVersion"),
                  charge=r.get("charged", True),asset=r.get("modelAsset"),drawing=r.get("drawing") or "")
        if r.get("rod"):
            row["rodSide"] = r["rod"].get("side")
        if r.get("mountEdition"):
            row["mountEdition"] = r["mountEdition"]["number"]
        if abs(row["total"] - r["quantity"]) > .0001:
            warn(row,"选料总量与工程台数不一致")
        if (r.get("rod") or {}).get("overLimit"):
            warn(row, f'超出供货上限 {r["rod"]["overLimit"]:g} mm',"stock")
        if code=="30209000002":
            for key,part in list(parts.items()):
                if key.startswith("hinge_"):
                    place(row,part,[(a+b)/2 for a,b in zip(*part["bounds"])],"门板","焊接")
                    parts.pop(key)
        for p in instances:
            if p.get("edition") != r.get("mountEdition", {}).get("number"):
                raise ValueError(r["name"]+"的三维装配与本版清单所用规则不同，请按本柜修订重新生成。")
            mode = equipment_mode(sheet, p, door_cuts)
            place(row,p,p["point"],p["side"],mode)
            if p.get("issue"):
                warn(row,str(p["issue"]))
            if mode.startswith("仅定位") or "待核" in mode:
                warn(row, mode+"，请核对固定方式","holes")
            if p.get("length") and abs(p["length"]-(r.get("rod") or {}).get("length",0))>.01:
                warn(row,"锁杆长度与本版清单不符")
        for key,part in list(parts.items()):
            if key==item or key.startswith(item+"/"):
                place(row,part,[(a+b)/2 for a,b in zip(*part["bounds"])],"原定位","实体中心")
                parts.pop(key)
        if r.get("assemblyRole"):
            warn(row, "未匹配装配配置，按本版选料核对")
        elif not r["depth"] and r.get("measure")=="piece" and len(row["points"])!=r["perUnit"]:
            warn(row,reasons.get(item,"装配实例数与选料不一致"))
    for part in parts.values():
        warn(None,part["name"]+" · 加工实体未匹配物料")
    for key,group in collect_kits(sheet):
        for issue in group.get("issues",[]):
            warn(None,str(issue))
        if group.get("pending"):
            warn(None,"待技术确认固定点或板面加工","holes")
        for kit in group.get("kits",[]):
            name,n = kit["name"],kit["perUnit"]
            if key=="structurePlan" and name.startswith(("安装板种焊螺柱","接地种焊螺柱")):
                owner = next((r for r in rows if r.get("part")=="stud" and name.startswith(r["name"])),None)
                if not owner or owner["per"]!=n:
                    warn(owner,name+" · 结构与螺柱数量不符")
                continue
            unit=kit.get("unit","套")
            join="kit/"+key+"/"+name
            same=next((r for r in rows if r["key"]==join),None)
            if same:
                same["per"]+=n
                same["total"]=number(same["per"]*qty)
            else:
                stay=sheet.get("stayRule")
                if key == "outfit" and kit.get("owner"):
                    owner = kit["owner"]
                    host = next((p for p in group["parts"] if p["item"] == owner), None)
                    mounted = [a for p in scene["placements"] if p["item"] == owner for a in p.get("hardware", ())]
                    if (not host or len(host["points"]) != n or len(mounted) != n
                            or sorted(a["index"] for a in mounted) != list(range(int(n)))):
                        raise ValueError(name+"与三维紧固点数量不符，请核对主件。")
                    top = host["face"] == "top"
                    row = add(join,"配套",name,"",kit["specification"],"",n,unit,"联动","柜顶" if top else "柜底",
                              "螺栓长度与锁紧方式待核" if top else
                              "螺栓长度、锁紧方式和卡舌实际压缩量待核" if "baseDrop" in host else
                              "螺栓长度、卡舌让位与锁紧方式待核")
                    for pos in sorted(mounted, key=lambda a: a["index"]):
                        anchor = host["points"][pos["index"]]
                        expected = (anchor["x"], anchor["y"], spec["height"] if top else 0)
                        if any(abs(a-b) > .001 for a, b in zip(pos["xyz"], expected, strict=True)):
                            raise ValueError(name+"与安装孔不同心，请核对三维位置。")
                        place(row, {"id":join+"/"+str(pos["index"])}, pos["xyz"], row["area"],
                              "试装 · "+anchor.get("holeId","仅定位"))
                elif key == "controls" and (lift := sheet.get("liftRule")) and name == lift["name"]:
                    mounted = sorted(placements.pop("@door-lift", []), key=lambda p: p["index"])
                    active = [i for i,q in enumerate(group["config"]["leaves"]) if q.get("liftR1") and q["lift"]]
                    if [p["index"] for p in mounted] != active or len(active) != n:
                        raise ValueError("TS015 门提升器数量与所选门扇不符")
                    hole = (f'2 个 {lift["bore"]:g} × {lift["slot"]:g} mm 长圆孔' if lift.get("slot")
                            else f'2×Ø{lift["bore"]:g}')
                    row = add(join,"采购件",name,lift["code"],f'孔距 {lift["pitch"]:g} mm · {hole}',
                              "碳钢",n,unit,"手动","门内","试装 · "+"、".join(lift["review"])+"待核")
                    width = spec["width"]
                    x = width/(2 if spec["doors"]==2 else 1)-2.5-lift["edge"]
                    z = lift["doorEnd"]+lift["bottom"]
                    y = core["gauge"]["door"]+lift["standOff"]
                    for p in mounted:
                        hand = group["leaves"][p["index"]]["hand"]
                        left = x if hand == "left" else width-x
                        axis = (left, y+lift["depth"]/2, z-lift["drop"]+lift["wheel"]/2)
                        if p["face"] != hand or any(abs(v-w) > .001 for v,w in
                                zip(p["point"]+p["axis"],(left,y,z,*axis),strict=True)):
                            raise ValueError("TS015 孔排或轮轴与试装基准不符")
                        place(row,p,p["point"],p["side"],"安装板孔排中点 · 试装")
                elif key == "controls" and lift and (kit := lift.get("hardware")) and name in (kit["stud"],kit["sleeve"],kit["nut"]):
                    kind = next(k for k in ("stud","sleeve","nut") if kit[k] == name)
                    desc = {"stud":"M5×12","sleeve":f'Ø{kit["sleeveOD"]:g} × {lift["standOff"]:g} mm',"nut":"M5"}
                    row = add(join,"紧固件",name,"",desc[kind],"",n,unit,"联动","门内","随 TS015 试装")
                    for p in scene["placements"]:
                        if p["item"] != "@door-lift":
                            continue
                        points = sorted(a["point"] for a in p.get("hardware",()) if a["kind"]==kind)
                        x,y,z = p["point"]
                        y += lift["thickness"] if kind=="nut" else -lift["standOff"]
                        for i,(point,sign) in enumerate(zip(points,(-1,1),strict=True)):
                            expected = (x+sign*lift["pitch"]/2,y,z)
                            if any(abs(v-w)>.001 for v,w in zip(point,expected,strict=True)):
                                raise ValueError(name+"与门提升器长圆孔不同心")
                            place(row,{"id":f'lift-kit/{p["index"]}/{kind}/{i}'},point,p["side"],"长圆孔中心")
                    if len(row["points"]) != n:
                        raise ValueError(name+"与门提升器数量不符")
                elif key == "controls" and stay and name==stay["name"]:
                    add(join,"采购件",name,stay["code"],"90°","",n,"件","手动","门板")
                else:
                    # Inner leaf equipment also appears on its hinge post. The
                    # kit list is the sole owner, independent of outer-door SKUs.
                    inner = key == "innerDoor"
                    code = kit.get("code", "") if inner or key == "controls" else ""
                    size = inner_kit_spec(kit) if inner else ""
                    included = (kit.get("charged") is False or kit.get("charge") is False
                                or (inner and kit.get("kind") and kit["kind"] not in INNER_PRICED))
                    row = add(join,"配套",name,code,size,"",n,unit,"联动","内门" if inner else "配套",
                              "随主件" if included else "规格待核")
                    if included:
                        row["charge"] = False
    if joint:
        pins = placements.pop("@hinge-pin", [])
        rule = joint["rule"]
        count = hp["count"]
        fixed = sum(r["per"] for r in rows if outer_hinge(r, rule["fixedCode"]))
        tubes = sum(r["per"] for r in rows if r.get("part") == "tube")
        expected = sorted((round(x, 2), round(hp["axis"]["front"], 2), round(z, 2))
                          for z in hp["levels"] for x in (
                              [hp["axis"]["edge"], spec["width"]-hp["axis"]["edge"]] if spec["doors"]==2
                              else [hp["axis"]["edge"] if spec["hinge"]=="left" else spec["width"]-hp["axis"]["edge"]]))
        if fixed != count or tubes != count or len(pins) != count or any(
                abs(v-w) > .011 for one,two in zip(expected, sorted(p["point"] for p in pins))
                for v,w in zip(one,two)):
            raise ValueError("动静铰链和插销数量或轴线不一致")
        row = add("hinge-pin","配套","铰链插销","",f'Ø{rule["pinDiameter"]:g} × {rule["pinLength"]:g} mm',
                  "",count,"根","联动","门板","试装 · 供货待核 · 不另计价",charge=False,part="pin")
        for p in pins:
            place(row,p,p["point"],p["side"],"试装")
    foam = placements.pop("@foam",[])
    meeting = (sheet.get("foamRule") or {}).get("meeting")
    if meeting and spec["model"] == "AE-202" and sheet["linkage"]["settings"]["foam"]:
        usage = sheet["linkage"].get("foam") or {}
        routes = {p["side"]:p for p in foam}
        labels = {"左门":"left","右门":"right","左门搭边":"strip"}
        opened = meeting.get("rightOpen", False)
        left_open = meeting.get("leftOpen", False)
        runs = int(opened) + int(left_open)
        if (len(foam) != 3 or routes.keys() != labels.keys() or usage.get("loops") != 2-runs or
                usage.get("openRuns", 0) != runs or
                any(not p.get("solids") or abs(p["length"]-usage.get(labels[side], -1)) > .0051
                    for side,p in routes.items()) or
                abs(sum(p["length"] for p in foam)-usage.get("perUnit", -1)) > .0051):
            raise ValueError("双开门密封条与搭边纵条的轨迹或长度不符，请重新生成。")
        strip = routes["左门搭边"]
        expected = [(spec["width"] - 5 + meeting["lapWidth"] + meeting["bend"])/2, meeting["seat"], meeting["end"]]
        if any(abs(u-v) > .001 for u,v in zip(strip["point"],expected)):
            raise ValueError("左门纵条未贴合搭边基准，请核对定位。")
        name = sheet["foamRule"]["name"]
        left_label = "左三边" if left_open else "左圈"
        right_label = "右三边" if opened else "右圈"
        size = f'R{meeting["radius"]} · {left_label} {usage["left"]:.2f} / {right_label} {usage["right"]:.2f} mm'
        row = add("foam","工艺",name,"",size,"PU",2,"条" if left_open else "道" if opened else "圈","自选" if usage.get("manual") else "随门","门板",
                  f'含纵条每台 {usage["perUnit"]:.2f} mm · 试装待核 · 不计价',charge=False)
        for side in ("左门","右门"):
            place(row,routes[side],routes[side]["point"],side,"路径基点")
        size = f'R{meeting["radius"]} · {usage["strip"]:.2f} mm'
        row = add("foam-lap","工艺","左门搭边纵条","",size,"PU",1,"条","联动","门板",
                  "上下端衔接及压缩待核 · 不计价",charge=False)
        place(row,strip,strip["point"],strip["side"],"纵条下端")
        foam = []
    elif sheet.get("foamRule"):
        usage = sheet["linkage"].get("foam")
        expected = (2 if spec["model"] == "AE-202" else 1) if sheet["linkage"]["settings"]["foam"] else 0
        if len(foam) != expected or len({p["side"] for p in foam}) != expected or (expected and (
                not usage or usage.get("loops") != expected or not all(p.get("solids") for p in foam) or
                any(abs(p["length"] - usage["perDoor"]) > .0051 for p in foam) or
                abs(sum(p["length"] for p in foam) - usage["perUnit"]) > .0051)):
            raise ValueError("密封条的轨迹、圈数或长度与本柜规则不一致，请重新生成。")
    if foam:
        rule = sheet.get("foamRule")
        usage = sheet.get("linkage",{}).get("foam") or {}
        spec_text = "每扇 "+str(round(foam[0]["length"],2))+" mm"
        if rule:
            spec_text = f'R{rule["radius"]} · 每扇 {usage["perDoor"]:.2f} mm · 每台 {usage["perUnit"]:.2f} mm'
        row = add("foam","工艺",rule["name"] if rule else "门板发泡条","",spec_text,"PU" if rule else "",
                  len(foam),"圈","自选" if usage.get("manual") else "随门","门板",
                  "外角轨迹试装待核 · 不计价" if rule else "工艺用量 · 不计价",charge=False)
        for p in foam:
            place(row,p,p["point"],p["side"],"路径基点")
    bind_stay(sheet, rows, placements, add, place, warn)
    annotate_kits(rows, request.get("bomKits", {}), warn)
    extras=placements.pop("@reference",[])
    if extras:
        row=add("extras","工艺","结构配套定位","","按工艺清单核对","",1,"组","随柜","箱体","试装示意 · 不重复计量",charge=False)
        for p in extras:
            place(row,p,p["point"],p["side"],"试装中心")
    for p in scene["placements"]:
        if "no" not in p:
            raise ValueError("未归属的试装模型")
    if placements:
        raise ValueError("重复的物料归属")
    for reason in sheet.get("warnings",[]):
        warn(None,str(reason))
    attach_measurements(rows, scene, mesh, qty, profile)
    return dict(version=1,revision=revision,bomRevision=sheet["revision"],cabinet=spec["model"],
                size=[spec[k] for k in ("width","height","depth")],qty=qty,rows=rows,
                issues=issues,changes=[],links=links)
