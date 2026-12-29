"""General assembly title and per-cabinet notes from the archived AE revision."""

from collections import Counter
from math import isfinite

from ae_delivery import collect_kits, door_cut_ids, lock_hole_ids, lock_needs_review, parameter


_METALS = {"cold_rolled": "冷轧板", "galvanized": "镀锌板", "stainless": "不锈钢板"}
_LOCKS = {"MS813": "MS813 小方锁", "MS821": "MS821 大锁"}

# Reference-order notes only. They are not tolerances on new CAD geometry.
TOLERANCES = "原图未注尺寸公差 GB1804-m、形位公差 GB1184-k，其余按京能标准，适用性待核。"


def _stock(request, params, key):
    """Use the selected stock, never a template's example paint or sales preview."""
    materials = params.get("materials", {})
    sheets = request.get("sheetStock", {})
    if (key == "body" and request.get("mountMaterial") and not request.get("cabinetMaterial")
            and "body" not in materials and not sheets.get("body", {}).get("grade")):
        # A handoff with only a mount selection may carry a synthetic body gauge.
        return {}
    stock = {**sheets.get(key, {}), **materials.get(key, {})}
    if stock:
        return stock
    category = request.get("cabinetMaterial" if key == "body" else "mountMaterial")
    return {"category": category} if category else {}


def _metal(stock):
    name = _METALS.get(stock.get("category"), "")
    grade = parameter(stock.get("grade"))
    return " ".join(filter(None, (grade if grade != name else "", name)))


def _sheet(piece, stock):
    t = piece.get("thickness") or stock.get("thickness")
    gauge = f"{t:g} mm" if type(t) in (int, float) and isfinite(t) and t > 0 else ""
    return " ".join(filter(None, (gauge, _metal(stock))))


def _lock_note(locks, pieces):
    """Reused hand cuts count as lock holes only when bound to the lock plan."""
    cuts = door_cut_ids(pieces)
    uncut = 0
    for lock in locks:
        ids = lock_hole_ids(lock)
        if lock_needs_review(lock, ids, cuts):
            return "锁孔与定位待核"
        if not ids:
            uncut += 1
    if not uncut:
        return ""
    if uncut == len(locks):
        return "门锁仅定位，未开锁孔"
    return f"其中 {uncut} 把门锁仅定位，未开锁孔"


def _stud_notes(pieces):
    for prefix, name in (("stud_", "安装板螺柱"), ("earth_", "接地螺柱")):
        codes = Counter(p.get("code", "") for key, p in pieces.items() if key.startswith(prefix))
        for code, count in codes.items():
            yield f"{code} {name} {count} 根".strip()


def _foam_notes(bom):
    """Use the archived path counts and per-cabinet length, which already includes the lap strip."""
    linkage = bom.get("linkage", {})
    if not bom.get("foamRule") or not linkage.get("settings", {}).get("foam"):
        return "", ""
    usage = linkage.get("foam") or {}
    loops, runs = usage.get("loops"), usage.get("openRuns")
    routes = []
    if loops:
        routes.append(f"{loops:g} 圈")
    if runs:
        routes.append(f"开口 {runs:g} 条")
    if usage.get("strip"):
        routes.append("左门搭边纵条 1 条")
    if not routes:
        return "", ""
    total = usage.get("perUnit")
    length = f"{total:.2f} mm" if total else ""
    return "PU 发泡密封条 " + "、".join(routes), length


def assembly_info(title, mesh, pieces, request, hole_count):
    """Keep per-unit quantities independent of the number of cabinets ordered."""
    params = mesh["parameters"]
    bom = request.get("materialBom") or {}
    body = _stock(request, params, "body")
    wrap = (params.get("materials", {}).get("parts", {}).get("wrap")
            or request.get("sheetStock", {}).get("wrap"))
    subject, stock = ("围板", wrap) if wrap else ("柜体", body)
    main = _metal(stock)
    # A model-only weight excludes purchased fittings. No approved total is
    # available at this stage, even when every native part has a known mass.
    title = dict(title, material=f"{subject} {main}" if main else "",
                 finish=parameter(stock.get("finish")), area="", weight="")
    lines = []

    def note(*phrases):
        if text := "，".join(filter(None, phrases)):
            lines.append(text + "。")

    hand = {"left": "左铰链", "right": "右铰链"}.get(request.get("doorHinge"))
    metal = _sheet(pieces["wrap"], stock)
    double = "door_right" in pieces
    note("AE 双门箱" if double else "AE 单门箱", "" if double else hand, f"{subject} {metal}" if metal else "")
    door = pieces.get("door", {})
    gauge = _sheet(door, {})
    if "mount" in pieces:
        plate = _stock(request, params, "mount")
        note(f"门板 {gauge}" if gauge else "", "安装板 1 块", _sheet(pieces["mount"], plate))
    elif gauge:
        note(f"门板 {gauge}")

    locks = request.get("lockPlan", bom.get("lockPlan", ()))
    kinds = Counter(lock["kind"] for lock in locks)
    hinges = request.get("hingePlan", bom.get("hingePlan", {})).get("count")
    note(*(f"{_LOCKS.get(k, k)} {n} 把" for k, n in kinds.items()),
         f"铰链 {hinges:g} 套" if hinges else "")
    braces = sum(key.startswith("brace_") for key in pieces)
    strips = sum(key.startswith("strip_") for key in pieces)
    foam, length = _foam_notes(bom)
    note(f"弯角件 {braces} 根" if braces else "", f"门安装条 {strips} 根" if strips else "",
         "" if double else " ".join(filter(None, (foam, length))))
    if double:
        note(foam)
        if length:
            note("每台发泡总长 " + length)
    note(*_stud_notes(pieces))

    plans = {key: request.get(key, bom.get(key)) for key in ("structurePlan", "fixingPlan")}
    pending = {key for key, group in collect_kits(plans) if group.get("pending")}
    if not braces:
        pending.discard("doorBraceRule")
    if not locks or not braces:
        pending.discard("lockBraceRule")
    if pending and pending <= {"doorBraceRule", "lockBraceRule"}:
        review = "弯角件与门锁固定点待核" if locks and "lockBraceRule" in pending else "弯角件固定点待核"
    else:
        review = "固定点或板面加工待核" if pending else ""
    note(_lock_note(locks, pieces), review)
    if hole_count:
        visible = {h["id"] for p in pieces.values() for h in p.get("holes", ()) if h.get("cutStatus") != "outside"}
        faces = {h["face"] for h in params.get("holes", ()) if h["id"] in visible}
        note("门孔按柜体左上角定位" if "door" in faces and not double else "",
             "顶孔按顶板左后角定位" if "top" in faces else "")
        note(f"工程开孔 {hole_count} 处", "孔号、基准及坐标见同版孔位表")
    note("配件位置及数量见同版 AZ-01 装配图" if request.get("delivery") else "配件位置及数量见本版工程明细")
    from ae_sheet_bridge import BOOK_PARTS, is_pilot, print_parts
    if is_pilot(request) and print_parts(request) == BOOK_PARTS:
        from ae_sheet_reviews import sheet_notes
        lines.append("原图未注尺寸 GB1804-m，形位 GB1184-k，待核。")
        lines.extend(sheet_notes("assembly", request, pieces))
    note("本图供工程核对", "未经签审不得投产")
    return title, lines
