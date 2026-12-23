"""Hinge stations on the formed front returns and their developed pattern.
The reference plates have two (single) or three (double) fixed stations.
Only versioned workbench requests replace those datums in memory.
"""
import math
from cadgen import build123d as bd


def plan(p):
    return p.get("hingeMachining")


def stations(p):
    layout = plan(p)
    dual = p["configuration"]["kind"] == "double"
    levels = layout["levels"]
    for i, z in enumerate(levels):
        key = "bottom" if i == 0 else "top" if i == len(levels)-1 else "middle" if len(levels)==3 else "inner"+str(i)
        for j in range(2 if dual else 1):
            index = 2*i+j if dual else i
            yield "hinge_"+key+("_right" if j else ""), z, j, index < layout["tubeCount"]


def heights(p):
    return [z+d for z in plan(p)["levels"] for d in (-8.75,8.75)]


def holes(p, xs):
    side = plan(p).get("sides", "both")
    if side == "none":
        return set()
    if side == "installed" and p["configuration"]["kind"] != "double":
        xs = xs[:1]
    return {(x,z) for x in xs for z in heights(p)}


def replace_wrap(record, p):
    from geometry import cylinder, named
    w,h = p["width"],p["height"]
    native = {48.75,66.25,h-48.75,h-66.25}
    if p["configuration"]["kind"] == "double":
        native.update((h/2-8.75,h/2+8.75))
    xs = (10.5,w-10.5)
    native = {(x,z) for x in xs for z in native}
    target = holes(p, xs)
    if native == target:
        return
    t = record["thickness"]
    old = shape = record["shape"]
    # On both sides this flat return runs from Y=20 to 20+t. Fill only the
    # original round station holes before recutting. Manual work follows later.
    plugs = [cylinder(2.6,t,(x,20,z),(0,1,0)) for x,z in sorted(native-target)]
    if plugs:
        shape = shape.fuse(*plugs).clean()
    tools = [cylinder(2.5,t+2,(x,19,z),(0,1,0)) for x,z in sorted(target-native)]
    if tools:
        shape = shape.cut(*tools).clean()
    delta = (len(native)-len(target))*math.pi*2.5**2*t
    if (len(shape.solids()) != 1 or not shape.is_valid or
            not math.isclose(shape.volume-old.volume, delta, abs_tol=.01)):
        raise ValueError("围板铰链孔与折边或原孔冲突。")
    record["shape"] = named(shape, "wrap", record["color"])


def developed(item, p):
    from flats import WRAP_REFERENCE, circle
    from process_rules import map_point
    total = WRAP_REFERENCE+p["width"]-380+2*(p["depth"]-210)
    xs = (26.540329,total-26.540329)
    native = [48.75,66.25,p["height"]-48.75,p["height"]-66.25]
    if p["configuration"]["kind"] == "double":
        native.extend((p["height"]/2-8.75,p["height"]/2+8.75))
    source = [map_point("wrap",p,x,z) for x in xs for z in native]
    face = item["face"]
    kept = []
    for wire in face.inner_wires():
        box = wire.bounding_box()
        mid = box.center()
        if (abs(box.size.X-5)<.001 and abs(box.size.Y-5)<.001 and
                any(math.hypot(mid.X-x,mid.Y-y)<.001 for x,y in source)):
            continue
        kept.append(wire)
    if len(kept)+len(source) != len(face.inner_wires()):
        raise ValueError("围板展开图原孔位未匹配，不能叠加铰链孔。")
    new = [circle(*map_point("wrap",p,x,z),2.5).outer_wire() for x,z in sorted(holes(p, xs))]
    result = bd.Face(face.outer_wire(), kept+new)
    delta = (len(source)-len(new))*math.pi*2.5**2
    if not result.is_valid or not math.isclose(result.area-face.area,delta,abs_tol=.005):
        raise ValueError("围板展开孔组无效。")
    return dict(item,face=result if result.normal_at().Z>0 else -result)


def tube25(x, z):
    """25 mm purchased rolled U profile, R4.75 / R3.25, with two rounded weld tabs per lip."""
    from geometry import box,cylinder,closed_face
    # Axis along cabinet Z. In the axial side view both ends have a 1 mm blend.
    def v(a,b):
        return (x-a,3.75,z-12.5+b)
    edges = []
    def line(a,b):
        edges.append(bd.Edge.make_line(v(*a),v(*b)))
    def arc(a,b,c):
        edges.append(bd.Edge.make_three_point_arc(v(*a),v(*b),v(*c)))
    line((0,0),(5.05,0))
    arc((5.05,0),(5.75710678,.29289322),(6.05,1))
    line((6.05,1),(6.05,1.055))
    arc((6.05,1.055),(5.963,1.461),(5.719,1.798))
    line((5.719,1.798),(4.55,2.85))
    line((4.55,2.85),(4.55,22.15))
    line((4.55,22.15),(5.719,23.202))
    arc((5.719,23.202),(5.963,23.539),(6.05,23.945))
    line((6.05,23.945),(6.05,24))
    arc((6.05,24),(5.75710678,24.70710678),(5.05,25))
    line((5.05,25),(0,25))
    line((0,25),(0,0))
    lip = bd.Solid.extrude(closed_face(edges),(0,1.5,0))
    shell = cylinder(4.75,25,(x,8.5,z-12.5),(0,0,1)).cut(
        cylinder(3.25,27,(x,8.5,z-13.5),(0,0,1)), box(x-6,2.5,z-14,6,12,28))
    return shell.fuse(lip,lip.translate((0,8,0))).clean()


def geometry(module):
    # Loaded before the right-hand adapter so the cabinet is mirrored only once.
    native = module.hinge_point

    def pivot(p):
        axis = (plan(p) or {}).get("axis")
        return (axis["edge"], axis["front"], 0.) if axis else native(p)

    module.hinge_point = pivot


def welded_tube(axis, z, gauge):
    """Same 21.2 mm rolled section. Terminate both straight legs on the door return."""
    from geometry import closed_face
    x, y, end = axis["edge"], axis["front"], 2.5+gauge

    def point(u,v):
        return (u,y+v,z-10.6)

    def line(a,b):
        return bd.Edge.make_line(point(*a),point(*b))

    def arc(r):
        return bd.Edge.make_three_point_arc(point(x,-r),point(x+abs(r),0),point(x,r))

    profile = closed_face([
        line((end,-4.8),(x,-4.8)), arc(4.8), line((x,4.8),(end,4.8)),
        line((end,4.8),(end,3.3)), line((end,3.3),(x,3.3)), arc(-3.3),
        line((x,-3.3),(end,-3.3)), line((end,-3.3),(end,-4.8))])
    return bd.Solid.extrude(profile,(0,0,21.2))


def models(module):
    original, ids, flat = module.build_parts,module.part_ids,module.flat

    def part_ids(p):
        base = ids(p)
        if not plan(p):
            return base
        return [i for i in base if not i.startswith("hinge_")] + [i for i,*_ in stations(p)]

    def build(p,only=None):
        if not plan(p):
            return original(p,only)
        from geometry import hinge, named
        from sheet_parameters import thicknesses
        wanted = set(part_ids(p) if only is None else only)
        plain = {i for i in wanted if not i.startswith("hinge_")}
        parts = original(p,plain) if plain else []
        for record in parts:
            if record["id"] == "wrap":
                replace_wrap(record,p)
        gauge = thicknesses(p)["door"]
        d = p["depth"]
        axis = plan(p).get("axis")
        for ident,z,right,purchased in stations(p):
            if ident not in wanted:
                continue
            if purchased:
                trial = (plan(p).get("trialSeat") == 1 and axis and axis.get("revision") == 2
                         and plan(p)["tubeCount"] == len(list(stations(p))))
                if not (plan(p).get("seated") or trial):
                    raise ValueError("25 mm 管焊接贴合未确认")
                # As-welded envelope only. The four raised tabs seat flush
                # against the door return; no slots are cut in the door.
                from geometry import box
                tube = tube25(axis["edge"] if axis else 9.1+gauge-2,z)
                if axis:
                    tube = tube.translate((0,axis["front"]-8.5,0))
                body = tube.cut(box(-10,0,z-14,12.5+gauge,18,28)).clean()
            elif axis:
                body = welded_tube(axis,z,gauge)
            else:
                body = hinge(z,d,gauge).mirror(bd.Plane(origin=(0,d/2,0),z_dir=(0,1,0)))
            if right:
                body=body.mirror(bd.Plane(origin=(p["width"]/2,0,0),z_dir=(1,0,0)))
            if not body.is_valid or len(body.solids()) != 1:
                raise ValueError("铰链管实体无效")
            color=(.37,.43,.47)
            # A single tube is reversible. Its CSV label must also work in the mirrored assembly.
            side = ("右" if right else "左") if p["configuration"]["kind"] == "double" else ""
            parts.append(dict(id=ident, name=side+("铰链管 25" if purchased else "焊接管 21.2"),
                              code="30209000002" if purchased else "AE-焊接管", thickness=1.5,
                              shape=named(body,ident,color), group="door_right" if right else "door",
                              explode=[25 if right else -25,-40,0],color=color))
        return parts

    def prepare(part,p):
        item = flat(part,p)
        return developed(item,p) if part=="wrap" and plan(p) else item

    module.part_ids, module.build_parts, module.flat = part_ids,build,prepare

def modular(module):
    original = module.keys

    def keys(p,include_schedule=True):
        if not plan(p):
            return original(p,include_schedule)
        from incremental import digest
        from modular_drawing import bom_pages
        from reference_assets import weld_ids,weld_members
        from sheet_parameters import thicknesses
        # The native dependency table knows only two/three stations. Rebuild
        # the variable members and every downstream cache depending on them.
        basic = dict(p)
        basic.pop("hingeMachining")
        out = original(basic,include_schedule)
        parts = out["parts"]
        for key in list(parts):
            if key.startswith("hinge_"):
                del parts[key]
                del out["placements"][key]
        for ident,z,right,purchased in stations(p):
            key = [ident,z,right,purchased,p["width"],thicknesses(p)["door"],plan(p)["version"],plan(p).get("seated")]
            if plan(p).get("axis"):
                key.append(plan(p)["axis"])
            parts[ident]=digest(key)
            out["placements"][ident]=[0,0,0]
        parts["wrap"]=digest([parts["wrap"],plan(p)])
        out["projections"].update(wrap=parts["wrap"],assembly=digest(parts))
        out["cuts"]["wrap"]=digest([out["cuts"]["wrap"],parts["wrap"]])
        drawings=out["drawings"]
        for key in ("wrap","formed_wrap","assembly"):
            drawings[key]=digest([drawings[key],plan(p)])
        for key in weld_ids(p):
            drawings[key]=digest([drawings[key],[parts[i] for i in weld_members(p,key)]])
        for name in list(drawings):
            if name.startswith("bom_"):
                del drawings[name]
        for page in bom_pages(p):
            drawings[page["id"]]=digest([p,page])
        return out

    module.keys=keys


def keepouts(module):
    original = module.keepouts

    def adjusted(f,p):
        items=original(f,p)
        if not plan(p) or f["id"] not in ("door","door_right"):
            return items
        retained=[v for v in items if not v["part"].startswith("hinge_")]
        for key,z,right,purchased in stations(p):
            if bool(right)==(f["id"]=="door_right"):
                x = plan(p)["axis"]["edge"]-2.5 if plan(p).get("axis") else 6.6+f["thickness"]-2
                retained.append(dict(part=key,name="铰链管",type="rectangle",x=x,
                                     y=z-3,width=13.4,height=29 if purchased else 25.2))
        return retained

    module.keepouts=adjusted
