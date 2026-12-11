"""Recover closed CAD contours and locate connected outlines that need review."""

import json
import math
import sys
from collections import Counter, defaultdict, deque
from pathlib import Path


def single_cycle(group):
    """Remove dangling edges from a component known to have exactly one cycle."""
    incident = defaultdict(set)
    for edge in group:
        incident[edge.start].add(edge)
        incident[edge.end].add(edge)
    leaves = deque(point for point, edges in incident.items() if len(edges) == 1)
    removed = set()
    while leaves:
        point = leaves.popleft()
        if len(incident[point]) != 1:
            continue
        edge = incident[point].pop()
        removed.add(edge)
        other = edge.end if point == edge.start else edge.start
        incident[other].remove(edge)
        if len(incident[other]) == 1:
            leaves.append(other)
    return [edge for edge in group if edge not in removed]


def review_area(group, reason, ends=()):
    points = [point for edge in group for point in (edge.start, edge.end, edge.middle) if point]
    xs, ys = zip(*points)
    left, right, bottom, top = min(xs), max(xs), min(ys), max(ys)
    if left == right or bottom == top:
        return None
    if reason == "gap":
        # Localize near-closed chains. Ordinary open drafting strokes remain background.
        if math.dist(*ends) > math.hypot(right - left, top - bottom) * .12:
            return None
    return {"reason": reason, "x": (left + right) / 2, "y": (bottom + top) / 2,
            "width": right - left, "height": top - bottom}


def recover(root, source):
    sys.path.insert(0, str(root / "scripts" / "draw"))
    from dxf_holes import MAX_ENTITIES, contours, ezdxf, profile_outline, read_edge, recognize, reference_name

    drawing = ezdxf.readfile(source)
    references = {layer.dxf.name.casefold() for layer in drawing.layers
                  if layer.is_off() or layer.is_frozen()
                  or reference_name(layer.dxf.name) or reference_name(layer.dxf.linetype)}
    layers = defaultdict(set)
    edges = {}
    count = 0

    def visit(entity, inherited="0", depth=0):
        nonlocal count
        count += 1
        if count > MAX_ENTITIES or depth > 12:
            raise ValueError("图纸内容过多。")
        layer = entity.dxf.layer if entity.dxf.layer != "0" else inherited
        if (layer.casefold() in references or reference_name(entity.dxf.get("linetype", "BYLAYER"))
                or entity.dxf.get("invisible", 0)):
            return
        kind = entity.dxftype()
        if kind in ("INSERT", "LWPOLYLINE", "POLYLINE"):
            if kind == "INSERT" and entity.mcount > 1:
                if entity.mcount > MAX_ENTITIES - count:
                    raise ValueError("图块阵列过大。")
                for instance in entity.multi_insert():
                    visit(instance, layer, depth + 1)
                return
            for member in entity.virtual_entities():
                visit(member, layer, depth + 1)
        if kind in ("LINE", "ARC"):
            try:
                edge = read_edge(entity, False, False)
            except (ValueError, OverflowError):
                return
            if edge.start != edge.end:
                key = (*sorted((edge.start, edge.end)), edge.center, edge.radius, edge.middle)
                original = edges.setdefault(key, edge)
                layers[original].add(layer)

    for entity in drawing.modelspace():
        visit(entity)

    proposals, issues = [], []
    for group, closed in contours(list(edges.values())):
        if len(group) < 2:
            continue
        ring = group
        if not closed:
            degrees = Counter(point for edge in group for point in (edge.start, edge.end))
            cycles = len(group) - len(degrees) + 1
            if cycles > 1:
                issue = review_area(group, "multiple")
            elif cycles == 1:
                ring = single_cycle(group)
                issue = review_area(group, "branch")
            else:
                ends = [point for point, degree in degrees.items() if degree == 1]
                issue = review_area(group, "gap", ends) if len(ends) == 2 and len(group) >= 3 else None
            if cycles != 1:
                if issue:
                    issues.append(issue)
                continue

        memberships = [layers[edge] for edge in ring]
        cross_layer = not set.intersection(*memberships)
        if closed and not cross_layer:
            continue
        shape = recognize(ring) or profile_outline(ring)
        if shape:
            names = sorted(set.union(*memberships))
            candidate = {**shape, "layer": names[0], "layers": names}
            if cross_layer:
                candidate["crossLayerEdges"] = len(ring)
            if not closed:
                candidate["reviewReason"] = "branch"
            proposals.append(candidate)
        elif not closed and issue:
            issues.append(issue)
    return {"holes": proposals, "issues": issues}


if __name__ == "__main__":
    print(json.dumps(recover(Path(sys.argv[1]), Path(sys.argv[2])), ensure_ascii=True, allow_nan=False))
