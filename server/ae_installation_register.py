"""A3 assembly register, datum references and field notes, in paper mm."""

from math import prod

from ae_installation_table import _cells, _wrap
from ae_sheet_marks import dimension_width, number


def _coordinates(row):
    """Only condense multiple axes when every combination actually exists."""
    points = [tuple(p["xyz"]) for p in row["points"]]
    axes = [sorted(set(values)) for values in zip(*points)]
    if len(points) == 1:
        return " / ".join(number(n, 3) for n in points[0])
    if len(set(points)) == len(points) == prod(map(len, axes)):
        return "\n".join(axis+" "+"/".join(number(n, 3) for n in values)
                          for axis, values in zip("XYZ", axes))
    return "；".join("/".join(number(n, 3) for n in p) for p in points)


def _hint(row, kind):
    if row.get("kitName"):
        return f"{row['kitName']} · 同套"
    if kind == "stop":
        return "、".join(dict.fromkeys(p["side"] for p in row["points"]))
    actions = {
        "wrap": "前折边朝门", "door": "折边朝柜内", "door_right": "折边朝柜内",
        "top": "顶面齐平", "bottom": "底面齐平", "mount": "槽孔对准螺柱",
        "stud": "对安装板槽孔", "earth": "柜内接地",
        "brace": "门内加强", "tube": "对准铰链轴线", "hinge": "固定在柜框",
        "hinge-pin": "同轴穿销", "pin": "同轴穿销",
        "foam": "核对密封路径", "short": "与门锁配套", "long": "与门锁配套",
    }
    modes = [p.get("mode") or "" for p in row["points"]]
    mode = modes[0]
    if len(modes) > 1 and any(m.startswith("关联 ") for m in modes):
        if not all(m.startswith("关联 ") for m in modes):
            return "分处核对定位表"
        holes = list(dict.fromkeys(m[3:].split(" · ")[0] for m in modes))
        if len(holes) > 4:
            return f"关联 {len(holes)} 孔，见定位表"
        return "关联 " + "、".join(holes)
    if kind == "lock":
        if any("待核" in m for m in modes):
            return "锁孔及锁扣待核"
        if all(m.startswith(("开孔", "沿用原孔")) for m in modes):
            return "锁孔见门板图"
        if all("仅定位" in m for m in modes):
            return "仅定位"
        return "分处核对定位表" if len(modes) > 1 else "核对锁扣"
    if "仅定位" in mode:
        return "仅定位"
    return actions.get(kind) or mode.split(" · ")[0] or row["area"]


def _cell_lines(value, width, height):
    if not value:
        return [""]
    lines = []
    for part in value.splitlines():
        if dimension_width(part, height) <= width * 1.23:
            lines.append(part)
        else:
            lines.extend(_wrap(part, width, height * 1.09))
    return lines


def register(g, ctx, rows, code, refs):
    family = code[:5]
    overview = family == "AZ-01"
    title = {"AZ-01": "整柜装配明细", "AZ-02": "门板装配明细", "AZ-03": "箱体装配明细"}[family]
    columns = (235, 247, 285, 341 if overview else 330, 364 if overview else 353,
               379 if overview else 368, 415)
    headings = ("序号", "部件名称", "规格或代号（mm）", "每台数量", "详图",
                "装配提示" if overview else "定位 X / Y / Z")
    size = " × ".join(map(number, ctx.bill["size"]))
    g.text(title, 238, 11, 4.5, left=True, layer="BOM")
    g.text(f"{ctx.bill['cabinet']}   {size} mm", 319, 11, 3.9, limit=73, layer="BOM")
    g.text("工程核对版 · 未生产放行", 386, 11, 3.7, limit=54, layer="BOM")
    g.line(235, 5, 235, 236, "FRAME", .32)
    g.line(235, 17, 415, 17, "BOM", .25)
    for x in columns[1:-1]:
        g.line(x, 17, x, 236, "BOM", .18)
    for text, a, b in zip(headings, columns, columns[1:]):
        g.text(text, (a+b)/2, 22, 3.9, limit=b-a-2, layer="BOM")
    height = 3.55 if len(rows) > 16 else 3.8
    pitch = height + .65
    grid = []
    for row, (no, name, spec, qty) in zip(rows, _cells(rows), strict=True):
        kind = ctx.kinds[no]
        info = _hint(row, kind) if overview else _coordinates(row)
        data = (no, name, spec or row.get("code") or "", qty, refs.get(no, ""), info)
        cells = [_cell_lines(text, b-a-3, height) if i in (1, 2, 5) else [text]
                 for i, (a, b, text) in enumerate(zip(columns, columns[1:], data))]
        grid.append(cells)

    # Give long designations and groups of repeated anchor coordinates another
    # baseline before distributing the remaining paper height over all rows.
    available = 236-27
    spans = [max(map(len, cells)) for cells in grid]
    while sum(spans) * pitch > available:
        index = max(range(len(spans)), key=spans.__getitem__)
        spans[index] -= 1
        for i, cell in enumerate(grid[index]):
            if len(cell) <= spans[index]:
                continue
            if i == 5 and not overview:
                grid[index][i] = [f"{len(rows[index]['points'])} 处，详见定位表"]
            else:
                grid[index][i] = cell[:spans[index]-1] + [" ".join(cell[spans[index]-1:])]
        spans[index] = max(map(len, grid[index]))
    pad = (available-sum(spans)*pitch)/len(rows)
    y = 27
    for i, (cells, span) in enumerate(zip(grid, spans)):
        g.line(235, y, 415, y, "BOM", .18 if i else .25)
        row_height = span*pitch+pad
        for j, (a, b, lines) in enumerate(zip(columns, columns[1:], cells)):
            left = j in (1, 2, 5)
            start = y+(row_height-(len(lines)-1)*pitch)/2
            for k, text in enumerate(lines):
                g.text(text, a+1.5 if left else (a+b)/2, start+k*pitch, height,
                       left=left, limit=b-a-3, layer="BOM")
        y += row_height


def requirements(g, ctx):
    spec = ctx.schema["spec"]
    if spec["doors"] == 2:
        hand = "双开门。左右门按柜前定向，核对中缝和搭边。"
    else:
        hand = "面对柜前，" + ("右侧铰接。" if spec["hinge"] == "right" else "左侧铰接。")
    levels = sorted((ctx.schema.get("hingePlan") or {}).get("levels") or [])
    heights = "、".join(number(z, 3) for z in levels)
    note = (f"铰链轴段中心距柜底 {heights}。" if levels
            else "核对上下铰链同轴及启闭间隙。")
    lines = (
        hand+"门内视图左右反向。",
        "原点为柜体左前下角，X 向右、Y 向内、Z 向上。",
        note,
        "同号件按每台数量领用。详图与定位图不另计数。",
        "单位 mm。安装基点见定位表，禁止量图取数。",
        "待核处不得据图开孔或施焊，未经签审不得投产。",
    )
    g.line(25, 267, 235, 267, "FRAME", .3)
    g.line(35, 267, 35, 292, "FRAME", .2)
    for i, word in enumerate("技术要求"):
        g.text(word, 30.5, 271+5.5*i, 3.8, layer="NOTE")
    for i, text in enumerate(lines):
        col, row = divmod(i, 3)
        g.text(f"{i+1}.  {text}", 38+98*col, 271.5+7.8*row, 3.55,
               left=True, limit=95, layer="NOTE")
