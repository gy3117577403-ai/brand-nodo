"""Reference differences for the nine-sheet AE pilot, never inputs to CAD.

Compare projected dimensions as printed. Sheet notes and the review workbook
use the same figures. Production consumes the archived links, not today's rules.
"""
from collections import defaultdict

from ae_delivery import collect_kits, outer_hinge
from ae_sheet_bridge import BOOK_PARTS, is_pilot, print_parts
from ae_sheet_marks import number


# The first role owns the engineering issue. The rest are affected production
# rows, including weldments that only exist on the coating form.
_ROLES = {
    "top": ("top",),
    "bottom": ("bottom",),
    "entry": ("bottom",),
    "wrap": ("wrap",),
    "rear": ("wrap",),
    "hinge": ("hinge", "tube", "pin", "wrap"),
    "tube": ("tube", "hinge", "door"),
    "earth": ("earth", "wrap", "door", "weld/body", "weld/door"),
    "mount": ("mount",),
    "stud": ("stud", "mount"),
    "door": ("door",),
    "brace": ("brace",),
    "strip": ("strip",),
    "coating": ("weld/body", "weld/door"),
}

# Rear bores, bottom and wrap folds already have dimension-specific notes on
# the detail views. Do not print those again in the technical requirements.
_PRINT = {
    "assembly": ("coating",),
    "body_weld": ("hinge", "earth"),
    "door_weld": ("tube", "earth"),
    "formed_top": ("top",),
    "formed_bottom": ("entry",),
    "formed_wrap": ("hinge",),
    "formed_mount": ("mount", "stud"),
    "formed_door": ("door",),
    "formed_brace": ("brace", "punch", "strip"),
}


def _centres(pieces, prefix, axis):
    return sorted({round((p["bounds"][0][axis] + p["bounds"][1][axis]) / 2, 4)
                   for key, p in pieces.items() if key.startswith(prefix) and p.get("bounds")})


def _mount(notes, pieces, facts):
    size = pieces["mount"].get("size")
    changes = []
    if size:
        actual = f"{number(size[0])}×{number(size[2])}"
        if actual != "350×450":
            changes.append(f"外形 {actual}（原图 350×450）")
    if "slotX" in facts and "slotZ" in facts:
        slots = f"{number(facts['slotX'])}×{number(facts['slotZ'])}"
        if slots != "305×425":
            changes.append(f"槽底弧心距 {slots}（原图 305×425）")
    if changes:
        notes["mount"] = "安装板" + "，".join(changes) + "，待核。"
    xs, zs = (_centres(pieces, "stud_", i) for i in (0, 2))
    if len(xs) == len(zs) == 2:
        pitch = f"{number(xs[1]-xs[0])}×{number(zs[1]-zs[0])}"
        if pitch != "305×429":
            notes["stud"] = f"安装板螺柱中心距 {pitch}，原图 305×429，待核。"


def _differences(request, pieces, facts):
    notes = {}
    schema = request.get("materialBom") or {}
    core = schema.get("structurePlan") or request.get("structurePlan") or {}
    params = request.get("parameters") or {}
    machining = params.get("structureMachining") or {}
    for part, name in (("top", "顶板"), ("bottom", "底板"), ("wrap", "围板")):
        dims = facts.get("formed_" + part, {})
        changes = []
        if part == "top" and "shortEdge" in dims and number(dims["shortEdge"], 1) != "356.6":
            changes.append(f"短边 {number(dims['shortEdge'], 1)}（原图 356.6）")
        if "fold" in dims and number(dims["fold"]) != "16.5":
            changes.append(f"前折 {number(dims['fold'])}（原图 16.5）")
        if changes:
            notes[part] = name + "，".join(changes) + "，待核。"
    bore = facts.get("formed_wrap", {}).get("bore")
    if bore and number(bore) != "10":
        notes["rear"] = f"围板柜背 4-Ø{number(bore)} 挂装孔，原图 Ø10，孔径待核。"
    if "bottom" in pieces and not (machining.get("formedEntry") or core.get("formedEntry")):
        notes["entry"] = "原图箱底 3 号凸台 380×100，本版未建模，待核。不得据此冲压。"

    # Compare cabinet stations to cabinet stations, not to the door's end gaps.
    levels = _centres(pieces, "hinge_", 2)
    if len(levels) == 2 and number(levels[1]-levels[0]) != "454":
        notes["hinge"] = f"上下铰链中心距 {number(levels[1]-levels[0])}，原箱焊图 454，待核。"
    joint = facts.get("door_weld", {})
    if "axis" in joint and "inset" in joint:
        axis, inset = number(joint["axis"]), number(joint["inset"])
        if (axis, inset) != ("8.6", "6.6"):
            notes["tube"] = f"详图 I 铰链轴线距门外表面 {axis}、距侧边 {inset}，原图 8.6、6.6，待核。"
    earth = machining.get("earthPoints") or core.get("earthPoints") or ()
    if (len(earth) == 2 and all(p[0] in ("left", "right") for p in earth)
            and sum(key.startswith("earth_") for key in pieces) == 2):
        notes["earth"] = "接地螺柱两根均在箱体，原图门、箱各一根，归属待核。"
    if "mount" in pieces:
        _mount(notes, pieces, facts.get("formed_mount", {}))
    door = pieces.get("door", {})
    if door.get("size") and number(door["size"][0]) != "397":
        notes["door"] = f"门板宽 {number(door['size'][0])}，原图 397，待核。勿套用原订单开孔。"
    if (pieces.get("brace_left") or {}).get("code") == "FJ.WJJ.510":
        notes["brace"] = "弯角件原图排孔 19-Ø3.4，孔距 18×25=450，端孔 Ø5，孔径、孔数及位置待核。"
        notes["punch"] = "原图 3 处冲凸点本版未建模，位置及工艺待核。"
        selected = (core.get("panels") or {}).get("strips")
        status = "本版为通用安装条" if selected else "本版未选配"
        notes["strip"] = f"嘉盛前门安装条 FJ.JSAZT.347（{status}），排孔和端槽位置待核，勿直接套用。"
    if "wrap" in pieces and door:
        stock = request.get("sheetStock") or {}
        metals = params.get("materials") or {}
        if not all(((pieces.get(k) or {}).get("material") or (metals.get("parts") or {}).get(k)
                    or stock.get(k) or metals.get(base) or stock.get(base) or {}).get("finish")
                   for k, base in (("wrap", "body"), ("door", "door"))):
            notes["coating"] = "喷塑工艺、色号及遮蔽范围待核。"
    return notes


def sheet_notes(part, request, pieces, facts=None):
    """Short notes for this projection only. A bare FJ.WJJ.510 has its own print."""
    if not (is_pilot(request) and print_parts(request) == BOOK_PARTS) and not (
            part == "formed_brace" and not request.get("parameters")):
        return ()
    notes = _differences(request, pieces, {part: facts or {}})
    return tuple(notes[k] for k in _PRINT.get(part, ()) if k in notes)


def _roles(rows, schema):
    index = defaultdict(list)
    joint = (schema.get("hingePlan") or {}).get("joint") or {}
    fixed = (joint.get("rule") or {}).get("fixedCode")
    locks = {l["id"] for l in schema.get("lockPlan", ()) if l.get("id")}
    for row in rows:
        role = row.get("part")
        ids = [p["id"] for p in row.get("points", ())]
        if any(i.startswith("earth_") for i in ids):
            role = "earth"
        elif any(i.startswith("hinge_") for i in ids):
            role = "tube"
        elif fixed and outer_hinge(row, fixed):
            role = "hinge"
        elif locks.intersection(ids):
            role = "lock"
        if role:
            index[role].append(row)
    return index


def part_reviews(bill, request, mesh=None, drawings=()):
    """Attach stable source keys without changing stock, quantities, marks or placements."""
    if not is_pilot(request) or print_parts(request) != BOOK_PARTS:
        return
    schema = request["materialBom"]
    rows = _roles(bill["rows"], schema)
    brace = next((r for r in rows["brace"] if r.get("code") == "FJ.WJJ.510"), None)
    if not brace:
        return
    pieces = {p["id"]: p for p in (mesh or {}).get("parts", ())}
    if mesh is None:
        pieces["brace_left"] = brace
    facts = {d["part"]: d["reviewFacts"] for d in drawings if d.get("reviewFacts")}
    notes = _differences(request, pieces, facts)

    def links(*roles):
        keys = []
        for role in roles:
            if role.startswith("weld/"):
                keys.append(role)
            else:
                keys.extend(r["key"] for r in rows[role] if r.get("key"))
        return list(dict.fromkeys(keys))

    # Keep the existing alerts and their navigation, including the actual lock
    # instance. Do not surface an additional record for the same missing hole.
    locks = {row["no"]: row for row in rows["lock"]}
    pending = {key for key, group in collect_kits(schema) if group.get("pending")}
    for item in bill["issues"]:
        if item.get("action") != "holes":
            continue
        lock = locks.get(item["no"])
        if lock:
            item.update(reviewKey="lock", production=[lock["key"], *links("door")],
                        text=lock["name"] + " · " + item["text"])
        elif not item["no"] and pending and pending <= {"doorBraceRule", "lockBraceRule"}:
            with_lock = locks and "lockBraceRule" in pending
            subject = "弯角件与门锁" if with_lock else "弯角件"
            item.update(reviewKey="fixing", production=links("brace", "door") + (links("lock") if with_lock else []),
                        text=subject + "固定点待核，板面加工须经技术确认。")

    for key, roles in _ROLES.items():
        if key not in notes:
            continue
        owner = rows[roles[0]]
        text = notes[key]
        if key == "brace":
            dims = facts.get("formed_brace", {})
            if {"count", "bore", "endBore", "pitch"} <= dims.keys():
                n, pitch = dims["count"]-1, dims["pitch"]
                text = (f"本版 {n+1}-Ø{number(dims['bore'])}，孔距 {n}×{number(pitch)}={number(n*pitch)}，"
                        f"端孔 Ø{number(dims['endBore'])}。" + text)
            text += notes["punch"]
        bill["issues"].append(dict(no=owner[0]["no"] if owner else "", action="drawing", text=text,
                                   reviewKey=key, production=links(*roles)))
