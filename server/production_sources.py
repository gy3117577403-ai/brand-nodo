"""Production candidates from one already-validated engineering revision.

Only use the snapshots supplied by the caller. In particular catalogue prices,
current assembly rules and historical spreadsheets have no role in these forms.
"""
from collections import defaultdict
import re

from ae_bom_integrity import BOUGHT, BUNDLED, IN_HOUSE, has_assembly_owner, inner_kit_spec
from ae_delivery import collect_kits, confirmed_mass, fingerprint, group_key, native_measure, parameter


PLATES = ("top", "bottom", "wrap", "mount", "door", "door_right", "brace", "strip")
METALS = {"cold_rolled": "冷轧板", "galvanized": "镀锌板", "stainless": "不锈钢板"}


def positive(value):
    if type(value) in (int, float) and 0 < value < float("inf"):
        return value


def text(value):
    return parameter(value) if isinstance(value, str) else ""


def material(value):
    if not isinstance(value, dict):
        return text(value)
    name = value.get("name") or METALS.get(value.get("category"))
    return " · ".join(dict.fromkeys(filter(None, (text(name), text(value.get("grade"))))))


def stock_for(payload, piece, group):
    if piece.get("material"):
        return piece["material"]
    if group not in PLATES or group == "strip":
        return {}
    stock = payload.get("sheetStock") or {}
    metals = (payload.get("parameters") or {}).get("materials") or {}
    board = "door" if group == "door_right" else group
    base = board if board in ("door", "mount") else "body"
    fallback = payload.get("mountMaterial" if base == "mount" else "cabinetMaterial")
    return ((metals.get("parts") or {}).get(board) or stock.get(board) or metals.get(base)
            or stock.get(base) or {"category": fallback})


def mesh_rows(payload, mesh, sheet):
    """Same ownership as ae_delivery.build_bill, without inventing CAD placements."""
    core = sheet.get("structurePlan") or {}
    brace = (core.get("panels") or {}).get("brace") or {}
    joint = (sheet.get("hingePlan") or {}).get("joint") or {}
    bought = {r.get("code") for r in sheet.get("rows", []) if r.get("code")}
    groups = {}
    for piece in mesh.get("parts", []):
        ident = piece.get("id")
        if not ident or piece.get("accessoryId"):
            continue  # A placed accessory is already counted in the engineering BOM.
        group = group_key(ident)
        code = text(piece.get("code"))
        if group == "tube" and code in bought:
            continue
        name = text(piece.get("name"))
        metal = stock_for(payload, piece, group)
        label = material(metal)
        kind, unit, spec, note = "自制", "件", "", ""
        mass = native_measure(dict(piece, material=metal if isinstance(metal, dict) else {}))
        if group == "stud":
            kind, unit, spec = "采购", "根", code
        elif group == "tube":
            name, unit, note = "动铰链管", "根", "凸焊贴合待核"
            if code and code == (joint.get("rule") or {}).get("tubeCode"):
                kind = "采购"
            if length := positive(joint.get("length")):
                spec = f"{length:g} mm"
        elif group == "brace":
            name, unit = "弯角件", "根"
            if brace.get("endPending"):
                note = "端孔试装待核"
            if profile := brace.get("profile"):
                label, note = text(profile.get("material")), "弯角件试装待核，暂停加工"
                mass = dict(kg=positive(profile.get("unitKg")), source="弯角件图签")
        elif group == "strip":
            rule = core.get("doorStripRule") or {}
            name, unit = rule.get("name") or name, "根"
            label, code = rule.get("material") or label, rule.get("code") or code
        elif group == "mount" and not label:
            label = text((core.get("mountPlateRule") or {}).get("material"))
        # Only fold equivalent physical instances. Keep different cut patterns separate.
        signature = (group, code, name, label, piece.get("thickness"))
        if group in ("strip", "brace") and piece.get("holes"):
            signature += (ident,)
        row = groups.setdefault(signature, dict(
            key="cad/" + ident, kind=kind, part=group, name=name, per=0, unit=unit, spec=spec,
            code=code, material=label, note=note, points=[], cabinetKg=0, massSource=mass.get("source")))
        row["points"].append({"id": ident})
        row["per"] += 1
        if row["cabinetKg"] is not None and confirmed_mass(mass.get("kg"), mass.get("source")):
            row["cabinetKg"] += mass["kg"]
        else:
            row["cabinetKg"] = None
    return list(groups.values())


def fallback(payload, mesh, issues):
    sheet = dict(payload.get("materialBom") or {})
    for key in ("hingePlan", "structurePlan", "fixingPlan"):
        if key not in sheet and payload.get(key):
            sheet[key] = payload[key]
    rows = mesh_rows(payload, mesh, sheet)
    issues.append("本版暂无出图清单，已按归档三维和工程选料生成，请核对装配和供货范围。")
    seen, codes = set(), {r["code"] for r in rows if r["code"] and r["part"] != "stud"}
    managed = set()
    strips = any(r["part"] == "strip" for r in rows)
    for key in ("rows", "assembly", "standardParts"):
        source = sheet if key == "rows" else payload
        for item in source.get(key) or []:
            ident, code = item.get("id"), text(item.get("code"))
            path = item.get("path") or ident or code
            if key != "rows":
                if ident in seen or code in managed:
                    continue
                if code in codes:
                    issues.append(code + "存在多个选料来源，暂按首个来源计量，请核对。")
                    continue
            if ident:
                seen.add(ident)
            if item.get("assemblyRole"):
                if code:
                    managed.add(code)
                if has_assembly_owner(sheet, item, strips):
                    continue
                issues.append(item["name"] + "未找到对应装配，暂按本版选料核对。")
            if code:
                codes.add(code)
            if not path:
                issues.append("有选配件缺少标识，请核对工程 BOM。")
                if not item.get("name"):
                    continue
                path = "unsourced-" + fingerprint([item["name"], item.get("specification"), item.get("unit")])
            variants = item.get("coverSizes") or [{}]
            for variant in variants:
                side = "/" + variant["sides"][0] if variant else ""
                rec = {**item, **variant}
                rows.append(dict(key="item/" + path + side, kind="自制" if rec.get("kind") == "accessory" else "采购",
                                 code=code, name=rec.get("name"), material=material(rec.get("material")),
                                 drawing=rec.get("drawing"), spec=rec.get("specification"), source=rec.get("source"),
                                 per=rec.get("perUnit"), total=rec.get("quantity"), unit=rec.get("unit"),
                                 note="模型待核" if rec.get("modelStatus") == "pending" else ""))
    kits = {}
    for key, group in collect_kits(sheet):
        if group.get("pending") or group.get("issues"):
            issues.append("结构或配套存在待核项，请检查固定点及板面加工。")
        for kit in group.get("kits") or []:
            name = kit["name"]
            count = positive(kit.get("perUnit"))
            if key == "structurePlan" and name.startswith(("接地种焊螺柱", "安装板种焊螺柱")):
                owner = next((r for r in rows if r.get("part") == "stud" and name.startswith(r["name"])), None)
                if owner:
                    if count != owner["per"]:
                        issues.append(name + "与三维数量不符，暂按三维数量。")
                    continue
            code = text(kit.get("code"))
            for rule in ("liftRule", "stayRule"):
                record = sheet.get(rule) or {}
                if key == "controls" and name == record.get("name") and record.get("code"):
                    code = text(record.get("code"))
            # The inner leaf has its own seats, including locks and hinges
            # with the same article numbers as the outer leaf.
            if key != "innerDoor" and code in codes:
                issues.append(name + "已列入选料，请核对配套范围。")
                continue
            unit = "件" if key == "controls" and name == (sheet.get("stayRule") or {}).get("name") else kit.get("unit")
            spec = inner_kit_spec(kit) if key == "innerDoor" else kit.get("specification")
            signature = (key, name, code, spec, unit)
            row = kits.setdefault(signature, dict(
                key=f"kit/{key}/{name}", kind="配套", name=name, code=code, spec=spec,
                unit=unit, per=0, source="联动"))
            row["per"] = row["per"] + count if count and row["per"] is not None else None
    # Different lengths or units under one kit name cannot share an edit key.
    variants = defaultdict(list)
    for kit in kits.values():
        variants[kit["key"]].append(kit)
    for group in variants.values():
        for kit in group:
            if len(group) > 1:
                kit["key"] += "/" + fingerprint([kit["code"], kit["spec"], kit["unit"]])
            rows.append(kit)
    hinge = sheet.get("hingePlan") or {}
    if joint := hinge.get("joint"):
        rule = joint.get("rule") or {}
        dia, length = positive(rule.get("pinDiameter")), positive(rule.get("pinLength"))
        rows.append(dict(key="hinge-pin", kind="配套", name="铰链插销", unit="根", per=hinge.get("count"),
                         spec=f"Ø{dia:g} × {length:g} mm" if dia and length else "", source="联动"))
    return rows


def routed_rows(rows, issues):
    """A bought assembly owns its descendants. A fabricated one expands to leaves."""
    index = {}
    ancestors = {}
    for r in rows:
        key, name = r["key"], r["name"]
        if key in index:
            issues.append(f"{name}来源重复，请核对数量。")
            continue
        index[key] = r
        if key.startswith("item/"):
            ancestors[key] = [key[:i] for i, c in enumerate(key) if c == "/" and i > 4]
    parents = {p for keys in ancestors.values() for p in keys}
    for key, r in index.items():
        if r["kind"] == "工艺":
            issues.append(f"{r['name']}按工艺用量另核，未计入领料。")
            continue
        if any(index[p]["kind"] in BOUGHT for p in ancestors.get(key, ()) if p in index):
            continue
        if key in parents:
            if r["kind"] in IN_HOUSE:
                issues.append(f"{r['name']}按子件列出，请核对总成工艺。")
                continue
            yield r, ["按总成列出，未重复计入子件，请核对成套供货范围"]
        else:
            yield r, []


def base_row(r, count, origin, review):
    per = positive(r.get("per"))
    qty = round(per * count, 6) if per else None
    if not per:
        review.append("每台用量待核")
    elif positive(r.get("total")) and abs(qty - r["total"]) > .0001:
        review.append("归档总量与每台用量不符，请核对台数")
    if not text(r.get("unit")):
        review.append("计量单位待核")
    if not text(r.get("name")):
        review.append("名称待核")
    return dict(key=r["key"], code=text(r.get("code")), name=text(r.get("name")),
                material=material(r.get("material")), per=per, qty=qty, note="",
                unit=text(r.get("unit")), review=review, origin=origin)


def cutting(row, r, parts, sizes, sheets):
    group = r.get("part")
    info = sizes.get(group) or {}
    sheet = sheets.get(group) or {}
    review = row["review"]
    if text(r.get("drawing")):
        row["code"] = text(r["drawing"])
    elif not group and row["code"]:
        review.append("暂列自制件编码，请核对加工图号")
    if not row["code"]:
        review.append("缺加工图号")
    ids = [p["id"] for p in r.get("points", [])] or [r["key"].removeprefix("cad/")]
    gauges = {positive(parts.get(key, {}).get("thickness")) for key in ids}
    gauges.add(positive(sheet.get("thickness")))
    if match := re.fullmatch(r"(\d+(?:\.\d+)?)\s*(?:mm)?", text(r.get("gauge")), re.I):
        gauges.add(positive(float(match[1])))
    gauges.discard(None)
    row.update(thickness=next(iter(gauges)) if len(gauges) == 1 else None,
               length=positive(info.get("length")), width=positive(info.get("width")))
    if not row["material"]:
        row["material"] = material(sheet.get("material"))
    if not row["material"]:
        review.append("板材待核")
    if not row["thickness"]:
        review.append("板厚来源不一致" if gauges else "板厚待核")
    codes = {parts.get(key, {}).get("code") for key in ids}
    codes.add(sheet.get("code"))
    if group and any(code and code != row["code"] for code in codes):
        row.update(length=None, width=None)
        review.append("板件或取量与本版图号不符")
    if info.get("review"):
        review.append(info["review"])
    elif not row["length"] or not row["width"]:
        review.append("缺本版展开长宽，请核对下料图")
    if sheet.get("needsReview"):
        review.append("展开取量为推导或待核值")
    if row["length"] and row["width"]:
        row["origin"] += " · 同版展开"


def purchased(row, r):
    review = row["review"]
    row["spec"] = text(r.get("spec"))
    if r.get("part") == "stud" and re.match(r"^M\d+", row["code"], re.I):
        row["spec"] = row["spec"] or row["code"]
        row["code"] = ""
    if not row["code"]:
        review.append("缺物料编码")
    if not row["spec"]:
        review.append("规格型号待核")
    if r["kind"] in BUNDLED or "供货待核" in (r.get("note") or ""):
        review.append("按装配用量列出，是否随主件供货待核")


NO_COAT = {"无", "不喷塑", "不喷涂", "不喷粉", "免喷塑"}
COAT = ("喷塑", "喷涂", "喷粉", "橘纹", "桔纹", "平光", "砂纹")


def spray_rows(rows, manifest, specs, coating, estimated, count, issues, brace_disabled, reviews):
    groups = defaultdict(list)
    for r in rows:
        groups[r.get("part")].append(r)
    project, color = text(specs.get("finish")), text(specs.get("color"))
    welds = [f for f in manifest if f.get("category") == "weld"]
    door_members = ("door",) if brace_disabled and not groups["brace"] else ("door", "brace")
    if brace_disabled and groups["brace"]:
        issues.append("本版弯角件已停用，但归档明细仍有弯角件，组焊范围待核。")
    for key, name, members, hardware in (
            ("body", "箱体焊接", ("wrap", "top", "bottom"), "stud"),
            ("door", "门板焊接", door_members, "tube")):
        pieces = [r for g in members for r in groups[g]]
        if not pieces:
            continue
        requirements = {r["finish"] for r in pieces}
        if project in NO_COAT or requirements <= NO_COAT:
            if any(token in s for s in requirements | {project} if s not in NO_COAT for token in COAT):
                issues.append(name + "喷塑要求与板件不符，请核对。")
            continue
        if key == "door" and groups["door_right"]:
            issues.append("双门左右焊件及弯角件归属待核，暂不合并喷塑。")
            continue
        docs = [d for d in welds if d.get("name") in (name, name + "图")]
        code = text(docs[0].get("code")) if len(docs) == 1 else ""
        linked = reviews["weld/" + key]
        review = list(linked)
        if not code:
            review.append("缺本版焊接图号，组焊范围待核")
        complete = all(groups[g] for g in members) and all(positive(r.get("per")) for r in pieces)
        if not complete:
            review.append("焊接板件或数量不完整")
        metals = {material(r.get("material")) for r in pieces}
        label = next(iter(metals)) if len(metals) == 1 else ""
        if not label:
            review.append("焊件材料不全或不一致，请核对下料明细")
        finish = project
        if not finish and len(requirements) == 1:
            common = next(iter(requirements))
            if any(token in common for token in COAT):
                finish = common
        specified = any(word in finish for word in COAT)
        if (not specified or not color) and "coating" not in linked.values():
            review.append("喷塑工艺或色号待核")
        planned = complete
        if requirements & NO_COAT:
            planned = False
            review.append("部分板件注明不喷塑，请确认焊后处理范围")
        if not specified and any("镀锌" in m or "不锈" in m or "SUS" in m for m in metals):
            planned = False
            review.append("请确认该板材是否喷塑")
        weights = []
        for r in pieces:
            mass = r.get("cabinetKg")
            if not mass and positive(r.get("unitKg")) and positive(r.get("per")):
                mass = r["unitKg"] * r["per"]
            if confirmed_mass(mass, r.get("massSource")):
                weights.append(mass)
        kg = round(sum(weights), 6) if complete and len(weights) == len(pieces) else None
        if kg is None:
            review.append("缺完整板件净重，焊件单重待核")
        elif groups[hardware]:
            review.append("仅含板件净重，未含" + ("螺柱" if hardware == "stud" else "铰链管"))
        else:
            review.append("单重按板件净重汇总，焊后重量待核")
        # Coating areas are per group, including every instance and both sides.
        # The painted faces and masking cannot be inferred from that surface total.
        areas = [positive(coating.get(g, {}).get("area")) for g in members]
        if complete and all(areas):
            description = "网格全表面约" if estimated else "取量全表面"
            review.append(f"{description} {sum(areas):.4f} m²，实际喷涂面待核")
        else:
            review.append("实际喷塑面积待核")
        yield dict(key="weld/" + key, code=code, name=name, material=label, unit="件",
                   per=1 if planned else None, qty=count if planned else None,
                   unitKg=kg, unitArea=None, finish=" ".join(filter(None, (color, finish))), note="",
                   review=review, origin="同版焊接图与板件" if code else "三维板件归组待核")


def single_paint(row, source, finish, color, coating, estimated):
    review = ["单件喷涂及遮蔽范围待核"]
    area = positive(coating.get("area"))
    if area and row["per"] == 1:
        description = "网格全表面约" if estimated else "取量全表面"
        review.append(f"{description} {area:.4f} m²，实际喷涂面待核")
    if not color:
        review.append("喷塑色号待核")
    kg = source.get("unitKg")
    if not kg and row["per"] == 1:
        kg = source.get("cabinetKg")
    if not confirmed_mass(kg, source.get("massSource")):
        kg = None
        review.append("单件净重待核")
    return dict(key="paint/" + row["key"], code=row["code"], name=row["name"], material=row["material"],
                per=row["per"], qty=row["qty"], unit=row["unit"], unitKg=kg, unitArea=None,
                finish=" ".join(filter(None, (color, finish))), note="", review=review, origin="同版板件表面处理")


def generate(payload, mesh, delivery, manifest, sizes, takeoff, specs):
    """Return independent, editable candidates, with no prices or personnel."""
    issues = []
    snapshot = delivery or {}
    sheet = payload.get("materialBom") or {}
    spec = sheet.get("spec") or {}
    params = payload.get("parameters") or {}
    dims = mesh.get("dimensions") or {}
    counts = [positive(value) for value in (payload.get("quantity"), snapshot.get("qty"), sheet.get("units"))]
    count = next(filter(None, counts), 1)
    if any(n and n != count for n in counts):
        issues.append("工程与选料台数不一致，请核对生产台数。")
    measurements = snapshot.get("size") or [
        params.get(k) or dims.get(k) or spec.get(k) for k in ("width", "height", "depth")]
    size = ".".join(f"{v:g}" for v in measurements) if len(measurements) == 3 and all(
        positive(v) for v in measurements) else ""
    if not size:
        issues.append("柜体宽、高、深不完整。")
    model = text(snapshot.get("cabinet") or spec.get("model") or specs.get("model"))
    cabinet = "AE" if model.startswith("AE-") else model
    book = {kind: dict(kind=kind, order="", cabinet=cabinet, size=size, author="", rows=[])
            for kind in ("spray", "cut", "parts")}
    parts = {p["id"]: p for p in mesh.get("parts", []) if p.get("id")}
    sheets = {r["key"]: r for r in ((takeoff or {}).get("sheet") or {}).get("rows", [])}
    paint = (takeoff or {}).get("coating") or {}
    coating = {r["key"]: r for r in paint.get("rows", [])}
    estimated = paint.get("estimated", False)
    rows = snapshot.get("rows", []) if delivery is not None else fallback(payload, mesh, issues)
    origin = "同版工程清单" if delivery is not None else "三维与工程选料"
    # New drawings archive exact issue-to-row links. Old drawings and other
    # products keep their original generic notices; never re-derive a pilot
    # difference from today's template or the user's editable row text.
    alerts, reviews = set(), defaultdict(dict)
    for issue in snapshot.get("issues", ()):
        targets = issue.get("production")
        if not issue.get("reviewKey") or not isinstance(targets, list):
            alerts.add(issue.get("no"))
        elif not targets:
            issues.append(issue["text"])
        else:
            for key in targets:
                reviews[key][issue["text"]] = issue["reviewKey"]
    if "" in alerts:
        issues.append("本版装配清单仍有待核项，请核对固定点或板面加工。")
    standalone, plates = [], []
    for r, review in routed_rows(rows, issues):
        source = text(r.get("source"))
        via = origin + " · " + source if source in ("标配", "条件标配", "选配", "手选", "联动", "结构") else origin
        row = base_row(r, count, via, review)
        review.extend(reviews[r["key"]])
        if r.get("no") in alerts:
            review.append("装配定位或开孔待核，请查看同版工程清单")
        note = r.get("note") or ""
        if "暂停加工" in note or "禁止作为加工依据" in note:
            review.append("试装待核，暂停加工")
        elif "试装" in note or "贴合待核" in note:
            review.append("试装位置或配合待核")
        elif "模型待核" in note:
            review.append("模型待核")
        group = r.get("part")
        piece = parts.get(r["key"].removeprefix("cad/"), {})
        stock = stock_for(payload, piece, group)
        finish = text(stock.get("finish")) if isinstance(stock, dict) else ""
        if group:
            plates.append(dict(r, finish=finish))
        if r["kind"] in IN_HOUSE:
            cutting(row, r, parts, sizes, sheets)
            book["cut"]["rows"].append(row)
            if group not in ("wrap", "top", "bottom", "door", "door_right", "brace", "tube"):
                if finish in NO_COAT:
                    continue
                if text(specs.get("finish")) in NO_COAT:
                    if any(token in finish for token in COAT):
                        issues.append(row["name"] + "喷塑要求与整柜不符，请核对。")
                elif any(token in finish for token in COAT):
                    standalone.append(single_paint(row, r, finish, text(specs.get("color")),
                                                   coating.get(group, {}), estimated))
                else:
                    issues.append(row["name"] + "未明确单独喷塑，表面处理待核。")
        elif r["kind"] in BOUGHT:
            purchased(row, r)
            book["parts"]["rows"].append(row)
        else:
            issues.append(row["name"] + "的制作或供货方式待核。")
    order = {r["key"]: PLATES.index(r["part"]) for r in rows if r.get("part") in PLATES}
    book["cut"]["rows"].sort(key=lambda row: order.get(row["key"], len(PLATES)))
    panels = ((payload.get("structurePlan") or sheet.get("structurePlan") or {}).get("panels") or {})
    brace_disabled = (params.get("structureMachining") or {}).get("braceDisabled") is True or (
        (panels.get("config") or {}).get("braceDisabled") is True and (panels.get("brace") or {}).get("perUnit") == 0)
    book["spray"]["rows"] = list(spray_rows(
        plates, manifest or [], specs, coating, estimated, count, issues, brace_disabled, reviews)) + standalone
    return dict(book=book, issues=list(dict.fromkeys(issues)))
