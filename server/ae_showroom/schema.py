"""Explicit numeric transport, shared by both sides of the publishing boundary."""
import math


def require(condition):
    if not condition:
        raise ValueError("Invalid display data")


def integers(values, count, lower, upper):
    require(type(values) is list and len(values) == count)
    require(all(type(x) is int and lower <= x <= upper for x in values))
    return values


def sanitize(data):
    require(type(data) is dict and set(data) == {"v", "size", "door", "partial", "motion", "parts"})
    require(type(data["v"]) is int and data["v"] == 1)
    require(type(data["partial"]) is bool)
    size = data["size"]
    require(isinstance(size, list) and len(size) == 3)
    require(all(type(x) in (int, float) and math.isfinite(x) and 1 <= x <= 15000 for x in size))
    door = data["door"]
    require(type(door) is int and door in (0, 1, 2))
    motion = data["motion"]
    require(type(motion) is list and len(motion) == 7)
    for index, row in enumerate(motion):
        integers(row, 6, -60000, 60000)
        require(abs(row[2]) <= (180 if index in (1, 2) else 0))
    parts = data["parts"]
    require(type(parts) is list and 2 <= len(parts) <= 28)
    seen = set()
    total = triangles = 0
    for chunk in parts:
        require(type(chunk) is list and len(chunk) == 4)
        layer, tone, vertices, indices = chunk
        require(type(layer) is int and 0 <= layer < 7 and type(tone) is int and 0 <= tone <= 3)
        require((layer, tone) not in seen)
        seen.add((layer, tone))
        require(isinstance(vertices, list) and len(vertices) >= 9 and len(vertices) % 3 == 0)
        require(isinstance(indices, list) and len(indices) >= 3 and len(indices) % 3 == 0)
        total += len(vertices) // 3
        triangles += len(indices) // 3
        require(total <= 180000 and triangles <= 300000)
        integers(vertices, len(vertices), -30000, 30000)
        integers(indices, len(indices), 0, len(vertices) // 3 - 1)
    actual = {part[0] for part in parts}
    require(0 in actual and (1 in actual or 2 in actual))
    if door == 2:
        require({1, 2} <= actual)
    return {"v": 1, "size": [round(v, 2) for v in size], "door": door,
            "partial": data["partial"], "motion": motion, "parts": parts}
