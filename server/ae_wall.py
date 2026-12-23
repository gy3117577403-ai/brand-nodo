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


def select(rows, rule, direction=None):
    if not rule or not rows:
        return None
    need(len(rows) == 1 and rows[0]["perUnit"] == rule["quantity"], "每台选用同款壁挂件 4 件。", 409)
    part = next(v for v in rule["variants"] if v["code"] == rows[0]["code"])
    pending = ["折边定位"] if part["lip"] else ["小件图号", "Ø8.2 孔配合"]
    if rule["revision"] >= 2:
        direction = rule["defaultDirection"] if direction is None else direction
        need(direction in rule["directions"], "壁挂件安装方向无效。")
        part = dict(part, direction=direction, turns=rule["directions"][direction])
    else:
        need(direction in (None, "vertical"), "请先登记支持左右安装的壁挂件规则。", 409)
    return dict(part, revision=rule["revision"], edge=rule["edge"], quantity=rule["quantity"],
                pending=pending + rule["pending"], trialOnly=True)


def settings(rule):
    return dict(sync=True, drill=False, diameter=rule["bore"],
                points=[dict(a=rule["edge"], b=rule["edge"], turn=0) for _ in range(rule["quantity"])])


def anchor(part, index):
    # Rotate the actual part, never mirror the sheet. Select the outside bore at each corner.
    # Rear view order is upper left, upper right, lower left, lower right.
    turn = part.get("turns", (0, 0, 2, 2))[index]
    quarter = (part["quarter"] + turn) % 4
    a, b, y, z = part["axis"]
    if part.get("direction") == "horizontal":
        # Use the top bore above and the bottom bore below. The unused bore
        # faces the cabinet centre. The round lug has a single datum (a == b).
        first = (index >= 2) == (quarter == 1)
    else:
        first = (index % 2 == 1) == (quarter == 0)
    x = a if first else b
    return dict(origin=[x, y, z], quarter=quarter, gap=part["gap"])


def roof_issue(part, roof, depth):
    rear = round(roof["front"] + roof["depth"] - depth, 2)
    if rear > part["gap"]:
        return f"防雨顶后伸 {rear:g} mm，超过离墙距离 {rear-part['gap']:g} mm。"
    # Only a vertical upper ear projects over the top edge. Rear wall
    # clearance still applies in both orientations.
    if part.get("direction") != "horizontal" and rear + part["lip"] > 0:
        return "上挂耳与防雨顶后沿的安装空间重叠，暂不支持同时试装。"
    return ""


def hold(payload):
    part = (payload.get("fixingPlan") or {}).get("wallRule")
    if part:
        return "壁挂件试装 · " + "、".join(part["pending"]) + "待核，暂停加工出图。"
