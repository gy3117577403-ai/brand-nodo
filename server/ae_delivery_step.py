"""Add named, faceted reference components to the kernel's unmodified AP214 cabinet.
No mesh is used to derive machining. A non-watertight skin is never declared solid.
"""
import re
from collections import Counter
from math import hypot, isfinite


def triangles(mesh):
    points, table, triangles = [], {}, []
    for v in mesh["vertices"]:
        p = tuple(round(float(n), 4) for n in v)
        if p not in table:
            table[p] = len(points)
            points.append(p)
    remap = [table[tuple(round(float(x), 4) for x in p)] for p in mesh["vertices"]]
    for tri in mesh["triangles"]:
        a, b, c = (remap[i] for i in tri)
        if len({a, b, c}) != 3:
            continue
        triangles.append((a, b, c))
    return points, triangles


def step_with_parts(base, placements):
    source = base.decode("latin1")
    head, end = source.rsplit("ENDSEC;", 1)
    # Locate the product, context and identity placements rather than guessing
    # the last entity or relying on the number of panels.
    entities = {int(k): v.strip() for k, v in re.findall(r"#(\d+)\s*=\s*([^;]+);", head)}
    def refs(data):
        return [int(k) for k in re.findall(r"#(\d+)", data)]
    shape, root = refs(next(v for v in entities.values() if v.startswith("SHAPE_DEFINITION_REPRESENTATION(")))
    product = refs(entities[shape])[0]
    axis, *_, context = refs(entities[root])
    if not entities[root].startswith("SHAPE_REPRESENTATION(") or "MILLI.,.METRE." not in head:
        raise ValueError("基础 STEP 不是毫米总装")
    pc = next(k for k, v in entities.items() if v.startswith("PRODUCT_CONTEXT("))
    dc = next(k for k, v in entities.items() if v.startswith("PRODUCT_DEFINITION_CONTEXT("))
    out, axes = [], []
    first = max(entities)
    def add(data):
        key = f"#{first+len(out)+1}"
        out.append(f"{key}={data};\n")
        return key

    def group(token, mesh):
        points, faces = triangles(mesh)
        if not faces:
            return None
        def xyz(p):
            return ",".join(f"{n:.4f}" for n in p)
        vertices = [add(f"CARTESIAN_POINT('',({xyz(p)}))") for p in points]
        edges = Counter()
        names = []
        for a, b, c in faces:
            u = [x-y for x,y in zip(points[b], points[a])]
            v = [x-y for x,y in zip(points[c], points[a])]
            n = [u[j]*v[k]-u[k]*v[j] for j,k in ((1,2),(2,0),(0,1))]
            if not isfinite(hypot(*n)) or hypot(*n)<1e-9:
                continue
            def direction(d):
                mag = hypot(*d)
                unit = ",".join(f"{x/mag:.11f}" for x in d)
                return add(f"DIRECTION('',({unit}))")
            plane = add(f"AXIS2_PLACEMENT_3D('',{vertices[a]},{direction(n)},{direction(u)})")
            surface = add(f"PLANE('',{plane})")
            edges.update(((a,b),(b,c),(c,a)))
            loop = add(f"POLY_LOOP('',({vertices[a]},{vertices[b]},{vertices[c]}))")
            bound = add(f"FACE_OUTER_BOUND('',{loop},.T.)")
            names.append(add(f"FACE_SURFACE('',({bound}),{surface},.T.)"))
        if not names:
            return None
        closed = all(n == edges[b,a] == 1 for (a,b),n in edges.items())
        shell = add(("CLOSED" if closed else "OPEN") + "_SHELL('',(" + ",".join(names) + "))")
        if closed:
            return add(f"FACETED_BREP('{token}',{shell})")
        return add(f"SHELL_BASED_SURFACE_MODEL('{token}',({shell}))")

    for i, p in enumerate(placements, 1):
        label = re.sub(r"[^A-Za-z0-9_.-]", "_", p["label"])[:86]
        bodies = [key for part in p["solids"] if (key := group(label, part))]
        if not bodies:
            raise ValueError(f"{label} 无可导出的面")
        instance = add(entities[axis])
        axes.append(instance)
        item = add(f"PRODUCT('{label}','{label}','ASSEMBLY REFERENCE',(#{pc}))")
        add(f"PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,({item}))")
        form = add(f"PRODUCT_DEFINITION_FORMATION('','',{item})")
        part = add(f"PRODUCT_DEFINITION('design','',{form},#{dc})")
        child = add(f"PRODUCT_DEFINITION_SHAPE('','',{part})")
        rep = add(f"FACETED_BREP_SHAPE_REPRESENTATION('',(#{axis},{','.join(bodies)}),#{context})")
        add(f"SHAPE_DEFINITION_REPRESENTATION({child},{rep})")
        transform = add(f"ITEM_DEFINED_TRANSFORMATION('','',#{axis},{instance})")
        rel = add(f"(REPRESENTATION_RELATIONSHIP('','',{rep},#{root}) "
                  f"REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION({transform}) SHAPE_REPRESENTATION_RELATIONSHIP())")
        usage = add(f"NEXT_ASSEMBLY_USAGE_OCCURRENCE('AE{i}','{label}','',#{product},{part},$)")
        link = add(f"PRODUCT_DEFINITION_SHAPE('','',{usage})")
        add(f"CONTEXT_DEPENDENT_SHAPE_REPRESENTATION({rel},{link})")
    if axes:
        old = entities[root]
        updated = old[:old.rindex("),")] + "," + ",".join(axes) + f"),#{context})"
        head = head.replace(old+";", updated+";", 1)
    return (head+"".join(out)+"ENDSEC;"+end).encode("latin1")
