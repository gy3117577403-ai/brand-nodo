"""AE mounting plate in cabinet X/Z. Opening U/V always start at the plate's lower left."""
import math

from workspace_common import need


def options(raw):
    keys = {"width", "height", "anchor", "dx", "dz", "count"}
    need(isinstance(raw, dict) and raw.keys()-{"margins", "stations", "fixed", "weld", "edition"} == keys,
         "请检查安装板定位设置。")

    def distance(n, low=0):
        need(type(n) in (int, float) and low <= n <= 10000, "请检查安装板尺寸或偏移。")
        return round(n, 4)

    a, count = raw["anchor"], raw["count"]
    need(type(a) is int and 0 <= a < 9 and type(count) is int and count in (0, 4, 6), "请检查基点及焊点数量。")
    value = dict(anchor=a, count=count, width=distance(raw["width"]), height=distance(raw["height"]),
                 dx=distance(raw["dx"], -10000), dz=distance(raw["dz"], -10000))
    if "margins" in raw:
        m = raw["margins"]
        need(isinstance(m, list) and len(m) == 4, "请设置四边留量。")
        value["margins"] = [distance(x) for x in m]
    if "stations" in raw:
        rows = raw["stations"]
        need(isinstance(rows, list) and 1 <= len(rows) <= 12, "请检查自定义焊点数量。")
        value["stations"] = []
        for row in rows:
            need(isinstance(row, list) and len(row) == 3 and type(row[2]) is int and row[2] in (0, 1), "请检查螺柱坐标。")
            value["stations"].append([distance(row[0]), distance(row[1]), row[2]])
    if "edition" in raw:
        need(type(raw["edition"]) is int and raw["edition"] == 1, "请核对安装板规则版本。")
        value["edition"] = raw["edition"]
    if "weld" in raw:
        need(raw["weld"] in ("plate", "cabinet", "points")
             and (raw["weld"] == "points") == bool(raw.get("stations")), "请检查安装板焊点方式。")
        value["weld"] = raw["weld"]
    if "fixed" in raw:
        need(type(raw["fixed"]) is bool, "请检查安装孔定位方式。")
        value["fixed"] = raw["fixed"]
    return value


def bounds(w, h, cfg):
    m = cfg.get("mounting", {})
    if "margins" in m:
        x, z, right, top = m["margins"]
        return x, z, round(w-x-right, 4), round(h-z-top, 4)
    a = m.get("anchor", 4)
    def axis(total, size, side, offset):
        return (offset, (total-size)/2+offset, total-size-offset)[side]
    width, height = m.get("width") or w-55, m.get("height") or h-35
    x = axis(w, width, a%3, m.get("dx", 0))
    z = axis(h, height, 2-a//3, m.get("dz", 0))
    return round(x, 4), round(z, 4), width, height


def automatic(cfg, rule):
    m = cfg.get("mounting", {})
    # Legacy drafts encoded plate-relative placement via an explicit count or offset.
    if m.get("weld"):
        return m["weld"] == "cabinet"
    return not (m.get("stations") or m.get("count")) and cfg["edge"] == rule["edge"] and cfg["end"] == rule["end"]


def studs(w, h, rect, cfg, rule):
    x, z, width, height = rect
    m = cfg.get("mounting", {})
    rows = m.get("stations")
    count = m.get("count") or rule["counts"][int(w >= rule["threshold"])]
    # Cabinet datums are fixed even when the plate moves. A plate that no longer
    # covers them is reported below instead of quietly dropping the centre pair.
    if automatic(cfg, rule):
        xs = [rule["edge"], w-rule["edge"]]
        if count == 6:
            xs.append(w/2)
        return [[round(u, 4), round(v, 4)] for u in xs for v in (rule["end"], h-rule["end"])]
    if not rows:
        edge, end = cfg["edge"]-27.5, cfg["end"]-17.5
        xs = [edge, width-edge]
        if count == 6:
            xs.append(width/2)
        rows = [(u, end, top) for u in xs for top in (0, 1)]
    return [[round(x+u, 4), round(z+(height-d if top else d), 4)] for u,d,top in rows]


def issues(w, h, rect, positions, cfg, rule):
    x, z, width, height = rect
    if min(x, z, w-x-width, h-z-height) < 2-1e-6:
        yield "安装板超出柜内范围，请调整尺寸或留边"
    if width <= 36 or height <= 32:
        yield "安装板过小，无法容纳折角和缺口"
    rows = cfg.get("mounting", {}).get("stations")
    for i, (u, v) in enumerate(positions):
        d = rows[i][1] if rows else min(v-z, z+height-v)
        if automatic(cfg, rule) and (min(u-x, x+width-u) < 18 or d < 7.5 or 2*d+16 > height):
            yield "安装板无法覆盖标准焊点，请调整板尺寸或位置"
            break
        if min(u-x, x+width-u) < 18 or d < 7.5 or 2*d+16 > height:
            yield f"安装板螺柱 {i+1} 超出缺口可用范围"
        if any(math.hypot(u-a, v-b) < 20-1e-6 or
               (b-z < height/2) == (v-z < height/2) and abs(a-u) < 20-1e-6
               for a,b in positions[:i]):
            yield "安装板缺口间距不足"
