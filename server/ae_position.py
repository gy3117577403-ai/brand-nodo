"""Printable AZ-02 and AZ-03 for the verified single-door field assembly."""

from shapely import LineString, Point, STRtree, box

from ae_installation import Installation, _Plot, _leader
from ae_installation_field import FieldAssembly, _instructions, _spec
from ae_installation_table import _cells
from ae_position_details import body_details, door_details
from ae_position_views import elevation
from ae_sheet import _add_frame
from ae_sheet_bridge import POSITION_EDITION, POSITION_PAGES, POSITION_RATIOS
from ae_sheet_fit import Crowded, check_print, extent
from ae_sheet_marks import dimension_width, number


def _parts(g, ctx, rows, door):
    """The printed subset always keeps the cabinet numbers and per-unit quantities."""
    cols = (235, 247, 281, 339, 354, 369, 415)
    headings = ("序号", "名称", "规格或代号（mm）", "每台", "详图", "装配提示")
    top = 228 - 8*len(rows)
    g.line(235, top-8, 415, top-8, "FRAME", .25)
    name = "门板" if door else "箱体"
    g.text(name+"装配明细", 238, top-4, 4.15, left=True, layer="BOM")
    g.text(" × ".join(map(number, ctx.bill["size"]))+"  mm", 319, top-4, 3.8, layer="BOM")
    g.text("工程核对版 · 未生产放行", 391, top-4, 3.6, layer="BOM")
    for x in cols[1:-1]:
        g.line(x, top, x, 236, "BOM", .18)
    for label, a, b in zip(headings, cols, cols[1:]):
        g.text(label, (a+b)/2, 232, 3.85, layer="BOM")
    instructions = _instructions(ctx)
    for i, (row, cells) in enumerate(zip(rows, _cells(rows), strict=True)):
        no, name, spec, qty = cells
        kind = ctx.kinds[no]
        ref, note = instructions[kind]
        if kind == "hinge":
            note = "装柜框，孔组见 AZ-03"
        elif kind == "hinge-pin":
            note = "合门穿销，防脱待核"
        elif kind == "brace":
            note = "排孔翼朝内，开口相向"
        elif kind == "lock":
            note = "锁侧定位，固定待核"
        text = (no, name, _spec(ctx, row, kind, spec), qty, ref, note)
        y = 228-i*8
        g.line(235, y, 415, y, "BOM", .16 if i else .25)
        for j, (value, a, b) in enumerate(zip(text, cols, cols[1:])):
            left = j in (1, 2, 5)
            width = b-a-(3.2 if left else 1.6)
            h = 3.55 if left else 3.75
            if dimension_width(value, h) > width*1.28:
                raise ValueError(f"定位明细 {no} 的{headings[j]}过长，需核对")
            g.text(value, a+1.6 if left else (a+b)/2, y-4, h, limit=width, left=left, layer="BOM")
    g.line(235, top, 415, top, "BOM", .25)


def _requirements(g, ctx, door, details):
    hand = "右铰左锁" if ctx.right else "左铰右锁"
    datum = "内视左右反向。以门板成品边为准，门顶朝上。" if door else "以柜体成品边为准。静铰链计入门板明细，勿重复领用。"
    lines = [f"面对柜前为{hand}。"+datum, *details,
             "尺寸单位 mm。禁止量图取数，待核处不得据图开孔或施焊，未经签审不得投产。"]
    g.line(25, 245, 235, 245, "FRAME", .3)
    g.line(38, 245, 38, 292, "FRAME", .25)
    for i, char in enumerate("技术要求"):
        g.text(char, 31.5, 255+9*i, 4.75, layer="NOTE")
    for i, line in enumerate(lines):
        if dimension_width(line, 3.85) > 201:
            raise ValueError("技术要求超出可读行宽，请核对说明")
        g.text(f"{i+1}.", 42, 250.5+9*i, 3.75, left=True, layer="NOTE")
        g.text(line, 49, 250.5+9*i, 3.85, limit=182, left=True, layer="NOTE")


def _sites(g, sites):
    """Keep printed leaders and the viewer's larger selection marks clear.

    A moved lock can arrive at the same height as the door or brace number.
    Vary the label lane, never the point on the model or the paper font.
    """
    labels, strokes, bores = [], [], []
    for item in g.items:
        if item["op"] == "text":
            labels.append(box(*extent(item)))
        elif item["op"] == "circle":
            strokes.append(Point(item["cx"], item["cy"]).buffer(item["r"]).boundary)
        else:
            line = LineString([c[1:] for c in item["d"] if c[0] in ("M", "L")])
            strokes.append(line)
            # The two rails project small closed drilling contours. The much
            # larger lock cut, if present, is the intended landing itself.
            if item.get("group") == "door_inner" and line.is_ring and line.length <= 24/g.ratio:
                bores.append(line)
    ink, marks, holes = STRtree(strokes), STRtree(labels), STRtree(bores)
    taken, paths, result = [], [], {}
    for kind in sorted(sites, key=lambda k: k == "lock"):
        (x, preferred), target = sites[kind]
        tx, ty = target
        end = Point(target)
        if len(marks.query(end, predicate="dwithin", distance=4.65)):
            raise Crowded(f"{kind} 选中点遮挡文字")
        lanes = (preferred,) if kind != "lock" else (ty+d for d in (-14, 14, -22, 22, -8, 8, -30, 30))
        for y in lanes:
            centre = Point(x, y)
            if ((kind == "lock" and not 33 <= y <= 225)
                    or len(ink.query(centre, predicate="dwithin", distance=6))
                    or len(marks.query(centre, predicate="dwithin", distance=6))
                    or any(centre.distance(p) < 12 for p in taken)):
                continue
            elbow = (x+(6.4 if tx > x else -6.4), y)
            lines = (LineString([(x, y), elbow, target]), LineString([(x, y), target]))
            if any(len(marks.query(line, predicate="dwithin", distance=.72))
                   or len(holes.query(line, predicate="dwithin", distance=.35))
                   or any(line.distance(p) < 6 for p in taken)
                   or any(line.intersects(other) or centre.distance(other) < 6 for other in paths)
                   for line in lines):
                continue
            result[kind] = (x, y), target
            taken.append(centre)
            paths.extend(lines)
            break
        else:
            raise Crowded(f"{kind} 序号或引线无可用位置")
    return result


def _join_guides(g):
    """Share a single witness or centre line between adjacent dimensions.

    Work after text clearance. Never bridge a gap or join a part outline.
    """
    guides, keep = {}, []
    for item in g.items:
        if (item["layer"] == "CENTER" or item.get("witness")) and len(item.get("d", ())) == 2:
            (_, x, y), (_, u, v) = item["d"]
            if x == u or y == v:
                key = item["layer"], item["lw"], x == u, x if x == u else y
                lo, hi = sorted((y, v) if x == u else (x, u))
                guides.setdefault(key, []).append((lo, hi, item))
                continue
        keep.append(item)
    for (_, _, vertical, coord), spans in guides.items():
        end = None
        for lo, hi, item in sorted(spans, key=lambda s: s[0]):
            if end is not None and lo <= end:
                if end >= hi:
                    continue
                keep.pop()
            else:
                start = lo
            end = hi
            d = [["M", coord, start], ["L", coord, end]] if vertical else [["M", start, coord], ["L", end, coord]]
            keep.append(dict(item, d=d))
    g.items[:] = keep


class Position(Installation):
    """Fit only the main elevation. Local sections have separately stated scales."""

    edition = POSITION_EDITION

    def __init__(self, ctx, rows, code):
        door = code == "AZ-02"
        title = dict(number=code, name=POSITION_PAGES[code], revision=ctx.bill["revision"],
                     material=ctx.bill["cabinet"], count="1", page="1")
        template = dict(key="position", width=420, height=297, ratio=POSITION_RATIOS[0],
                        items=[], title=title)
        common = _Plot(template)
        common.line(235, 5, 235, 236, "FRAME", .3)
        details, lines = (door_details if door else body_details)(common, ctx)
        _parts(common, ctx, rows, door)
        _requirements(common, ctx, door, lines)
        attempts = []
        for ratio in POSITION_RATIOS:
            for shift in (0, -3, 3):
                sheet = dict(template, ratio=ratio, items=template["items"].copy())
                g = _Plot(sheet)
                g.occupied.extend(common.occupied)
                _add_frame(sheet)
                try:
                    sites = {**details, **elevation(g, ctx, door, shift)}
                    if set(sites) != {ctx.kinds[r["no"]] for r in rows} or len(sites) != len(rows):
                        raise ValueError(code+" 装配明细与标注不一致")
                    sites = _sites(g, sites)
                    hits = []
                    for row in rows:
                        no = row["no"]
                        kind = ctx.kinds[no]
                        hits.append(_leader(g, no, *sites[kind], kind))
                    g.break_centers()
                    _join_guides(g)
                    check_print(sheet)
                except Crowded as exc:
                    if not shift:
                        attempts.append(f"1:{ratio} {exc}")
                    continue
                self.sheet, self.hits = sheet, hits
                return
        raise ValueError(code+" 无法清晰排入 A3，请核对标注和视图空间。" + " / ".join(attempts))


def positions(bill, objects, hinge, schema):
    ctx = FieldAssembly(bill, objects, hinge, schema)
    for code, name in POSITION_PAGES.items():
        area = "门板" if code == "AZ-02" else "箱体"
        rows = [r for r in ctx.rows if r["area"] == area]
        paper = Position(ctx, rows, code)
        yield paper, name, code, [r["no"] for r in rows], "installation"
