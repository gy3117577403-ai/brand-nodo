"""Select ordered AE engineering sheets for a CAD job and verify their DWG output."""

from collections import Counter
from functools import wraps
import hashlib
import math
from pathlib import Path
import sys
from xml.etree import ElementTree


PARTS = {"assembly": "assembly", "body_weld": "weld",
         "door_weld": "weld", "formed_top": "formed"}
BOOK_PARTS = {"assembly": "assembly", "body_weld": "weld",
              "formed_top": "formed", "formed_bottom": "formed", "formed_wrap": "formed",
              "formed_mount": "formed", "door_weld": "weld", "formed_door": "formed",
              "formed_brace": "formed"}
# Native component, and the two axes of the flat cut to put in the length/width cells.
BLANKS = {"formed_top": ("top", (1, 0)), "formed_bottom": ("bottom", (1, 0)),
          "formed_wrap": ("wrap", (0, 1)), "formed_mount": ("mount", (1, 0)),
          "formed_door_right": ("door_right", (1, 0)),
          "formed_door": ("door", (1, 0)), "formed_brace": ("brace_left", (0, 1))}
FIXED_EDITION = 2
ASSEMBLY_EDITION = 3
PROJECTION_EDITION = 1
INSTALLATION_EDITION = 1
FIELD_EDITION = 2
INSTALLATION_RATIO = 5
POSITION_EDITION = 3
POSITION_PAGES = {"AZ-02": "门板装配与定位", "AZ-03": "箱体装配与定位"}
POSITION_RATIOS = (3, 4, 5)
STYLE = f"AE-SINGLE-A3-{ASSEMBLY_EDITION:02}"


# Shared by CAD and the archive reader, in print order. The last value is the
# original fixed denominator, used to recognise archived pre-adaptive books.
SHEETS = {
    "assembly": ("总装图", "AE箱单开门", 6),
    "body_weld": ("箱体焊接图", "箱体焊接", 6),
    "door_weld": ("门板焊接图", "门板焊接", 8),
    "formed_top": ("顶板零件图", "顶板", 3),
    "formed_bottom": ("底板零件图", "底板", 3),
    "formed_wrap": ("围板零件图", "围板", 6),
    "formed_mount": ("安装板零件图", "安装板", 6),
    "formed_door": ("门板零件图", "门板", 6),
    "door_right_weld": ("右门板焊接图", "右门板焊接", 8),
    "formed_door_right": ("右门板零件图", "右门板", 6),
    "formed_brace": ("弯角件零件图", "弯角件", 3),
}
# Fractional denominators are also used by some small door and brace sheets.
ADAPTIVE_RATIOS = (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 16, 20, 25, 30, 40, 50, 75, 100)
SCALES = {
    "assembly": (5, 6),
    "body_weld": (5, 6),
    "door_weld": (3, 4, 5, 6, 8),
    "formed_top": (2, 2.5, 3),
    "formed_bottom": (2, 2.5, 3),
    "formed_wrap": (4, 5, 6),
    "formed_mount": (2.5, 3, 4, 5),
    "formed_door": (2.5, 3, 4, 5),
    "formed_brace": (2, 2.5, 3),
}
SCALES.update(door_right_weld=ADAPTIVE_RATIOS, formed_door_right=ADAPTIVE_RATIOS)


def sheet_title(part, request):
    if request["parameters"]["configuration"]["kind"] == "double":
        if part == "assembly":
            return "总装图", "AE箱双开门"
        if part in ("door_weld", "formed_door"):
            name, title, _ = SHEETS[part]
            return "左" + name, "左" + title
    return SHEETS[part][:2]


def sheet_scale(part, ratio):
    """Use the actual selected denominator, including fractional A3 scales."""
    if type(ratio) not in (int, float) or part not in SHEETS or ratio not in ADAPTIVE_RATIOS:
        raise ValueError("标准图打印比例不在本图允许范围内")
    return f"1:{ratio:g}"


def applies(request):
    p = request.get("parameters", {})
    config = p.get("configuration") or {}
    return (bool(request.get("drawingProject")) and config.get("version") == 2
            and (config.get("kind"), config.get("templateId")) in
            (("single", "AE-SINGLE-02"), ("double", "AE-DOUBLE-02"))
            and all(type(p.get(k)) in (int, float) and math.isfinite(p[k]) and p[k] > 0
                    for k in ("width", "height", "depth")))


def is_pilot(request):
    """Use the measured sample only where its exact door and brace construction applies."""
    p = request.get("parameters", {})
    if (not applies(request) or p["configuration"]["kind"] != "single"
            or (p["width"], p["height"], p["depth"]) != (400, 570, 250)
            or (p.get("structureMachining") or {}).get("braceDisabled")):
        return False
    schema = request.get("materialBom") or {}
    spec = schema.get("spec") or {}
    core = schema.get("structurePlan") or {}
    brace = (core.get("panels") or {}).get("brace") or {}
    return bool(spec.get("model") == "AE-101" and spec.get("doors") == 1
                and spec.get("hinge") in ("left", "right")
                and brace.get("length") == 510 and brace.get("perUnit") == 2
                and not brace.get("profile") and not core.get("folded")
                and core.get("width") and core.get("height"))


def print_parts(request):
    """One sheet per real native part, in book order, independent of engine IDs."""
    if not applies(request):
        return {}
    p = request["parameters"]
    parts = dict(BOOK_PARTS)
    parts.pop("formed_brace")
    if p["configuration"]["kind"] == "double":
        parts.update(door_right_weld="weld", formed_door_right="formed")
    if not (p.get("structureMachining") or {}).get("braceDisabled"):
        parts["formed_brace"] = "formed"
    return parts


_FIELD_COUNTS = {"wrap": 1, "top": 1, "bottom": 1, "door": 1, "tube": 2, "brace": 2,
                 "mount": 1, "stud": 4, "earth": 2, "hinge": 2, "lock": 1, "hinge-pin": 2, "foam": 1}


def installation_edition(schema, rows):
    """Choose the same AZ-01 on the web host and in CAD, independent of BOM order.

    Only the single-leaf pilot with this set of joints has the six detail views.
    Other selections must keep the general layout and their full, variable bill.
    """
    spec = schema.get("spec") or {}
    hinge = schema.get("hingePlan") or {}
    joint = hinge.get("joint") or {}
    fixed = (joint.get("rule") or {}).get("fixedCode")
    locks = schema.get("lockPlan") or []
    structure = schema.get("structurePlan") or {}
    braces = (structure.get("panels") or {}).get("brace") or {}
    if (spec.get("model") != "AE-101" or spec.get("doors") != 1
            or (spec.get("width"), spec.get("height"), spec.get("depth")) != (400, 570, 250)
            or spec.get("hinge") not in ("left", "right") or not fixed
            or not hinge.get("axis") or len(hinge.get("levels") or []) != 2
            or len(locks) != 1 or locks[0].get("kind") != "MS813" or not locks[0].get("id")
            or structure.get("folded") or (structure.get("config") or {}).get("mounting")
            or not structure.get("gauge") or not structure.get("earthRule")
            or not schema.get("doorBraceRule") or not schema.get("foamRule")
            or braces.get("first") is None or braces.get("profile")):
        return INSTALLATION_EDITION
    required = _FIELD_COUNTS.copy()
    numbers = set()
    for row in rows:
        points = row.get("points")
        if not points:
            continue
        kind = row.get("part")
        key = points[0]["id"]
        if kind == "stud" and key.startswith("earth_"):
            kind = "earth"
        elif kind == "pin":
            kind = "hinge-pin"
        elif row.get("code") == fixed:
            kind = "hinge"
        elif key == locks[0]["id"]:
            kind = "lock"
        elif key.startswith("foam/"):
            kind = "foam"
        count = required.pop(kind, None)
        if (not count or len(points) != count or row.get("per") != count
                or not row.get("no") or row["no"] in numbers):
            return INSTALLATION_EDITION
        numbers.add(row["no"])
    return INSTALLATION_EDITION if required else FIELD_EDITION


def _geometry(doc, signature):
    """Compare the native entities, including editable blocks and solid boundaries."""
    from ezdxf import path
    from ezdxf.disassemble import recursive_decompose

    def pt(v):
        return tuple(round(c, 5) for c in v)

    rows = Counter()
    patterns = {}
    for e in recursive_decompose(doc.modelspace()):
        d, kind = e.dxf, e.dxftype()
        layer = doc.layers.get(d.layer)
        line = layer.dxf.linetype if d.linetype.upper() == "BYLAYER" else d.linetype
        if line not in patterns:
            patterns[line] = pt(doc.linetypes.get(line).simplified_line_pattern())
        if kind == "TEXT":
            align, start, end = e.get_placement()
            shape = (kind, d.text, d.style, doc.styles.get(d.style).dxf.font.casefold(),
                     align.name, pt(start), pt(end) if end else None,
                     round(d.height, 5), round(d.rotation % 360, 5) % 360)
        elif kind == "HATCH":
            shape = (kind, d.solid_fill, d.hatch_style,
                     tuple(tuple(map(pt, curve.control_vertices())) for curve in path.from_hatch(e)))
        else:
            shape = signature(e)
        rows[(d.layer, layer.is_off(), line.upper(), patterns[line], d.lineweight, shape)] += 1
    return rows


def _check_plot(doc, ratio):
    from ezdxf import units
    from ezdxf.lldxf.const import VSF_VIEWPORT_ZOOM_LOCKING

    def equal(a, b):
        return math.isclose(a, b, abs_tol=1e-5)

    paper = doc.layout()
    viewports = [e.dxf for e in paper.query("VIEWPORT") if e.dxf.id > 1]
    if doc.units != units.MM or len(viewports) != 1:
        raise ValueError("标准图必须为毫米单位且仅有一个打印视口")
    vp = viewports[0]
    if (not vp.flags & VSF_VIEWPORT_ZOOM_LOCKING or not equal(vp.width, 420)
            or not equal(vp.height, 297) or not equal(vp.view_height, 297 * ratio)
            or not vp.center.isclose((210, 148.5, 0))
            or not vp.view_center_point.isclose((210 * ratio, 148.5 * ratio))
            or doc.layers.get(vp.layer).dxf.plot):
        raise ValueError("标准图 DWG 回读视口位置或比例不符")
    for layout, scale in ((paper, 1), (doc.modelspace(), ratio)):
        d = layout.dxf
        if (not equal(d.paper_width, 420) or not equal(d.paper_height, 297)
                or not equal(d.scale_denominator, scale * d.scale_numerator)
                or d.plot_paper_units != 1 or d.plot_rotation != 0
                or not d.plot_layout_flags & layout.PRINT_LINEWEIGHTS
                or d.plot_layout_flags & (layout.SCALE_LINEWEIGHTS | layout.USE_STANDARD_SCALE)
                or any((d.left_margin, d.right_margin, d.top_margin, d.bottom_margin))):
            raise ValueError("标准图 DWG 回读图幅或打印比例不符")


def _check_blank(work, expected, doc):
    """Bind the new title's two native TEXT cells to this job's cut profile."""
    import ezdxf
    from ezdxf import bbox

    blank = expected["titleBlank"]
    axes = blank["axes"]
    part = expected["part"]
    name = SHEETS[part][1]
    cut = f"cuts/{part.removeprefix('formed_')}.dxf"
    if (blank["cut"] != cut or tuple(axes) != BLANKS[part][1]
            or blank["basis"] != "cut-profile" or len(blank["size"]) != 2):
        raise ValueError(name + "切割料尺寸来源不符")
    bounds = bbox.extents(ezdxf.readfile(work / cut).modelspace())
    if not bounds.has_data or min(bounds.size.x, bounds.size.y) <= 0:
        raise ValueError(name + "缺少有效切割轮廓")
    labels = doc.modelspace().query('TEXT[layer=="TITLE"]')
    edges = doc.modelspace().query('LINE[layer=="TITLE"]')
    checks = []
    for key, axis, recorded in zip(("长度", "宽度"), axes, blank["size"]):
        size = bounds.size[axis]
        text = str(expected["attributes"][key])
        if not math.isclose(size, recorded, abs_tol=1e-5) or not math.isclose(float(text), size, abs_tol=.005001):
            raise ValueError(name + "图签与实际切割尺寸不符：" + key)
        # Use the cell immediately to the right of the field name, not a
        # matching number in the views, BOM or unrelated title fields.
        label, = [e for e in labels if e.dxf.text == key[0]]
        x, y, _ = label.dxf.insert
        borders = sorted({e.dxf.start.x for e in edges
                          if abs(e.dxf.start.x - e.dxf.end.x) < 1e-5 and e.dxf.start.x > x
                          and min(e.dxf.start.y, e.dxf.end.y) < y < max(e.dxf.start.y, e.dxf.end.y)})
        if len(borders) < 2 or not any(
            e.dxf.text == text and borders[0] <= e.dxf.insert.x < e.dxf.align_point.x <= borders[1]
            and abs(e.dxf.insert.y - y) < expected["plotRatio"] for e in labels
        ):
            raise ValueError(name + "图签料尺寸错位或超出格线：" + key)
        checks.append(dict(field=key, actual=float(text), blank=size, tolerance=.005001))
    return dict(titleBlankVerified=True, titleDimensionBasis="cut-profile",
                titleTextFits=True, titleBlankChecks=checks)


def _verify(work, source, returned, expected, signature):
    import ezdxf

    before, after = ezdxf.readfile(source), ezdxf.readfile(returned)
    ratio = expected["plotRatio"]
    _check_plot(after, ratio)
    entities = _geometry(before, signature)
    if not entities or entities != _geometry(after, signature):
        raise ValueError(expected["part"] + " 标准图 DWG 回读几何、图层或标注不符")
    if not any(layer == "VIEW" and not hidden for layer, hidden, *_ in entities):
        raise ValueError(expected["part"] + " 标准图缺少可见实体投影")
    frame = after.modelspace().query('LINE[layer=="FRAME"]')
    titles = {e.dxf.text for e in after.modelspace().query('TEXT[layer=="TITLE"]')}
    number = expected["attributes"]["图纸编号"]
    if len(frame) < 8 or not number or number not in titles:
        raise ValueError("标准图回读缺少图框或工程图号")
    if expected["part"] in SHEETS:
        scale = sheet_scale(expected["part"], ratio)
        attrs = expected["attributes"]
        if attrs.get("图纸比例") != scale or not {scale, attrs.get("标记A"), attrs.get("图纸名称")} <= titles:
            raise ValueError("标准图 DWG 回读图名、版次或打印比例不符")
    elif expected.get("installationTitle"):
        from ae_installation_rules import RATIOS
        if (ratio not in RATIOS or not {f"1:{ratio:g}", expected["attributes"].get("标记A"),
                                        expected["installationTitle"]} <= titles):
            raise ValueError("装配图 DWG 回读图名、版次或打印比例不符")
    elif number in POSITION_PAGES:
        if (ratio not in POSITION_RATIOS
                or not {f"1:{ratio}", expected["attributes"].get("标记A"), POSITION_PAGES[number]} <= titles):
            raise ValueError("装配定位图 DWG 回读图名、版次或打印比例不符")
    proof = dict(roundtripGeometryEqual=True, frameAndTitlePreserved=True, layoutVerified=True,
                 plotRatio=ratio, entities=sum(entities.values()), sheetStyle=STYLE,
                 attributes=expected["attributes"])
    if expected["part"] in BLANKS:
        proof.update(_check_blank(work, expected, after))
    return proof


def _preview_adapter(module, work, sheets):
    # The engine runs build.py via runpy.run_path as a temporary __main__.
    # Its local render_preview delegates to that module's render_svg. Reuse
    # the engine's own caching and file hashing, without re-fitting the A3 SVG.
    build = sys.modules["__main__"]
    if Path(build.__file__).resolve() != Path(module.__file__).resolve().parents[1] / "build.py":
        raise ValueError("标准图预览未进入当前 CAD 生成进程")
    native = build.render_svg

    @wraps(native)
    def render_svg(source, out):
        part = source.stem
        if part not in sheets or source != work / "roundtrip" / f"{part}.dxf":
            return native(source, out)
        info = sheets[part]
        if out != work / "preview" / f"{part}.svg" or info["validation"]["sheetStyle"] != STYLE:
            raise ValueError("标准图预览与本次图纸回读不匹配")
        data = (work / "standard" / f"{part}.svg").read_bytes()
        if (hashlib.sha256(data).hexdigest() != info["standardPreviewHash"]
                or b"<!DOCTYPE" in data or ElementTree.fromstring(data).tag != "{http://www.w3.org/2000/svg}svg"):
            raise ValueError("标准图预览校验失败")
        out.write_bytes(data)

    build.render_svg = render_svg


def adapters(work, request, scene=None):
    """Append after native component, opening and handedness adapters."""
    parts = print_parts(request)
    if not parts:
        return {}
    work = Path(work).resolve()
    records = {}

    def pending(part, components):
        records[part] = components
        return dict(part=part, category=parts[part])

    def incremental(module):
        class StandardSheets(module.Reuse):
            def copy_sheet(self, ident):
                # The legacy fingerprint omits project drawing numbers. Reuse
                # native parts, cuts, projections and all other verified sheets.
                if ident in parts:
                    self.rebuilt_sheets.append(ident)
                    return None
                return super().copy_sheet(ident)
        module.Reuse = StandardSheets

    def references(module):
        native = module.original_sheet
        module.original_sheet = lambda p, ident, keys: None if ident in parts else native(p, ident, keys)

    def modular(module):
        native = module.compose

        @wraps(native)
        def compose(part, p, source, out, components, is_flat=False):
            key = part if part == "assembly" else "formed_" + part
            if not is_flat and key in parts:
                return pending(key, components)
            return native(part, p, source, out, components, is_flat)

        module.compose = compose

    def weld(module):
        native = module.compose

        @wraps(native)
        def compose(ident, p, job, components):
            if ident in parts and parts[ident] == "weld":
                return pending(ident, components)
            return native(ident, p, job, components)

        module.compose = compose

    def blank(module):
        native = module.prepare

        @wraps(native)
        def prepare(p, job, manifest, reused):
            from ae_sheet import compose
            from ae_sheet_plot import write_plots
            from engineering_assembly_layers import LAYER
            import ezdxf

            # Every cut has now passed the normal validator. The legacy title
            # binder must only see sheets that actually contain CAXA attributes.
            sheets = {entry["part"]: entry for entry in manifest if entry["part"] in parts}
            if (job.resolve() != work or sheets.keys() != parts.keys() or records.keys() != parts.keys()
                    or reused.intersection(parts) or print_parts({**request, "parameters": p}) != parts):
                raise ValueError("标准图样板、任务目录或零件清单不匹配")
            native(p, job, [entry for entry in manifest if entry["part"] not in parts], reused)
            # Plot once in delivery order without changing the engine's stable
            # d1/d2/... document IDs or storing the display lists in result.json.
            plan = {part: compose(part, p, work, records[part], request, scene) for part in parts}
            write_plots(work / "standard", [data["sheet"] for data in plan.values()])
            for part, data in plan.items():
                entry = sheets[part]
                if ((data["name"], data["attributes"].get("图纸名称")) != sheet_title(part, request)
                        or data["attributes"]["图纸编号"] != data["number"]
                        or data["attributes"]["图纸比例"] != sheet_scale(part, data["sheet"]["ratio"])
                        or data["ratio"] != data["sheet"]["ratio"]):
                    raise ValueError("标准图图号或比例与图签不符")
                preview = (work / "standard" / f"{part}.svg").read_bytes()
                entry["printHash"] = hashlib.sha256((work / "standard" / f"{part}.pdf").read_bytes()).hexdigest()
                if part == "assembly":
                    entry["bookHash"] = hashlib.sha256((work / "standard/sheets.pdf").read_bytes()).hexdigest()
                entry.update(name=data["name"], attributes=data["attributes"], sheetStyle=STYLE,
                             plotRatio=data["ratio"], holeAnnotations=data.get("holeAnnotations", []),
                             standardPreviewHash=hashlib.sha256(preview).hexdigest(),
                             projectionCheck=data["sheet"]["projectionCheck"])
                if data["sheet"].get("reviewFacts"):
                    entry["reviewFacts"] = data["sheet"]["reviewFacts"]
                if part in BLANKS:
                    entry["titleBlank"] = data["titleBlank"]
                if part in ("assembly", "body_weld"):
                    doc = ezdxf.readfile(work / "drawing" / f"{part}.dxf")
                    count = sum(e.dxf.layer == LAYER for e in doc.modelspace())
                    if count:
                        if not doc.layers.get(LAYER).is_off():
                            raise ValueError("背面孔图层必须默认关闭")
                        entry["oppositeEdges"] = {LAYER: count}
            _preview_adapter(module, work, sheets)

        module.prepare = prepare

    def drawings(module):
        native = module.verify_roundtrip

        @wraps(native)
        def verify(source, returned, expected):
            if expected.get("sheetStyle") == STYLE and expected["part"] in parts:
                return _verify(work, source, returned, expected, module.signature)
            return native(source, returned, expected)

        module.verify_roundtrip = verify

    return {"incremental": incremental, "reference_assets": references, "modular_drawing": modular,
            "weld_drawing": weld, "drawing_blank": blank, "drawings": drawings}
