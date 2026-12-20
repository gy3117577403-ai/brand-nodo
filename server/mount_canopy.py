"""Welded canopy geometry follows its source rules, independently of the selected support."""
from copy import deepcopy

from workspace_common import need


def home(placement):
    return placement.get("board") == "top" and not placement.get("inside") and not placement.get("host")


def native(active):
    """The original top attachment is retained exactly, including its local turn."""
    if not active or "version" not in active:
        return None
    if active.get("roofTop") is not None:
        top = deepcopy(active["roofTop"])
        if active.get("roofKit"):
            top["roofKit"] = deepcopy(active["roofKit"])
        return top or None
    return deepcopy(active)


def shape(part):
    w, d, h = (part[k] for k in ("width", "depth", "height"))
    # The mesh is generated afresh in part space, from the front left bottom corner.
    return dict(canopy=part, digest="", bounds=[[0, 0, 0], [w, d, h]],
                datum=dict(mode="fixed",surface="top",pin=[w/2,d/2,0],normal=[0,0,1],
                           offset=0,twist=0,pitch=0))


def offer(sheet, row):
    part = (row.get("fitting") or {}).get("canopy") or next(
        (p for p in sheet.get("fixingPlan", {}).get("outfit", {}).get("parts", [])
         if p["item"] == row["id"] and p["kind"] == "weld"), None)
    if not part or part.get("invalid"):
        return
    edition = row.get("mountEdition") or {}
    top = native(edition) or {}
    return dict(shape(part), topMove=top.get("moves", {}).get("0", [0]*6))


def original(support, spec):
    return dict(template="panel",revision=0,size=support["bounds"][1],canopy=dict(support["canopy"], points=[], warning=""),
                rules={spec["model"]:dict(enabled=True, face="right",side="outside",
                                           across="center",vertical="center",x=0,y=0,turn=0)})


def rebuild(row, part, spec):
    # Re-evaluate the seat and extents for this cabinet, never reuse dimensions
    # from the catalog trial. A stored parent plane is server-authored.
    import mount_supports
    saved = row["fitting"]
    support = shape(part)
    placement = row["mountEdition"]["placement"]
    host = saved["datum"].get("host")
    bare = {k:v for k,v in placement.items() if k != "host"}
    definition = mount_supports.panel_rule(support, bare, original(support,spec), spec)
    if host:
        definition["datum"].update(host=host, pitch=0)
    row["fitting"] = definition


def relocate(edition, active, placement, offer, spec):
    import mount_supports
    top = native(active)
    # Check the explicit surface even when restoring the original attachment.
    rule = mount_supports.panel_rule(offer, placement, original(offer, spec), spec)
    if home(placement):
        need(active.get("placement"), "当前位置已是顶板外侧。")
        return dict(top or {}, number=edition["number"], version=edition["version"],
                    count=1, moves=(top or {}).get("moves", {}))
    need(placement.get("layout") and (placement.get("host") or {}).get("mode") != "each",
         "每柜一件防雨顶，请选择具体的安装位置。")
    import mount_roof_kit
    mount_roof_kit.inherit(edition,active)
    edition["roofTop"] = top or {}
    if top and "parameters" in top:
        edition["parameters"] = top["parameters"]
    edition["baseRule"] = rule
    return edition
