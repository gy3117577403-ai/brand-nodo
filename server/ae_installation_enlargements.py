"""Six small assembly views selected from actual installed hardware, not a sample BOM."""

import numpy as np
from shapely import MultiLineString, box, clip_by_rect, get_parts

from ae_installation_joint import _draw_section, _section
from ae_sheet_marks import number


# Primary member, companions seen in the same window, orientation, field caption.
_FEATURES = (
    ("tube", ("hinge", "hinge-pin", "pin"), "cut", "铰链横剖"),
    ("lock", ("short", "long"), "front", "门锁定位"),
    ("stud", ("mount", "wrap"), "side-cut", "安装板与螺柱纵剖"),
    ("earth", ("wrap",), "cut", "接地螺柱横剖"),
    ("brace", ("door", "door_right"), "cut", "门内加强横剖"),
    ("foam", ("door", "door_right"), "corner", "密封转角"),
    ("stop", (), "front", "门限位器"),
    ("ring", ("plate", "top"), "front", "吊环安装"),
    ("wall", (), "side", "背部挂件"),
    ("seal", (), "top", "中缝密封"),
    ("interior", (), "front", ""),
    ("strip", (), "front", "门内安装条"),
    ("short", (), "bar", "锁杆（MS821）"),
    ("long", (), "bar", "锁杆（MS821）"),
    ("door_right", (), "corner", "右门上角"),
    ("door", (), "corner", "门板上角"),
    ("top", ("wrap",), "corner", "柜顶折边"),
    ("bottom", ("wrap",), "corner", "柜底折边"),
    ("mount", (), "corner", "安装板上角"),
    ("wrap", (), "corner", "围板上角"),
)


def _representative(ctx, no):
    """Use a single installed instance. Never span two doors or two fasteners."""
    bounds = []
    for obj in ctx.objects[no]:
        if not obj.get("solids"):
            continue
        vertices = np.concatenate([s["vertices"] for s in obj["solids"]])
        bounds.append((vertices.min(axis=0), vertices.max(axis=0), obj["id"]))
    return min(bounds, key=lambda pair: (-pair[1][2], pair[0][0]))


def _window(ctx, no, mode):
    lo, hi, ident = _representative(ctx, no)
    centre = (lo+hi)/2
    # Machined stud axes come from the model station. Discretised cylinder
    # vertices need not contain two diametrically opposite points.
    if ctx.kinds[no] in ("earth", "stud"):
        centre = next((np.array(p["xyz"]) for p in ctx.rows[no]["points"] if p["id"] == ident), centre)
    if mode == "cut":
        return centre, (0, 1), 1
    if mode == "side-cut":
        return centre, (1, 2), 1
    if mode == "bar":
        centre[2] = hi[2]-10 if centre[2] > ctx.bill["size"][1]/2 else lo[2]+10
        return centre, (0, 2), 1
    if mode == "corner":
        # Inside the physical upper return; a seal's insertion anchor can
        # be the panel's lower left, unrelated to its actual bend radius.
        centre[0] = min(centre[0], lo[0]+17)
        centre[2] = max(centre[2], hi[2]-10)
        return centre, (0, 2), 1
    axes = {"side": (1, 2), "front": (0, 2), "top": (0, 1)}[mode]
    span = (hi-lo)[list(axes)]
    ratio = max(span/[42, 27])
    # The window may include a neighbouring plate, without rescaling it.
    ratio = next((r for r in (.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10) if r >= ratio),
                 int(np.ceil(ratio)))
    return centre, axes, ratio


def _sections(g, ctx, numbers, centre, axes, origin, scale, window):
    """Clip each true cross-section, leaving the cut boundaries at actual edges."""
    transform = [scale[0], 0, 0, scale[1], *origin]
    normal = 0 if axes == (1, 2) else 2
    targets = {}
    for i, no in enumerate(numbers):
        for obj in ctx.objects[no]:
            shape = _section(obj, centre[normal], [*axes, normal])
            if shape.is_empty:
                continue
            pin = ctx.kinds[no] in ("pin", "hinge-pin")
            cut = _draw_section(g, shape, transform, window, 0 if pin else (-1)**i)
            if cut.area > .02:
                p = cut.representative_point()
                targets[no] = (p.x, p.y)
    return targets


def _outlines(g, ctx, numbers, axes, origin, scale, window):
    a, b, c, d = window.bounds
    lo, hi = np.sort((([a, b]-origin)/scale, ([c, d]-origin)/scale), axis=0)
    targets = {}
    for i, no in enumerate(numbers):
        paths = ctx.paths(no, axes)
        if not paths:
            continue
        cropped = clip_by_rect(MultiLineString(paths), *lo, *hi)
        seen = []
        for edge in get_parts(cropped):
            if edge.length*abs(scale[0]) < .10:
                continue
            line = np.array(edge.coords)*scale+origin
            g.path(line, "VIEW", .23 if i == 0 else .18)
            seen.append(line)
        if seen:
            points = np.concatenate(seen)
            targets[no] = points[np.argmin(np.linalg.norm(points-[(a+c)/2, (b+d)/2], axis=1))]
    return targets


def _draw(g, ctx, numbers, mode, label, letter, x, y):
    no = numbers[0]
    centre, axes, ratio = _window(ctx, no, mode)
    scale = np.array([1, -1])/ratio
    origin = [x, y]-centre[list(axes)]*scale
    window = box(x-22, y-16, x+22, y+16)
    if mode in ("cut", "side-cut"):
        targets = _sections(g, ctx, numbers, centre, axes, origin, scale, window)
    else:
        targets = _outlines(g, ctx, numbers, axes, origin, scale, window)
    if no not in targets:
        return {}
    if mode == "bar":
        label += "上端" if centre[2] > ctx.bill["size"][1]/2 else "下端"
    size = f"1:{number(ratio)}" if ratio >= 1 else f"{number(1/ratio)}:1"
    g.text(f"{letter}    {label or ctx.rows[no]['name']}    {size}", x, y-22, 3.9, limit=65, layer="NOTE")
    if mode == "cut":
        datum = f"剖切高度 Z = {number(centre[2], 3)}"
    elif mode == "side-cut":
        datum = f"剖切位置 X = {number(centre[0], 3)}"
    elif mode in ("corner", "bar"):
        datum = "柜前视向  ·  局部放大"
    elif ctx.kinds[no] == "lock":
        x0, _, z0 = ctx.rows[no]["points"][0]["xyz"]
        datum = f"锁中心 X = {number(x0, 3)}    Z = {number(z0, 3)}"
    else:
        side = {"top": "俯视", "front": "正视", "side": "侧视"}[mode]
        datum = f"{side}   {ctx.rows[no]['spec'] or ctx.rows[no]['name']}"
    g.text(datum, x, y+22, 3.55, limit=64, layer="NOTE")
    return targets


def details(g, ctx, numbers):
    """Keep one balloon per number, irrespective of how many details reference it."""
    available = [n for n in numbers if any(p.get("solids") for p in ctx.objects[n])]
    refs, sites = {}, {}
    count = 0
    for kind, companions, mode, label in _FEATURES:
        # Prefer the actual option over a repeated view of a plain panel.
        leader = next((n for n in available if ctx.kinds[n] == kind and n not in sites), None)
        if leader is None:
            continue
        group = [leader, *(n for n in available if ctx.kinds[n] in companions)]
        x, y = 60+70*(count % 3), 183+56*(count//3)
        letter = "ABCDEF"[count]
        hits = _draw(g, ctx, group, mode, label, letter, x, y)
        if not hits:
            continue
        for n in hits:
            refs.setdefault(n, letter)
        refs[leader] = letter
        # Small concentric parts need separate leaders. The large plate
        # outlines remain indexed on the main elevation even when visible here.
        pick = [n for n in hits if n not in sites and
                ctx.kinds[n] not in ("wrap", "top", "bottom", "door", "door_right", "mount") and
                (n == leader or ctx.kinds[n] in ("pin", "hinge-pin", "hinge", "plate"))]
        anchors = ((x-28, y-8), (x+28, y), (x-28, y+8))
        for n, site in zip(pick, anchors):
            sites[n] = site, hits[n]
        count += 1
        if count == 6:
            break
    g.line(25, 211, 235, 211, "FRAME", .2)
    for x in (95, 165):
        g.line(x, 155, x, 267, "FRAME", .2)
    return refs, sites
