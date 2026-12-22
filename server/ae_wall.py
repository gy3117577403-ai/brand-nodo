"""AE rear-mount trials. Original models, four existing rear bores, no manufacturing."""
from workspace_common import need


def variant(item, rule):
    if (not rule or not item.get("selectable") or item.get("version") != rule["modelVersion"]
            or item.get("code") != item.get("modelCode") or not item.get("mesh")):
        return None
    return next((v for v in rule["variants"] if v["code"] == item["code"]), None)


def prepare(items, model, rule):
    if not rule or model not in ("AE-101", "AE-202"):
        return
    for key, item in items.items():
        part = variant(item, rule)
        if not part or item["standard"]["revision"]:
            continue
        option = dict(target=model, mode="optional", groups=[], variant="", group="壁挂件",
                      exclusive=True, qty=dict(type="fixed", value=rule["quantity"]))
        items[key] = dict(item, name=part["name"], targets=[model], wallTrial=True,
                          standard=dict(item["standard"], rules=[option]))


def select(rows, rule):
    if not rule or not rows:
        return None
    need(len(rows) == 1 and rows[0]["perUnit"] == rule["quantity"], "每台选用同款壁挂件 4 件。", 409)
    part = next(v for v in rule["variants"] if v["code"] == rows[0]["code"])
    pending = ["折边定位"] if part["lip"] else ["小件图号", "Ø8.2 孔配合"]
    return dict(part, revision=rule["revision"], edge=rule["edge"], quantity=rule["quantity"],
                pending=pending + rule["pending"], trialOnly=True)


def settings(rule):
    return dict(sync=True, drill=False, diameter=rule["bore"],
                points=[dict(a=rule["edge"], b=rule["edge"], turn=0) for _ in range(rule["quantity"])])


def anchor(part, index):
    # Rotate the actual part, never mirror the sheet. Select the outside bore at each corner.
    quarter = (part["quarter"] + (2 if index >= 2 else 0)) % 4
    a, b, y, z = part["axis"]
    x = a if (index % 2 == 1) == (quarter == 0) else b
    return dict(origin=[x, y, z], quarter=quarter, gap=part["gap"])


def roof_issue(part, roof, depth):
    rear = round(roof["front"] + roof["depth"] - depth, 2)
    if rear > part["gap"]:
        return f"防雨顶后伸 {rear:g} mm，超过离墙距离 {rear-part['gap']:g} mm。"
    if rear + part["lip"] > 0:
        return "上挂耳与防雨顶后沿的安装空间重叠，暂不支持同时试装。"
    return ""


def hold(payload):
    part = (payload.get("fixingPlan") or {}).get("wallRule")
    if part:
        return "壁挂件试装 · " + "、".join(part["pending"]) + "待核，暂停加工出图。"
