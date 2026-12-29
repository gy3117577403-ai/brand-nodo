"""Reconcile selected components with physical positions, without creating price lines."""
from collections import defaultdict
import re


IN_HOUSE = frozenset(("自制", "自制件"))
BUNDLED = frozenset(("紧固件", "配套", "配套件"))
BOUGHT = BUNDLED.union(("采购", "采购件"))
# Only these inner-leaf positions have their own price. Their linked hardware
# stays in the physical bill even when it is included in the parent price.
INNER_PRICED = frozenset(("lock", "upper", "lower", "brace", "strip", "lift"))


def has_assembly_owner(sheet, row, strips):
    """Only a real outer-door seat can replace an explicit engineering selection."""
    role = row.get("assemblyRole")
    if role == "strip":
        return bool(strips)
    if role not in ("stay", "lift", "sensor", "lamp"):
        return bool(role)  # Legacy kit roles are owned by their original plan.
    controls = (sheet.get("structurePlan") or {}).get("controls") or {}
    rule = sheet.get(role + "Rule") or {}
    names = {row.get("assemblyKit")}
    if row.get("code") and rule.get("code") == row["code"]:
        names.add(rule.get("name"))
    names.difference_update((None, ""))
    return any((kit.get("perUnit") or 0) > 0 and (
        (row.get("code") and kit.get("code") == row["code"]) or
        (not kit.get("code") and kit.get("name") in names))
        for kit in controls.get("kits") or ())


def inner_kit_spec(kit):
    """Use the installed leaf's own length even when its SKU matches an outer part."""
    size = kit.get("specification") or ""
    if kit.get("length"):
        return " · ".join(filter(None, (size, f'装配长度 {kit["length"]:g} mm')))
    return size


def catalog_kits():
    """Resolve the price library's stable component codes on the web host, before CAD isolation."""
    import ae_kits

    return {key: dict(name=name, members={code: ae_kits.part_name(code, code) for code in codes})
            for key, (name, codes) in ae_kits.KITS.items()}


def annotate_kits(rows, catalog, warn):
    # Keep the two real parts (lengths and stock can differ). A kit label is
    # descriptive and is never a third requirement or an additional charge.
    for key, kit in catalog.items():
        groups = defaultdict(list)
        for row in rows:
            if row.get("code") in kit["members"]:
                parent = row["key"].rpartition("/")[0]
                groups[parent].append(row)
        for parent, members in groups.items():
            count = members[0]["per"]
            if (len(members) != len(kit["members"]) or set(kit["members"]) != {r["code"] for r in members}
                    or not count or any(r["per"] != count for r in members)):
                warn(members[0], kit["name"] + "分件不齐或数量不一致，按实际分件核对")
                continue
            for row in members:
                role = kit["members"][row["code"]]
                if row.get("rodSide") in ("top", "bottom"):
                    role = "上锁杆" if row["rodSide"] == "top" else "下锁杆"
                if parent == "kit/innerDoor":
                    role = "内门" + role
                row.update(kitKey=key if parent == "item" else key + "/" + parent,
                           kitName=kit["name"], kitCount=count, kitUnit="套", kitRole=role)
                row["name"] = role


def bind_stay(sheet, rows, placements, add, place, warn):
    """A linked 2519 stay is selected once, even when represented as a control and as reference solids."""
    rule = sheet.get("stayRule") or {}
    if not rule:
        return
    selected = [r for r in sheet["rows"] if r.get("assemblyRole") == "stay" and r["code"] == rule["code"]]
    key = "kit/controls/" + rule["name"]
    row = next((r for r in rows if r["key"] == key), None)
    if not row and not selected:
        return
    if not row:
        row = add(key, "采购件", rule["name"], rule["code"], "90°", "",
                  sum(r["perUnit"] for r in selected), "件", "选配", "门板")
        warn(row, "门限位器未匹配门控配置，按本版选料核对")
    if selected:
        source = selected[0]
        row.update(item=source["id"], source=source["source"], unit=source["unit"], model=source.get("modelVersion"),
                   charge=any(r.get("charged", True) for r in selected))
        if (row["per"] != sum(r["perUnit"] for r in selected)
                or row["total"] != sum(r["quantity"] for r in selected)):
            warn(row, "门限位器的选料和门控数量不一致，按门控配置核对")
    controls = (sheet.get("structurePlan") or {}).get("controls") or {}
    leaves = controls.get("leaves") or []
    unmatched = []
    for point in placements.get("@reference", []):
        match = re.fullmatch(r"aux/stop/([0-9]+)(?:/(top|bottom))?", point["id"])
        if not match:
            unmatched.append(point)
            continue
        leaf = int(match[1])
        hand = leaves[leaf].get("hand") if leaf < len(leaves) else ""
        door = {"left": "左门", "right": "右门"}.get(hand, "")
        side = door + ("下框" if match[2] == "bottom" else "上框")
        place(row, point, point["point"], side, "限位器中心")
    if "@reference" in placements:
        placements["@reference"] = unmatched
    if len(row["points"]) != row["per"]:
        warn(row, "门限位器定位数量与本版配置不一致，核对安装位置")
    row["note"] = "、".join(p["side"] for p in row["points"])
    if rule.get("pending"):
        warn(row, "门限位器固定孔位、锁止配合待核", "holes")
