"""AZ-01 assembly bill in A3 paper millimetres, above the existing title block."""

from ae_sheet_marks import label_width


_COLUMNS = (235, 252, 300, 385, 415)
_TOP, _HEADER, _BODY, _NOTES, _BOTTOM = 16, 31, 43, 215, 236
_LABELS = ("序号", "部件名称", "规格（mm）", "每台数量")


class TooManyRows(ValueError):
    """The complete bill would no longer be legible on one sheet."""


def _cells(rows):
    # Balloons and BOM share one number even for multiple installation points.
    # Neither the order total nor the count of points is a per-cabinet quantity.
    seen = {}
    for row in rows:
        per = row.get("per")
        amount = "" if per is None else str(per).removesuffix(".0")
        quantity = f"{amount} {row.get('unit') or ''}".rstrip() if amount else ""
        no = str(row["no"])
        values = (no, row["name"], row.get("spec") or "", quantity)
        if no in seen:
            if seen[no] != values:
                raise ValueError(f"装配序号 {no} 对应的明细不一致")
            continue
        seen[no] = values
        yield values


def _wrap(value, width, height):
    """Prefer breaks between specification fields, keeping every character."""
    text = " ".join(value.split())
    lines = []
    while text:
        for i in range(len(text)):
            if label_width(text[:i + 1], height) > width:
                # Do not waste most of the line on an early separator.
                stop = max(text.rfind(c, i // 2, i) for c in "·，、/") + 1
                if not stop:
                    stop = text.rfind(" ", i // 2, i + 1)
                stop = stop if stop > 0 else i
                lines.append(text[:stop].rstrip())
                text = text[stop:].lstrip()
                break
        else:
            lines.append(text)
            break
    return lines


def _layout(rows):
    values = list(_cells(rows))
    if not values:
        raise ValueError("整柜装配明细缺少装配件")
    widths = [b - a - 6 for a, b in zip(_COLUMNS, _COLUMNS[1:])]
    # Reduce the text as a group only when an entire table no longer fits.
    # A second line within a row gets one extra baseline, not a second row.
    for height in (4.4, 3.9, 3.5, 3.2):
        pitch = height * 1.45
        grid = [[_wrap(v, w, height) for v, w in zip(row, widths)] for row in values]
        sizes = [height * 2.1 + (max(map(len, row)) - 1) * pitch for row in grid]
        spare = _NOTES - _BODY - sum(sizes)
        if spare >= 0:
            return grid, [size + spare / len(grid) for size in sizes], height, pitch
    raise TooManyRows(f"整柜装配明细共 {len(values)} 项，超出单张 A3 可读范围")


def draw_table(g, rows):
    """Render the whole bill or raise before changing the paper."""
    grid, sizes, height, pitch = _layout(rows)
    left, right = _COLUMNS[0], _COLUMNS[-1]
    # The sheet frame and title block already draw the right and bottom rules.
    g.line(left, _TOP, left, _BOTTOM, "BOM", .25)
    for y in (_TOP, _HEADER, _BODY, _NOTES):
        g.line(left, y, right, y, "BOM", .25)
    for x in _COLUMNS[1:-1]:
        g.line(x, _HEADER, x, _NOTES, "BOM", .18)
    g.text("整柜装配明细", (left + right) / 2, (_TOP + _HEADER) / 2, 6, layer="BOM")
    for label, a, b in zip(_LABELS, _COLUMNS, _COLUMNS[1:]):
        g.text(label, (a + b) / 2, (_HEADER + _BODY) / 2, 4.6, layer="BOM")

    y = _BODY
    for row, size in zip(grid, sizes):
        if y > _BODY:
            g.line(left, y, right, y, "BOM", .18)
        for col, (lines, a, b) in enumerate(zip(row, _COLUMNS, _COLUMNS[1:])):
            align_left = col in (1, 2)
            x = a + 3 if align_left else (a + b) / 2
            top = y + (size - (len(lines) - 1) * pitch) / 2
            for i, text in enumerate(lines):
                g.text(text, x, top + i * pitch, height, left=align_left, layer="BOM")
        y += size

    g.text("图中序号对应本表，同号部件按每台数量核对。", left + 4, 221.5, 3.6, left=True, layer="BOM")
    g.text("规格中 t 表示板厚，Ø 表示直径，R 表示半径。", left + 4, 229.5, 3.6, left=True, layer="BOM")
