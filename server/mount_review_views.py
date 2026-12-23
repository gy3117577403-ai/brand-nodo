"""Read-only installation datums for the rule editor. Never emit manufacturing operations."""
import ae_fixings as fix
import ae_hinges as hinge
import ae_linkage as linkage
import ae_lockcuts
import ae_outfit
import ae_structure
import material_fittings as fit


def axis(name, index, value, sign=1):
    return dict(label=name, axis=index, value=round(value, 4), sign=sign)


def seat(label, location, *axes):
    return dict(label=label, location=location, axes=list(axes))


def point(u, v, x, y, z, label, slot=0, **detail):
    # u,v are distances from the lower left of the displayed face (not mirrored CAD coordinates).
    return dict(u=round(u, 4), v=round(v, 4), x=x, y=y, z=z, label=label, slot=slot, **detail)


def panel(name, camera, w, h, points, origin="距左边", vertical="距底边", **detail):
    return dict(name=name, camera=camera, width=w, height=h, points=points,
                horizontal=origin, vertical=vertical, **detail)


def view(kind, action, seats, panels, note, *, related=(), kits=(), turn=None, step=2, **extras):
    return dict(kind=kind, action=action, seats=seats, panels=panels, note=note,
                related=list(related), kits=list(kits), turn=turn, step=step, **extras)


def doors(sheet, row, w, h, dual):
    key = row["id"]
    width, height = w/(2 if dual else 1)-5, h-6
    drive = sheet.get("linkage", {}).get("drive") or {}
    rod = row.get("rod")
    target = drive.get("id") if rod else key
    locks = [l for l in sheet.get("lockPlan", []) if l["id"].split("/")[0] == target]
    boxes = [b for b in sheet.get("structurePlan", {}).get("fastening", {}).get("boxes", [])
             if b["option"]["id"] == key]
    related = [r["id"] for r in sheet["rows"] if r["id"] != key and
               (r["id"] == drive.get("id") or r.get("rod"))]
    if not (locks or boxes):
        return
    seats, panels = [], []
    for i, part in enumerate(locks or boxes):
        right = part["hand"] == "right" if locks else part["right"]
        leaf = ("右门板" if right else "左门板") if dual else "门板"
        start = (w/2 if dual and right else 0)+2.5
        def mark(x, y, name, **detail):
            return point(x, y, start+x, 0, y+3, name, i, **detail)
        x, y = part["x"], part["y"]
        if rod:
            if not rod.get("length"):
                return
            shaft = drive["shaft"]
            top = rod["side"] == "top"
            end = shaft+(1 if top else -1)*(rod["length"]-linkage.PROFILE["pin"])
            seats.append(seat("上杆" if top else "下杆", leaf+"内侧 · "+("上杆" if top else "下杆")))
            points = [mark(x, shaft, "传动轴中心"), mark(x, end, "杆端高度")]
            panels.append(panel(leaf+" · 传动轴线", "front", width, height, points))
        elif locks:
            seats.append(seat(str(i+1), leaf+"外侧", axis("距锁边", 0, part["edge"], 1 if right else -1),
                              axis("中心距门底", 2, y)))
            pattern = part["holes"] or ae_lockcuts.pattern(part["kind"], part["face"], part["u"], y,
                                                         part["rule"].get("allowance", 0))
            points = []
            for hole in pattern:
                shape = hole["type"]
                text = ("Ø"+format(hole["diameter"], "g") if shape == "circle" else
                        ("方孔 " if shape == "rectangle" else "异形孔 ")+
                        f'{hole["width"]:g} × {hole["height"]:g}')
                dims = {k:hole[k] for k in ("width", "height", "diameter", "contour") if k in hole}
                points.append(mark(width-hole["u"] if right else hole["u"], hole["v"], text,
                                   mirror=right, **dims))
            panels.append(panel(leaf+" · 外视", "front", width, height, points))
        else:
            option = part["option"]
            seats.append(seat(str(i+1), leaf+"内侧", axis("左右偏移", 0, x-width/2), axis("中心距门底", 2, y)))
            mode = option["mode"]
            bore = option["bore"] if mode == "screw" else None
            desc = f"Ø{bore:g}" if bore else "焊接点" if mode == "weld" else "固定点"
            if fit.locate_only(row.get("code"), option.get("version")):
                length, width_mm = fit.DRAWING_BOX["slot"]
                desc = f"长圆孔中心 {length} × {width_mm} mm"
            points = [mark(width-p["u"] if right else p["u"], p["v"], desc, diameter=bore)
                      for p in part["points"]]
            panels.append(panel(leaf+" · 正投影", "front", width, height, points))
    if rod:
        return view("rod", "传动端点", seats, panels, "标注沿传动轴的投影高度，换位随大锁联动。", related=related,
                    turn=5, step=1, length=rod["length"], stock=rod["stock"], parent=target)
    if locks:
        big = locks[0]["kind"] == "MS821"
        return view("lock", "联动孔位", seats, panels, "门外正视 · 仅核对锁孔轮廓，开孔在板面开孔中确认。",
                    turn=4 if big else None, related=related if big else [])
    action = {"screw":"联动孔位", "weld":"焊接点"}.get(mode, "定位点")
    if fit.locate_only(row.get("code"), option.get("version")):
        return view("box", action, seats, panels, "门内安装耳贴合门板，四个槽中心仅作定位，门板不加工。", turn=4, step=1)
    return view("box", action, seats, panels, "从门外看门内固定点，按正视方向标注。", turn=4, step=1)


def hinges(sheet, tube, w, h, dual):
    hp, spec = sheet["hingePlan"], sheet["spec"]
    gauge = sheet.get("structurePlan", {}).get("gauge", {}).get("door", 2)
    hands = ("left", "right") if dual else (spec["hinge"],)
    seats, points = [], []
    for rank, z in enumerate(hp["levels"]):
        for hand in hands:
            i = len(seats)
            if tube and i >= hp["tubeCount"]:
                continue
            prefix = "左" if hand == "left" else "右"
            name = "下" if not rank else "上" if rank == len(hp["levels"])-1 else (
                "中" if len(hp["levels"]) == 3 else "中"+str(rank))
            board = ((prefix if dual else "")+"门板 · 铰链折边" if tube else prefix+"侧板 · 前折边")
            seats.append(seat((prefix if dual else "")+name, board,
                              axis("中心距柜底", 2, z)))
            pivot = hp.get("axis", {})
            edge = pivot.get("edge", 9.1+gauge-2) if tube else hinge.FRAME_X
            x = edge if hand == "left" else w-edge
            if tube:
                points.append(point(x,z,x,pivot.get("front", 8.5),z,"焊接管轴心",i))
            else:
                for pos in (z-hinge.PITCH/2,z+hinge.PITCH/2):
                    points.append(point(x,pos,x,20,pos,"Ø5",i,diameter=5))
    return view("tube" if tube else "hinge", "焊接点" if tube else "联动孔位", seats,
                [panel("门板折边" if tube else "围板 · 正视", "front", w, h, points)],
                "25 mm 管替换原焊接管，凸点贴合工艺待确认，门板不开槽。" if tube else
                "每组双孔，中心距 "+str(hinge.PITCH)+" mm。"+("左右同高。" if dual else "仅标注铰链侧。"),
                related=[r["id"] for r in sheet["rows"] if r["code"] == (hinge.HINGE if tube else hinge.TUBE)])


def horizontal(sheet, row, w, h, d):
    plan, key = sheet["fixingPlan"], row["id"]
    wrap = plan.get("wrap", sheet["spec"]["thickness"])
    pw, pd = w-2*wrap, d-22.6-wrap
    outfit = plan.get("outfit", {})
    parts = outfit.get("parts", [])
    part = next((p for p in parts if p["item"] == key), None)
    plate = row["code"] == fix.PLATE
    stations = [p for p in plan.get("stations", []) if p["item"] == key or (plate and p["kind"] == "ring")]
    if not part and not stations:
        return
    if stations and stations[0]["kind"] == "wall":
        seats, points = [], []
        for p in stations:
            i, x, z = p["index"], p["x"], p["z"]
            corner = ("右" if i%2 else "左")+("上" if i<2 else "下")
            seats.append(seat(corner,"背板外侧", axis("距右边" if i%2 else "距左边",0,x if i%2 else w-x,1 if i%2 else -1),
                              axis("距顶边" if i<2 else "距底边",2,h-z if i<2 else z,-1 if i<2 else 1)))
            points.append(point(w-x,z,x,d,z,f'Ø{p["diameter"]:g}',i,diameter=p["diameter"],source=p["source"]))
        rule = plan.get("wallRule")
        if rule:
            face = "双孔贴柜，折边朝柜" if rule["lip"] else "凸面贴柜，圆耳朝墙"
            direction = "左右安装" if rule.get("direction") == "horizontal" else "上下安装"
            return view("wall","四角原孔",seats,[panel("背板 · 背视","rear",w,h,points)],
                        f"{direction} · {face} · 离墙 {rule['gap']} mm · " + "、".join(rule["pending"]) + "待核")
        return view("wall","联动孔位",seats,[panel("背板 · 背视","rear",w,h,points)],
                    "从柜后看，原孔可复用。移位后按新中心核对。",turn=4,step=1)
    seats, points, related, kits = [], [], [], []
    if part:
        kind = part["kind"]
        target = next((p for p in parts if p["kind"] == "base"), None) if kind == "cover" else part
        if not target:
            return
        if kind == "cover":
            binding = part.get("seat", {})
            title = {"one": "焊件 1 · ", "two": "焊件 2 · "}.get(binding.get("member"), "底座")
            physical = binding.get("facing", part["side"])
            seats.append(seat("盖板", title + {"front":"前","back":"后","left":"左","right":"右"}[physical] + "窗"))
        else:
            seats.append(seat("整件","底板外侧" if kind == "base" else "顶板外侧",
                              axis("左右偏移",0,0),axis("前后偏移",1,0)))
        related = list(dict.fromkeys(p["item"] for p in parts if p["item"] != key))
        kits = outfit.get("kits", [])
        stations = target["points"]
        top = target["face"] == "top"
    else:
        kind = "plate" if plate else "ring"
        top = True
        related = [r["id"] for r in sheet["rows"] if r["code"] == (fix.RING if plate else fix.PLATE)]
        for p in stations:
            right = p["index"] % 2
            seats.append(seat(p.get("corner") or ("右" if right else "左"),"顶板内侧" if plate else "顶板外侧",
                              axis("距右边" if right else "距左边",0,w-p["x"] if right else p["x"],-1 if right else 1),
                              axis("距柜前",1,p["y"])))
    for p in stations:
        x, y, dia = p["x"], p["y"], p["diameter"]
        points.append(point(x-wrap,pd-p["v"],x,y,h if top else 0,f"Ø{dia:g}",p.get("index",0),
                            diameter=dia,source=p["source"],
                            conflict=ae_outfit.near_fold(w,d,wrap,p["u"],p["v"],dia)))
    face = panel(("顶板" if top else "底板")+" · 俯视","top" if top else "bottom",pw,pd,points,vertical="距前沿")
    return view(kind, "底座孔位" if kind == "cover" else "联动孔位", seats,[face],
                "盖板随窗口定位，显示底座与柜体连接孔。" if kind == "cover" else
                (f'M12 吊环 R{plan["liftingRule"]["revision"]} · '
                 + ("4 件配 4 块加强板，四角距柜侧及前后边各 50 mm。" if plan["liftingRule"]["quantity"] == 4
                    else "2 件配 2 块加强板，左右各 50 mm，进深 (D+20)/2。")
                 + "与两款防雨顶互斥。孔位、锁紧螺母及承载能力待核。"
                 if plan.get("liftingRule") and kind in ("ring", "plate") else "从上向下看，门侧在下方。尺寸从板面边缘量取。"),
                related=related,kits=kits,turn=None if kind=="cover" else 5,step=1,
                parent=target["item"] if kind=="cover" else None)


def inner_door(sheet, key, h, d):
    group = sheet["fixingPlan"].get("innerDoor", {})
    parts = group.get("parts", [])
    focus = next((p for p in parts if p["item"] == key), None)
    if not focus:
        return
    fasten = sheet["structurePlan"].get("fastening", {})
    panels = []
    for p in sorted(parts, key=lambda p:p["item"] != key):
        if p["kind"] == "leaf":
            ground = fasten.get("ground")
            if not ground:
                continue
            u, v = ground["x"], ground["y"]
            x, y, z = p["bounds"][:3]
            panels.append(panel("内门板 · 接地","front",ground["width"],ground["height"],
                                [point(u,v,x+u,y,z+v,"M6 接地螺柱")], windows=ground["windows"]))
        else:
            left = p["hand"] == "left"
            points = [point(y if left else d-y,z,x,y,z,"M6 × 16") for x,y,z in p["studs"]]
            panels.append(panel(("左" if left else "右")+"侧板 · 立柱", "left" if left else "side", d,h,points,
                                "距柜前" if left else "距柜后"))
    side = "左" if focus["hand"] == "left" else "右"
    location = "内门板 · "+side+"开" if focus["kind"] == "leaf" else side+"侧板内侧 · 立柱"
    return view("inner", "焊接点",[seat("整组",location,axis("内门进深",1,group["config"]["recess"]))],panels,
                "内门与两侧立柱共用进深。仅定位种焊螺柱，柜板不开孔。",
                related=[p["item"] for p in parts if p["item"] != key],
                kits=group.get("kits",[])+fasten.get("kits",[]))


def inside(plan, key, w, h, d):
    for p in plan.get("interior", {}).get("parts", []):
        if p["item"] != key:
            continue
        face = p["position"]["face"]
        left = face == "left"
        if face in ("left","right"):
            location = ("左" if left else "右")+"侧板内侧"
            x = p["gauge"] if left else w-p["gauge"]
            points = [point(y if left else d-y,z,x,y,z,"轨道基准") for z,y in p["points"]]
            drawing = panel(location,"left" if left else "side",d,h,points,"距柜前" if left else "距柜后")
            axes = [axis("中心距柜底",2,p["u"]),axis("中心距柜前",1,p["y"])]
            return view("rail","定位点",[seat("轨道",location,*axes)],[drawing],
                        "原规格轨道，标注安装基准，无新增柜板孔。",turn=3)
        top = face == "top"
        location = "顶板内侧" if top else "底板内侧"
        points = [point(x,y,x,y,h-p["gauge"] if top else p["gauge"],"固定点") for x,y in p["points"]]
        drawing = panel(location+" · 俯视","top" if top else "bottom",w,d,points,vertical="距柜前")
        return view("lamp" if top else "strip","定位点",[seat("整件",location,
                    axis("左右偏移",0,p["u"]-w/2),axis("中心距柜前",1,p["y"]))],[drawing],
                    "焊钉规格待核，仅标注支架固定点。" if top else "标注安装条的原有固定点，柜板不开孔。",turn=5)
    for p in plan.get("crossbars", {}).get("parts", []):
        if p["item"] != key:
            continue
        x,y,z = p["centre"]
        points = [point(a,c,a,b,c,"支承点") for a,b,c in p["points"]]
        return view("bar","定位点",[seat("横装","—",axis("左右偏移",0,x-w/2),axis("距柜前",1,y),
                    axis("中心距柜底",2,z))],[panel("横装支承点 · 正视","front",w,h,points)],
                    "四点随支架移动，固定支承待核，柜板不开孔。",turn=4)


def seals(core, w, h):
    pad, slot = core["pad"], ae_structure.SLOT
    points, seats = [], []
    for i, s in enumerate(core["slots"]):
        name = "下" if i else "上"
        z = pad[s["side"]]+pad["sealHeight"]/2
        seats.append(seat(name,("底板" if i else "顶板")+" · 前折边中缝", axis("左右偏移",0,pad["sealX"]),
                          axis("距柜前",1,pad["sealDepth"]),axis("距柜底" if i else "距柜顶",2,pad[s["side"]],1 if i else -1)))
        points.append(point(s["x"],s["z"],s["x"],s["y"],s["z"],name+"槽口",i,
                            width=slot["width"],height=slot["height"],conflict=bool(s["issue"]),
                            pad=[w/2+pad["sealX"],z if i else h-z,pad["sealWidth"],pad["sealHeight"]]))
    return view("seal","槽口核对",seats,[panel("中缝 · 正视","front",w,h,points)],
                "虚线为密封胶轮廓，实线为原槽口。上下共用横向偏移和进深。")


def describe(sheet, row):
    """Project only the selected item's real installation group, never all cabinet hardware."""
    spec, key, code = sheet["spec"], row["id"], row["code"]
    w,h,d = spec["width"],spec["height"],spec["depth"]
    dual = spec["model"] == "AE-202"
    location = row.get("mountEdition", {}).get("placement", {})
    definition = row.get("fitting") or {}
    if row.get("mountEdition", {}).get("sites") and (row.get("fitting") or {}).get("template")=="lock":
        return None
    if (row.get("mountEdition", {}).get("inTransit") or location.get("kind") == "panel" or
            definition.get("template") == "panel" and definition.get("datum")):
        # Independent imports can have a registered datum and no fixing kit.
        # Their position is supplied by the panel solver, not a door fastener.
        return None
    if code in (hinge.HINGE, hinge.TUBE) and sheet.get("hingePlan"):
        return hinges(sheet,code == hinge.TUBE,w,h,dual)
    if code == linkage.SEAL and sheet.get("structurePlan", {}).get("slots"):
        return seals(sheet["structurePlan"],w,h)
    # A placement-only box can have a valid door position without a fastening
    # pattern. Keep door projections independent of the optional fixing plan.
    door_view = doors(sheet,row,w,h,dual)
    if door_view or not sheet.get("fixingPlan"):
        return door_view
    return (horizontal(sheet,row,w,h,d) or
            inner_door(sheet,key,h,d) or inside(sheet["fixingPlan"],key,w,h,d))
