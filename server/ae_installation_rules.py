"""Shared page contract for AE assembly/position prints and archive validation.

Keep the plan independent of the CAD runtime. A BOM number belongs to exactly
one overview sheet and one station sheet, irrespective of its installation
count. Do not turn an unlocated item into a fictitious model point.
"""

EDITION = 4
RATIOS = tuple(range(1, 101))
CAPACITY = 24


def adaptive(schema, rows):
    from ae_sheet_bridge import FIELD_EDITION, installation_edition

    spec = schema.get("spec") or {}
    return ((spec.get("model"), spec.get("doors")) in (("AE-101", 1), ("AE-202", 2))
            and installation_edition(schema, rows) != FIELD_EDITION)


def on_door(row):
    return row.get("area") in ("门板", "门内", "左门", "右门")


def page_plan(rows):
    """Paginate by numbered items, never by the number of mounting points."""
    assembly, door, body = [], [], []
    for row in rows:
        if not row.get("points"):
            continue
        no = row["no"]
        if no in assembly:
            raise ValueError("装配明细序号重复")
        assembly.append(no)
        (door if on_door(row) else body).append(no)
    plan = {}
    for code, name, numbers in (("AZ-01", "整柜装配图", assembly),
                                ("AZ-02", "门板装配与定位", door),
                                ("AZ-03", "箱体装配与定位", body)):
        for start in range(0, len(numbers), CAPACITY):
            page = start // CAPACITY + 1
            serial = code if page == 1 else f"{code}-{page}"
            title = name if page == 1 else f"{name} {page}"
            plan[serial] = title, numbers[start:start + CAPACITY]
    return plan
