"""Landscape A4 presentation for native engineering drawings."""

from hashlib import sha256
from pathlib import Path
import math
import subprocess
import sys
import tempfile
import threading
import xml.etree.ElementTree as xml

A4 = (297, 210)
STYLE = "landscape-a4-1"
SVG = "{http://www.w3.org/2000/svg}svg"
CACHE_LIMIT = 12 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS engineering_drawing_a4_previews(
    cache_key TEXT PRIMARY KEY,
    drawing_token TEXT REFERENCES engineering_drawing_jobs(token) ON DELETE CASCADE,
    content BLOB NOT NULL
);
"""
render_lock = threading.Lock()


def is_landscape_a4(data):
    if len(data) > CACHE_LIMIT or b"<!DOCTYPE" in data:
        return False
    try:
        root = xml.fromstring(data)
        _, _, width, height = map(float, root.get("viewBox", "").split())
        return (root.tag == SVG and root.get("width") == "297mm" and root.get("height") == "210mm"
                and height > 0 and math.isclose(width / height, A4[0] / A4[1], rel_tol=2e-5))
    except (ValueError, xml.ParseError):
        return False


def convert(legacy, dwg):
    if legacy is None or not (legacy / "scripts/draw/worker.py").is_file():
        raise ValueError("尚未配置旧版 CAD 图纸资源")
    with tempfile.TemporaryDirectory(prefix="nodo-a4-sheet-") as directory:
        work = Path(directory)
        (work / "source.dwg").write_bytes(dwg)
        command = ["uv", "tool", "run", "--offline", "--no-config", "--managed-python", "--python", "3.13",
                   "--from", "cadgen==0.7.26", "python", "-I", "-B", str(Path(__file__).resolve()),
                   str(legacy), str(work)]
        try:
            subprocess.run(command, cwd=work, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=46,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except subprocess.SubprocessError as error:
            raise ValueError("旧版 CAD 预览转换失败") from error
        return (work / "a4.svg").read_bytes()


def preview(db, legacy, original, dwg, *, drawing_token=None):
    if is_landscape_a4(original):
        return original
    native = dwg()
    key = f"{STYLE}:{drawing_token or 'basis'}:{sha256(native).hexdigest()}"
    with render_lock:
        cached = db.execute("SELECT content FROM engineering_drawing_a4_previews WHERE cache_key=?", (key,)).fetchone()
        if cached:
            return cached["content"]
        sheet = convert(legacy, native)
        if not is_landscape_a4(sheet):
            raise ValueError("预览未生成完整的横版 A4 图纸")
        with db:
            db.execute(
                """INSERT OR IGNORE INTO engineering_drawing_a4_previews
                   SELECT ?,?,? WHERE ? IS NULL OR EXISTS(
                       SELECT 1 FROM engineering_drawing_jobs WHERE token=?
                   )""",
                (key, drawing_token, sheet, drawing_token, drawing_token),
            )
        return sheet


def render(source, target):
    import ezdxf
    from ezdxf import bbox
    from ezdxf.addons.drawing import Frontend, RenderContext, layout, recorder, svg
    from ezdxf.addons.drawing.config import BackgroundPolicy, ColorPolicy, Configuration
    from ezdxf.addons.drawing.properties import BackendProperties
    from ezdxf.math import BoundingBox2d, Matrix44, Vec2

    from cad_details import normalize
    from flat_style import LAYOUT, render as render_flat

    doc = ezdxf.readfile(source)
    if LAYOUT in doc.layouts:
        render_flat(source, target)
        return

    normalize(doc)
    for style in doc.styles:
        style.dxf.font = "msyh.ttc"
        if style.has_extended_font_data:
            style.discard_extended_font_data()

    model = doc.modelspace()
    inserts = list(model.query("INSERT"))
    frame = [entity for entity in inserts if entity.dxf.name.startswith("$CAXA_FRAME")]
    title = [entity for entity in inserts if entity.dxf.name.startswith("$CAXA_TITLE")]
    bounds = bbox.extents(frame)
    portrait = bounds.has_data and bounds.size.x < bounds.size.y

    def draw(predicate=None):
        native = recorder.Recorder()
        config = Configuration(background_policy=BackgroundPolicy.WHITE, color_policy=ColorPolicy.BLACK)
        Frontend(RenderContext(doc), native, config=config).draw_layout(model, filter_func=predicate)
        return native.player()

    def place(player, rect, *, align_right=False):
        extent = player.bbox()
        if not extent.has_data:
            return
        left, bottom, right, top = rect
        width, height = extent.size
        scale = min((right - left) / max(width, 1e-6), (top - bottom) / max(height, 1e-6))
        x = right - width * scale if align_right else (left + right - width * scale) / 2
        y = (top + bottom - height * scale) / 2
        player.transform(Matrix44.chain(
            Matrix44.translate(-extent.extmin.x, -extent.extmin.y, 0),
            Matrix44.scale(scale, scale, 1),
            Matrix44.translate(x, y, 0),
        ))
        player.replay(output)

    output = svg.SVGBackend()
    if portrait:
        body = draw(lambda entity: entity not in frame and entity not in title)
        box = body.bbox()
        side_title = bool(title and box.has_data and box.size.x <= box.size.y * .9)
        if side_title:
            place(body, (11, 12, 184, 198))
            place(draw(lambda entity: entity in title), (184, 11, 286, 53), align_right=True)
        else:
            place(body, (11, 55 if title else 12, 286, 198))
            if title:
                place(draw(lambda entity: entity in title), (166, 11, 286, 51), align_right=True)
        corners = [Vec2(7, 7), Vec2(290, 7), Vec2(290, 203), Vec2(7, 203), Vec2(7, 7)]
        output.draw_solid_lines(zip(corners, corners[1:]), BackendProperties(color="#343a40", lineweight=.18))
    else:
        place(draw(), (6, 6, 291, 204))

    canvas = output.get_xml_root_element(
        layout.Page(*A4, layout.Units.mm), settings=layout.Settings(fit_page=False, scale=1),
        render_box=BoundingBox2d([(0, 0), A4]),
    )
    canvas.set("data-paper-layout", "landscape-a4")
    canvas.set("data-frame", "reflowed" if portrait else "original")
    target.write_bytes(xml.tostring(canvas, encoding="utf-8", xml_declaration=True))


def main(legacy, work):
    engine = legacy / ".nodo-draw/engineering/ae-cabinet/src"
    sys.path[:0] = [str(legacy / "scripts/draw"), str(engine)]
    from worker import convert_hole_dwg

    native = convert_hole_dwg(work / "source.dwg", work)
    render(native, work / "a4.svg")


if __name__ == "__main__":
    main(*(Path(value).resolve() for value in sys.argv[1:]))
