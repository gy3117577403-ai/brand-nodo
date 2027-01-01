"""Per-unit, separately priced components of the company's bound self-made parts."""
import json
import math
import operator
from decimal import Decimal, DecimalException, ROUND_HALF_UP

import ae_inner_door
import ae_kits
import material_face_prices as faces


CABINET = {"宽度": "width", "高度": "height", "深度": "depth", "底座高度": "baseHeight"}
OPERATIONS = {"+": operator.add, "-": operator.sub, "*": operator.mul, "/": operator.truediv}
# A component can reference physical quantities, never a finished price or a second fee.
UNITS = {"材料重量": "kg", "每件用量": "根", "有效长度": "mm", "玻璃面积": "㎡", "材料面积": "㎡",
         "喷塑面积": "㎡"}
DEPENDENCIES = {
    "材料成本": {"材料重量", "每件用量", "有效长度", "玻璃面积", "材料面积", "材质密度", "材质单价"},
    "辅材": {"每件用量", "有效长度"},
    "人工": set(UNITS) | {"材质密度"},
    "固定成本": set(),
    "喷塑成本": {"喷塑面积", "喷塑单价", "每件用量", "有效长度"},
}


class Incomplete(Exception):
    pass


def _number(value):
    return type(value) in (float, int) and math.isfinite(value)


def _text(value):
    return format(value.normalize(), "f")


def _expression(tokens, resolve, money, component):
    """Evaluate the library's arithmetic tokens only. Text and example results are not inputs."""
    stack, display = [], []
    for token in tokens:
        if _number(token):
            stack.append(Decimal(str(token)))
            display.append((_text(stack[-1]), 3))
        elif isinstance(token, str) and token in OPERATIONS:
            if len(stack) < 2:
                raise Incomplete(f"{component}公式不完整")
            b, a = stack.pop(), stack.pop()
            if token == "/" and not b:
                raise Incomplete(f"{component}公式除数为零")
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
            suffix = {"材料重量": " kg", "材质单价": " 元/kg", "喷塑面积": " ㎡", "喷塑单价": " 元/㎡"}.get(token, "")
            display.append((_text(stack[-1]) + suffix, 3))
        else:
            raise Incomplete(f"{component}公式参数无效")
    if len(stack) != 1 or stack[0] < 0 or not math.isfinite(stack[0]):
        raise Incomplete(f"{component}公式结果无效")
    # The workbook rounds each monetary component to cents before applying the item quantity.
    value = stack[0].quantize(Decimal(".01"), rounding=ROUND_HALF_UP) if money else stack[0]
    return value, display[0][0]


class _Formula:
    """Evaluate only the requested component and its own validated dependencies."""

    def __init__(self, rule, selection, library, fields, component):
        self.component = component
        self.library = library
        self.fields = fields
        self.grade = selection.get("material")
        self.fixed = selection.get("cabinet", {})
        self.dims = rule.get("dimensions")
        steps = rule.get("steps")
        if (not isinstance(steps, list) or not steps or
                not all(isinstance(s, dict) and isinstance(s.get("label"), str) for s in steps)):
            raise Incomplete("自制件成本公式步骤不完整")
        self.steps = steps
        reserved = {*UNITS, *faces.RATES, *DEPENDENCIES, "合计"}
        if (not isinstance(self.dims, list) or not all(isinstance(k, str) and k for k in self.dims)
                or len(set(self.dims)) != len(self.dims) or reserved.intersection(self.dims)
                or not isinstance(self.fixed, dict) or not set(self.fixed).issubset(self.dims)):
            raise Incomplete("公式与档案配套尺寸不符")
        self.used, self.active, self.dimensions, self.expressions = {}, {component}, [], {}

    def has(self, label):
        return any(s["label"] == label for s in self.steps)

    def tokens(self, label):
        matches = [s for s in self.steps if s["label"] == label]
        if len(matches) != 1:
            raise Incomplete(f"{label}公式缺失或重复")
        step = matches[0]
        unit = "元" if label == self.component else UNITS[label]
        if step.get("unit") != unit or not isinstance(step.get("tokens"), list):
            raise Incomplete(f"{label}的单位或公式无效")
        return step["tokens"]

    def dimension(self, label):
        # A part-specific dimension must come from its binding, never an example.
        if label in self.fixed:
            value = self.fixed[label]
        else:
            value = self.fields.get(CABINET[label]) if label in CABINET else None
            if isinstance(value, str):
                try:
                    value = float(value.strip())
                except ValueError:
                    value = None
        if not faces.valid_dimension(value):
            raise Incomplete(f"缺少有效的{label}，请核对配套规格")
        value = Decimal(str(value))
        prefix = "柜" if label not in self.fixed and label != "底座高度" else ""
        self.dimensions.append(f"{prefix}{label.removesuffix('度')} {_text(value)} mm")
        return value

    def rate(self, label):
        rates = [m for m in self.library.get("materials", []) if m.get("code") == self.grade]
        if not self.grade or len(rates) != 1:
            raise Incomplete(f"未绑定唯一的公式材质费率（{label}）")
        if label in ("材质密度", "材质单价") and rates[0].get("rateIssue"):
            raise Incomplete(rates[0]["rateIssue"])
        value = rates[0].get(faces.RATES[label])
        if not _number(value) or value < 0 or (value == 0 and label != "喷塑单价"):
            raise Incomplete(f"缺少有效的{label}")
        return Decimal(str(value))

    def resolve(self, label):
        if label in self.used:
            return self.used[label]
        if label in self.dims:
            value = self.dimension(label)
        elif label in self.active:
            raise Incomplete(f"{self.component}公式存在循环引用")
        elif label not in DEPENDENCIES[self.component]:
            raise Incomplete(f"{self.component}公式引用无效")
        elif label in faces.RATES:
            value = self.rate(label)
        else:
            self.active.add(label)
            value, self.expressions[label] = _expression(self.tokens(label), self.resolve, False, label)
            self.active.remove(label)
        self.used[label] = value
        return value

    def evaluate(self):
        tokens = self.tokens(self.component)
        return _expression(tokens, self.resolve, True, self.component)


def _material(row, rule, selection, library, fields):
    evaluator = _Formula(rule, selection, library, fields, "材料成本")
    row["grade"] = evaluator.grade or ""
    cost, expression = evaluator.evaluate()
    used, dimensions, expressions = evaluator.used, evaluator.dimensions, evaluator.expressions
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
        operands = evaluator.tokens("材料重量")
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
    if "材质单价" in used or "材质密度" in used:
        rate = next(m for m in library["materials"] if m["code"] == evaluator.grade)
        if rate.get("priceSource"):
            row.update(priceSource=rate["priceSource"], priceRevision=rate["priceRevision"])
    glass = {"玻璃门高度", "玻璃门宽度"}.issubset(used)
    if glass:
        row["grade"] = "玻璃"
    unit = row["unit"]
    formula = f"{expression} ≈ {cost:.2f} 元/{unit}"
    if qty != 1:
        formula += f"，{_text(qty)} {unit}合计 {amount:.2f} 元"
    row.update(amount=float(amount), reference=True, formula="，".join([*dimensions, formula]))
    row["source"] += " · " + ("玻璃面积试算" if glass else "材质费率试算")


def inner_part(sheet, pick, item):
    """Match only the three formed AE parts resized by ae_fixings.attach on this cabinet."""
    if (not sheet or not item or pick.get("depth") or pick.get("code") != item.get("code")
            or not ae_inner_door.catalog_part(item) or pick.get("modelVersion") != item["version"]
            or pick.get("unit") != item.get("unit") or pick.get("name") != item.get("name")
            or pick.get("perUnit") != 1 or sheet["spec"].get("model") != "AE-101"):
        return None
    door = (sheet.get("fixingPlan") or {}).get("innerDoor") or {}
    if not door.get("complete") or not (door.get("postRule") or {}).get("joint"):
        return None
    for part in door["parts"]:
        if (part["item"] == pick["id"] and part["code"] == item["code"]
                and part["kind"] == ae_inner_door.KINDS[item["code"]]
                and pick.get("specification") == " × ".join(f"{v:g}" for v in part["size"]) + " mm"):
            return part
    return None


def _bound_rule(pick, item, library, binding, row=None):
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
    if row is not None:
        row.update(ruleId=number, source=f"自制件成本库 · 第 {number} 行")
    cable = (number == 10 and item.get("code") == "JN-ATT-006" and item.get("unit") == "件"
             and item.get("name") == rule.get("name") == "绑线条" and rule.get("unit") == "根")
    if not item.get("unit") or (rule.get("unit") != item["unit"] and not cable):
        raise Incomplete("物料与成本公式单位不符")
    quantity = pick.get("perUnit")
    if not _number(quantity) or quantity <= 0 or (item.get("measure") != "metre" and quantity % 1):
        raise Incomplete("请核对每台用量")
    return rule, selection


def _component_unit(rule, selection, library, fields, label, unit):
    evaluator = _Formula(rule, selection, library, fields, label)
    zero = Decimal("0.00")
    if not evaluator.has(label):
        if label == "喷塑成本" and evaluator.has("喷塑面积") and evaluator.resolve("喷塑面积"):
            raise Incomplete("缺少喷塑成本公式")
        if not any(evaluator.has(key) for key in ("材料成本", "辅材", "喷塑成本")):
            raise Incomplete("自制件成本公式缺少计价分项")
        return zero, "无此分项"
    if label == "喷塑成本" and evaluator.tokens(label) in (
            ["喷塑面积", "喷塑单价", "*"], ["喷塑单价", "喷塑面积", "*"]):
        # When the rule specifies no coating, neither a spray rate nor a grade is needed.
        if not evaluator.resolve("喷塑面积"):
            return zero, "喷塑面积 0 ㎡"
    amount, expression = evaluator.evaluate()
    detail = evaluator.dimensions
    if "喷塑面积" in evaluator.used:
        detail.append(f"喷塑面积 {evaluator.expressions['喷塑面积']} = {_text(evaluator.used['喷塑面积'])} ㎡")
    if expression == _text(amount):
        detail.append(f"{amount:.2f} 元/{unit}")
    else:
        detail.append(f"{expression} ≈ {amount:.2f} 元/{unit}")
    return amount, "，".join(detail)


def supply_components(pick, item, library, binding, fields):
    """Price only a selected part's own supplies and coating. Quantities belong to the caller."""
    try:
        rule, selection = _bound_rule(pick, item, library, binding)
        base, formula = _component_unit(rule, selection, library, fields, "辅材", item["unit"])
        spray, coating = _component_unit(rule, selection, library, fields, "喷塑成本", item["unit"])
        return dict(baseUnit=base, sprayUnit=spray, formula=formula, sprayFormula=coating, ruleId=rule["id"])
    except (DecimalException, ValueError, OverflowError, TypeError, AttributeError, KeyError) as exc:
        raise Incomplete("请核对自制件档案及辅材、喷塑公式参数") from exc


def cost_book(db, company):
    try:
        return faces.library(db, company)
    except (ValueError, TypeError, AttributeError):
        return {}, {}


def finished_unit(pick, item, library, binding, fields):
    """One finished option. Its breakdown is evidence, never a second set of ledger entries."""
    from material_fittings import AE_PROFILE
    try:
        if fixed_post(item, item.get("price"), binding):
            return Decimal(str(item["price"])), [], "内门立柱 · 套件分摊"
        if not binding:
            raise Incomplete("待补公式")
        rule, selection = _bound_rule(pick, item, library, binding)
        if item["code"] == AE_PROFILE["outfitCodes"]["slope"]:
            # FJD1 is parametrically formed. The catalogue's sample W/D and the
            # finished canopy's overhang are both wrong inputs to its blank formula.
            if not {"宽度", "深度"}.issubset(rule["dimensions"]):
                raise Incomplete("待补公式 · FJD1 缺少柜宽或柜深参数")
            selection = dict(selection, cabinet={k: v for k, v in selection.get("cabinet", {}).items()
                                                 if k not in ("宽度", "深度")})
        labels = ("材料成本", "人工", "喷塑成本", "辅材")
        money = [s["label"] for s in rule["steps"] if s.get("unit") == "元"]
        if money == ["固定成本"]:
            labels = ("固定成本",)
        if sorted(money) != sorted(labels):
            raise Incomplete("待补公式 · 请核对成品成本分项及单位")
        components, total = [], Decimal("0.00")
        for label in labels:
            value, formula = _component_unit(rule, selection, library, fields, label, item["unit"])
            components.append(dict(name=label, amount=float(value), formula=formula))
            total += value
        if total <= 0:
            raise Incomplete("待补公式 · 成品成本须大于零")
        return total, components, f'自制件成本库 · 第 {rule["id"]} 行'
    except (DecimalException, ValueError, OverflowError, TypeError, AttributeError, KeyError) as exc:
        raise Incomplete("待补公式 · 请核对自制件公式及参数") from exc


def option_method(item, formulas, dimensions):
    """A readiness label only. Do not expose formula inputs to selection or drawing clients."""
    if not item:
        return "待核对"
    if item["kind"] == "auxiliary":
        return "采购件"
    library, bindings = formulas
    try:
        _, rows, _ = finished_unit(dict(perUnit=1), item, library, bindings.get(item["id"]), dimensions)
        return "成品公式" if len(rows) > 1 else "固定成本"
    except Incomplete as exc:
        return "待补公式" if "公式" in str(exc) else "待核对"


def _configured_parts(sheet, selected, catalog):
    """Only the non-option share belongs to the cabinet's material ledger."""
    from sales_supplies import _installed_rows
    for _, row, extra in _installed_rows(sheet, selected, catalog):
        if extra:
            continue
        # The BOM material label may be inferred from a drawing. Only the
        # signed stock identity and actual count can feed the bound formula.
        yield {k: row[k] for k in ("id", "kind", "name", "code", "unit", "specification",
                                    "modelVersion", "perUnit") if k in row}


def _current_parts(db, company, fields, companions, sheet, selected, catalog):
    """Resolve ownership by stable catalogue ID, without changing a saved selection or sale."""
    picks = {}
    # Archived BOMs can predate configuration trees but still specify which
    # paths are billed. The flat sales snapshot drops both path and charge mode.
    rows = (sheet or {}).get("rows", ())
    explicit_paths = rows and all(r.get("path") and "charged" in r for r in rows)
    if sheet and ("configuration" in sheet or explicit_paths):
        companions = [*_configured_parts(sheet, selected, catalog), *companions]
    else:
        extra_ids = {p["id"] for p in selected}
        for pick in (fields.get("salesAssembly") or {}).get("standard", []):
            if pick["id"] not in extra_ids:
                picks.setdefault(pick["id"], (pick, pick.get("kind")))
    # A verified additional installation can share a catalogue ID with an
    # existing part, e.g. identical locks mounted on the inner and outer doors.
    for extra in companions:
        key = extra.get("installation", extra["id"])
        if key in picks:
            pick, kind = picks[key]
            total = Decimal(str(pick["perUnit"])) + Decimal(str(extra["perUnit"]))
            picks[key] = (dict(pick, perUnit=float(total)), kind)
        else:
            picks[key] = (extra, extra.get("kind"))
    if not picks:
        return []
    current = {key: (kind, metadata, price) for key, kind, metadata, price in db.execute(
        "SELECT id,kind,metadata,price FROM price_catalog WHERE company=? AND archived=0 "
        "AND id IN (SELECT value FROM json_each(?))", (company, json.dumps([p["id"] for p, _ in picks.values()])))}
    # A missing former self-made part needs a review row. A positive move back
    # to purchasing removes it from this ledger even if its formula still exists.
    result = []
    for pick, original in picks.values():
        kind, metadata, price = current.get(pick["id"], (original, None, None))
        if kind == "accessory":
            result.append((pick, metadata, price))
    return result


def fixed_post(item, price, binding):
    # A direct kit rate is already shared across the two posts. Never add it
    # on top of a formula, whether fitted as standard or with an option.
    return (not binding and ae_kits.kit_of(item.get("code")) == ae_kits.POSTS and
            item.get("kitCost") == ae_kits.POSTS and price and Decimal(price) > 0)


def calculate(db, company, fields, *, companions=(), sheet=None, selected=None, catalog=None, formulas=None):
    """Use only cabinet components. Order quantity belongs to the caller."""
    if selected is None:
        from quote_bom import selected as option_rows
        selected = option_rows(fields)
    picks = _current_parts(db, company, fields, companions, sheet, selected, catalog or {})
    # Pre-catalogue manual rows have no identity. Do not silently drop them or bind by a similar name.
    manual = [dict(key=f"manual:{i}", name=part["name"], quantity=part.get("perUnit"), unit="件", grade="",
                   source="历史手填自制件", issue="未关联自制件档案和公式", amount=None, weight=None, reference=False)
              for i, part in enumerate(fields.get("extras", ())) if part.get("name", "").strip()]
    if not picks:
        return manual
    library, bindings = formulas or cost_book(db, company)
    result = []
    for pick, metadata, price in picks:
        key = pick["id"]
        row = dict(id=key, key="part:" + pick.get("installation", key), quantity=pick.get("perUnit"), source="自制件成本库",
                   code=pick.get("code", ""), name=pick.get("name", ""), unit=pick.get("unit", ""),
                   amount=None, weight=None, grade="", reference=False, formula="")
        try:
            item = json.loads(metadata) if metadata else {}
            row.update({k: pick.get(k, item.get(k, "")) for k in ("name", "code", "unit")})
            if pick.get("label"):
                row["name"] = pick["label"]
            if inner_part(sheet, pick, item):
                # The binding signs the model's source size. Formula inputs still use this cabinet.
                pick = dict(pick, specification=item["specification"])
            if fixed_post(item, price, bindings.get(key)):
                if pick.get("code") != item["code"] or pick.get("modelVersion", item["version"]) != item["version"]:
                    raise Incomplete("内门立柱型号或版次已变化")
                qty = Decimal(str(pick["perUnit"]))
                if qty <= 0 or qty % 1:
                    raise Incomplete("请核对内门立柱套数")
                row.update(source="内门立柱 · 整套单价", amount=float((Decimal(price) * qty).quantize(
                    Decimal(".01"), rounding=ROUND_HALF_UP)), formula="按套计入自制件")
                result.append(row)
                continue
            rule, selection = _bound_rule(pick, item, library, bindings.get(key), row)
            _material(row, rule, selection, library, fields)
        except Incomplete as exc:
            row["issue"] = str(exc)
        except (DecimalException, ValueError, OverflowError, TypeError, AttributeError):
            row["issue"] = "请核对自制件档案和材料公式参数"
        result.append(row)
    return result + manual
