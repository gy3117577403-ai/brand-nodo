"""Adaptive AE installation sheets, drawn from this revision's placed components."""

from collections import defaultdict
from math import ceil

import numpy as np
from scipy.optimize import linear_sum_assignment
from scipy.spatial import cKDTree

from ae_delivery_paper import project
from ae_installation import Installation, _Plot, _leader
from ae_installation_enlargements import details
from ae_installation_register import register, requirements
from ae_installation_rules import EDITION, RATIOS, on_door, page_plan
from ae_sheet import _add_frame
from ae_sheet_marks import number


class Assembly:
    """Reuse immutable projected edges across the overview and station sheets."""

    def __init__(self, bill, objects, schema):
        self.schema, self.bill = schema, bill
        self.rows = {r["no"]: r for r in bill["rows"] if r["points"]}
        self.objects = defaultdict(list)
        self.kinds = {}
        self.outlines = {}
        self.bounds = {}
        for obj in objects:
            self.objects[obj["no"]].append(obj)
        for no, row in self.rows.items():
            parts = self.objects[no]
            kind = row.get("part")
            if parts:
                obj = parts[0]
                kind = obj.get("type") or kind
                if obj["id"].startswith("earth_"):
                    kind = "earth"
                elif obj["id"].startswith("aux/stop/"):
                    kind = "stop"
            self.kinds[no] = kind
            points = [s["vertices"] for p in parts for s in p["solids"]]
            xyz = np.concatenate(points) if points else np.array([p["xyz"] for p in row["points"]])
            self.bounds[no] = xyz.min(axis=0), xyz.max(axis=0)

    def paths(self, no, axes):
        """Front, side and plan use a common X, Y, Z in mm, before paper placement."""
        key = no, axes
        if key not in self.outlines:
            direction = np.eye(3)[list(axes)]
            self.outlines[key] = [line for p in self.objects[no] for s in p["solids"]
                                  for line in project(s, direction)]
        return self.outlines[key]

    def limits(self, numbers):
        lo, hi = zip(*(self.bounds[no] for no in numbers))
        return np.min(lo, axis=0), np.max(hi, axis=0)


class Elevation:
    """Dimension the finished cabinet or leaf independently from projecting fittings."""

    def __init__(self, ctx, door, side=False):
        self.ctx, self.door, self.side = ctx, door, side
        self.axis = 1 if side else 0
        self.axes = self.axis, 2
        self.reverse = door and not side
        self.numbers = [n for n, r in ctx.rows.items() if on_door(r) == door]
        core = ("door", "door_right") if door else ("wrap", "top", "bottom")
        members = [n for n in self.numbers if ctx.kinds[n] in core]
        self.nominal = ctx.limits(members or self.numbers)
        self.lo, self.hi = ctx.limits(self.numbers)
        self.width = self.hi[self.axis] - self.lo[self.axis]

    def _axes(self, g, x, right, centre):
        # Keep the dimension rail outside the left column of balloons.
        self.s = np.array([-1 if self.reverse else 1, -1]) / g.ratio
        middle = [(x+right)/2 + 3.5, 82]
        self.origin = middle - self.s * [(self.lo[self.axis]+self.hi[self.axis])/2, centre]
        lower, upper = self.nominal
        a, b = self.origin + self.s * np.array((lower, upper))[:, self.axes]
        l, r = sorted((a[0], b[0]))
        t, bottom = b[1], a[1]
        name = ("门板内侧视图" if self.door else "柜体正视图（去门）")
        if self.side:
            name = ("门板" if self.door else "柜体")+"侧视图"
        elif self.door and self.ctx.schema["spec"]["doors"] == 2:
            name = "双门内侧视图"
        g.text(f"{name}    1:{g.ratio}", (x+right)/2, 10.8, 4, limit=right-x-8, layer="NOTE")
        # The outer depth of a folded shell does not include the leaf. Do
        # not label the side elevation as if these were identical dimensions.
        g.horizontal(l, r, t, 20, number(upper[self.axis]-lower[self.axis]))
        g.vertical(t, bottom, l, x+7.5, number(upper[2]-lower[2]))
        self.lanes = [(u, v) for u in (x+15.5, right-7)
                      for v in np.linspace(28, 141, 14)
                      if u > r or min(abs(v-t), abs(v-bottom)) > 4.9]

    def _caption(self, g, x, right):
        if self.side:
            text = "Y 向柜内，Z 向上"
        elif self.door:
            spec = self.ctx.schema["spec"]
            text = ("柜前右门在左，柜前左门在右" if spec["doors"] == 2 else
                    "铰链侧在左" if spec["hinge"] == "right" else "铰链侧在右")
        else:
            text = "正视方向，门板移除"
            plates = [n for n in self.numbers if self.ctx.kinds[n] == "mount"]
            if plates:
                lo, hi = self.ctx.limits(plates)
                text = f"安装板距柜左边 {number(lo[0])}    距柜顶 {number(self.ctx.bill['size'][1]-hi[2])}"
        g.text(text, (x+right)/2, 149.5, 3.6, layer="NOTE", limit=right-x-8)

    def draw(self, g, left, right, centre, marked):
        self._axes(g, left, right, centre)
        self._caption(g, left, right)
        targets = {}
        for no in self.numbers:
            paths = self.ctx.paths(no, self.axes)
            edge = self.ctx.kinds[no] in ("door", "door_right", "wrap", "top", "bottom")
            landings = []
            for line in paths:
                p = line*self.s+self.origin
                if len(p) == 2 and np.linalg.norm(p[1]-p[0]) < .14:
                    continue
                g.path(p, "VIEW", .28 if edge else .18)
                g.items[-1]["group"] = "side" if self.side else "door_inner" if self.door else "body_front"
                if no in marked:
                    landings.append(p)
                    # Include points along long straight edges, so a leader
                    # needn't run from the middle of a panel to one corner.
                    for i in np.flatnonzero(np.linalg.norm(np.diff(p, axis=0), axis=1) > 6):
                        landings.append(np.linspace(p[i], p[i+1], 16))
            if not paths or (no in marked and not landings):
                # A bolt or locating point can be owned by a parent model.
                # Draw its actual station rather than inventing a duplicate solid.
                for anchor in self.ctx.rows[no]["points"]:
                    uv = self.s*np.array(anchor["xyz"])[list(self.axes)]+self.origin
                    g.cross(*uv, 1.5, 1.5)
                    landings.append([uv])
            if no in marked:
                targets[no] = np.concatenate(landings)
        return targets


def _locate(lanes, targets):
    """Assign each printed index its nearest visible edge, not an insertion origin."""
    if not targets:
        return {}
    ends, costs = [], []
    for points in targets.values():
        distances, idx = cKDTree(points).query(lanes)
        ends.append(points[idx])
        costs.append(distances)
    assignment = linear_sum_assignment(costs)
    numbers = list(targets)
    return {numbers[i]: (lanes[j], ends[i][j]) for i, j in zip(*assignment)}


def _plan_views(ctx, family):
    if family == "AZ-01":
        views = [Elevation(ctx, door) for door in (False, True)
                 if any(on_door(r) == door for r in ctx.rows.values())]
    else:
        views = [Elevation(ctx, family == "AZ-02", side) for side in (False, True)]
    low, high = min(v.lo[2] for v in views), max(v.hi[2] for v in views)
    # A3 left block is 210 mm wide. Each elevation reserves two matched
    # leader lanes, an outer height rail and clearance for the printed marks.
    denominator = max((high-low)/116, sum(v.width for v in views)/(210-36*len(views)))
    ratio = max(1, ceil(denominator-1e-7))
    if ratio not in RATIOS:
        raise ValueError("装配尺寸超出 AE 安装图比例范围")
    if len(views) == 1:
        edges = [25, 235]
    else:
        divider = 130 + (views[0].width-views[1].width)/(2*ratio)
        edges = [25, divider, 235]
    return views, edges, ratio, (low+high)/2


class AdaptiveInstallation(Installation):
    edition = EDITION

    def __init__(self, ctx, code, name, numbers, count):
        family = code[:5]
        views, edges, ratio, centre = _plan_views(ctx, family)
        title = dict(number=code, name=name, revision=ctx.bill["revision"], material=ctx.bill["cabinet"],
                     count=str(count), page=code[6:] or "1")
        self.sheet = dict(key="position", width=420, height=297, ratio=ratio, items=[], title=title)
        _add_frame(self.sheet)
        g = _Plot(self.sheet)
        g.line(25, 155, 235, 155, "FRAME", .25)
        rows = [ctx.rows[n] for n in numbers]
        refs, sites = details(g, ctx, numbers)
        register(g, ctx, rows, code, refs)
        requirements(g, ctx)
        if len(views) > 1:
            g.line(edges[1], 5, edges[1], 155, "FRAME", .25)
        for view, a, b in zip(views, edges, edges[1:]):
            these = set(numbers).difference(sites).intersection(view.numbers)
            if family != "AZ-01" and not view.side:
                # If all anchors would compete on a single narrow edge,
                # allocate interleaved rows to the second projection.
                these = set([n for n in numbers if n in these][::2])
            targets = view.draw(g, a, b, centre, these)
            sites.update(_locate(view.lanes, targets))
        if set(sites) != set(numbers):
            raise ValueError("安装图序号与本页装配明细不一致")
        self.hits = [_leader(g, no, *sites[no], ctx.kinds[no], compact=True) for no in numbers]
        g.break_centers()


def installation_pages(bill, objects, schema):
    ctx = Assembly(bill, objects, schema)
    plan = page_plan(bill["rows"])
    for code, (name, numbers) in plan.items():
        count = sum(k[:5] == code[:5] for k in plan)
        page = AdaptiveInstallation(ctx, code, name, numbers, count)
        yield page, name, code, numbers, "installation"
