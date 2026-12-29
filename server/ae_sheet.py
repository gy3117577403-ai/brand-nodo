"""Assemble the selected AE sheets from one immutable job before DWG conversion."""

from collections import defaultdict
from functools import lru_cache
import hashlib
import json
import zipfile

from ae_delivery import native_measure, parameter
from ae_projection_check import DOOR_WELDS, check_projection
from ae_sheet_bridge import BLANKS, SCALES, STYLE, is_pilot, print_parts, sheet_scale, sheet_title
from ae_sheet_fit import Crowded, arrangements, check_print
from ae_sheet_frame import frame_items, logo_box
from ae_sheet_info import assembly_info
from ae_sheet_marks import Paper, number
from ae_sheet_dxf import write_dxf
from ae_sheet_views import project_views
from ae_sheet_layout import annotate

@lru_cache(maxsize=1)
def _brand():
    """Use only the symbol fills in the installed title block. Never import its attributes."""
    from cad_details import document
    from drawings import TEMPLATES
    from ezdxf.path import from_hatch

    doc = document(TEMPLATES["assembly"])
    title = next(e for e in doc.modelspace().query("INSERT") if e.dxf.name.startswith("$CAXA_TITLE"))
    paths = []
    for hatch in doc.blocks[title.dxf.name].query("HATCH"):
        contours = []
        for outline in from_hatch(hatch):
            pts = [(v.x, -v.y) for v in outline.flattening(.01)]
            if len(pts) < 3 or not all(-50 < x < 0 and -16 < y < 0 for x, y in pts):
                continue
            contours += [["M", *pts[0]], *[["L", *v] for v in pts[1:]], ["Z"]]
        if contours:
            paths.append(contours)
    if not paths:
        raise ValueError("图签缺少企业标识，请核对图框模板")
    return paths


def _add_frame(sheet):
    sheet["items"].extend(frame_items(sheet))
    _, _, x, y = logo_box(sheet)
    for shape in _brand():
        d = [[cmd, x + loc[0], y + loc[1]] if loc else [cmd] for cmd, *loc in shape]
        sheet["items"].append(dict(op="path", d=d, layer="TITLE", lw=.18, stroke=False, fill=True))


def _material(piece):
    value = piece.get("material") or {}
    return " ".join(filter(None, (parameter(value.get("name")), parameter(value.get("grade")))))


def _mass(items):
    values = [native_measure(piece).get("kg") for piece in items]
    # An incomplete assembly mass must not look like a measured total.
    return number(sum(values), 4) if values and all(values) else ""


def _stock_fields(part, members):
    """Keep plate measurements separate from the finished welded unit."""
    if part in ("body_weld", *DOOR_WELDS):
        plates = [piece for piece in members if piece["id"] in ("wrap", "top", "bottom", "door", "door_right")
                  or piece["id"].startswith("brace_")]
    else:
        plates = members
    materials = {_material(piece) for piece in plates}
    finishes = {parameter((piece.get("material") or {}).get("finish")) for piece in plates}
    fields = dict(material=next(iter(materials)) if len(materials) == 1 else "",
                  finish=next(iter(finishes)) if len(finishes) == 1 else "",
                  weight=_mass(members))
    if part in ("body_weld", *DOOR_WELDS) and not fields["weight"]:
        # Unknown stud or hinge mass must never be silently counted as zero.
        fields["plateWeight"] = _mass(plates)
    return fields


def _door_bom(members):
    groups = defaultdict(list)
    for piece in members:
        kind = piece["id"].split("_", 1)[0]
        name = {"brace": "弯角件", "hinge": "铰链管"}.get(kind, piece["name"])
        groups[(piece["code"], name, _material(piece), _mass([piece]))].append(piece)
    return [dict(no=str(i), number=code, name=name, material=material, weight=weight,
                 total=_mass(rows), qty=str(len(rows)), remark="")
            for i, ((code, name, material, weight), rows) in enumerate(groups.items(), 1)]


@lru_cache(maxsize=1)
def _mesh(work):
    data = json.loads((work / "mesh.json").read_bytes())
    # Only the door section and its stiffener need the solid mesh for section views.
    for piece in data["parts"]:
        if piece["id"] in ("door", "brace_left"):
            continue
        piece.pop("vertices", None)
        piece.pop("triangles", None)
    return data


def _title(part, p, work, pieces, request):
    import ezdxf
    from ezdxf import bbox
    from flats import prepared_flat
    from reference_assets import weld_members

    width, height, depth = (p[k] for k in ("width", "height", "depth"))
    names = list(pieces) if part == "assembly" else [BLANKS[part][0]] if part in BLANKS else weld_members(p, part)
    if part == "body_weld":
        names = [k for k in pieces if k in ("wrap", "top", "bottom") or k.startswith(("stud_", "earth_"))]
    members = [pieces[k] for k in names]
    # Keep the current native drawing-number convention and the exact part revision.
    codes = {"assembly": f"AE00.{width:g}.{height:g}.{depth:g}",
             "body_weld": pieces["wrap"]["code"].rsplit(".", 1)[0]}
    if part in DOOR_WELDS:
        codes[part] = pieces[part.removesuffix("_weld")]["code"].rsplit(".", 1)[0]
    if part in BLANKS:
        codes[part] = members[0]["code"]
    title = dict(number=codes[part], name=sheet_title(part, request)[1], revision=p["revision"],
                 stage="工程核对", count="1", page="1", **_stock_fields(part, members))
    blank = None
    if part in BLANKS:
        kind = part.removeprefix("formed_")
        cut = f"cuts/{kind}.dxf"
        axes = BLANKS[part][1]
        ext = bbox.extents(ezdxf.readfile(work / cut).modelspace())
        length, width = (ext.size[i] for i in axes)
        blank = dict(cut=cut, axes=list(axes), size=[length, width], basis="cut-profile")
        # The developed face is a single net area, not a powder-coating allowance.
        title.update(length=number(length), width=number(width), thickness=number(members[0]["thickness"]),
                     flatArea=number(prepared_flat(kind, p)["face"].area / 1e6, 4))
    bom = _door_bom(members) if part in DOOR_WELDS else []
    return title, blank, bom


def compose(part, p, work, records, request, scene=None):
    from ae_sheet_orthography import project_series
    from ae_sheet_series import series_layouts, annotate_series

    mesh = _mesh(work)
    pieces = {q["id"]: q for q in mesh["parts"]}
    title, blank, bom = _title(part, p, work, pieces, request)
    name = sheet_title(part, request)[0]
    pilot = is_pilot(request)
    views = (project_views(part, p, work, records, pieces) if pilot
             else project_series(part, p, work, records, pieces, mesh,
                                 mirrored=request.get("doorHinge") == "right"))
    projection = check_projection(part, views, pieces)
    envelope = None
    assembly = None
    notes = []
    bare = views
    if part == "assembly":
        if pilot:
            from ae_sheet_assembly import Assembly
            assembly = Assembly(views["rear"], mesh, pieces, scene)
        if scene is not None:
            from ae_sheet_views import with_fittings
            views, envelope = with_fittings(views, mesh, scene)
        active = {cut["id"] for piece in pieces.values() for cut in piece.get("holes", ())
                  if cut.get("cutStatus") != "outside"}
        count = sum(h["id"] in active for h in mesh["parameters"].get("holes", ()))
        title, notes = assembly_info(title, mesh, pieces, request, count)
        if assembly:
            assembly.notes = notes
    # Only a fully checked trial goes to the native and paper writers.
    attempts = []
    if not pilot:
        placements = series_layouts(part, views)
    elif part in ("formed_bottom", "formed_wrap"):
        from ae_part_case import annotate as draw_part
    elif part in ("formed_door", "formed_mount", "formed_brace"):
        from ae_part_door import annotate as draw_part
    else:
        draw_part = None
    if pilot:
        placements = ((scale, None) for scale in SCALES[part]) if draw_part else arrangements(part, views)
    for ratio, pos in placements:
        sheet = dict(key=part, width=420, height=297, ratio=ratio, items=[], title=title, bom=bom,
                     projectionCheck=projection)
        _add_frame(sheet)
        try:
            if not pilot:
                marks = annotate_series(Paper(sheet), part, pos, views, bare, mesh, pieces,
                                        request, notes, scene, envelope)
            elif draw_part:
                marks = draw_part(Paper(sheet), part, views, mesh, pieces, request)
            else:
                marks = annotate(Paper(sheet), part, pos, views, mesh, pieces, request, envelope, assembly)
            check_print(sheet)
        except Crowded as exc:
            if (reason := f"1:{ratio:g} {exc}") not in attempts:
                attempts.append(reason)
            continue
        break
    else:
        raise ValueError(name + "无法清晰排入 A3，请核对标注和视图空间。" + " / ".join(attempts))
    write_dxf(sheet, work / "drawing" / f"{part}.dxf")
    attrs = {"图纸名称": title["name"], "图纸编号": title["number"], "图纸比例": sheet_scale(part, ratio),
             "标记A": p["revision"], "更改文件号A": "", "材料名称": title["material"], "表面处理": title["finish"],
             "阶段标记": title["stage"], "重量": title["weight"], "板件净重": title.get("plateWeight", ""),
             "表面积": title.get("area", ""), "展开面积": title.get("flatArea", ""), "厚度": title.get("thickness", ""),
             "长度": title.get("length", ""), "宽度": title.get("width", ""), "页数": "1", "页码": "1"}
    return dict(sheet=sheet, name=name, number=title["number"], ratio=ratio, titleBlank=blank,
                attributes=attrs, holeAnnotations=marks)


def package(work, files, request):
    """Deliver only PDFs whose corresponding DWGs passed the native readback."""
    report = json.loads((work / "result.json").read_bytes())
    by_part = {e["part"]: (f"d{i}", e) for i, e in enumerate(report["drawings"], 1)
               if e.get("sheetStyle") == STYLE}
    parts = print_parts(request)
    if not parts or by_part.keys() != parts.keys():
        raise ValueError("本版标准工程图必须来自同批次")
    attachments = {"sheets": "standard/sheets.pdf"}
    hashes = {"sheets": by_part["assembly"][1]["bookHash"]}
    for part in parts:
        key, row = by_part[part]
        if (files[key] != f"dwg/{part}.dwg" or not row["validation"]["roundtripGeometryEqual"]
                or row["standardPreviewHash"] != hashlib.sha256((work / files[key+"p"]).read_bytes()).hexdigest()):
            raise ValueError("打印文件与 DWG 归档版次不一致")
        attachments[key+"pdf"] = f"standard/{part}.pdf"
        hashes[key+"pdf"] = row["printHash"]
    with zipfile.ZipFile(work / "cabinet-drawings.zip", "a", zipfile.ZIP_DEFLATED) as bundle:
        for key, path in attachments.items():
            data = (work / path).read_bytes()
            if (not data.startswith(b"%PDF-") or not data.rstrip().endswith(b"%%EOF")
                    or hashlib.sha256(data).hexdigest() != hashes[key]):
                raise ValueError("工程图打印文件不完整")
            bundle.writestr(path, data)
    files.update(attachments)
