"""Identify CAD plate outlines separately from selectable machining contours."""

import math
from bisect import bisect_left, bisect_right

import engineering_openings as openings


CAD_SCALES = {"mm": 1, "cm": 10, "m": 1000, "inch": 25.4}
FRAME_TOLERANCE = 0.2


def plate_edges(shape):
    """Find the four long sides of a rectangle or a rounded/chamfered panel."""
    if shape["type"] == "rectangle":
        return True
    contour = shape.get("contour", ())
    if shape["type"] != "profile" or not contour:
        return False
    for axis, key, other in ((0, "width", "height"), (1, "height", "width")):
        half = shape[key] / 2
        tolerance = shape[key] * .005
        covered = {-1: 0, 1: 0}
        for start, end in zip(contour, (*contour[1:], contour[0])):
            if abs(start[2]) > 1e-9:
                continue
            for side in covered:
                edge = half * side
                if abs(start[axis] - edge) <= tolerance and abs(end[axis] - edge) <= tolerance:
                    covered[side] += abs(end[1 - axis] - start[1 - axis])
        if min(covered.values()) < shape[other] * .5:
            return False
    return True


def fits_plate(shape, sizes, scale, *, exact=False):
    width, height = shape["width"] * scale, shape["height"] * scale
    return any(abs(width - w) <= (FRAME_TOLERANCE if exact else max(8, w * .12))
               and abs(height - h) <= (FRAME_TOLERANCE if exact else max(8, h * .12))
               for w, h in sizes)


def nested_at_same_center(inner, outer, scale, *, allowance):
    """Require corresponding inner and outer edges in the same drawing view."""
    offsets = []
    for axis, key in (("x", "width"), ("y", "height")):
        gap = (outer[key] - inner[key]) * scale / 2
        drift = abs(inner[axis] - outer[axis]) * scale
        if drift > FRAME_TOLERANCE or gap - drift < -FRAME_TOLERANCE or gap + drift > allowance:
            return False
        offsets.append(gap)
    return max(offsets) > FRAME_TOLERANCE


def classify(drawing, faces):
    if drawing.get("image"):
        return {"frames": [], "review": []}

    sizes = {(face["width"], face["height"]) for face in faces}
    sizes |= {(height, width) for width, height in sizes}
    scale = CAD_SCALES.get(drawing.get("unit"))
    scales = (scale,) if scale else CAD_SCALES.values()
    rings = sorted((shape for shape in drawing["holes"] if plate_edges(shape)), key=lambda shape: shape["x"])
    frames = set()
    review = set()
    for scale in scales:
        near = [shape for shape in rings if fits_plate(shape, sizes, scale)]
        centers = [shape["x"] for shape in near]
        exact = [shape for shape in near if fits_plate(shape, sizes, scale, exact=True)]
        review.update(shape["id"] for shape in near if not shape.get("reference"))

        for inner in exact:
            reach = FRAME_TOLERANCE / scale
            first = bisect_left(centers, inner["x"] - reach)
            last = bisect_right(centers, inner["x"] + reach)
            for index in range(first, last):
                outer = near[index]
                # Nearby concentric rings are a panel outline and its inset. A registered
                # reference outline can also sit deeper inside the overall cabinet view.
                reference = inner.get("reference")
                inner_layers = set(inner.get("layers") or [inner["layer"]])
                if not reference and inner_layers.isdisjoint(outer.get("layers") or [outer["layer"]]):
                    continue
                if nested_at_same_center(inner, outer, scale, allowance=40 if reference else 8):
                    frames.update((inner["id"], outer["id"]))

    return {"frames": sorted(frames), "review": sorted(review - frames)}


def matches_source(candidate, hole, scale):
    if not openings.finite(scale) or scale <= 0:
        return False

    def close(original, placed):
        return math.isclose(original * scale, placed, rel_tol=1e-9, abs_tol=1e-9)

    kind = candidate["type"]
    if kind == "circle":
        return hole["type"] == kind and close(candidate["diameter"], hole["diameter"])
    width, height = candidate["width"], candidate["height"]
    if kind == "slot" and width == height:
        return hole["type"] == "circle" and close(width, hole["diameter"])
    if hole["type"] != kind:
        return False

    straight = close(width, hole["width"]) and close(height, hole["height"])
    quarter = close(height, hole["width"]) and close(width, hole["height"])
    if kind != "profile":
        return straight or quarter
    contour = candidate.get("contour", ())
    if len(contour) != len(hole["contour"]):
        return False
    for swap, allowed in ((False, straight), (True, quarter)):
        if not allowed:
            continue
        for direction_u, direction_v in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
            sweep = direction_u * direction_v * (-1 if swap else 1)
            if all(close((y if swap else x) * direction_u, u)
                   and close((x if swap else y) * direction_v, v)
                   and math.isclose(bulge * sweep, arc, rel_tol=0, abs_tol=1e-9)
                   for (x, y, bulge), (u, v, arc) in zip(contour, hole["contour"])):
                return True
    return False
