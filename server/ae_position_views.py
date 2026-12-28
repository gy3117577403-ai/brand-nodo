"""Dimensioned elevations of a finished leaf and its cabinet, in paper mm."""

import numpy as np

from ae_installation_fittings import welds
from ae_installation_views import _Elevation, cabinet_outline, door_outline
from ae_sheet_fit import Crowded
from ae_sheet_marks import number


def _chain(g, rail, ys):
    """One continuous dimension line with a dependent middle span."""
    g.line(rail, ys[0], rail, ys[-1])
    for index, (a, b) in enumerate(zip(ys, ys[1:])):
        label = number((b-a)*g.ratio)
        g.arrow(rail, a, 0, 1)
        g.arrow(rail, b, 0, -1)
        g.text(f"({label})" if index == 1 else label, rail-3.2, (a+b)/2, 3.65, angle=-90)


def _levels(g, v, edge, top, bottom, levels, height):
    sign = -v.hand
    rail = edge+10*sign
    g.vertical(top, bottom, edge, edge+20*sign, number(height))
    for y in levels:
        g.line(edge, y, rail+1.4*sign, y)
        g.line(edge, y, v.x(v.ctx.hinge[0])-sign*2.4, y, "CENTER", .13)
    _chain(g, rail, (top, *levels, bottom))


def _leaf(g, v, lo, hi, top, bottom, latch):
    ctx = v.ctx
    # An installation cross is not a punched opening. Only door_outline
    # projects actual machining. The lock's outside elevation is detail B.
    u, _, z = ctx.parts["lock"][0]["point"]
    g.cross(v.x(u), v.y(z), 9, 10)
    first, last = ctx.bounds("brace")
    for outer, inner in ((lo, first), (hi, last)):
        g.horizontal(v.x(outer[0]), v.x(inner[0]), v.y(first[2]), bottom+11,
                     number(abs(outer[0]-inner[0])), outside=1 if v.x(inner[0]) < v.cx else -1)
    end = latch+v.hand*11
    for y in (top, bottom):
        g.line(latch, y, end+v.hand*1.4, y)
    for y in (v.y(first[2]), v.y(last[2])):
        g.line(end+v.hand*1.4, y, v.x(first[0] if ctx.right else last[0]), y)
    _chain(g, end, (top, v.y(last[2]), v.y(first[2]), bottom))

    def leader(kind, hand, x, t, dy, member=None):
        y = top+t*(bottom-top)
        return (v.side(hand*96), y+dy), v.plate_target(kind, x, y, member=member)

    # Centres of the two opposite rails are not the outside welding datums.
    bars = [(v.x(np.mean(ctx.bounds(obj), axis=0)[0]), obj) for obj in ctx.parts["brace"]]
    rail, brace = min(bars, key=lambda item: abs(item[0]-latch))
    path = latch-v.hand*(hi[0]-lo[0]-ctx.schema["foamRule"]["inset"])/g.ratio
    return {
        "door": leader("door", 1, latch-1.3*v.hand, .29, -6),
        "brace": leader("brace", 1, rail, .72, 7, brace),
        "lock": ((v.side(96), v.y(z)-14), (v.x(u), v.y(z))),
        "foam": leader("foam", -1, path, .35, -5),
    }


def _body(g, v, top, bottom, latch):
    ctx = v.ctx
    studs = [p[[0, 2]] for p, _, _ in welds(ctx, "stud")]
    left, base = np.min(studs, axis=0)
    right, head = np.max(studs, axis=0)
    for x, z in studs:
        g.cross(v.x(x), v.y(z), 5.1, 5.1)
    far = right if not ctx.right else left
    g.horizontal(v.x(left), v.x(right), v.y(base), bottom+11, number(right-left))
    g.vertical(v.y(head), v.y(base), v.x(far), latch+v.hand*11, number(head-base))
    for x, edge in ((left, 0), (right, ctx.width)):
        g.horizontal(v.x(x), v.x(edge), bottom, bottom+11, number(abs(x-edge)))
    # The folded return masks the rear holes. Mark only material in this view.
    # Land between the outer stud witness and the corner of the welded panel.
    panel = (v.x(far)+latch)/2
    return {
        "top": ((v.side(96), top+3), v.plate_target("top", panel, top+2)),
        "bottom": ((v.side(96), bottom-3), v.plate_target("bottom", panel, bottom-2)),
        "wrap": ((v.side(-96), v.cy-27), v.plate_target("wrap", v.side(-ctx.width/(2*g.ratio)+2), v.cy-24)),
        "mount": ((v.side(96), v.cy+27), v.plate_target("mount", v.side(32), v.cy+22)),
    }


def elevation(g, ctx, door, shift):
    v = _Elevation(g, ctx, door, centre=(130+shift, 129))
    lo, hi = ctx.bounds("door" if door else "wrap")
    left, right = sorted((v.x(lo[0]), v.x(hi[0])))
    top, bottom = v.y(hi[2]), v.y(lo[2])
    if left < 59 or right > 201 or top < 32 or bottom > 226:
        raise Crowded("定位主视图未留足标注空间")
    (door_outline if door else cabinet_outline)(v, ctx)
    name = "门板内侧视图" if door else "柜体正视图（去门）"
    g.text(f"{name}    1:{g.ratio}", v.cx, 12.5, 5, layer="NOTE")
    g.text("铰链侧", v.side(-76), 12.5, 4, layer="NOTE")
    g.text("锁侧", v.side(76), 12.5, 4, layer="NOTE")
    g.horizontal(left, right, top, top-10, number(hi[0]-lo[0]))
    hinge, latch = (left, right) if v.hand > 0 else (right, left)
    if door:
        levels = [v.y(np.mean(ctx.bounds(o), axis=0)[2]) for o in ctx.parts["tube"]]
    else:
        levels = [v.y(o["point"][2]) for o in ctx.parts["hinge"]]
    _levels(g, v, hinge, top, bottom, sorted(levels), hi[2]-lo[2])
    if door:
        return _leaf(g, v, lo, hi, top, bottom, latch)
    return _body(g, v, top, bottom, latch)
