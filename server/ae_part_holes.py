"""Project saved cuts into the A3 formed-part views, retaining the hole schedule."""

from collections import defaultdict

from ae_sheet_fit import check_print, try_mark
from ae_sheet_layout import _leader_sites, _locations, center


def _project(piece, world, axis):
    i = "xyz".index(axis[-1])
    delta = world[i] - center(piece, i)
    return -delta if axis.startswith("-") else delta


def _dimensions(g, points, x0, y0, xrail, yrail, cx, cy):
    for px, py in points:
        g.cross(px, py, 6.4, 6.4)
    for coords, datum, rail, origin, horizontal in (
            (points, x0, yrail, cy, True),
            ([(y, x) for x, y in points], y0, xrail, cx, False)):
        step = 7 if rail > origin else -7
        for candidate in (rail, rail+step, rail-step, rail+2*step):
            if try_mark(g, _locations, coords, datum, candidate, step, horizontal):
                break


def mark(g, mesh, pieces, request, pos, mapping, *, hidden_faces=("right",)):
    """Map face -> (piece, view, paper axes, datums and dimension rails).

    Axis signs describe paper right and down in this view. The mirrored job's
    mesh already has physical world positions; only its face names swap.
    """
    holes = mesh["parameters"].get("holes", ())
    if not holes:
        return []
    from cut_shapes import label
    from engineering_openings import RESULT_LABELS

    swap = {"left": "right", "right": "left"} if request.get("doorHinge") == "right" else {}
    cuts = {cut["id"]: cut for piece in pieces.values() for cut in piece.get("holes", ())}
    annotations = []
    visible = defaultdict(list)
    for hole in holes:
        face = swap.get(hole["face"], hole["face"])
        if face not in mapping:
            continue
        cut = cuts[hole["id"]]
        state = cut.get("cutStatus", "through")
        if state == "outside":
            continue
        key, view, u, v, *_ = mapping[face]
        world = cut["worldCenter"]
        cx, cy = pos[view]
        px = cx + _project(pieces[key], world, u) / g.ratio
        py = cy + _project(pieces[key], world, v) / g.ratio
        spec = label(hole) if state == "through" else RESULT_LABELS.get(state, "见孔位表")
        hidden = face in hidden_faces
        row = dict(id=cut["id"], face=face, view=view, worldCenter=world,
                   center=[px*g.ratio, (g.sheet["height"]-py)*g.ratio], spec=spec,
                   visibility="hidden" if hidden else "visible", labelPlacement="schedule")
        annotations.append(row)
        if not hidden:
            visible[face].append((px, py, row, hole))

    if visible:
        check_print(g.sheet, planning=True)
    for face, entries in visible.items():
        _, view, _, _, *rails = mapping[face]
        _dimensions(g, [(x, y) for x, y, _, _ in entries], *rails, *pos[view])
        groups = defaultdict(list)
        for item in entries:
            groups[item[2]["spec"]].append(item)
        # The same collision checks as the assembly drawing apply here.
        # Keep the table reference even when a dense pattern has no safe leader.
        for spec, group in groups.items():
            x, y, row, hole = group[0]
            caption = f"{len(group)}-{spec}" if len(group) > 1 else f"{row['id']}  {spec}"
            for tip, bend, right in _leader_sites(g, view, (x, y), caption, hole, None):
                if try_mark(g, type(g).leader, *tip, bend, caption, right):
                    for _, _, result, _ in group:
                        result["labelPlacement"] = "view-and-table"
                    break
    return annotations
