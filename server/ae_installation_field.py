"""Field assembly drawing. All object numbers and positions belong to one job."""

from collections import defaultdict

import numpy as np

from ae_delivery_paper import project
from ae_installation_table import _cells
from ae_sheet_assembly import mounting_pattern
from ae_sheet_marks import label_width, number


class FieldAssembly:
    """Group the existing delivery objects without changing quantities or placements."""

    def __init__(self, bill, objects, hinge, schema):
        self.bill, self.schema = bill, schema
        self.width, self.height, self.depth = bill["size"]
        self.hinge = hinge
        self.right = hinge[0] > self.width / 2
        self.objects = objects
        self.rows = [row for row in bill["rows"] if row["points"]]
        native = {row["no"]: row.get("part") for row in self.rows}
        self.parts = defaultdict(list)
        self.kinds = {}
        for obj in objects:
            no = obj["no"]
            kind = "earth" if obj["id"].startswith("earth_") else obj.get("type") or native[no]
            self.parts[kind].append(obj)
            self.kinds[no] = kind

    def bounds(self, part):
        objects = self.parts[part] if isinstance(part, str) else [part]
        xyz = np.concatenate([s["vertices"] for obj in objects for s in obj["solids"]])
        return xyz.min(axis=0), xyz.max(axis=0)


def grid(g):
    for x, top, bottom in ((130, 5, 155), (235, 5, 236), (345, 5, 115),
                           (135, 155, 215), (115, 215, 267)):
        g.line(x, top, x, bottom, "FRAME", .25)
    for y in (155, 215, 267):
        g.line(25, y, 235, y, "FRAME", .25)
    g.line(235, 115, 415, 115, "FRAME", .25)


def _rear_note(ctx):
    """Resolve the smallest ring of each rear emboss, independently of the M8 studs."""
    rings = []
    for solid in ctx.parts["wrap"][0]["solids"]:
        for xy in project(solid, ([1, 0, 0], [0, 0, 1])):
            if len(xy) < 9 or not np.allclose(xy[0], xy[-1]):
                continue
            # The simplified polyline rarely contains a pair of antipodal points.
            # Fit its circle, then apply the same corner test as the general assembly.
            x, y, _ = np.linalg.lstsq(np.c_[2*xy, np.ones(len(xy))],
                                      (xy**2).sum(axis=1), rcond=None)[0]
            radii = np.linalg.norm(xy-[x, y], axis=1)
            if np.ptp(radii) < .01:
                rings.append(dict(op="circle", layer="VIEW", cx=round(x-ctx.width/2, 2),
                                  cy=round(y-ctx.height/2, 2), r=round(radii.mean(), 2)))
    try:
        xs, zs, bore = mounting_pattern(rings, ctx.width, ctx.height)
    except ValueError:
        return "柜背安装孔孔径与孔距待核，勿按安装板螺柱定位。"
    reference = "，原图 Ø10，待核" if bore != 10 else ""
    return f"柜背 4×Ø{number(bore)}，孔距 {number(xs[1]-xs[0])}×{number(zs[1]-zs[0])}{reference}。"


def _requirements(g, ctx):
    lo, hi = ctx.bounds("door")
    hinge, latch = ("右", "左") if ctx.right else ("左", "右")
    gaps = [lo[0], ctx.width-hi[0], lo[2], ctx.height-hi[2]]
    if np.allclose(gaps[::2], gaps[1::2], atol=.01):
        clearances = f"闭门名义间隙左右各 {number(gaps[0])}，上下各 {number(gaps[2])}。"
    else:
        clearances = "门缝不对称，四边间隙待核。"
    lines = (
        f"面对柜前，{hinge}铰{latch}锁。门内视图左右反向，上端不变。",
        f"按成品边量取。{clearances}",
        "上下铰链同轴。试合门检查启闭、锁舌及密封条压合。",
        _rear_note(ctx),
        "按每台用量核数。尺寸单位 mm，t 为板厚，禁止量图取数。",
        "待核处不得据图开孔或施焊，未经签审不得投产。",
    )
    g.line(35, 267, 35, 292, "NOTE", .2)
    for i, word in enumerate("技术要求"):
        g.text(word, 30, 271.25+5.5*i, 3.9, layer="NOTE")
    for i, text in enumerate(lines):
        col, row = divmod(i, 3)
        x, y = 39+99*col, 271.6+7.9*row
        g.text(str(i+1)+".", x, y, 3.45, left=True, layer="NOTE")
        g.text(text, x+5, y, 3.45, limit=89, left=True, layer="NOTE")


def _instructions(ctx):
    hinge, latch = ("右", "左") if ctx.right else ("左", "右")
    return {
        "wrap": ("柜体", "前折边朝门，与顶底板焊接"),
        "top": ("柜体", "折边向下，顶面齐平"),
        "bottom": ("柜体", "折边向上，底面齐平"),
        "door": ("门内", f"{hinge}铰{latch}锁，折边朝柜内"),
        "tube": ("A", "居中装入静铰链两耳间"),
        "brace": ("E", "左右对装，贴门翼焊接"),
        "mount": ("C", "四槽对准螺柱，板面朝门"),
        "stud": ("C", "背板内侧，向门种焊"),
        "earth": ("D", f"{hinge}内壁，向柜内种焊"),
        "hinge": ("A", "前折边对孔，紧固待核"),
        "lock": ("B", "按成品门边定位，固定待核"),
        "hinge-pin": ("A", "同轴穿销，防脱待核"),
        "foam": ("F", "沿门内缘连续闭合"),
    }


def _spec(ctx, row, kind, spec):
    # Put the finished dimensions in the order in which the fitter sees them.
    if kind in ("wrap", "top", "bottom", "door", "mount"):
        lo, hi = ctx.bounds(kind)
        x, y, z = map(number, hi-lo)
        t = number(ctx.parts[kind][0]["solids"][0]["thickness"])
        if kind == "door":
            return f"宽{x} 高{z} 折{y} · t{t}"
        if kind == "mount":
            return f"{x}×{z} · t{t} {row.get('material', '')}".strip()
        return f"宽{x} 深{y} 高{z} · t{t}"
    if kind == "foam":
        rule = ctx.schema["foamRule"]
        length = (ctx.schema.get("linkage", {}).get("foam") or {}).get("perDoor")
        if length and rule.get("radius"):
            return f"R{number(rule['radius'])} · 路径长 {number(length)}"
        return "断面及路径长度待核"
    if kind in ("hinge", "lock"):
        # A permitted part number and the verification of its geometry are distinct.
        source = next((r for r in ctx.schema["rows"] if "item/"+r["path"] == row["key"]), None)
        status = "模型待核" if not source or source.get("modelStatus") == "pending" else ""
        return " · ".join(filter(None, (row.get("code"), spec, status)))
    compact = spec.replace(" mm", "").replace(" × ", "×")
    return f"{row['code']} · {compact}" if kind == "brace" else compact


def _bill(g, ctx):
    columns = (235, 248, 280, 338, 354, 369, 415)
    headings = ("序号", "部件名称", "规格或代号（mm）", "每台", "定位图", "装配提示")
    g.text("整柜装配明细", 238, 119.5, 4.35, left=True, layer="BOM")
    size = " × ".join(map(number, ctx.bill["size"]))
    g.text(f"{ctx.bill['cabinet']}   {size} mm", 320, 119.5, 3.9, layer="BOM")
    g.text("工程核对版 · 未生产放行", 391, 119.5, 3.7, layer="BOM")
    for x in columns[1:-1]:
        g.line(x, 124, x, 236, "BOM", .18)
    for text, a, b in zip(headings, columns, columns[1:]):
        g.text(text, (a+b)/2, 232, 3.7, limit=b-a-2, layer="BOM")
    instructions = _instructions(ctx)
    # Read up from the title block, with the first part immediately above the header.
    for i, (row, cells) in enumerate(zip(ctx.rows, _cells(ctx.rows), strict=True)):
        no, name, spec, per = cells
        kind = ctx.kinds[no]
        ref, action = instructions[kind]
        values = (no, name, _spec(ctx, row, kind, spec), per, ref, action)
        y = 228-8*i
        g.line(235, y, 415, y, "BOM", .25 if not i else .16)
        for j, (text, a, b) in enumerate(zip(values, columns, columns[1:])):
            left = j in (1, 2, 5)
            width = b-a-(4 if left else 2)
            h = 3.55 if j not in (0, 4) else 3.75
            if label_width(text, h) > 1.18*width:
                raise ValueError(f"装配明细 {no} 的{headings[j]}过长，请核对")
            g.text(text, a+2 if left else (a+b)/2, y-4, h, limit=width, left=left, layer="BOM")
    g.line(235, 124, 415, 124, "BOM", .25)


def draw_text(g, ctx):
    _bill(g, ctx)
    _requirements(g, ctx)


def draw_field(g, ctx):
    from ae_installation_fittings import draw_fittings
    from ae_installation_joint import draw_joints
    from ae_installation_views import draw_views

    grid(g)
    draw_text(g, ctx)
    sites = {}
    for draw in (draw_views, draw_joints, draw_fittings):
        for kind, hit in draw(g, ctx).items():
            if kind in sites:
                raise ValueError("装配件序号在图中重复")
            sites[kind] = hit
    if set(sites) != set(ctx.parts) or len(sites) != len(ctx.rows):
        raise ValueError("整柜装配明细与图中序号不一致")
    return sites
