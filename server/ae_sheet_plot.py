"""Plot the exact same paper-space geometry to SVG and true-size PDF in the CAD worker."""

from collections import defaultdict
from contextlib import nullcontext
from functools import lru_cache
from io import BytesIO
import re

from ezdxf.fonts import fonts
from matplotlib import rc_context
from matplotlib.backends.backend_pdf import PdfPages
from matplotlib.figure import Figure
from matplotlib.font_manager import FontProperties
from matplotlib.path import Path
from matplotlib.patches import PathPatch
from matplotlib.textpath import TextPath
from matplotlib.transforms import Affine2D

from engineering_assembly_layers import LAYER as OPPOSITE

PT = 72 / 25.4
DASH = {"CENTER": (8, 1, .6, 1), "HIDDEN": (2.5, 1), OPPOSITE: (2.5, 1)}


@lru_cache(maxsize=1)
def _face():
    # configure_preview_fonts maps YaHei to the verified CJK font on Linux.
    face = fonts.font_manager.get_ttf_font("msyh.ttc")
    return FontProperties(fname=face.reader.file.name), face.getBestCmap()


@lru_cache(maxsize=512)
def _label(text):
    face, cmap = _face()
    if any(ord(c) not in cmap for c in text):
        raise ValueError("图签或标注缺少字形，无法输出完整工程图")
    outline = TextPath((0, 0), text, size=10, prop=face, usetex=False)
    return outline, outline.get_extents()


def _path(item):
    if item["op"] == "text":
        outline, bounds = _label(item["text"])
        # Keep the measured cell and the baseline angle even when the platform's
        # CJK font differs. Vector outlines need no fonts on the receiving PC.
        transform = (Affine2D().translate(-bounds.xmin, -bounds.ymin)
                     .scale(item["width"] / bounds.width, -item["height"] / bounds.height)
                     .rotate_deg(item.get("angle", 0)).translate(item["x"], item["y"]))
        return transform.transform_path(outline)
    if item["op"] == "circle":
        return Path.circle((item["cx"], item["cy"]), item["r"])
    points, codes = [], []
    for cmd, *coords in item["d"]:
        if cmd == "Z":
            points.append((0, 0))
            codes.append(Path.CLOSEPOLY)
        else:
            code = {"M": Path.MOVETO, "L": Path.LINETO, "C": Path.CURVE4}[cmd]
            points.extend(zip(coords[::2], coords[1::2]))
            codes.extend([code] * (len(coords) // 2))
    return Path(points, codes)


def _figure(sheet):
    width, height = sheet["width"], sheet["height"]
    fig = Figure(figsize=(width / 25.4, height / 25.4), dpi=72, facecolor="white")
    transform = Affine2D().scale(1 / width, -1 / height).translate(0, 1) + fig.transFigure
    lines = defaultdict(list)
    for item in sheet["items"]:
        layer, op = item["layer"], item["op"]
        pen = item.get("lw", .2) if op != "text" and item.get("stroke", True) else 0
        fill = op == "text" or item.get("fill", False)
        lines[(layer, pen, fill)].append(_path(item))
    through = []
    for (layer, pen, fill), paths in lines.items():
        dash = DASH.get(layer)
        style = (0, tuple(v * PT for v in dash)) if dash else "solid"
        patch = PathPatch(Path.make_compound_path(*paths), facecolor="black" if fill else "none",
                          edgecolor="black" if pen else "none", transform=transform, lw=pen * PT,
                          linestyle=style, capstyle="butt", joinstyle="round", clip_on=False)
        fig.add_artist(patch)
        if layer == OPPOSITE:
            through.append(patch)
            patch.set_visible(False)
    return fig, through


def _svg(fig, path):
    buffer = BytesIO()
    fig.savefig(buffer, format="svg", metadata={"Date": None})
    # The isolated workbench viewer deliberately rejects DTDs and external references.
    data = re.sub(br'<!DOCTYPE svg PUBLIC[^>]*>', b'', buffer.getvalue(), count=1)
    if b"<image " in data or b"<!DOCTYPE" in data:
        raise ValueError("标准图预览含非矢量资源")
    path.write_bytes(data)


def write_plots(directory, sheets, *, combined=True):
    directory.mkdir(exist_ok=True)
    settings = {"svg.hashsalt": "nodo-engineering", "path.simplify": False, "text.parse_math": False,
                "lines.scale_dashes": False, "savefig.bbox": None, "path.snap": False}
    meta = {"Creator": "NODO", "Title": "AE 工程核对图", "CreationDate": None}
    with rc_context(settings), (PdfPages(directory / "sheets.pdf", metadata=meta) if combined else nullcontext()) as book:
        for sheet in sheets:
            key = sheet["key"]
            fig, through = _figure(sheet)
            _svg(fig, directory / f"{key}.svg")
            fig.savefig(directory / f"{key}.pdf", metadata={**meta, "Title": sheet["title"]["number"]})
            if book is not None:
                book.savefig(fig)
            if through:
                for patch in through:
                    patch.set_visible(True)
                _svg(fig, directory / f"{key}-hidden.svg")
            fig.clear()
