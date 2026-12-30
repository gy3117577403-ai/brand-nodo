"""Explicit numeric transport, shared by both sides of the publishing boundary."""
import base64
import io
import math
import re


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


def display_name(value, limit, empty=False):
    require(type(value) is str and len(value) <= limit and (value.strip() or empty))
    require(re.fullmatch(r"[\u3400-\u9fffA-Za-z0-9（）() 、·-]*", value))
    require(not re.search(
        r"报价|价格|金额|造价|成本|利润|折扣|单价|总价|底价|税率|含税|内部|客户编号|订单号|联系人|电话|微信|人民币|美元|元整|折让|物料编码|"
        r"[零一二三四五六七八九十百千万亿\d]\s*元|\d{5}|(?:^|[^A-Z])(?:S|PO|HT|SO)[ -]*\d{2,}|"
        r"CNY|RMB|USD|PRICE|COST|BOM|PROFIT|DISCOUNT|[A-Z]{2,}\d+[A-Z]\d+", value, re.I))
    return value.strip()


def picture(data, width, height, clean):
    prefix = "data:image/jpeg;base64,"
    limit = 1600000 if width == 1600 else 440000 if width == 720 else 30000
    require(isinstance(data, str) and len(data) < limit and data.startswith(prefix))
    raw = base64.b64decode(data[len(prefix):], validate=True)
    require(raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9"))
    # The office decodes into a fresh pixel buffer before sending anything.
    # No EXIF, comments, source file name, embedded thumbnail or extra streams.
    if clean:
        from PIL import Image
        try:
            with Image.open(io.BytesIO(raw), formats=["JPEG"]) as im:
                require(0 < im.width <= width and 0 < im.height <= height)
                require(width == 720 or im.size == (width, height))
                image = im.convert("RGB")
                image.info.clear()
                output = io.BytesIO()
                image.save(output, format="JPEG", quality=92)
                raw = output.getvalue()
        except (OSError, Image.DecompressionBombError) as exc:
            raise ValueError("Invalid image") from exc
    result = prefix + base64.b64encode(raw).decode("ascii")
    require(len(result) < limit)
    return result


def gallery(info, assets, *, clean=False):
    require(type(info) is dict and set(info) == {"v", "title", "mark", "brand", "contact", "permissions", "products"})
    require(type(info["v"]) is int and info["v"] == 2)
    products = info["products"]
    require(type(products) is list and 1 <= len(products) <= 10)
    require(type(assets) is list and 1 <= len(assets) <= len(products))
    brand, card = info["brand"], info["contact"]
    if brand is not None:
        require(type(brand) is dict and set(brand) == {"company", "logo"})
        brand = {"company": display_name(brand["company"], 24, True),
                 "logo": "" if brand["logo"] == "" else picture(brand["logo"], 720, 720, clean)}
        require(brand["company"] or brand["logo"])
    if card is not None:
        require(type(card) is dict and set(card) == {"name", "phone", "wechat", "qr"})
        require(re.fullmatch(r"(?:\+?[0-9][0-9 -]{4,21}[0-9])?", card["phone"]))
        require(re.fullmatch(r"(?:[a-zA-Z0-9_-]{5,24})?", card["wechat"]))
        card = {"name": display_name(card["name"], 16), "phone": card["phone"], "wechat": card["wechat"],
                "qr": "" if card["qr"] == "" else picture(card["qr"], 720, 720, clean)}
        require(card["phone"] or card["wechat"] or card["qr"])
    safe, sheets = [], []
    for asset in assets:
        require(type(asset) is dict and set(asset) == {"mesh", "views", "thumb"})
        require(type(asset["views"]) is list and len(asset["views"]) == 4)
        sheets.append({"mesh": sanitize(asset["mesh"]), "thumb": picture(asset["thumb"], 128, 96, clean),
                       "views": [picture(v, 1600, 1200, clean) for v in asset["views"]]})
    for item in products:
        require(type(item) is dict and set(item) == {"name", "slot", "features", "spots", "metal", "size", "door", "partial"})
        slot, features, metal = item["slot"], item["features"], item["metal"]
        require(type(slot) is int and 0 <= slot < len(sheets))
        mesh = sheets[slot]["mesh"]
        require(type(metal) is int and 0 <= metal <= 5)
        require(type(features) is list and len(features) <= 10)
        integers(features, len(features), 0, 9)
        require(len(set(features)) == len(features))
        spots = item["spots"]
        require(type(spots) is list and len(spots) == len(features))
        for ident, spot in zip(features, spots):
            integers(spot, 5, -30000, 30000)
            require(spot[0] == ident and any(part[0] == spot[1] for part in mesh["parts"]))
        require(type(item["size"]) is list and len(item["size"]) == 3)
        require(all(type(x) in (int, float) and round(x, 2) == y for x, y in zip(item["size"], mesh["size"])))
        require(item["door"] == mesh["door"] and item["partial"] is mesh["partial"])
        safe.append(dict(name=display_name(item["name"], 22), slot=slot, features=features, spots=spots, metal=metal,
                         size=mesh["size"], door=mesh["door"], partial=mesh["partial"]))
    require({item["slot"] for item in safe} == set(range(len(sheets))))
    return {"v": 2, "title": display_name(info["title"], 30), "mark": display_name(info["mark"], 24, True),
            "brand": brand, "contact": card, "permissions": integers(info["permissions"], 3, 0, 2),
            "products": safe}, sheets
