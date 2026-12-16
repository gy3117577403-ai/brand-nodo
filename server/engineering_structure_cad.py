"""Opt-in AE formed mounting plate and weld datums for the isolated CAD interpreter."""
import math

from cadgen import build123d as bd


def plan(p):
    return p.get("structureMachining")


def profile(p):
    from sheet_parameters import thicknesses
    t = thicknesses(p)["mount"]
    # Trial bend at R1 inside, K .4. The outside envelope stays W-55.
    lip = plan(p)["lip"]
    radius = 1+t if lip else 0
    arc = math.pi/2*(1+.4*t) if lip else 0
    return t, radius, lip-radius, arc


def outline(p, developed=False):
    from geometry import closed_face, section_path
    w, h = p["width"]-55, p["height"]-35
    _, r, straight, arc = profile(p)
    extra = straight+arc if developed else 0
    # Register the fully developed contour at x=0, keeping hole U on the formed face.
    shift = extra-r if developed else 0
    c = 10 if p["configuration"]["kind"] == "double" else 12.5
    xs = sorted(x-27.5+shift for x, z in plan(p)["studs"] if z < p["height"]/2)
    # Stock 10-wide open slots have R5 ends centred 2.5 beyond each M8 axis.
    stop = plan(p)["studs"][0][1]-15
    start = (c+shift, 0)
    path = []
    def line(x, y):
        path.append(("line", (x,y)))
    for x in xs:
        line(x-5,0)
        line(x-5,stop)
        path.append(("arc",(x,stop),5,180,0))
        line(x+5,0)
    line(w-c+shift,0)
    line(w-r+shift,c)
    if extra:
        line(w-r+shift+extra,c)
    line(w-r+shift+extra,h-c)
    if extra:
        line(w-r+shift,h-c)
    line(w-c+shift,h)
    for x in reversed(xs):
        line(x+5,h)
        line(x+5,h-stop)
        path.append(("arc",(x,h-stop),5,0,-180))
        line(x-5,h)
    line(c+shift,h)
    line(r+shift,h-c)
    if extra:
        line(0,h-c)
    line(r+shift-extra,c)
    if extra:
        line(r+shift,c)
    line(*start)
    face = closed_face(section_path(start,path))
    if face.normal_at().Z < 0:
        face = -face
    return face, c


def mount(p):
    from geometry import closed_face, section_path
    from process_rules import assumption
    t, r, straight, _ = profile(p)
    back = p["depth"]-assumption(p,"mountBack")
    face, c = outline(p)
    plane = bd.Plane(origin=(27.5,back,17.5), x_dir=(1,0,0), z_dir=(0,-1,0))
    board = bd.Solid.extrude(plane.from_local_coords(face), (0,-t,0))
    if not r:
        return board
    lip = r+straight
    path = [("arc",(r,-r),r,90,180), ("line",(0,-lip)), ("line",(t,-lip)),
            ("line",(t,-r)), ("arc",(r,-r),1,180,90), ("line",(r,0))]
    edge = closed_face(section_path((r,0),path)).translate((27.5,back,17.5+c))
    side = bd.Solid.extrude(edge, (0,0,p["height"]-35-2*c))
    other = side.mirror(bd.Plane(origin=(p["width"]/2,0,0),z_dir=(1,0,0)))
    return board.fuse(side,other).clean()


def blank(p):
    face, c = outline(p, True)
    _, r, straight, arc = profile(p)
    ends = []
    if r:
        x = straight+arc/2
        for pos in (x, face.bounding_box().max.X-x):
            ends.append(((pos,c),(pos,p["height"]-35-c)))
    return dict(face=face, bends=ends, marks=[])


def weld_marks(item,p):
    from flats import WRAP_REFERENCE
    from process_rules import map_point, assumption
    total = WRAP_REFERENCE+p["width"]-380+2*(p["depth"]-210)
    y, z = plan(p)["earth"]
    ground = assumption(p,"sideGroundX")+y-62
    def marker(x,v):
        return ("circle",*map_point("wrap",p,x,v),.75)
    # Only replace the template's own six/eight centre marks. Keep press-form circles.
    marks = [m for m in item["marks"] if m[0] != "circle" or m[3] != .75]
    if len(item["marks"])-len(marks) != (8 if p["configuration"]["kind"]=="double" else 6):
        raise ValueError("围板原图焊点数量待核对")
    marks.extend(marker((total-p["width"])/2+x,v) for x,v in plan(p)["studs"])
    marks.extend(marker(x,z) for x in (ground,total-ground))
    return dict(item,marks=marks)


def models(module):
    original, ids, flat = module.build_parts, module.part_ids, module.flat

    def part_ids(p):
        base = ids(p)
        if not plan(p):
            return base
        return [i for i in base if not i.startswith("stud_")] + [f"stud_{i}" for i in range(len(plan(p)["studs"]))]

    def build(p, only=None):
        if not plan(p):
            return original(p,only)
        from geometry import named, cylinder
        from sheet_parameters import thicknesses
        w,d,h = p["width"],p["depth"],p["height"]
        ts = thicknesses(p)
        wrap = ts["wrap"]
        wanted = set(part_ids(p) if only is None else only)
        basic = {i for i in wanted if i != "mount" and not i.startswith(("stud_", "earth_"))}
        parts = original(p,basic) if basic else []
        def add(key, name, code, shape, gauge=None):
            if not shape.is_valid or len(shape.solids()) != 1:
                raise ValueError(name+"实体无效")
            color = (.51,.62,.66) if gauge else (.37,.43,.47)
            parts.append(dict(id=key,name=name,code=code,thickness=gauge,group="body",color=color,
                              explode=[0,-85 if gauge else 0,0],shape=named(shape,key,color)))
        if "mount" in wanted:
            add("mount","安装板",f"AE03.{w:g}.{h:g}",mount(p),ts["mount"])
        for i,(x,z) in enumerate(plan(p)["studs"]):
            key = f"stud_{i}"
            if key in wanted:
                add(key,"安装板种焊螺柱","M8×32",cylinder(4,32,(x,d-wrap,z),(0,-1,0)))
        for i,x in enumerate((wrap,w-wrap)):
            key = f"earth_{i}"
            if key in wanted:
                add(key,"接地种焊螺柱","M6×14",cylinder(3,14,(x,*plan(p)["earth"]),(-1 if i else 1,0,0)))
        return parts

    def prepare(part,p):
        if plan(p) and part == "mount":
            return blank(p)
        item = flat(part,p)
        return weld_marks(item,p) if part == "wrap" and plan(p) else item

    module.part_ids, module.build_parts, module.flat = part_ids, build, prepare


def flats(module):
    native = module.develop
    def develop(h,p):
        u,v = native(h,p)
        if h["face"] == "mount" and plan(p):
            _, r, straight, arc = profile(p)
            u += straight+arc-r
        return u,v
    module.develop = develop


def modular(module):
    original = module.keys
    def keys(p, include_schedule=True):
        out = original(p,include_schedule)
        if not plan(p):
            return out
        from incremental import digest
        from reference_assets import weld_members
        parts, drawings = out["parts"],out["drawings"]
        for key in parts:
            if key in ("mount","wrap") or key.startswith(("stud_","earth_")):
                parts[key] = digest([parts[key],plan(p)])
        for key in ("mount","wrap"):
            out["projections"][key] = parts[key]
            out["cuts"][key] = digest([out["cuts"][key],parts[key]])
            for name in (key,"formed_"+key):
                drawings[name] = digest([drawings[name],parts[key]])
        out["projections"]["assembly"] = digest(parts)
        drawings["body_weld"] = digest([drawings["body_weld"],[parts[i] for i in weld_members(p,"body_weld")]])
        drawings["assembly"] = digest([drawings["assembly"],plan(p)])
        return out
    module.keys = keys


def keepouts(module):
    original = module.keepouts
    def adjusted(face,p):
        items = original(face,p)
        if not plan(p):
            return items
        items = [v for v in items if v["name"] not in ("安装板螺柱预留区","接地螺柱预留区")]
        def circle(name, x, y, r):
            items.append(dict(part="wrap",name=name,type="circle",x=x,y=y,diameter=2*r))
        if face["id"] == "back":
            for x,z in plan(p)["studs"]:
                circle("安装板螺柱预留区",x,z,6)
        elif face["id"] in ("left","right"):
            y,z = plan(p)["earth"]
            circle("接地螺柱预留区",p["depth"]-y,z,5)
        return items
    module.keepouts = adjusted


def formed_template(module):
    native = module.part_bounds
    def bounds(part,p):
        low,high = native(part,p)
        if part=="mount" and plan(p) and plan(p)["lip"]:
            low[1] = high[1]-plan(p)["lip"]
        return low,high
    module.part_bounds = bounds


def assembly_template(module):
    native = module.sheet_layout
    def layout(p):
        sheet = native(p)
        if plan(p):
            for view in sheet["views"]:
                if view["id"]=="back":
                    other = [i for i in view["hiddenParts"] if not i.startswith("stud_")]
                    view["hiddenParts"] = other + [f"stud_{i}" for i in range(len(plan(p)["studs"]))]
        return sheet
    module.sheet_layout = layout


def drawing(module):
    """Rebase registered dimension endpoints, never the source files or paper furniture."""
    from copy import deepcopy
    native = module.compose

    def compose(part,p,*args,**kwargs):
        if not plan(p) or part not in ("mount","wrap","body_weld"):
            return native(part,p,*args,**kwargs)
        document = module.document
        x,z = plan(p)["studs"][0]
        dx,dz = x-50,z-27.5
        y,v = plan(p)["earth"]
        double = p.get("configuration",{}).get("kind")=="double"

        def current(stem):
            doc = deepcopy(document(stem))
            def translate(handle, a, b, start=(0,0)):
                dim = doc.entitydb.get(handle)
                if dim is None or dim.dxftype()!="DIMENSION":
                    raise ValueError("焊接或缺口尺寸与参考图不符")
                dim.dxf.defpoint2 += (*start,0)
                dim.dxf.defpoint3 += (a,b,0)
            if part=="mount":
                if double:
                    translate("608",dx,dz,(dx,-dz))
                    translate("61C",-dx,0,(-dx,0))
                    translate("632",-dx,0,(-dx,dz))
                    translate("63C",0,0,(dx,-dz))
                    translate("646",-dx,-dz,(0,0))
                else:
                    translate("621",-dx,-dz,(dx,-dz))
                    translate("62B",dx,dz,(dx,-dz))
                    translate("635",-dx,0,(-dx,0))
                    translate("63F",-dx,0,(-dx,dz))
            elif part=="wrap":
                for key in (("72F","739") if double else ("728","732")):
                    translate(key,62-y,v-30)
                doc.entitydb["765" if double else "77B"].translate(62-y,v-30,0)
            elif double:
                for key in ("6AC","6B6"):
                    translate(key,y-62,v-30)
                translate("6C8",-dx,dz,(-dx,-dz))
                translate("7DB",0,dz,(dx,dz))
                translate("7E5",-dx,dz,(0,dz))
            else:
                for key in ("687","691"):
                    translate(key,62-y,v-30)
                translate("673",-dx,dz,(dx,dz))
                translate("67D",-dx,dz,(-dx,-dz))
            return doc

        module.document = current
        try:
            return native(part,p,*args,**kwargs)
        finally:
            module.document = document
    module.compose = compose
