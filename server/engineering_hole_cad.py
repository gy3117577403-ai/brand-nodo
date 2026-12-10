"""Recover verifiable cross-layer contours using the installed CAD reader."""

import json
import sys
from collections import defaultdict
from pathlib import Path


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

    proposals = []
    for group, closed in contours(list(edges.values())):
        if not closed or len(group) < 2 or set.intersection(*(layers[edge] for edge in group)):
            continue
        shape = recognize(group) or profile_outline(group)
        if shape:
            names = sorted(set.union(*(layers[edge] for edge in group)))
            proposals.append({**shape, "layer": names[0], "layers": names, "crossLayerEdges": len(group)})
    return proposals


if __name__ == "__main__":
    print(json.dumps(recover(Path(sys.argv[1]), Path(sys.argv[2])), ensure_ascii=True, allow_nan=False))
