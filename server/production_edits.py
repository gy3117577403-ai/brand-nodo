"""Production instructions are overlays, never a source for the cabinet or its BOM."""

import math
import re
from copy import deepcopy
from decimal import Decimal

from workspace_common import need

COMMON = ("code", "name", "material", "unit", "per", "qty", "reuse", "note")
FIELDS = {
    "spray": COMMON + ("unitKg", "unitArea", "finish"),
    "cut": COMMON + ("length", "width", "thickness"),
    "parts": COMMON + ("spec",),
}
NUMBERS = {"per", "qty", "reuse", "unitKg", "unitArea", "length", "width", "thickness"}
NAMES = {"spray": "喷塑", "cut": "下料", "parts": "物料"}
MAX_ROWS = 2000


def text(value, limit):
    need(isinstance(value, str) and len(value) <= limit and
         not re.search(r"[\x00-\x08\x0b-\x1f\ud800-\udfff]", value), "清单文字过长或含无效字符。")
    return value.strip()


def amount(value):
    need(value is None or (type(value) in (int, float) and 0 <= value <= 1_000_000_000 and math.isfinite(value)),
         "清单数值应为有效的非负数。")
    return value


def quantity(per, units, reuse):
    if per is None:
        return None
    # A length measured in metres need not be a whole number.
    value = Decimal(str(per)) * units - Decimal(str(reuse))
    return float(value) if value >= 0 else None


def index(form):
    return {row["key"]: row for row in form["rows"]}


def render(record):
    base, edits = record["base"], record["edits"]
    units = edits.get("units", base["units"])
    book, deleted, held = {}, {}, {}
    for kind, form in base["book"].items():
        patches = edits.get(kind, {})
        originals = index(form)
        deleted[kind] = [key for key, patch in patches.items() if patch is None]
        held[kind] = []
        rows = []
        # Include hand-entered lines and edited lines missing from a newer source.
        for key in [*originals, *(k for k in patches if k not in originals)]:
            patch = patches.get(key, {})
            if patch is None:
                continue
            fields = patch.get("fields", {})
            row = {**originals.get(key, patch.get("previous", {})), **fields, "key": key, "manual": list(fields)}
            review = list(row.get("review", []))
            if "previous" in patch:
                review.append("来源行已移除，保留上次手改，不计入生产")
            elif key.startswith("manual/"):
                row["origin"] = "手工新增"
            elif patch.get("changed"):
                review.append("来源已变化，请复核保留的手改")
            if key in originals and {"code", "unit", "per", "material", "spec", "length", "width", "thickness"} & fields.keys():
                review.append("手改规格或用量与本版不同")
            reuse = row["reuse"] = fields.get("reuse", 0)
            planned = quantity(row.get("per"), units, reuse)
            if "qty" not in fields:
                row["qty"] = planned
            elif row["qty"] != planned:
                review.append("实际数量已手调，与理论减利旧不一致")
            if planned is None:
                review.append("利旧超出理论量" if row.get("per") is not None else "每台用量待核")
            if not row.get("unit") or row.get("qty") is None:
                review.append("单位或数量待核")
            row["review"] = list(dict.fromkeys(review))
            if "previous" in patch:
                held[kind].append(row)
            else:
                rows.append(row)
        need(len(rows) <= MAX_ROWS, "单张工程清单最多支持 2000 行，请先核对新增行。")
        book[kind] = dict(form, units=units, rows=rows, order=edits.get("order", form["order"]))
    return dict(book=book, units=units, issues=base["issues"], deleted=deleted, held=held,
                automatic=base["book"], originalUnits=base["units"])


def edit(record, data):
    """Accept editable cells only. Recompute derived quantities for all three operations."""
    kind, rows, units = (data.get(key) for key in ("kind", "rows", "units"))
    need(isinstance(kind, str) and kind in FIELDS and isinstance(rows, list) and len(rows) <= MAX_ROWS,
         "清单种类或行数无效。")
    need(type(units) is int and 1 <= units <= 999999, "生产台数应为 1 至 999999 的整数。")
    order = text(data.get("order"), 100)
    base, edits = record["base"], record["edits"]
    originals = index(base["book"][kind])
    previous_units = edits.get("units", base["units"])
    old = edits.get(kind, {})
    patches = {key: None for key in dict.fromkeys([*originals, *old]) if not key.startswith("manual/")}
    # A removed source is outside the active form. Keep its edits for review even after a later save.
    patches.update({key: patch for key, patch in old.items() if patch and "previous" in patch})
    seen = set()
    for i, entry in enumerate(rows, 1):
        prefix = f"第 {i} 行"
        need(isinstance(entry, dict) and set(entry) <= {*FIELDS[kind], "key", "manualQty"}, prefix + "字段无效。")
        key = entry.get("key")
        need(isinstance(key, str) and key not in seen, prefix + "标识无效或重复。")
        seen.add(key)
        prior = old.get(key) or {}
        source = originals.get(key)
        need(source is not None or re.fullmatch(r"manual/[a-f0-9-]{16,40}", key), prefix + "与本版来源不符。")
        need(type(entry.get("manualQty")) is bool, prefix + "数量方式无效。")
        fields = {}
        for field in FIELDS[kind]:
            if field == "qty" and not entry["manualQty"]:
                continue
            need(field in entry, prefix + "资料不完整。")
            value = entry[field]
            value = amount(value) if field in NUMBERS else text(value, 8 if field == "unit" else 256)
            if field == "reuse":
                need(value is not None, prefix + "利旧数量无效。")
                if not value:
                    continue
            elif field != "qty" and source is not None and source.get(field) == value:
                continue
            fields[field] = value
        need(entry["name"].strip(), prefix + "请填写名称。")
        need(not entry["reuse"] or quantity(entry["per"], units, entry["reuse"]) is not None,
             prefix + "利旧数量不能超过理论数量。")
        if fields:
            patches[key] = {**prior, "fields": fields}
        else:
            patches.pop(key, None)
    edits[kind] = patches
    for field, value, initial in [("units", units, base["units"]), ("order", order, base["book"][kind]["order"])]:
        if value == initial:
            edits.pop(field, None)
        else:
            edits[field] = value
    # Changing the shared production count must not silently invalidate a different sheet.
    for k, form in render(record)["book"].items():
        for row in form["rows"]:
            # An archived change can reduce two sheets at once. Allow each to be repaired separately.
            need(not row["reuse"] or quantity(row["per"], units, row["reuse"]) is not None
                 or (k != kind and quantity(row["per"], previous_units, row["reuse"]) is None),
                 f"{NAMES[k]}清单的「{row['name']}」利旧超出理论数量，请先调整。")


def regenerate(record, base):
    """Rebase by source identity, not order, printed name or worksheet row number."""
    edits = deepcopy(record["edits"])
    differences = []
    for kind in FIELDS:
        before = index(record["base"]["book"][kind])
        after = index(base["book"][kind])
        changes = edits.get(kind, {})
        for key in dict.fromkeys([*before, *after]):
            old, new = before.get(key), after.get(key)
            if old == new:
                continue
            action = "新增" if not old else "移除" if not new else "更新"
            patch = changes.get(key)
            if key in changes and patch is None:
                action += "，保持删除"
            elif patch:
                action += "，保留手改"
                if new is None:
                    patch["previous"] = old
                    action += "，不计入生产"
                else:
                    patch.pop("previous", None)
                    patch["changed"] = True
            differences.append(f"{NAMES[kind]} · {(new or old)['name']} · {action}")
    return {"base": base, "edits": edits}, differences
