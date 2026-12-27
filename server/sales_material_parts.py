"""Per-unit material component of the company's bound, self-made accessory rules."""
import json
import math
import operator
from decimal import Decimal, DecimalException, ROUND_HALF_UP

import material_face_prices as faces


CABINET = {"宽度": "width", "高度": "height", "深度": "depth", "底座高度": "baseHeight"}
OPERATIONS = {"+": operator.add, "-": operator.sub, "*": operator.mul, "/": operator.truediv}
# Only material dependencies are allowed. In particular, never price a total, labour or coating.
UNITS = {"材料成本": "元", "材料重量": "kg", "每件用量": "根", "有效长度": "mm",
         "玻璃面积": "㎡", "材料面积": "㎡"}


class Incomplete(Exception):
    pass


def _number(value):
    return type(value) in (float, int) and math.isfinite(value)


def _text(value):
    return format(value.normalize(), "f")


def _expression(tokens, resolve, money):
    """Evaluate the library's arithmetic tokens only. Text and example results are not inputs."""
    stack, display = [], []
    for token in tokens:
        if _number(token):
            stack.append(Decimal(str(token)))
            display.append((_text(stack[-1]), 3))
        elif isinstance(token, str) and token in OPERATIONS:
            if len(stack) < 2:
                raise Incomplete("材料公式不完整")
            b, a = stack.pop(), stack.pop()
            if token == "/" and not b:
                raise Incomplete("材料公式除数为零")
            if token == "-" and not money and a <= b:
                raise Incomplete("配套尺寸不足，无法计算用料")
            stack.append(OPERATIONS[token](a, b))
            # Preserve grouping from the evaluated tokens without nesting every product.
            right, rb = display.pop()
            left, lb = display.pop()
            order = 2 if token in ("*", "/") else 1
            if lb < order:
                left = f"({left})"
            if rb <= order:
                right = f"({right})"
            sign = {"*": "×", "/": "÷", "-": "−"}.get(token, token)
            display.append((f"{left} {sign} {right}", order))
        elif isinstance(token, str):
            stack.append(resolve(token))
            suffix = {"材料重量": " kg", "材质单价": " 元/kg"}.get(token, "")
            display.append((_text(stack[-1]) + suffix, 3))
        else:
            raise Incomplete("材料公式参数无效")
    if len(stack) != 1 or stack[0] < 0 or not math.isfinite(stack[0]):
        raise Incomplete("材料公式结果无效")
    # The workbook rounds each monetary component to cents before applying the item quantity.
    value = stack[0].quantize(Decimal(".01"), rounding=ROUND_HALF_UP) if money else stack[0]
    return value, display[0][0]


def _material(row, rule, selection, library, fields):
    fixed = selection.get("cabinet", {})
    dims = rule.get("dimensions")
    if (not isinstance(dims, list) or not all(isinstance(k, str) and k for k in dims)
            or len(set(dims)) != len(dims) or set(dims).intersection((*UNITS, *faces.RATES))
            or not isinstance(fixed, dict) or not set(fixed).issubset(dims)):
        raise Incomplete("公式与档案配套尺寸不符")
    grade = selection.get("material")
    row["grade"] = grade or ""
    steps = rule.get("steps", [])
    used, active, dimensions, expressions = {}, {"材料成本"}, [], {}

    def tokens(label):
        matches = [s for s in steps if s.get("label") == label]
        if label not in UNITS or len(matches) != 1:
            raise Incomplete("材料成本公式缺失、重复或引用无效")
        step = matches[0]
        if step.get("unit") != UNITS[label] or not isinstance(step.get("tokens"), list):
            raise Incomplete(f"{label}的单位或公式无效")
        return step["tokens"]

    def resolve(label):
        if label in used:
            return used[label]
        if label in dims:
            # Glass and other part-specific dimensions cannot be inferred from cabinet dimensions.
            if label in fixed:
                value = fixed[label]
            else:
                value = fields.get(CABINET[label]) if label in CABINET else None
                if isinstance(value, str):
                    value = float(value.strip()) if value.strip() else None
            if not faces.valid_dimension(value):
                raise Incomplete(f"缺少有效的{label}，请核对配套规格")
            value = Decimal(str(value))
            prefix = "柜" if label not in fixed and label != "底座高度" else ""
            dimensions.append(f"{prefix}{label.removesuffix('度')} {_text(value)} mm")
        elif label in ("材质密度", "材质单价"):
            rates = [m for m in library.get("materials", []) if m.get("code") == grade]
            if not grade or len(rates) != 1:
                raise Incomplete("未绑定唯一的公式材质费率")
            value = rates[0].get(faces.RATES[label])
            if not _number(value) or value <= 0:
                raise Incomplete(f"缺少有效的{label}")
            value = Decimal(str(value))
        else:
            if label in active:
                raise Incomplete("材料公式存在循环引用")
            active.add(label)
            value, expressions[label] = _expression(tokens(label), resolve, False)
            active.remove(label)
        used[label] = value
        return value

    cost, expression = _expression(tokens("材料成本"), resolve, True)
    if rule["id"] == 10:
        if used.get("每件用量") != 1 or "宽度" not in used:
            raise Incomplete("请核对绑线条的柜宽与每件用量")
        if row["unit"] == "件":
            dimensions.append("1 件 = 1 根")
    qty = Decimal(str(row["quantity"]))
    amount = cost * qty
    if "材料重量" in used:
        weight = used["材料重量"]
        row["weight"] = float(weight * qty)
        details = []
        operands = tokens("材料重量")
        if "有效长度" in operands:
            details.append(f"有效长 {expressions['有效长度']} = {_text(used['有效长度'])} mm")
        if "材质密度" in operands:
            details.append(f"密度 {_text(used['材质密度'])} g/cm³")
        calculation = expressions["材料重量"] + " = " if len(operands) > 1 else ""
        details.append(f"每{row['unit']} {calculation}{_text(weight)} kg")
        row["weightFormula"] = "，".join(details)
        if "材质密度" in used:
            row["density"] = float(used["材质密度"])
        if "材质单价" in used:
            row["unitPrice"] = float(used["材质单价"])
    glass = {"玻璃门高度", "玻璃门宽度"}.issubset(used)
    if glass:
        row["grade"] = "玻璃"
    unit = row["unit"]
    formula = f"{expression} ≈ {cost:.2f} 元/{unit}"
    if qty != 1:
        formula += f"，{_text(qty)} {unit}合计 {amount:.2f} 元"
    row.update(amount=float(amount), reference=True, formula="，".join([*dimensions, formula]))
    row["source"] += " · " + ("玻璃面积试算" if glass else "材质费率试算")


def _calculate(row, pick, item, library, binding, fields):
    if not item:
        raise Incomplete("自制件档案不存在或已停用")
    version = pick.get("modelVersion") or pick.get("version")
    if (any(k in pick and pick[k] != item.get(k) for k in faces.IDENTITY)
            or version is not None and version != item.get("version")):
        raise Incomplete("选用规格与当前物料档案不符")
    if not binding:
        raise Incomplete("未绑定自制件成本公式")
    if binding.get("identity") != [item.get(k) for k in faces.IDENTITY]:
        raise Incomplete("物料档案与成本公式绑定不符")
    selection = binding.get("selection", {})
    number = selection.get("rule")
    rules = [r for r in library.get("rules", []) if r.get("id") == number]
    if type(number) is not int or len(rules) != 1:
        raise Incomplete("成本公式缺失或重复")
    rule = rules[0]
    row.update(ruleId=number, source=f"自制件成本库 · 第 {number} 行")
    cable = (number == 10 and item.get("code") == "JN-ATT-006" and item.get("unit") == "件"
             and item.get("name") == rule.get("name") == "绑线条" and rule.get("unit") == "根")
    if not item.get("unit") or (rule.get("unit") != item["unit"] and not cable):
        raise Incomplete("物料与成本公式单位不符")
    if not _number(row["quantity"]) or row["quantity"] <= 0 or (
            item.get("measure") != "metre" and row["quantity"] % 1):
        raise Incomplete("请核对每台用量")
    _material(row, rule, selection, library, fields)


def _current_parts(db, company, fields):
    """Resolve ownership by stable catalogue ID, without changing a saved selection or sale."""
    picks = {}
    for pick in (fields.get("salesAssembly") or {}).get("standard", []):
        picks.setdefault(pick["id"], (pick, pick.get("kind")))
    selected = fields.get("catalogParts") or {}
    for kind in ("accessory", "auxiliary"):
        for pick in selected.get(kind, []):
            picks.setdefault(pick["id"], (pick, kind))
    if not picks:
        return []
    current = {key: (kind, metadata) for key, kind, metadata in db.execute(
        "SELECT id,kind,metadata FROM price_catalog WHERE company=? AND archived=0 "
        "AND id IN (SELECT value FROM json_each(?))", (company, json.dumps(list(picks))))}
    # A missing former self-made part needs a review row. A positive move back
    # to purchasing removes it from this ledger even if its formula still exists.
    result = []
    for key, (pick, original) in picks.items():
        kind, metadata = current.get(key, (original, None))
        if kind == "accessory":
            result.append((pick, metadata))
    return result


def calculate(db, company, fields):
    """Use the validated standard/selected quantities once. Order quantity belongs to the caller."""
    picks = _current_parts(db, company, fields)
    # Pre-catalogue manual rows have no identity. Do not silently drop them or bind by a similar name.
    manual = [dict(key=f"manual:{i}", name=part["name"], quantity=part.get("perUnit"), unit="件", grade="",
                   source="历史手填自制件", issue="未关联自制件档案和公式", amount=None, weight=None, reference=False)
              for i, part in enumerate(fields.get("extras", ())) if part.get("name", "").strip()]
    if not picks:
        return manual
    try:
        library, bindings = faces.library(db, company)
    except (ValueError, TypeError, AttributeError):
        library, bindings = {}, {}
    result = []
    for pick, metadata in picks:
        key = pick["id"]
        row = dict(id=key, key="part:" + key, quantity=pick.get("perUnit"), source="自制件成本库",
                   code=pick.get("code", ""), name=pick.get("name", ""), unit=pick.get("unit", ""),
                   amount=None, weight=None, grade="", reference=False, formula="")
        try:
            item = json.loads(metadata) if metadata else {}
            row.update({k: pick.get(k, item.get(k, "")) for k in ("name", "code", "unit")})
            _calculate(row, pick, item, library, bindings.get(key), fields)
        except Incomplete as exc:
            row["issue"] = str(exc)
        except (DecimalException, ValueError, OverflowError, TypeError, AttributeError):
            row["issue"] = "请核对自制件档案和材料公式参数"
        result.append(row)
    return result + manual
