"""CAXA drawing frame, title and weld table, in paper mm from the top left."""


class _Paper:
    def __init__(self, sheet):
        width, height = sheet["width"], sheet["height"]
        if (width, height) != (420, 297):
            raise ValueError("工程样板统一使用横向 A3")
        self.width = width
        from ae_sheet_bridge import SHEETS
        self.engineering = sheet.get("key") in SHEETS or sheet.get("key") == "position"
        self.items = []
        self.layer = "FRAME"
        self.pen, self.fine, self.axis = .35, .18, .60

    def line(self, x1, y1, x2, y2, lw=None):
        self.items.append(dict(op="path", layer=self.layer, lw=(lw or self.pen),
                               fill=False, stroke=True,
                               d=[["M", x1, y1], ["L", x2, y2]]))

    def label(self, cx, cy, text, height, limit, *, left=False):
        """Fit to a cell without clipping long part numbers or changing the text."""
        if not text:
            return
        units = sum(.30 if c in ".: ()" else .49 if c.isascii() else .74 for c in text)
        if self.engineering and self.layer in ("TITLE", "BOM"):
            height = max(height, 3.5)
            # Allow full-width references and quantities wherever the original
            # cell permits. Keep column borders, revision and dimension cells.
            units = sum(.30 if ch in ".: ()" else .57 if ch.isascii() else .88 for ch in text)
        width = min(limit, height * units)
        x, y = cx if left else cx - width / 2, cy + height / 2
        self.items.append(dict(op="text", layer=self.layer, x=x, y=y, text=text,
                               height=height, width=width, angle=0,
                               lw=self.fine, fill=True, stroke=False))


def logo_box(sheet):
    """Reserved brand cell (left, top, right, bottom), in physical paper coordinates."""
    p = _Paper(sheet)
    return p.width - 55, 276, p.width - 5, 292


def _border(p):
    w = p.width
    cols, rows = 8, 6
    for x, y, r, b in ((0, 0, w, 297), (25, 5, w - 5, 292)):
        p.line(x, y, r, y)
        p.line(r, y, r, b)
        p.line(r, b, x, b)
        p.line(x, b, x, y)
    p.line(20, 0, 20, 227)

    for i in range(cols):
        x = w * i / cols
        mid = x + w / (2 * cols)
        p.label(mid + (10 if not i else 0), 2.5, str(i + 1), 3.4, 2)
        p.label(mid, 294.5, str(i + 1), 3.4, 2)
        if i:
            center = i * 2 == cols
            pen = p.axis if center else p.fine
            p.line(x, 0, x, 7 if center else 5, pen)
            p.line(x, 297, x, 290 if center else 292, pen)
    # The filing register replaces the lower zones on the binding edge only.
    right = [i * 297 / rows for i in range(rows + 1)]
    left = right[:5] + [227]
    for edge, inner, breaks in ((20, 25, left), (w, w - 5, right)):
        for i, (top, bottom) in enumerate(zip(breaks, breaks[1:])):
            p.label((edge + inner) / 2, (top + bottom) / 2, chr(65 + i), 3.4, 2)
            if top == 148.5:
                p.line(edge, top, inner + (2 if edge == 20 else -2), top, p.axis)
            elif top:
                p.line(edge, top, inner, top, p.fine)

    for y in (227, *range(237, 293, 5)):
        p.line(0, y, 25, y)
    p.line(12.5, 282, 12.5, 292)
    gap = 2.3 if p.engineering else 2
    for y, text in ((232-gap, "借  (通)  用"), (232+gap, "件   登   记"), (244.5, "旧底图总号"),
                    (254.5, "底 图 总 号"), (264.5, "签    字"), (274.5, "日    期")):
        p.label(12.5, y, text, 3.1, 16)
    p.label(6.25, 284.5, "档案员", 3.1, 10)
    p.label(18.75, 284.5, "日期", 3.1, 10)


def _title(p, title, ratio):
    p.layer = "TITLE"
    x = p.width - 185
    # 180 x 56 title block. The right and bottom edges coincide with the frame.
    p.line(x, 236, x + 180, 236)
    if x > 25:
        p.line(x, 236, x, 292)
    for dx in (52, 64, 80, 130):
        p.line(x + dx, 236, x + dx, 292)
    for y in (243, 250, 257, 264, 271, 278, 285):
        p.line(x, y, x + (130 if y in (257, 264) else 80), y)
    for dx in (10, 20, 36):
        p.line(x + dx, 236, x + dx, 264)
    for dx in (12, 24, 40):
        p.line(x + dx, 264, x + dx, 292)
    for dx, text, width in ((5, "标记", 9), (15, "处数", 9), (28, "分区", 15),
                            (44, "更改文件号", 14.8), (58, "签名", 11), (72, "年、月、日", 14.8)):
        p.label(x + dx, 260.5, text, 4.45, width)
    for dx, y, text in ((6, 267.5, "设计"), (6, 281.5, "审核"), (6, 288.5, "工艺"),
                        (46, 267.5, "标准化"), (46, 288.5, "批准")):
        p.label(x + dx, y, text, 4.45, 10.5)

    p.label(x + 5, 253.5, title.get("revision"), 3.2, 8)
    p.label(x + 44, 253.5, title.get("change"), 3.2, 14)
    if title.get("plateWeight"):
        p.label(x + 105, 243, title.get("material"), 5.3, 48)
        p.label(x + 105, 251.5, f"板件净重 {title['plateWeight']} kg", 3.6, 48)
    else:
        p.label(x + 105, 246.5 if title.get("stage") else 250, title.get("material"), 6.6, 48)
    cuts = (80, 88.3, 96.65, 105, 113.35, 121.7, 130)
    for dx in cuts[1:-1]:
        p.line(x + dx, 257, x + dx, 264)
    for i, (name, key) in enumerate((("长", "length"), ("宽", "width"), ("厚", "thickness"))):
        a, b, c = cuts[2 * i:2 * i + 3]
        p.label(x + (a + b) / 2, 260.5, name, 4.45, 7)
        p.label(x + (b + c) / 2, 260.5, title.get(key), 3.5, c - b - 1)
    for y in (274, 283):
        p.line(x + 80, y, x + 130, y)
    for dx in (106, 118):
        p.line(x + dx, 264, x + dx, 283)
    for dx in (86.5, 93, 99.5):
        p.line(x + dx, 274, x + dx, 283)
    for dx, text in ((93, "阶段标记"), (124, "比例")):
        p.label(x + dx, 269, text, 4.45, 22)
    if title.get("stage"):
        p.label(x + 112, 269, "重量 kg", 3.5, 10.8)
    else:
        p.label(x + 112, 269, "重量", 4.45, 22)
    for i, ch in enumerate(title.get("stage", "")):
        p.label(x + 83.25 + 6.5*i, 278.5, ch, 3.7, 5.5)
    p.label(x + 112, 278.5, title.get("weight"), 3.5, 10.8)
    p.label(x + 124, 278.5, title.get("scale", f"1:{ratio:g}"), 3.5, 10.8)
    for dx, key in ((92, "count"), (118, "page")):
        p.label(x + dx, 287.5, title.get(key), 3.5, 5)
    for dx, text in ((85, "共"), (99, "张"), (111, "第"), (125, "张")):
        p.label(x + dx, 287.5, text, 4.45, 5)

    for y in (246, 256, 266, 276):
        p.line(x + 130, y, x + 180, y)
    p.line(x + 145, 236, x + 145, 256)
    p.label(x + 137.5, 241, "表面处理", 4.45, 13.7)
    flat = title.get("flatArea")
    p.label(x + 137.5, 251, "展开面积" if flat else "表面积", 3.7 if flat else 4.45, 13.7)
    p.label(x + 162.5, 241, title.get("finish"), 4.45, 33)
    p.label(x + 162.5, 251, f"{flat} m²" if flat else title.get("area"), 3.5, 33)
    p.label(x + 155, 261, title.get("number"), 5.1, 48)
    p.label(x + 155, 271, title.get("name"), 6.6, 48)


def _door_bom(p, rows):
    """The item rows grow upward from the double-height column headings."""
    if len(rows) > 6:
        raise ValueError("门板焊接图明细栏超出空间，请核对物料")
    p.layer = "BOM"
    x = p.width - 185
    edges = (0, 8, 48, 92, 100, 138, 148, 160, 180)
    top = 222 - max(2, len(rows)) * 7
    for y in range(top, 223, 7):
        p.line(x, y, x + 180, y, p.fine if y < 222 else p.pen)
    for dx in edges[:-1]:
        p.line(x + dx, top, x + dx, 229 if dx == 148 else 236)
    p.line(x + 138, 229, x + 160, 229)
    for dx, text, width in ((4, "序号", 6), (28, "代号", 12), (70, "名称", 12),
                            (96, "数量", 6), (119, "材料", 12), (170, "备注", 12)):
        p.label(x + dx, 229, text, 6.4, width)
    p.label(x + 143, 225.5, "单件", 4.4, 9)
    p.label(x + 154, 225.5, "总计", 4.4, 10)
    p.label(x + 149, 232.5, "重量", 4.4, 12)
    keys = ("no", "number", "name", "qty", "material", "weight", "total", "remark")
    for i, row in enumerate(rows):
        for key, a, b in zip(keys, edges, edges[1:]):
            height = 4 if key in ("material", "name", "remark") else 3.5 if key == "number" else 3
            p.label(x + a + 1.65, 218.5 - 7 * i, row.get(key), height, b - a - 2.2, left=True)


def frame_items(sheet):
    """Return editable line and text primitives. Signatures and approval dates stay blank."""
    paper = _Paper(sheet)
    _border(paper)
    _title(paper, sheet["title"], sheet["ratio"])
    if sheet["key"] in ("door_weld", "door_right_weld"):
        _door_bom(paper, sheet.get("bom", []))
    return paper.items
