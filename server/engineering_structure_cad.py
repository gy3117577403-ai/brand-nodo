"""Opt-in AE formed mounting plate and weld datums for the isolated CAD interpreter."""
import math

from cadgen import build123d as bd


def plan(p):
    return p.get("structureMachining")


def plate(p):
    return (plan(p) or {}).get("plate", [27.5,17.5,p["width"]-55,p["height"]-35])


def brace_spec(p):
    return (plan(p) or {}).get("brace")


def brace_size(p):
    b = brace_spec(p)
    return dict(p, height=p["height"]+60-2*b["end"]) if b else p


def fixed_brace_profile(p):
    """Use only the profile frozen in this job. Never fall back to a standard rail."""
    b = brace_spec(p) or {}
    if not b.get("variant"):
        return None
    r = b.get("profile")
    if (not r or r.get("code") != b["variant"] or r.get("profile") not in ("C", "Z")
            or not math.isclose(r["length"], p["height"]-2*b["end"], abs_tol=1e-6)):
        raise ValueError("弯角件图号、长度或试装截面与当前门板不符。")
    return r


def fixed_brace(r):
    """One formed trial rail, referenced to its exposed row of mounting holes."""
    from geometry import closed_face, section_path
    w,d,L,t,a = (r[k] for k in ("width","depth","length","thickness","frontTrim"))

    def line(x,y):
        return ("line", (x,y))

    def flange(y, start, edges, x, holes):
        face = closed_face(section_path(start, edges))
        cutters = [bd.Circle(diameter/2).face().translate((x,z,0)) for z,diameter in holes]
        face = face.cut(*cutters)
        plane = bd.Plane(origin=(0,y,0), x_dir=(1,0,0), z_dir=(0,-1,0))
        return bd.Solid.extrude(plane.from_local_coords(face), (0,-t,0))

    row = [(r["first"]+i*r["pitch"],r["bore"]) for i in range(r["count"])]
    row.extend((z,r["endBore"]) for z in (r["endInset"],L-r["endInset"]))
    n,offset = r["backCount"],r["backInset"]
    back = [(offset+i*(L-2*offset)/(n-1),r["backBore"]) for i in range(n)]
    if r["profile"]=="C":
        # Outer R2.5, inner R0.5. The contact leg extends beyond the two
        # bends, with a 0.3 mm relief and R5 corners at each end.
        R=2.5
        front = flange(d, (R,a), [
            line(w-5,a), ("arc",(w-5,a+5),5,-90,0), line(w,L-a-5),
            ("arc",(w-5,L-a-5),5,0,90), line(R,L-a), line(R,a)
        ],r["frontX"],row)
        rear = flange(t, (5,0), [
            line(w-5,0), ("arc",(w-5,5),5,-90,0), line(w,L-5),
            ("arc",(w-5,L-5),5,0,90), line(5,L), ("arc",(5,L-5),5,90,180),
            line(0,L-a+.3), line(2.1,L-a+.3), line(2.1,L-a), line(R,L-a),
            line(R,a), line(2.1,a), line(2.1,a-.3), line(0,a-.3), line(0,5),
            ("arc",(5,5),5,180,270)
        ],r["backX"],back)
        bend = closed_face(section_path((R,0), [
            ("arc",(R,R),R,-90,-180), line(0,d-R), ("arc",(R,d-R),R,180,90),
            line(R,d-t), ("arc",(R,d-R),R-t,90,180), line(t,R),
            ("arc",(R,R),R-t,180,270), line(R,0)
        ]))
        web = bd.Solid.extrude(bend, (0,0,L-2*a)).translate((0,0,a))
    else:
        # The SUS trial uses the specified gauge around the drawn web centre.
        x=12.5
        u,v=x-t/2,x+t/2
        front = flange(d, (6,0), [line(u,0),line(u,L),line(6,L),line(0,L-6),line(0,6),line(6,0)],
                        r["frontX"],row)
        rear = flange(t, (v,0), [line(w,0),line(w,L),line(v,L),line(v,0)],r["backX"],back)
        web = bd.Solid.make_box(t,d,L).translate((u,0,0))
    return web.fuse(front,rear).clean().translate((-r["frontX"],0,0))


def profile(p):
    from sheet_parameters import thicknesses
    t = thicknesses(p)["mount"]
    # Trial bend at R1 inside, K .4. Use the formed plate envelope.
    lip = plan(p)["lip"]
    radius = 1+t if lip else 0
    arc = math.pi/2*(1+.4*t) if lip else 0
    return t, radius, lip-radius, arc


def outline(p, developed=False):
    from geometry import closed_face, section_path
    ox, oz, w, h = plate(p)
    _, r, straight, arc = profile(p)
    extra = straight+arc if developed else 0
    # Register the fully developed contour at x=0, keeping hole U on the formed face.
    shift = extra-r if developed else 0
    c = 10 if p["configuration"]["kind"] == "double" else 12.5
    # Sort each edge separately for asymmetric weld layouts.
    low, high = [], []
    for x,z in plan(p)["studs"]:
        if z-oz < h/2:
            low.append((x-ox+shift,z-oz+2.5))
        else:
            high.append((x-ox+shift,h-z+oz+2.5))
    start = (c+shift, 0)
    path = []
    def line(x, y):
        path.append(("line", (x,y)))
    for x,stop in sorted(low):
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
    for x,stop in sorted(high,reverse=True):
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
    ox, oz, w, h = plate(p)
    plane = bd.Plane(origin=(ox,back,oz), x_dir=(1,0,0), z_dir=(0,-1,0))
    board = bd.Solid.extrude(plane.from_local_coords(face), (0,-t,0))
    if not r:
        return board
    lip = r+straight
    path = [("arc",(r,-r),r,90,180), ("line",(0,-lip)), ("line",(t,-lip)),
            ("line",(t,-r)), ("arc",(r,-r),1,180,90), ("line",(r,0))]
    edge = closed_face(section_path((r,0),path)).translate((ox,back,oz+c))
    side = bd.Solid.extrude(edge, (0,0,h-2*c))
    other = side.mirror(bd.Plane(origin=(ox+w/2,0,0),z_dir=(1,0,0)))
    return board.fuse(side,other).clean()


def blank(p):
    face, c = outline(p, True)
    _, r, straight, arc = profile(p)
    ends = []
    if r:
        x = straight+arc/2
        for pos in (x, face.bounding_box().max.X-x):
            ends.append(((pos,c),(pos,plate(p)[3]-c)))
    return dict(face=face, bends=ends, marks=[])


def grounds(p):
    a = plan(p)
    return a.get("earthPoints") or [[side,*a["earth"]] for side in ("left","right")]


def weld_marks(item,p):
    from flats import WRAP_REFERENCE
    from process_rules import map_point, assumption
    total = WRAP_REFERENCE+p["width"]-380+2*(p["depth"]-210)
    def marker(x,v):
        return ("circle",*map_point("wrap",p,x,v),.75)
    # Only replace the template's own six/eight centre marks. Keep press-form circles.
    marks = [m for m in item["marks"] if m[0] != "circle" or m[3] != .75]
    if len(item["marks"])-len(marks) != (8 if p["configuration"]["kind"]=="double" else 6):
        raise ValueError("围板原图焊点数量待核对")
    marks.extend(marker((total-p["width"])/2+x,v) for x,v in plan(p)["studs"])
    for side,y,z in grounds(p):
        ground = assumption(p,"sideGroundX")+y-62
        marks.append(marker(ground if side=="left" else total-ground,z))
    for side,depth,v in plan(p).get("wrapMarks",[]):
        x = assumption(p,"sideGroundX")+depth-62
        marks.append(marker(x if side=="left" else total-x,v))
    return dict(item,marks=marks)


def flat_bottom(shape, config):
    """DDGB: cut the net opening only, without passing studs through the floor."""
    for x, y in config["centers"]:
        face = bd.Rectangle(*config["opening"]).face().translate((x, y, -1))
        punch = bd.Solid.extrude(face, (0, 0, config["steel"]+2))
        shape = shape.cut(punch).clean()
        if not shape.is_valid or len(shape.solids()) != 1:
            raise ValueError("普通底盖板进线口切开后底板不连续。")
    return shape


def formed_bottom(shape, config):
    """Replace only the local flat, maintaining a single connected bottom solid."""
    t = config["template"]
    a, b, r = t["width"], t["depth"], t["radius"]
    gauge, top = config["steel"], config["total"]
    for panel in config["plates"]:
        x,y = panel["center"]
        def rounded(w,d,radius,z,height):
            face = bd.RectangleRounded(w,d,radius).face().translate((x,y,z))
            return bd.Solid.extrude(face,(0,0,height))
        def pad(extra,z,height):
            return rounded(a+2*extra,b+2*extra,r+extra,z,height)
        # A stepped forming envelope. Bend tooling/radii are not production data.
        cut = pad(1,-1,top+2)
        skirt = pad(1+gauge,gauge,top-gauge).cut(cut)
        seat = pad(1+gauge,top-gauge,gauge)
        blank = shape.cut(cut).fuse(skirt,seat)
        punches = [rounded(*t["opening"],-1,top+2)]
        punches.extend(bd.Solid.make_cylinder(config["pilot"]/2,top+2,bd.Plane(origin=(px,py,-1)))
                       for px,py in panel["points"])
        shape = blank.cut(*punches).clean()
        if not shape.is_valid or len(shape.solids()) != 1:
            raise ValueError("凸台成形后底板不连续，请核对柜体与进线开口。")
    return shape


def door_strip(item):
    """Build one horizontal strip in the hinge-side frame. The face bears on the braces."""
    r=item["rule"]
    t,w,L = r["thickness"],r["width"],item["length"]
    face=bd.RectangleRounded(L,w,r["radius"]).face()
    holes=[bd.Circle(r["bore"]/2).face().translate((item["first"]+i*r["pitch"]-L/2,0,0))
           for i in range(item["count"])]
    holes.extend(bd.SlotOverall(r["slot"],r["slotWidth"]).face().translate((x,0,0))
                 for x in (-item["span"]/2,item["span"]/2))
    face=face.cut(*holes)
    body=bd.Solid.extrude(face,(0,0,t))
    # The two tabs leave the ends free for the mounting screws.
    for y in (-w/2,w/2-t):
        flange=bd.Solid.make_box(L-2*r["relief"],t,r["depth"]-t)
        body=body.fuse(flange.translate((-L/2+r["relief"],y,t)))
    return body.clean().rotate(bd.Axis.X,90)


def models(module):
    original, ids, flat = module.build_parts, module.part_ids, module.flat

    def part_ids(p):
        base = ids(p)
        if not plan(p):
            return base
        members = [i for i in base if not i.startswith(("stud_", "earth_"))]
        if plan(p).get("braceDisabled"):
            members = [i for i in members if not i.startswith("brace_")]
        members.extend(f"stud_{i}" for i in range(len(plan(p)["studs"])))
        members.extend(f"earth_{i}" for i in range(len(grounds(p))))
        return members + [f"strip_{i}" for i,_ in enumerate(plan(p).get("strips",{}).get("points",()))]

    def build(p, only=None):
        if not plan(p):
            return original(p,only)
        from geometry import named, cylinder
        from sheet_parameters import thicknesses
        w,d,h = p["width"],p["depth"],p["height"]
        ts = thicknesses(p)
        wrap = ts["wrap"]
        wanted = set(part_ids(p) if only is None else only)
        if plan(p).get("braceDisabled"):
            wanted = {i for i in wanted if not i.startswith(("brace_", "strip_"))}
        basic = {i for i in wanted if i != "mount" and not i.startswith(("stud_", "earth_", "strip_"))}
        b = brace_spec(p)
        braces = sorted(i for i in basic if b and i.startswith("brace_"))
        basic.difference_update(braces)
        parts = original(p,basic) if basic else []
        if "bottom" in basic and plan(p).get("flatEntry"):
            floor = next(u for u in parts if u["id"] == "bottom")
            floor["shape"] = named(flat_bottom(floor["shape"], plan(p)["flatEntry"]), "bottom", floor["color"])
        if "bottom" in basic and plan(p).get("formedEntry"):
            floor = next(u for u in parts if u["id"] == "bottom")
            floor["shape"] = named(formed_bottom(floor["shape"],plan(p)["formedEntry"]),
                                   "bottom",floor["color"])
        strips=plan(p).get("strips")
        if strips and any(k.startswith("strip_") for k in wanted):
            body=door_strip(strips)
            r=strips["rule"]
            x=2.5+strips["start"]+strips["length"]/2
            color=(.49,.63,.68)
            for i,row in enumerate(strips["points"]):
                ident=f"strip_{i}"
                if ident not in wanted:
                    continue
                shape=body.translate((w-x if row["face"]=="door_right" else x,
                                      strips["seat"]+r["thickness"],row["z"]+3))
                if not shape.is_valid or len(shape.solids())!=1:
                    raise ValueError("门安装条实体无效")
                parts.append(dict(id=ident,name=r["name"],code=r["code"],thickness=r["thickness"],
                                  group=row["face"],color=color,explode=[0,-80,0],shape=named(shape,ident,color)))
        if braces:
            from geometry import bracket
            dual = p["configuration"]["kind"]=="double"
            variant=fixed_brace_profile(p)
            rail=fixed_brace(variant) if variant else None
            code=variant["code"] if variant else f'FJ.WJJ.{h-2*b["end"]:g}'
            gauge=variant["thickness"] if variant else ts["brace"]
            for ident in braces:
                inside = ident.startswith("brace_right")
                second = dual and ident in ("brace_left_right","brace_right_right")
                latch = b.get("seam", b["inset"]+(35 if dual else 0))
                if variant:
                    x = (w/2 if dual else w)-latch-3.5 if inside else b["inset"]+3.5
                    shape = (rail.mirror(bd.Plane.YZ) if inside else rail).translate((x,ts["door"],b["end"]))
                else:
                    dx = 31-latch if inside else b["inset"]-31
                    shape = bracket(inside,w/2 if dual else w,brace_size(p)["height"],d,gauge,ts["door"],end_radius=3)
                    shape = shape.mirror(bd.Plane(origin=(0,d/2,0),z_dir=(0,1,0))).translate((dx,0,b["end"]-30))
                if second:
                    shape = shape.mirror(bd.Plane(origin=(w/2,0,0),z_dir=(1,0,0)))
                if not shape.is_valid or len(shape.solids())!=1:
                    raise ValueError("弯角件实体无效")
                color=(.59,.68,.70)
                name=(("右门·" if second else "左门·") if dual else "")+("内侧" if inside else "外侧")+"加强件"
                parts.append(dict(id=ident,name=name,code=code,thickness=gauge,
                                  group="door_right" if second else "door",color=color,explode=[0,-60,0],
                                  shape=named(shape,ident,color)))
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
        for i,(side,y,z) in enumerate(grounds(p)):
            x = wrap if side == "left" else w-wrap
            key = f"earth_{i}"
            if key in wanted:
                add(key,"接地种焊螺柱","M6×14",cylinder(3,14,(x,y,z),(1 if side=="left" else -1,0,0)))
        return parts

    def prepare(part,p):
        if plan(p) and part == "mount":
            return blank(p)
        if part=="brace" and brace_spec(p):
            if fixed_brace_profile(p):
                raise ValueError("940 不锈钢弯角件仅供试装，加工展开待核。")
            from flats import base_flat
            data = base_flat("brace",module.legacy_parameters(brace_size(p)))
            if module.dual(p):
                data = dict(data,marks=[])
            return data
        item = flat(part,p)
        if part in ("door","door_right") and (plan(p) or {}).get(part+"Marks"):
            from flats import develop
            def datum(u,v):
                return develop(dict(face=part,u=u,v=v,anchor="left",anchorV="bottom"),p)
            marks=[("circle",*datum(u,v),.75) for u,v in plan(p)[part+"Marks"]]
            return dict(item,marks=[*item["marks"],*marks])
        if part in ("top","bottom") and (plan(p) or {}).get(part+"Marks"):
            from process_rules import map_point
            marks=[("circle",*map_point(part,p,u,v),.75) for u,v in plan(p)[part+"Marks"]]
            return dict(item,marks=[*item["marks"],*marks])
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
    native_faces = module.faces
    def faces(p,original):
        result = native_faces(p,original)
        if (plan(p) or {}).get("plate"):
            x,z,w,h = plate(p)
            for item in result:
                if item["id"] == "mount":
                    item.update(width=w,height=h,origin=[x,item["origin"][1],z])
        return result
    module.faces = faces
    original = module.keys
    def keys(p, include_schedule=True):
        strips=(plan(p) or {}).get("strips")
        if strips or (plan(p) or {}).get("earthPoints") or (plan(p) or {}).get("braceDisabled"):
            # The stock dependency table only knows two earth studs.
            base=dict(plan(p))
            base.pop("strips",None)
            base.pop("earthPoints",None)
            base.pop("braceDisabled",None)
            out=original(dict(p,structureMachining=base),include_schedule)
        else:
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
        if plan(p).get("topMarks"):
            for target in (out["cuts"],drawings):
                target["top"]=digest([target["top"],"M6x16",plan(p)["topMarks"]])
        for key in ("door","door_right"):
            if plan(p).get(key+"Marks"):
                for target in (out["cuts"],drawings):
                    target[key]=digest([target[key],"box-weld",plan(p)[key+"Marks"]])
        if plan(p).get("flatEntry"):
            parts["bottom"] = digest([parts["bottom"], "flat-entry", plan(p)["flatEntry"]])
        if plan(p).get("formedEntry"):
            parts["bottom"] = digest([parts["bottom"], "formed-entry",plan(p)["formedEntry"]])
        if plan(p).get("flatEntry") or plan(p).get("formedEntry"):
            for target in (out["projections"],out["cuts"],drawings):
                target["bottom"] = digest([target.get("bottom"), parts["bottom"]])
        if plan(p).get("bottomMarks"):
            for target in (out["cuts"],drawings):
                target["bottom"]=digest([target["bottom"],"entry-weld",plan(p)["bottomMarks"]])
        if plan(p).get("braceDisabled"):
            for key in list(parts):
                if key.startswith("brace_"):
                    parts.pop(key)
                    out["placements"].pop(key, None)
            out["projections"].pop("brace", None)
            out["cuts"].pop("brace", None)
            for name in ("brace", "formed_brace"):
                drawings.pop(name, None)
            for name in ("door_weld", "door_right_weld"):
                if name in drawings:
                    drawings[name]=digest([drawings[name],"no-braces"])
        elif brace_spec(p):
            basis="fixed-rail-v1" if fixed_brace_profile(p) else "end-hole-6"
            for key in parts:
                if key.startswith("brace_"):
                    parts[key] = digest([parts[key],basis,brace_spec(p)])
            out["projections"]["brace"] = parts["brace_left"]
            out["cuts"]["brace"] = digest([out["cuts"]["brace"],parts["brace_left"]])
            for name in ("brace","formed_brace","door_weld","door_right_weld"):
                if name in drawings:
                    drawings[name]=digest([drawings[name],parts["brace_left"]])
        for key in ("wrap", "top", "bottom", "mount", "door", "door_right", "brace"):
            if "formed_"+key in drawings:
                drawings["formed_"+key] = digest([drawings["formed_"+key], "native-mass-v1", p.get("materials")])
        if strips:
            for i,row in enumerate(strips["points"]):
                ident=f"strip_{i}"
                parts[ident]=digest([ident,strips,row,p["width"]])
                out["placements"][ident]=[0,0,0]
        for i,point in enumerate(grounds(p)):
            ident=f"earth_{i}"
            parts[ident]=digest([ident,point,p["width"],parts["wrap"]])
            out["placements"][ident]=[0,0,0]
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
        b = brace_spec(p)
        if b and face["id"] in ("door","door_right"):
            variant=fixed_brace_profile(p)
            for k in items:
                if k["part"].startswith("brace_"):
                    inside=k["part"].startswith("brace_right")
                    if inside:
                        dual = p["configuration"]["kind"]=="double"
                        k["x"]=face["width"]-b.get("seam", b["inset"]+(35 if dual else 0))
                    else:
                        k["x"]=b["inset"]
                    if variant:
                        k["x"]+=(-1 if inside else 1)*(1+variant["width"]/2-variant["frontX"])
                        k["width"]=variant["width"]+4
                    k["height"]+=60-2*b["end"]
        if face["id"] == "back":
            for x,z in plan(p)["studs"]:
                circle("安装板螺柱预留区",x,z,6)
        elif face["id"] in ("left","right"):
            for side,y,z in grounds(p):
                if side == face["id"]:
                    circle("接地螺柱预留区",p["depth"]-y,z,5)
        return items
    module.keepouts = adjusted


def formed_template(module):
    native = module.part_bounds
    def bounds(part,p):
        low,high = native(part,p)
        if part=="mount" and plan(p):
            x,z,w,h = plate(p)
            low[0],low[2],high[0],high[2] = x,z,x+w,z+h
            if plan(p)["lip"]:
                low[1] = high[1]-plan(p)["lip"]
        if part=="brace" and brace_spec(p):
            b=brace_spec(p)
            variant=fixed_brace_profile(p)
            if variant:
                low[0]=b["inset"]+3.5-variant["frontX"]
                high[0]=low[0]+variant["width"]
                high[1]=low[1]+variant["depth"]
            else:
                low[0]+=b["inset"]-31
                high[0]+=b["inset"]-31
            low[2],high[2]=b["end"],p["height"]-b["end"]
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
    if hasattr(module,"brace_dimensions"):
        annotate=module.brace_dimensions
        module.brace_dimensions=lambda doc,p,*args:annotate(doc,brace_size(p),*args)
    if hasattr(module,"update_bom"):
        update=module.update_bom
        def bom(doc,p,stem):
            codes=update(doc,p,stem)
            if brace_spec(p):
                replace_code(doc,p)
                codes["brace"]=f'FJ.WJJ.{brace_size(p)["height"]-60:g}'
            return codes
        module.update_bom=bom
    native = module.compose

    def compose(part,p,*args,**kwargs):
        door = part in ("door_weld","door_right_weld")
        b = brace_spec(p)
        if fixed_brace_profile(p) and (door or part in ("assembly","brace","formed_brace")):
            raise ValueError("940 不锈钢弯角件仅供试装，正式图纸待核。")
        if not plan(p) or not (part in ("mount","wrap","body_weld") or door and b and "seam" in b):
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
            if door:
                # Registered AE04/AE05 witness lines terminate at the near edge,
                # 6 mm from the strip centre. AE05's view is rotated on the sheet.
                hinge,latch,end = b["inset"]-6,b["seam"]-6,b["end"]-30
                if not double:
                    left,right = (latch,hinge) if getattr(module,"nodo_right",False) else (hinge,latch)
                    translate("6E5",left-25,-end)
                    translate("6EF",left-25,-end)
                    translate("6F9",25-right,-end)
                elif part=="door_weld":
                    for handle in ("873","87D"):
                        translate(handle,latch-60,-end)
                    for handle in ("887","891"):
                        translate(handle,25-hinge,-end)
                else:
                    for handle in ("880","88A"):
                        translate(handle,-end,60-latch)
                    for handle in ("894","89E"):
                        translate(handle,-end,hinge-25)
            elif plan(p).get("plate") and part in ("mount","body_weld"):
                # The registered offsets assume the stock symmetric slot pattern.
                # Keep the sheet's overall dimensions and replace only the pitches.
                if part=="mount":
                    ids = ("608","61C","632","63C","646") if double else ("621","62B","635","63F")
                else:
                    ids = ("6C8","7DB","7E5") if double else ("673","67D")
                    for key in (("6AC","6B6") if double else ("687","691")):
                        translate(key,y-62 if double else 62-y,v-30)
                for key in ids:
                    dim = doc.entitydb.get(key)
                    if dim is None or dim.dxftype()!="DIMENSION":
                        raise ValueError("请核对安装板原图尺寸编号。")
                    doc.modelspace().delete_entity(dim)
            elif part=="mount":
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
            info = native(part,p,*args,**kwargs)
        finally:
            module.document = document
        if plan(p).get("plate") and part in ("mount","body_weld"):
            add_mount_dimensions(part,p,info,args[1] if len(args)>1 else kwargs["out"],getattr(module,"nodo_right",False))
        return info
    module.compose = compose

def add_mount_dimensions(part,p,info,path,mirror):
    """Dimension the actual slot centres / weld axes in the projected sheet frame."""
    import ezdxf
    from drawings import dimension
    doc = ezdxf.readfile(path)
    mount = part=="mount"
    template = "sourceLayout" in info
    layout = info["sourceLayout" if template else "formedLayout"]
    rows = info["sourceDimensions" if template else "dimensions"]
    view = next(v for v in layout["views"] if v["id"] == ("main" if mount else "back"))
    x0,z0 = view["origin"]
    w,h = view["size"]
    scale = info["plotRatio"]
    left,base,_,ph = plate(p)
    lines = [[],[]]
    for u,v in plan(p)["studs"]:
        top = v-base>ph/2
        if mount:
            u,v = u-left,v-base+(-2.5 if top else 2.5)
        if mirror != (not mount):
            u = w-u
        lines[int(top)].append((round(u,4),round(v,4)))
    def put(a,b,at,angle):
        if abs(a[angle//90]-b[angle//90]) < .001:
            return
        def loc(pt):
            return x0+pt[0],z0+pt[1]
        obj = dimension(doc,loc(a),loc(b),loc(at),angle,scale)
        row = dict(sourceHandle=None,kind=obj.dimtype,factor=1,detail=False)
        if template:
            row.update(measurement=obj.get_measurement())
        else:
            row.update(handle=obj.dxf.handle,measured=obj.get_measurement())
        rows.append(row)
    for top,points in enumerate(lines):
        if not points:
            continue
        points.sort()
        edge = h if top else 0
        # Shared patterns need one horizontal chain. Different edge rows get both.
        if not top or [a for a,_ in points]!=[a for a,_ in lines[0]]:
            chain = [(0,edge),*points,(w,edge)]
            for a,b in zip(chain,chain[1:]):
                put(a,b,(a[0],edge+(1 if top else -1)*7*scale),0)
        levels = {}
        for x,z in points:
            levels.setdefault(z,x)
        for rank,(z,x) in enumerate(levels.items()):
            put((w,edge),(x,z),(w+(7+5*rank)*scale,edge),90)
    # Give the pitch between the outer rows and the width of an open slot.
    if all(lines):
        put(lines[0][0],lines[1][0],(-7*scale,0),90)
    if mount:
        x,z = (lines[0] or lines[1])[-1]
        edge = 0 if lines[0] else h
        put((x-5,edge),(x+5,edge),(x,edge+(-12 if lines[0] else 12)*scale),0)
    doc.saveas(path)


def replace_code(doc,p):
    old=f'FJ.WJJ.{p["height"]-60:g}'
    new=f'FJ.WJJ.{brace_size(p)["height"]-60:g}'
    if old==new:
        return
    for obj in doc.entitydb.values():
        if not obj.is_alive:
            continue
        if obj.dxftype()=="MTEXT":
            obj.text=obj.text.replace(old,new)
        elif obj.dxftype() in ("TEXT","ATTRIB"):
            obj.dxf.text=obj.dxf.text.replace(old,new)


def blank_bom_cells(module):
    from ae_delivery import parameter
    generate = module.write_bom

    def write_bom(*args, **kwargs):
        pages = generate(*args, **kwargs)
        for page in pages:
            for row in page.get("coordinates", [])[1:]:
                # Only the material and gauge columns. The last column is a
                # review status and must remain available on every sheet.
                if isinstance(row, list) and len(row) == 7:
                    row[3:5] = [parameter(v) for v in row[3:5]]
        return pages
    module.write_bom = write_bom


def clean_sheet_values(doc, info):
    """Clear generated value cells only. Leave frame, notes and review text intact."""
    from ae_delivery import parameter
    fields = {"重量", "长度", "宽度", "厚度", "表面积", "材料名称", "表面处理"}
    seen = set()

    def clean_bom(block):
        if block.name in seen:
            return
        seen.add(block.name)
        for cell in block:
            kind = cell.dxftype()
            if kind == "INSERT":
                clean_bom(doc.blocks[cell.dxf.name])
            elif kind in ("TEXT", "MTEXT", "ATTRIB") and cell.plain_text().strip() == "待核":
                if kind == "MTEXT":
                    cell.text = ""
                else:
                    cell.dxf.text = ""

    code = info["attributes"].get("图纸编号", "")
    if "-BOM-" in code or code.endswith("-BOM"):
        # Empty standalone TEXT entities disappear on DWG conversion. Omit
        # them at creation so DXF and the DWG round trip agree.
        space = doc.modelspace()
        for cell in list(space.query("TEXT MTEXT")):
            if cell.plain_text().strip() in ("—", "材料待确认", "材质待确认", "板厚待确认"):
                space.delete_entity(cell)
    for obj in doc.modelspace().query("INSERT"):
        if obj.dxf.name.startswith("$CAXA_TITLE"):
            for attr in obj.attribs:
                key = attr.dxf.tag
                if key in fields and not parameter(attr.dxf.text):
                    attr.dxf.text = ""
                    info["attributes"][key] = ""
        elif obj.dxf.name.startswith("$CAXA_BOM"):
            clean_bom(doc.blocks[obj.dxf.name])


def sheet_title(module, mesh_path=None):
    import json
    from functools import lru_cache
    from ae_delivery import native_measure

    @lru_cache(maxsize=1)
    def masses():
        # The mesh belongs to this drawing job only. Cache numbers, not geometry.
        parts = json.loads(mesh_path.read_bytes())["parts"]
        return {p["id"]: native_measure(p).get("kg") for p in parts if not p.get("accessoryId")}

    setup = module.setup
    def title(part, p, *args, **kwargs):
        values = brace_size(p) if part == "brace" and brace_spec(p) else p
        doc, info, layout = setup(part, values, *args, **kwargs)
        # Reference and modular composers populate the BOM and title *after*
        # setup. Clean this job's final cells before the normal DXF/DWG checks.
        save = doc.saveas
        def save_sheet(*args, **kwargs):
            clean_sheet_values(doc, info)
            return save(*args, **kwargs)
        doc.saveas = save_sheet
        key = "brace_left" if part == "brace" else part
        # Modular sheets reuse the door or mounting-plate title for other
        # components. Do not attribute a plate mass to a different component.
        if part not in ("brace", "wrap", "top", "bottom", "mount", "door") or not mesh_path:
            return doc, info, layout
        if kwargs.get("modular"):
            from reference_models import sources
            stem = kwargs.get("template_stem")
            templates = sources(p)
            if part == "door" and stem and stem == templates.get("door_right"):
                key = "door_right"
            elif not stem or stem != templates.get(part):
                return doc, info, layout
        if mesh_path.is_file():
            kg = masses().get(key)
            if kg:
                text = f"{kg:.4f}".rstrip("0").rstrip(".") + " kg"
                for obj in doc.modelspace().query("INSERT"):
                    if not obj.dxf.name.startswith("$CAXA_TITLE"):
                        continue
                    attr = obj.get_attrib("重量")
                    if attr is not None:
                        attr.dxf.text = text
                        attr.dxf.width = min(attr.dxf.get("width", 1), 6/len(text))
                        info["attributes"]["重量"] = text
        return doc, info, layout
    module.setup = title

def add_inner_reference(work,files,p):
    """The optional inner leaf is not a cabinet blank. Deliver a separate weld jig view."""
    g = (plan(p) or {}).get("innerGround")
    if not g:
        return
    import ezdxf
    from zipfile import ZipFile, ZIP_DEFLATED
    doc = ezdxf.new("R2010", setup=True)
    doc.units = 4
    for layer,color in (("DATUM",8),("FORM_REFERENCE",2),("NOTES",7)):
        doc.layers.add(layer, color=color)
    m = doc.modelspace()
    w,h,x,y = (g[k] for k in ("width","height","x","y"))
    def rect(a,b,c,d):
        m.add_lwpolyline([(a,b),(a+c,b),(a+c,b+d),(a,b+d)],close=True,dxfattribs={"layer":"DATUM"})
    rect(0,0,w,h)
    for a,b,c,d in g["windows"]:
        rect(a,b,c,d)
    m.add_circle((x,y),.75,dxfattribs={"layer":"FORM_REFERENCE"})
    m.add_line((x-8,y),(x+8,y),dxfattribs={"layer":"DATUM"})
    m.add_line((x,y-8),(x,y+8),dxfattribs={"layer":"DATUM"})
    for i,t in enumerate([f'AE-101   {w:g} x {h:g} x {g["gauge"]:g} mm   /   {g["hand"].upper()} HINGE',
                          f'M6 SS EARTH STUD   X {x:g}   Y {y:g}   L {g["length"]:g}',
                          'FRONT VIEW / WELD ON BACK / ORIGIN LOWER LEFT / NO CUT']):
        m.add_text(t,height=6,dxfattribs={"layer":"NOTES"}).set_placement((0,-18-i*13))
    for angle,base,pt in [(0,(0,-8),(x,0)),(90,(-12,0),(0,y))]:
        m.add_linear_dim(base=base,p1=(0,0),p2=pt,angle=angle,
                         override={"dimtxt":4,"dimasz":2}).render()
    path = work/"AE-inner-door-weld.dxf"
    doc.saveas(path)
    with ZipFile(work/files["bundle"],"a",ZIP_DEFLATED) as bundle:
        bundle.write(path,"references/"+path.name)
    with ZipFile(work/files["bundle"]) as bundle:
        if bundle.testzip():
            raise ValueError("内门焊点交付包回读失败")
