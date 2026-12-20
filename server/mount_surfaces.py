"""Scoped face bindings for installed occurrences and internal assembly members.

The catalog shape, engineering offsets and original machining definitions stay
intact. A binding is an independent record on the immutable assembly edition.
"""
from copy import deepcopy
import math

import ae_outfit
import mount_window_cover as covers
import material_fittings as fit
import mount_editions as editions
import mount_parents as parents
import mount_registry as registry
import mount_supports as supports
from workspace_common import need

MEMBERS = {ae_outfit.CODES["base"]: ("one", "two"),
           ae_outfit.CODES["weld"]: ("lid", "left", "right")}


def refs(edition):
    for site in (edition or {}).get("sites", {}).values():
        if site.get("link"):
            yield site["link"]


def dependencies(db, company, key, scope, correction, policy, extra=None):
    """Assemble an acyclic set of trial-only dependencies in postorder."""
    if not extra and not parents.host_of(correction) and not any(refs(correction)):
        return []
    active = {k: e for k, r, _, e in editions.releases(db, company) if policy.get(k) == r}
    ordered = {}

    def walk(edition, path, sample=None):
        for host in (sample, parents.host_of(edition), *refs(edition)):
            if not host:
                continue
            parent = host["id"]
            need(parent not in path, "安装位置不能指向自身或下级部件。")
            if parent in ordered:
                need(ordered[parent]["count"] == host["count"], "父部件数量不一致，请重新选择实例。")
                continue
            previous = active.get(editions.key_of(scope, parent))
            walk(previous, (*path, parent))
            ordered[parent] = host

    walk(correction, (key,), extra)
    return ordered.items()


def source(row, roots):
    need(roots and row.get("modelVersion") and row.get("modelAsset"), "请先补齐配件模型。")
    try:
        _, _, bounds, digest = fit.read_asset(roots, row["modelAsset"])
    except (ValueError, KeyError, OSError, TypeError, IndexError):
        need(False, "当前版次的配件模型不可用。", 409)
    need(all(math.isfinite(lo) and math.isfinite(hi) and hi > lo for lo, hi in zip(*bounds)),
         "模型缺少可定位的三维外形。")
    return dict(bounds=bounds, digest=digest, asset=row["modelAsset"], version=row["modelVersion"])


def key_for(row, target):
    need(type(target) is dict and set(target) == {"index", "role"}, "请选择安装实例。")
    index, role = target["index"], target["role"]
    need(type(index) is int and 0 <= index < row["perUnit"] and isinstance(role, str),
         "安装实例或数量已经变化。", 409)
    if row["code"] == ae_outfit.CODES["cover"]:
        need(index == 0 and role in ["window/" + side for side in covers.SIDES], "请选择实际的检修窗。")
        return role
    if role:
        need(index == 0 and role in MEMBERS.get(row["code"], ()), "请按实际总成选择内部件。")
    return role or str(index)


def review(db, company, data, roots, actor=None, now=None):
    import mount_reviews as reviews
    need(not data.get("tryScope") and not data.get("project"), "请在已适用的柜型中设置安装面。")
    key, scope, case = reviews.target(db, company, data)
    need(scope in reviews.SCOPES and case.get("version"), "参考件不能独立发布。")
    case = reviews.index(db, company)[key][scope]
    need(type(data.get("revision")) is int and data["revision"] == case["revision"],
         "装配规则已更新，请重新打开。", 409)
    dims = reviews.dimensions(data)
    request = parents.sample(data)
    active = deepcopy(case.get("active") or {})
    need(not any(k in data for k in ("confirmRelease","moves","parameters","restore","state","project")),
         "安装面保存不能修改其他装配参数。")
    selector = data.get("target")
    need(type(selector) is dict, "请选择装配对象。")
    # Remove this slot from the staging copy only, even when the previous
    # support was retired. The other occurrences keep their own definitions.
    provisional = selector.get("role") or str(selector.get("index"))
    need(isinstance(provisional, str), "安装对象无效。")
    current = active.get("sites", {}).pop(provisional, None)
    if "sites" in active and not active["sites"]:
        del active["sites"]
    restoring = data.get("restoreSite") is True
    if not request and not restoring and not data.get("bare") and current and current.get("link"):
        request = {k: current["link"][k] for k in ("id", "count")}
    # A cover is optional. Key its placement by the physical opening, not its
    # position in this project's selection order. Trial flags never enter a release.
    preview_side = provisional.removeprefix("window/") if provisional.startswith("window/") else None
    need(preview_side is None or preview_side in covers.SIDES, "检修窗无效。")
    def scene(edition, sample=None):
        if preview_side:
            edition = dict(edition or {}, _previewSeat=preview_side, version=case["version"],
                           moves=(edition or {}).get("moves", {}), number=(edition or {}).get("number", 1))
        return reviews.build(db, company, key, scope, dims, edition, surface_parent=sample)

    sheet = scene(active or None, request)
    row = supports.row_of(sheet, key)
    slot = key_for(row, selector)
    need(slot == provisional, "请选择实际的安装实例。")
    origin = source(row, roots)
    boards = registry.trial_boards(sheet)
    need(boards, "本柜型尚无安装基准。")
    need(not (row.get("fitting") or {}).get("placeholder"), "占位模型不能发布安装面。")
    offer = dict(kind="panel", **origin, surface=dict(slot=slot, role=selector["role"], index=selector["index"],
                 count=row["perUnit"], current=current), datum=dict(mode="fixed", surface="door",
                 normal=[0,0,1], pin=[0,0,0], offset=0, pitch=0, twist=0))
    if request:
        offer["parent"] = parents.offer(sheet, request, roots)
    token = reviews.digest([case["stamp"], case["revision"], dims, boards, offer, sheet["rows"],
                            sheet.get("fixingPlan"), sheet.get("hingePlan"), sheet.get("lockPlan")])
    if actor is None:
        sheet.update(boards=boards, support=dict(offer, token=token))
        return sheet
    need(db.in_transaction and data.get("supportToken") == token, "安装基准已经变化，请重新试装。", 409)
    entry = dict(active, version=case["version"], number=active.get("number", 1)+1,
                 moves=active.get("moves", {}), count=active.get("count", int(row["perUnit"])))
    entry.pop("restore", None)
    if restoring:
        need(current and not data.get("placement"), "当前实例已在原安装面。")
    else:
        choice = data.get("placement")
        need(isinstance(choice, dict) and choice.get("kind") == "panel" and isinstance(choice.get("layout"), dict),
             "请明确选择安装面和基准。")
        need(bool(request) == ("host" in choice), "安装对象与当前试装不一致。")
        need(not current or current["placement"] != choice, "安装位置没有变化。")
        need((choice.get("layout") or {}).get("seat") != "model", "请选择配件的实际贴合面。")
        initial = dict(rules={sheet["spec"]["model"]: dict(enabled=True)})
        definition = supports.panel_rule(offer, choice, initial, sheet["spec"])
        binding = dict(placement=choice, source=origin, count=row["perUnit"])
        if request:
            link = definition["datum"]["host"]
            need(link["mode"] != "each", "请指定当前配件对应的父件实例。")
            binding["link"] = link
        entry.setdefault("sites", {})[slot] = binding
    candidate = scene(entry)
    row = supports.row_of(candidate, key)
    if entry.get("sites"):
        resolved = row.get("mountLink") or {}
        need(resolved.get("instances") and not resolved.get("issue"),
             resolved.get("issue") or "未能定位当前实例，请核对安装基准。")
        if not restoring:
            need(slot in resolved.get("sites", []), "所选安装面未能在原装配中定位。")
    return supports.append(db, company, key, scope, case, case["revision"], actor, now, dims, entry, direct=True)


def guard_machining(sheet):
    # A moved seat is not authority to cut the source sheet or the destination.
    if sheet:
        import mount_profiles
        proposed = [r["name"] for r in sheet.get("rows",()) if mount_profiles.physical(r.get("mountEdition",{}).get("profile"))]
        need(not proposed, "自定义尺寸和孔组只作装配核对，尚未关联加工图。" + "、".join(proposed))
    if not sheet or not any(r.get("mountEdition", {}).get("sites") for r in sheet.get("rows", ())):
        return
    import mount_reviews as reviews
    cutting = {reviews.hinges.HINGE, reviews.hinges.TUBE, *reviews.LOCKS,
               *ae_outfit.CODES.values(), reviews.fix.RING}
    affected = [r["name"] for r in sheet.get("rows", []) if r.get("mountEdition", {}).get("sites")
                and (r["code"] != ae_outfit.CODES["cover"] or (r.get("mountLink") or {}).get("sites"))
                and not r.get("depth") and (r["code"] in cutting or r.get("mountLink", {}).get("issue")
                or any(p.get("item")==r["id"] and p.get("detached") for p in
                       sheet.get("fixingPlan", {}).get("stations", ())))]
    need(not affected, "自定义安装面未绑定加工规则，不能沿用原孔位出图。" + "、".join(affected))
