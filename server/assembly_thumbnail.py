"""Small, read-only isometric covers for quote options without a catalog PNG."""

import colorsys
from functools import lru_cache
from io import BytesIO
import json
import math
from threading import Lock

from mount_base_rule import current_mesh
from workspace_common import Problem


_render_lock = Lock()
_shades = [tuple(round(255 * c) for c in colorsys.hls_to_rgb(211 / 360, .34 + .49 * i / 100, .19))
           for i in range(101)]


def render(path, asset):
    # A single conversion at a time bounds peak memory in the threaded workbench.
    # Keys contain only file identity. The cache never retains the model itself.
    try:
        stat = path.stat()
        if stat.st_size > 24 * 1024 * 1024:
            return None
        with _render_lock:
            return _png(path, asset, stat.st_mtime_ns, stat.st_size)
    except (ImportError, OSError, ValueError, TypeError, KeyError, IndexError, ArithmeticError, RecursionError, Problem):
        return None


@lru_cache(maxsize=32)
def _png(path, asset, modified, size):
    from PIL import Image, ImageDraw

    # Match project() in mount-directory-parts.tsx, including the technical
    # viewer's corrected geometry, depth order, and two-sided lighting.
    parts = json.loads(current_mesh(asset, path.read_bytes()))["parts"]
    if (len(parts) > 512 or sum(len(p["vertices"]) for p in parts) > 250000
            or sum(len(p["triangles"]) for p in parts) > 180000):
        return None
    faces = []
    left = top = math.inf
    right = bottom = -math.inf
    for part in parts:
        points = []
        for x, y, z in part["vertices"]:
            u, v = (x + y) * .707, (x - y) * .408 - z * .816
            points.append((u, v, (x - y + z) * .577))
            left, right = min(left, u), max(right, u)
            top, bottom = min(top, v), max(bottom, v)
        for i, j, k in part["triangles"]:
            if min(i, j, k) < 0:
                return None
            a, b, c = points[i], points[j], points[k]
            x, y, z = b[0] - a[0], b[1] - a[1], b[2] - a[2]
            u, v, w = c[0] - a[0], c[1] - a[1], c[2] - a[2]
            nx, ny, nz = y * w - z * v, z * u - x * w, x * v - y * u
            if not nz:
                continue
            light = abs(nx * .32 + ny * .7 - nz * .63) / math.hypot(nx, ny, nz)
            faces.append((a[2] + b[2] + c[2], _shades[round(light * 100)], a, b, c))
    if not faces:
        return None
    scale = 330 / max(.01, right - left, bottom - top)
    dx, dy = 184 - scale * (left + right) / 2, 184 - scale * (top + bottom) / 2
    image = Image.new("RGBA", (368, 368))
    draw = ImageDraw.Draw(image)
    faces.sort(key=lambda face: face[0])
    for _, shade, a, b, c in faces:
        draw.polygon([(dx + scale * x, dy + scale * y) for x, y, _ in (a, b, c)], fill=shade)
    output = BytesIO()
    image.resize((184, 184), Image.Resampling.LANCZOS).save(output, format="PNG")
    return output.getvalue()
