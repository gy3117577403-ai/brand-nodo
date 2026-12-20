"""Declarative, bounded assembly formulas. Values are millimetres, never source code."""
from copy import deepcopy
from math import isfinite
from workspace_common import need


def formula(source, add=0, times=1, over=1):
    return dict(source=source, times=times, over=over, add=add)


def fixed(value):
    return formula("fixed", value)


# In dependency order. The same definitions drive the UI, trial, matrix and edition.
CABINET = ("fixed", "width", "height", "depth")
ROOF = (*CABINET, "spanX", "spanY")
FIELDS = {
    "spanX": ("顶盖宽度", CABINET, formula("width", 10)),
    "spanY": ("顶盖深度", CABINET, formula("depth", 20)),
    "low": ("低侧高度", ROOF, fixed(25)),
    "rise": ("坡面高差", ROOF, formula("spanY", times=25, over=270)),
    "x": ("左右偏移", ROOF, fixed(0)),
    "y": ("前后偏移", ROOF, fixed(0)),
    "pitchX": ("左右孔距", ROOF, formula("width", -41)),
    "pitchY": ("前后孔距", ROOF, formula("depth", -130)),
    "support": ("固定板长度", ROOF, formula("spanY", -48)),
}
DEFAULT = dict(schema="weld/1", formulas={k: v[2] for k, v in FIELDS.items()},
               anchorX="center", anchorY="front", gauge=1.5, supportGauge=1.5, diameter=7,
               kit="M6 不锈钢螺栓及防水垫圈", quantity=4,
               limits={"width": [330, 0], "height": [0, 0], "depth": [238, 0]}, excludes=[])
# These paths are owned by the template. Clients may select identifiers, never arbitrary paths.
POSE_KEYS = {"direction": 5, "dx": 0, "dy": 1}
PATHS = {k: ("formulas", k) for k in FIELDS}
PATHS.update({k: (k,) for k in ("anchorX", "anchorY", "gauge", "supportGauge", "diameter", "kit", "quantity", "excludes")})
PATHS.update({axis+bound: ("limits", axis, i) for axis in DEFAULT["limits"] for i, bound in enumerate(("Min", "Max"))})
ITEMS = {"direction": "排水方向", **{k: v[0] for k, v in FIELDS.items()},
         "anchorX": "左右基准", "anchorY": "前后基准", "dx": "左右校正", "dy": "前后校正",
         "gauge": "顶盖板厚", "supportGauge": "固定板厚", "diameter": "顶板孔径",
         "kit": "紧固件组合", "quantity": "每柜套数", "excludes": "附加互斥",
         **{axis+bound: label+name for axis, label in (("width", "柜宽"), ("height", "柜高"), ("depth", "柜深"))
            for bound, name in (("Min", "下限"), ("Max", "上限"))}}
EDGE_NAMES = {"left": "左侧", "right": "右侧", "front": "前沿", "back": "后沿"}
# Each edge is a signed distance from its cabinet face, including any existing correction.
AXES = (
    (("left", "right"), "width", "spanX", "x", "anchorX", "dx"),
    (("front", "back"), "depth", "spanY", "y", "anchorY", "dy"),
)
TEMPLATE = dict(defaults=DEFAULT, items=ITEMS, edges=EDGE_NAMES, fields={k: dict(name=v[0], sources=v[1]) for k, v in FIELDS.items()})
# Other material families register a separate template and geometry adapter.
TEMPLATES = {DEFAULT["schema"]: TEMPLATE}


def numeric(value, lo=-5000, hi=5000):
    return type(value) in (int, float) and lo <= value <= hi and isfinite(value)


def check_term(term, field):
    need(isinstance(term, dict) and set(term) == {"source", "times", "over", "add"} and
         term["source"] in field["sources"] and numeric(term["times"]) and numeric(term["over"], .001)
         and numeric(term["add"]), field["name"]+"公式无效，请核对来源、系数和除数。")


def validate(rule, template=TEMPLATE):
    default = template["defaults"]
    need(isinstance(rule, dict) and rule.keys() == default.keys() and rule["schema"] == default["schema"],
         "参数模板已变化，请重新读取。")
    values = rule["formulas"]
    need(isinstance(values, dict) and values.keys() == template["fields"].keys(), "请补齐全部尺寸公式。")
    for key, field in template["fields"].items():
        f = values[key]
        need(isinstance(f, dict), field["name"]+"需要公式。")
        check_term({k: v for k, v in f.items() if k != "when"}, field)
        if "when" in f:
            branch = f["when"]
            need(isinstance(branch, dict) and set(branch) == {"by", "op", "cut", "use"}
                 and branch["by"] in CABINET[1:] and branch["op"] in ("gte", "lte")
                 and numeric(branch["cut"], 50), field["name"]+"的分段条件无效。")
            check_term(branch["use"], field)
    need(rule["anchorX"] in ("left", "center", "right") and rule["anchorY"] in ("front", "center", "back"),
         "请选择有效安装基准。")
    need(numeric(rule["diameter"], 6, 9), "本模板顶板孔径应在 6–9 mm 之间。")
    need(all(numeric(rule[k], .01, 5000) for k in ("gauge", "supportGauge")), "板厚须大于零。")
    need(isinstance(rule["kit"], str) and 0 < len(rule["kit"].strip()) <= 60 and
         type(rule["quantity"]) is int and 1 <= rule["quantity"] <= 999, "请填写配套名称和每柜整数套数。")
    extra = rule["excludes"]
    need(isinstance(extra, list) and len(extra) <= 64 and
         all(isinstance(x, str) and 0 < len(x) <= 120 for x in extra) and len(set(extra)) == len(extra),
         "请核对互斥物料。")
    bounds = rule["limits"]
    need(isinstance(bounds, dict) and bounds.keys() == default["limits"].keys(), "适配范围有误。")
    for k, pair in bounds.items():
        need(isinstance(pair, list) and len(pair) == 2 and numeric(pair[0], default["limits"][k][0])
             and numeric(pair[1], 0) and (not pair[1] or pair[0] <= pair[1]), "请核对上下限，不得放宽原模板限制。")
    return rule


def edge_values(rule, pose, axis):
    pair, source, span, offset, anchor, move = axis
    size, shift = (rule["formulas"][k] for k in (span, offset))
    if ("when" in size or "when" in shift or size["source"] != source or
            size["times"] != size["over"] or shift["source"] != "fixed"):
        return None
    factor = {pair[0]: 0, "center": .5, pair[1]: 1}[rule[anchor]]
    first = size["add"] * factor - shift["add"] - pose[POSE_KEYS[move]]
    return dict(zip(pair, (round(first, 8), round(size["add"] - first, 8))))


def merge_edges(keys, order, params, values, resolved, pose, seen, number):
    for axis in AXES:
        pair, source, span, offset, anchor, move = axis
        chosen = [k for k in pair if k in order]
        underlying = (span, offset, anchor, move)
        if any(k in order for k in underlying):
            need(not chosen, "同一方向不能同时选择边距和原定位规则。")
            for k in pair:
                seen.pop(k, None)
        if not chosen:
            continue
        draft = edge_values(params, values, axis)
        live = edge_values(resolved, pose, axis)
        need(draft is not None, "所选边距含变动尺寸，请先明确两侧安装要求。")
        need(live is not None or len(chosen) == 2, "原定位随规格变化，请同时确认两侧边距。")
        edges = dict(live or {})
        for k in chosen:
            need(k not in seen or edges.get(k) != draft[k], keys[k]+"已经生效，请移除重复选择。")
            edges[k] = draft[k]
            seen[k] = number
        if edges == live:
            continue
        total = round(sum(edges.values()), 8)
        # A centred odd hundredth would round twice in the existing geometry engine.
        if resolved[anchor] == "center" and round(total / 2, 2) != total / 2:
            resolved[anchor] = pair[0]
            seen.pop(anchor, None)
        factor = {pair[0]: 0, "center": .5, pair[1]: 1}[resolved[anchor]]
        shift = round(total * factor - edges[pair[0]] - pose[POSE_KEYS[move]], 8)
        terms = resolved["formulas"]
        for k, value in ((span, formula(source, total)), (offset, fixed(shift))):
            if terms[k] != value:
                terms[k] = value
                seen.pop(k, None)


def pose_kept(key, before, after):
    if key in EDGE_NAMES:
        key = "dx" if key in ("left", "right") else "dy"
    return key not in POSE_KEYS or before[POSE_KEYS[key]] == after[POSE_KEYS[key]]


def merge_selection(case, selected, params, moves):
    """Derive the release from the matching edition, never from the whole draft."""
    active = case.get("active", {})
    template = case["template"]
    keys = {**template["items"], **template.get("edges", {})}
    need(isinstance(selected, list) and 0 < len(selected) <= len(keys)
         and all(isinstance(k, str) and k in keys for k in selected) and len(set(selected)) == len(selected),
         "请选择本次要生效的参数，旧页面请刷新。")
    order = [k for k in keys if k in selected]
    previous = active.get("parameters")
    resolved = deepcopy(previous or template["defaults"])
    original = active.get("moves", {}).get("0", [0]*6)
    pose = original.copy()
    values = moves.get("0", [0]*6)
    seen = dict(active.get("fieldVersions", {}))
    number = active.get("number", 1) + 1
    merge_edges(keys, order, params, values, resolved, pose, seen, number)
    for k in order:
        if k in EDGE_NAMES:
            continue
        if k in POSE_KEYS:
            i = POSE_KEYS[k]
            same = pose[i] == values[i]
            pose[i] = values[i]
        else:
            path = PATHS[k]
            src, dst = params, resolved
            for part in path[:-1]:
                src, dst = src[part], dst[part]
            key = path[-1]
            same = src[key] == dst[key]
            dst[key] = deepcopy(src[key])
        need(not (k in seen and same), keys[k]+"已经生效，请移除重复选择。")
        seen[k] = number
    need(pose[2:5] == [0, 0, 0] and pose[5] in (0, 2), "原位置不支持参数化试装，请先校正安装方向。")
    edition = dict(number=number, version=case["version"], count=1, moves={"0": pose} if any(pose) else {},
                   fieldVersions=seen)
    # Pose-only activation on a legacy part must keep the original geometry path.
    if previous or any(k not in POSE_KEYS for k in order):
        edition["parameters"] = validate(resolved, template)
    return edition, order, params != resolved or pose != values


def applies(condition, dims):
    n, cut = dims[condition["by"]], condition["cut"]
    return n >= cut if condition["op"] == "gte" else n <= cut


def uncovered(template, rule, sizes):
    labels = {"width":"柜宽", "depth":"柜深", "height":"柜高"}
    missing = []
    for key, f in rule["formulas"].items():
        branch = f.get("when")
        if not branch:
            continue
        hits = {applies(branch, dims) for dims in sizes}
        if len(hits) == 1:
            compare = ("≥", "<") if branch["op"] == "gte" else ("≤", ">")
            missing.append(template["fields"][key]["name"]+"缺少"+labels[branch["by"]]+
                           compare[int(True in hits)]+str(branch["cut"])+" mm 的规格")
    return missing


def evaluate(template, rule, dims, mm):
    values = {**dims, "fixed": 0}
    for key in template["fields"]:
        f = rule["formulas"][key]
        if "when" in f and applies(f["when"], dims):
            f = f["when"]["use"]
        n = values[f["source"]]*f["times"]/f["over"] + f["add"]
        need(numeric(n, -20000, 20000), template["fields"][key]["name"]+"结果超出三维试装范围。")
        values[key] = mm(n)
    return values


def roof(rule, spec, mm):
    v = evaluate(TEMPLATE, validate(rule), spec, mm)
    w, d, low, rise = (v[k] for k in ("spanX", "spanY", "low", "rise"))
    gap_x, gap_y = spec["width"]-w, spec["depth"]-d
    left = dict(left=0, center=gap_x/2, right=gap_x)[rule["anchorX"]] + v["x"]
    front = dict(front=0, center=gap_y/2, back=gap_y)[rule["anchorY"]] + v["y"]
    issues = []
    for k, label in (("width","柜宽"), ("height","柜高"), ("depth","柜深")):
        lo, hi = rule["limits"][k]
        if spec[k] < lo or hi and spec[k] > hi:
            issues.append(label + ("小于下限 "+str(lo) if spec[k] < lo else "超过上限 "+str(hi))+" mm")
    invalid = False
    if w <= 36 or d <= 48 or low <= rule["gauge"] or rise <= 0 or min(v["pitchX"], v["pitchY"]) <= 0:
        invalid = True
        issues.append("顶盖外形、高差或孔距无法生成")
    if not 0 < v["support"] <= d or rule["supportGauge"] >= min(17, low) or rule["gauge"] >= 18:
        invalid = True
        issues.append("固定板长度或板厚超出折边结构")
    if rule["quantity"] < 4:
        issues.append("四个安装孔的紧固件不足")
    return dict(left=mm(left), front=mm(front), width=w, depth=d, height=mm(low+rise),
                low=low, skin=rule["gauge"], supportGauge=rule["supportGauge"], supportLength=v["support"],
                pitchX=v["pitchX"], pitchY=v["pitchY"]), issues, invalid
