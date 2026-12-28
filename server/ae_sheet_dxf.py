"""Editable model-space DXF from a sheet in paper mm (top left, y down)."""

import math
import re

import ezdxf
from ezdxf import path as geometry, units
from ezdxf.enums import TextEntityAlignment
from ezdxf.lldxf import const


_FONT_STYLE = "NODO_CJK"
_ISO_SIZES = {(841, 1189): "A0", (594, 841): "A1", (420, 594): "A2",
              (297, 420): "A3", (210, 297): "A4"}


def _number(value, positive=False):
    n = float(value)
    if not math.isfinite(n) or (positive and n <= 0):
        raise ValueError(f"Invalid drawing measurement: {value!r}")
    return n


def _plot_settings(doc, width, height, ratio):
    """Custom model plot and a paper layout with one scale-locked viewport."""
    model = doc.modelspace()
    size = width * ratio, height * ratio
    center = size[0] / 2, size[1] / 2
    model.reset_limits((0, 0), size)
    model.reset_extents((0, 0, 0), (*size, 0))
    doc.header["$EXTMIN"] = (0, 0, 0)
    doc.header["$EXTMAX"] = (*size, 0)
    doc.set_modelspace_vport(height=max(size[1], size[0] * .75) * 1.05, center=center)

    paper = doc.layout()
    iso = _ISO_SIZES.get(tuple(sorted((width, height))))
    media = f"ISO_full_bleed_{iso}" if iso else "NODO"
    doc.layers.add("VIEWPORTS", plot=False)
    paper.page_setup(size=(width, height), name=media, scale=(1, 1))
    paper.set_plot_type(5)
    paper.reset_extents((0, 0, 0), (width, height, 0))
    paper.add_viewport(
        center=(width / 2, height / 2), size=(width, height),
        view_center_point=center, view_height=size[1],
        dxfattribs={"flags": const.VSF_VIEWPORT_ZOOM_LOCKING},
    )
    # Modelspace otherwise retains the default printer's 7.5 / 20 mm margins.
    for setting in ("plot_configuration_file", "paper_size", "paper_width",
                    "paper_height", "plot_paper_units", "plot_rotation",
                    "left_margin", "right_margin", "top_margin", "bottom_margin"):
        model.dxf.set(setting, paper.dxf.get(setting))
    model.dxf.scale_numerator = 1
    model.dxf.scale_denominator = ratio
    model.set_plot_window((0, 0), size)
    for layout in (model, paper):
        layout.use_standard_scale(False)
        layout.print_lineweights(True)
        layout.scale_lineweights(False)


def _paths(commands, point):
    """Keep each subpath separate so hatch islands and open strokes survive."""
    path = None
    for command, *coords in commands:
        if command == "M":
            if path:
                yield path
            path = geometry.Path(point(*coords))
        elif path is None:
            raise ValueError("Drawing path must begin with M")
        elif command == "L":
            end = point(*coords)
            if end != path.end:
                path.line_to(end)
        elif command == "C":
            x1, y1, x2, y2, x, y = coords
            path.curve4_to(point(x, y), point(x1, y1), point(x2, y2))
        elif command == "Z" and not coords:
            path.close()
        else:
            raise ValueError(f"Unsupported drawing command: {command}")
    if path:
        yield path


def _draw_path(layout, item, point, attrs):
    paths = list(_paths(item["d"], point))
    if item.get("stroke", True):
        for path in paths:
            start = path.start
            for segment in path:
                if segment.type == geometry.Command.LINE_TO:
                    layout.add_line(start, segment.end, dxfattribs=attrs)
                else:
                    # A clamped cubic with four controls is the exact Bezier.
                    controls = start, segment.ctrl1, segment.ctrl2, segment.end
                    layout.add_open_spline(controls, degree=3, dxfattribs=attrs)
                start = segment.end
    if item.get("fill"):
        # HATCH closes open boundaries implicitly. Do this after stroking.
        geometry.render_hatches(layout, paths, dxfattribs=attrs)


def _draw_text(layout, item, point, ratio, attrs):
    text = item["text"]
    if not text:
        return
    if any(ch in text for ch in "\r\n\0"):
        raise ValueError("TEXT requires one baseline per item")
    start = point(item["x"], item["y"])
    angle = -_number(item.get("angle", 0))
    length = _number(item["width"], positive=True) * ratio
    end = start + ezdxf.math.Vec3.from_deg_angle(angle, length)
    entity = layout.add_text(
        text, height=_number(item["height"], positive=True) * ratio,
        rotation=angle, dxfattribs={**attrs, "style": _FONT_STYLE},
    )
    entity.set_placement(start, end, align=TextEntityAlignment.FIT)


def write_dxf(sheet, path):
    """Write a UTF-8 R2018 DXF. Geometry scales by ratio, pen widths stay in mm."""
    width = _number(sheet["width"], positive=True)
    height = _number(sheet["height"], positive=True)
    ratio = _number(sheet["ratio"], positive=True)
    doc = ezdxf.new("R2018", units=units.MM)
    _plot_settings(doc, width, height, ratio)
    doc.styles.add(_FONT_STYLE, font="msyh.ttc").set_extended_font_data("Microsoft YaHei")
    model = doc.modelspace()
    groups = {}
    for name, pattern in (("HIDDEN", [2.5, -1.0]), ("CENTER", [8, -1, .6, -1]),
                          ("REFERENCE_OPPOSITE_HIDDEN", [2.5, -1.0])):
        pattern = [v * ratio for v in pattern]
        doc.linetypes.add("AE_" + name, [sum(map(abs, pattern)), *pattern])
        layer = doc.layers.add(name, color=7, linetype="AE_" + name)
        if name == "REFERENCE_OPPOSITE_HIDDEN":
            layer.off()

    def point(x, y):
        # DWG serialisation can move a binary float across a decimal tie at
        # fractional scales. Emit the drawing at the native verifier's 5-place
        # precision so both endpoints of a shared edge survive the round trip.
        return ezdxf.math.Vec3(round(_number(x) * ratio, 5), round((height - _number(y)) * ratio, 5))

    for item in sheet["items"]:
        group = item.get("group")
        if group and group not in groups:
            label = re.sub(r"[^\w.-]+", "_", str(group))[:120]
            name = f"NODO_{len(groups) + 1:02d}_{label}"
            groups[group] = doc.blocks.new(name)
            model.add_blockref(name, (0, 0))
        target = groups.get(group, model)

        layer = item["layer"]
        if layer not in doc.layers:
            doc.layers.add(layer, color=7)
        pen = _number(item.get("lw", .25)) * 100
        if pen < 0:
            raise ValueError("Negative drawing lineweight")
        weight = min(const.VALID_DXF_LINEWEIGHTS, key=lambda n: abs(n - pen))
        attrs = {"layer": layer, "lineweight": weight}
        op = item["op"]
        if op == "path":
            _draw_path(target, item, point, attrs)
        elif op == "circle":
            center = point(item["cx"], item["cy"])
            radius = _number(item["r"], positive=True) * ratio
            if item.get("fill"):
                hatch = target.add_hatch(color=const.BYLAYER, dxfattribs=attrs)
                hatch.paths.add_edge_path().add_arc(center, radius)
            if item.get("stroke", True):
                target.add_circle(center, radius, dxfattribs=attrs)
        elif op == "text":
            _draw_text(target, item, point, ratio, attrs)
        else:
            raise ValueError(f"Unsupported drawing operation: {op}")
    doc.saveas(path)
