"""Check unscaled, centre-relative AE linework against the same job's 3D parts."""

from math import isfinite


# Signed axes of paper right and paper down in closed-cabinet X, Y, Z.
# The door is viewed from inside. The two horizontal GA views use first angle.
_CASE = {"front": (1, -3), "rear": (-1, -3), "left": (2, -3), "right": (-2, -3),
         "above": (1, 2), "below": (1, -2)}
_DOOR = {"front": (-1, -3), "left": (-2, -3), "section": (-1, 2)}
_FORMED = {
    "formed_top": {"front": (1, -2), "above": (1, -3), "right": (3, -2)},
    "formed_bottom": {"main": (1, 2), "front": (1, -3), "side": (-3, 2)},
    "formed_wrap": {"main": (1, -3), "side": (-2, -3), "plan": (1, -2)},
    "formed_mount": {"main": (1, -3)},
    "formed_door": {"main": (-1, -3), "side": (-2, -3)},
    "formed_door_right": {"main": (-1, -3), "side": (-2, -3)},
    "formed_brace": {"upper": (-3, -1), "main": (-3, -2), "lower": (-3, 1)},
}
# Native millimetres, before any paper scaling. Curve control hulls can extend
# slightly past a tangency in the DXF-to-Bezier conversion.
_EPS = .005


def _bounds(piece):
    low, high = piece["bounds"]
    if (len(low) != 3 or len(high) != 3 or
            any(not (isfinite(a) and isfinite(b) and a < b) for a, b in zip(low, high))):
        raise ValueError("三维零件边界无效")
    return low, high


def _middle(bounds, axis):
    return (bounds[0][axis] + bounds[1][axis]) / 2


DOOR_WELDS = ("door_weld", "door_right_weld")


def projection_axes(part):
    return _FORMED.get(part, _DOOR if part in DOOR_WELDS else _CASE)


def _door_ids(pieces, part=None):
    # A mirrored single door also has group=door_right. Native identifiers, not
    # the handed group label, distinguish AE04 from AE05 on a two-leaf unit.
    ids = [k for k in pieces if k in ("door", "door_right") or k.startswith(("hinge_", "brace_"))]
    if part:
        right = part == "door_right_weld"
        ids = [k for k in ids if (k.endswith("_right") and k != "brace_right") == right]
    return sorted(ids)


def check_door_solids(solids, pieces, part="door_weld"):
    """Reject stale or differently handed native solids before taking a section."""
    if sorted(s["id"] for s in solids) != _door_ids(pieces, part):
        raise ValueError("门板焊接图的三维实体与网格零件不一致")
    for solid in solids:
        key = solid["id"]
        box = solid["shape"].bounding_box()
        for model, mesh in zip((box.min, box.max), _bounds(pieces[key])):
            if any(abs(a-b) > .0003 for a, b in zip(model, mesh)):
                raise ValueError("门板焊接图的三维实体与网格位置不一致：" + key)


def expected_projection(part, pieces):
    """Return required members by view. Also used on hosts without a CAD runtime."""
    if part in _FORMED:
        from ae_sheet_bridge import BLANKS
        member = BLANKS[part][0]
        plan = {key: [member] for key in _FORMED[part]}
    elif part in DOOR_WELDS:
        leaf = part.removesuffix("_weld")
        members = _door_ids(pieces, part)
        if leaf not in members:
            raise ValueError("门板焊接图缺少门板实体")
        cut = _middle(_bounds(pieces[leaf]), 2)
        plan = dict(front=members, left=members,
                    section=[k for k in members if _bounds(pieces[k])[0][2] < cut])
    elif part in ("assembly", "body_weld"):
        assembly = part == "assembly"
        studs = [k for k in pieces if k.startswith("stud_")]
        if "wrap" not in pieces:
            raise ValueError("箱体投影缺少围板实体")
        plan = dict(front=["wrap", *_door_ids(pieces)] if assembly else ["wrap", "top", "bottom", *studs],
                    rear=["wrap", "mount", *studs] if assembly else ["wrap", *studs],
                    left=["door" if assembly else "wrap"], right=["door" if assembly else "wrap"],
                    above=["bottom"], below=["top"])
        if assembly and "door_right" in pieces:
            plan["left"] = ["door_right"]
        for key, piece in pieces.items():
            if key.startswith("earth_"):
                # The hidden-line mask on the GA retains only the near-side studs.
                side = "left" if _middle(_bounds(piece), 0) > _middle(_bounds(pieces["wrap"]), 0) else "right"
                plan[side].append(key)
    else:
        raise ValueError("未登记的三维投影校验：" + part)
    missing = set().union(*plan.values()) - pieces.keys()
    if missing:
        raise ValueError("投影缺少三维零件：" + "、".join(sorted(missing)))
    return {view: sorted(keys) for view, keys in plan.items()}


def _window(bounds, center, axes):
    spans = []
    for axis in axes:
        i = abs(axis) - 1
        spans.append(sorted((p[i] - center[i]) * (1 if axis > 0 else -1) for p in bounds))
    (l, r), (t, b) = spans
    return l, t, r, b


def _inside(box, window):
    x, y, u, v = box
    l, t, r, b = window
    return x >= l-_EPS and u <= r+_EPS and y >= t-_EPS and v <= b+_EPS


def _spans(intervals, start, end):
    """HLR may split even a straight edge at occlusions or tangencies."""
    cursor = start
    for lo, hi in sorted(intervals):
        if lo > cursor+_EPS:
            break
        cursor = max(cursor, hi)
    return cursor >= end-_EPS


def _tube(outlines, window, section, wall):
    """A long door return, hole or annotation cannot stand in for a hinge tube."""
    l, t, r, b = window
    if section:
        # A-A feeds the enlarged detail too. Confirm the bore as well as the
        # outer bend whenever the 3D member supplies a wall thickness.
        return all(any(abs(y-t-offset) <= _EPS and abs(v-b+offset) <= _EPS and u-x > _EPS
                       for x, y, u, v in outlines)
                   for offset in ((0, wall) if wall else (0,)))
    # Both end caps can be split by HLR. Require the full span of each and
    # an axial generator as well, not just two points at opposite corners.
    for edge in (t, b):
        caps = ((x, u) for x, y, u, v in outlines if abs(y-edge) <= _EPS and abs(v-edge) <= _EPS)
        if not _spans(caps, l, r):
            return False
    return any(_spans(((y, v) for x, y, u, v in outlines if abs(x-e) <= _EPS and abs(u-e) <= _EPS), t, b)
               for e in (l, r))


def _door_profile(key, view, outlines, window, piece):
    if key.startswith("hinge_"):
        return _tube(outlines, window, view == "section", piece.get("thickness"))
    if view == "section" or piece.get("holes"):
        return True
    # Rounded ends need not reach the corners of the 3D bounding box.
    # Check the two long sides away from the bends on uncut members.
    l, t, r, b = window
    mid = (t+b)/2
    return all(any(abs(x-e) <= _EPS and abs(u-e) <= _EPS and y <= mid <= v for x, y, u, v in outlines)
               for e in (l, r))


def check_projection(part, views, pieces):
    """Only certify features actually present in native linework, before labels."""
    from ae_sheet_fit import extent, union

    plan = expected_projection(part, pieces)
    if plan.keys() != views.keys():
        raise ValueError("三维实体对应的二维视图不全：" + part)
    axes = projection_axes(part)
    members = {k: _bounds(pieces[k]) for k in set().union(*plan.values())}
    center = [(min(lo[i] for lo, _ in members.values()) + max(hi[i] for _, hi in members.values())) / 2
              for i in range(3)]
    for view, keys in plan.items():
        edges = [(item["layer"], extent(item)) for item in views[view]
                 if item["op"] in ("path", "circle") and item["layer"] in ("VIEW", "HIDDEN")]
        for key in keys:
            window = _window(members[key], center, axes[view])
            # The exposed inside face and the individual part profiles must
            # be visible. Fold returns legitimately hide the side-view tubes.
            exposed = part in _FORMED or key in ("door", "door_right") or (part in DOOR_WELDS and view != "left")
            # At a double-door lap the closing leaf hides a strip of the
            # opposite panel. Its inboard edge is a genuine hidden line.
            if part == "assembly" and key in ("door", "door_right") and "door_right" in pieces:
                exposed = False
            outlines = [box for layer, box in edges if (not exposed or layer == "VIEW")
                        and _inside(box, window)]
            limits = (0, 1, 2, 3)
            if part == "assembly" and view in ("above", "below"):
                # The closed door conceals the front lip. Check both sides and
                # the back of the panel without requiring an invented front edge.
                limits = (0, 2, 3) if view == "above" else (0, 1, 2)
            actual = union(outlines) if outlines else None
            weld = part in DOOR_WELDS or (part == "assembly" and key.startswith(("hinge_", "brace_")))
            if (not actual or any(abs(actual[i]-window[i]) > _EPS for i in limits)
                    or (weld and not _door_profile(key, view, outlines, window, pieces[key]))):
                raise ValueError(f"三维实体对应的二维轮廓缺失或错位：{part}/{view}/{key}")
    return plan
