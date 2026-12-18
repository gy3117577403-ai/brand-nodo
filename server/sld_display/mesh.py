"""Triangle mesh: assembly, welding and validation.

Sits between any decoder and any writer. The saved-mesh path and the
Parasolid path produce different inputs, but both end here, so the writers
never need to know which one ran.

SolidWorks and Parasolid store metres. Everything downstream -- STL by
convention, 3MF by declaration -- works in millimetres, so conversion
happens once, on the way in.
"""

from __future__ import annotations

import math
import struct
from collections import Counter
from dataclasses import dataclass, field

M_TO_MM = 1000.0

# Vertices closer than this are the same point. Tessellators emit each shared
# corner once per face, so without welding every edge looks open.
WELD_TOLERANCE_MM = 1e-6


@dataclass
class Mesh:
    vertices: list[tuple[float, float, float]] = field(default_factory=list)
    triangles: list[tuple[int, int, int]] = field(default_factory=list)

    # ---- construction ----------------------------------------------------

    def add_triangle(self, a, b, c) -> None:
        if len(self.triangles) >= 180000:
            raise ValueError("too many triangles")
        base = len(self.vertices)
        self.vertices.extend([a, b, c])
        self.triangles.append((base, base + 1, base + 2))

    def add_quad_strip(self, quad) -> None:
        """Add a 4-vertex face stored as a triangle strip.

        SolidWorks emits planar quads in grid order -- (0,1,2,3) walks two
        rows -- so the triangles are (0,1,2) and (2,1,3), not a fan. Getting
        this wrong produces a bow-tie and flips one normal.
        """
        p0, p1, p2, p3 = quad
        self.add_triangle(p0, p1, p2)
        self.add_triangle(p2, p1, p3)

    @classmethod
    def from_metres(cls, triangles_m) -> "Mesh":
        mesh = cls()
        for tri in triangles_m:
            mesh.add_triangle(*[tuple(c * M_TO_MM for c in p) for p in tri])
        return mesh

    # ---- cleanup ---------------------------------------------------------

    def weld(self, tolerance: float = WELD_TOLERANCE_MM) -> "Mesh":
        """Merge coincident vertices and drop degenerate triangles.

        Quantising to a grid is O(n) where pairwise comparison is O(n^2);
        at these tolerances the difference in result is nil and the
        difference in runtime is minutes.
        """
        if tolerance <= 0:
            return self

        inv = 1.0 / tolerance
        index: dict[tuple[int, int, int], int] = {}
        remap: list[int] = []
        merged: list[tuple[float, float, float]] = []

        for v in self.vertices:
            key = (round(v[0] * inv), round(v[1] * inv), round(v[2] * inv))
            got = index.get(key)
            if got is None:
                got = len(merged)
                index[key] = got
                merged.append(v)
            remap.append(got)

        tris = []
        for a, b, c in self.triangles:
            ra, rb, rc = remap[a], remap[b], remap[c]
            if ra != rb and rb != rc and ra != rc:
                tris.append((ra, rb, rc))

        self.vertices = merged
        self.triangles = tris
        return self

    # ---- measurement -----------------------------------------------------
