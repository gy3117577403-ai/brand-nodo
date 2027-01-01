"""Validate sales add-ons against the current technical assembly without creating a BOM job."""
import json

import ae_fixings
import ae_inner_door
import ae_inner_hardware
import ae_sales
import material_bom
import material_catalog
import material_fittings
import material_standards
import mount_editions
import mount_reviews
import price_library
import quote_bom
import sales_door_lock
import ae_kits
import sales_inner_cost
import sales_lock_prices
import sales_mount
from workspace_common import Problem, need, string


CONFIGURATION = ("kind", "series", "model", "frontDoor", "doorHinge", "width", "height", "depth",
                 "baseHeight", "material", "cabinetMaterial", "mountMaterial", "thickness", "quantity", "unit")
NO_MATCH = "该附件未适配当前柜型、开向或规格，或应随主件联动。"
LOCATE_ONLY = "该附件仅供定位，暂不能添加到报价。"
NOT_SUPPORTED = "该系列暂无已确认的随柜附件适配。"


def inner_choice(raw):
    need(isinstance(raw, dict) and not raw.keys() - {"lock", "hinges", "brace", "strip", "lift"},
         "请核对内门板配件。")
    return ae_inner_hardware.equipment(raw)


def inner_snapshot(db, company, sheet, *, priced=False):
    options = (sheet.get("configuration") or {}).get("innerOptions")
    door = (sheet.get("fixingPlan") or {}).get("innerDoor") or {}
    if not options or not door.get("complete"):
        return {}
    leaf = next(p for p in door["parts"] if p["kind"] == "leaf")
    panel = sheet["innerPostRule"]["panel"]
    settings = dict(hinges=panel["defaultHinges"], lock=panel["lock"], brace=False, strip=False, lift=False)
    equipment = door["config"].get("equipment", {})
    settings.update({k: v for k, v in equipment.items() if k in settings})
    # Group the installation only for display. The pricing snapshot retains actual
    # upper/lower lengths and the individual hinge hardware, each on the leaf once.
    actual = sales_inner_cost.snapshot(db, company, sheet)
    rows = []
    for part in actual:
        kind = part["kind"]
        if kind not in ("hinge", "lock", "upper", "brace", "strip", "lift"):
            continue
        row = {k: part[k] for k in ("kind", "name", "code", "perUnit", "unit", "pending")}
        if kind == "upper":
            row.update(name=ae_kits.KITS[ae_kits.RODS][0], unit="套", kind="rods",
                       pending=any(r["pending"] for r in actual if r["kind"] in ("upper", "lower")))
        elif kind == "hinge":
            row.update(name="内门铰链")
        rows.append(dict(row, id="inner:" + row["kind"]))
    result = dict(innerEquipment=dict(parentItemId=leaf["item"], height=door["height"],
                                      settings=settings, options=options, rows=rows))
    if priced:
        result["innerHardware"] = actual
    return result


def same_configuration(fields, prior):
    # Omitted installation fields may be an older pricing projection. Omitting
    # doorLock explicitly restores the stock group after a manual selection.
    return (sales_door_lock.choice(fields) == prior.get("doorLock", "stock") and
            fields.get("innerEquipment") == prior.get("innerEquipment") and
            (not (prior.get("panelChoices") or fields.get("panelChoices")) or
             fields.get("sheetStock", prior.get("sheetStock")) == prior.get("sheetStock")) and
            all((fields.get(k, prior.get(k)) or "") == (prior.get(k) or "") for k in CONFIGURATION))


def dimensions(fields):
    """Only the private technical query uses engineering model names."""
    model, door = fields.get("model"), fields.get("frontDoor")
    target = sales_mount.model(fields)
    need(target and model in ("AE_SINGLE", "AE_DOUBLE"), NOT_SUPPORTED)
    if "cabinetMaterial" in fields:
        need(sales_mount.family(fields), "请选择柜体材质，再匹配标配和选配。")
    elif "mountMaterial" in fields:
        need(sales_mount.family(fields), "请选择安装板材质，再匹配标配和选配。")
    if model == "AE_SINGLE":
        hinge = sales_mount.hinge(fields)
        need(hinge, "请确认单门开向。")
    else:
        need(door == "DOUBLE", "请确认双开门型。")
        hinge = "both"
    need(not fields.get("doorHinge") or fields["doorHinge"] == hinge, "请核对柜体开向。")
    dims, units = quote_bom.dimensions(dict(fields, model=target, doorHinge=hinge,
                                           material=string(fields.get("material"), 100)))
    mount_reviews.dimensions(dict(dims={k: dims[k] for k in ("width", "height", "depth")}))
    return dims, units


def parts(groups):
    return [p for group in groups.values() for p in group]


def _current_groups(db, company, raw, saved):
    """Refile unsaved AE picks after a real move. Keep frozen picks in their saved groups."""
    groups = price_library.quote_groups(raw, saved)
    if not any(groups.values()):
        return groups
    moves = material_catalog.moved_parts(db, company)
    if not moves:
        return groups
    retained = {p["id"] for p in parts(saved)}
    result = {k: [] for k in groups}
    for kind, picks in groups.items():
        for pick in picks:
            key = pick.get("id") if isinstance(pick, dict) else None
            move = moves.get(key) if isinstance(key, str) and key not in retained else None
            result[move[1] if move else kind].append(pick)
    # The normal resolver still verifies ID, revision, uniqueness, quantity and current fit.
    return result


def canopy_spec(sheet, key):
    """Read formed W × H × D from the matched model, without mutating the signed stock specification."""
    layout = (sheet or {}).get("fixingPlan") or {}
    for part in (layout.get("outfit") or {}).get("parts", ()):
        if part.get("item") != key or part.get("kind") not in ("weld", "slope"):
            continue
        size = [part.get(k) for k in ("width", "height", "depth")]
        if all(type(v) in (int, float) and v > 0 for v in size):
            return " × ".join(f"{v:g}" for v in size) + " mm"
    return ""


def unit_scope(sheet):
    """Read-only display evidence. Never persist it in a sale or add to a BOM."""
    spec = sheet.get("spec") or {}
    if spec.get("model") not in ("AE-101", "AE-202"):
        return None
    core = sheet.get("structurePlan") or {}
    plate = bool(core.get("width") and core.get("height") and core.get("studs") and
                 (core.get("mountPlateRule") or core.get("studRule")))
    parents = (sheet.get("configuration") or {}).get("parentItemIds") or {}
    roots = {}
    for row in sheet["rows"]:
        if row["depth"]:
            continue
        parent = parents.get(row["id"])
        owners = ([parent] if parent else []) + [p["id"] for p in row.get("companions") or ()]
        roots[row["id"]] = dict(standard=bool(row["standard"]), parents=list(dict.fromkeys(owners)))
    return dict(plate=plate, doors=2 if spec["model"] == "AE-202" else 1, roots=roots)


def rows_for_display(sheet, selected):
    result = []
    parents = sheet.get("configuration", {}).get("parentItemIds", {})
    for row in sheet["rows"]:
        if row["id"] in selected and not row["depth"]:
            continue
        identity = {k: row.get(k) for k in ("id", "code", "name", "kind", "unit", "specification", "perUnit",
                                            "modelVersion", "ruleVersion", "priceVersion")}
        if parent := parents.get(row["id"]):
            identity["parentItemId"] = parent
        result.append(dict(identity, total=row["quantity"],
                           linked=bool(row["depth"] or row["source"] == "关联" or row.get("railLinked"))))
    return result


def configuration_snapshot(sheet):
    """Carry the resolved installation only. Process usage is not an additional sale."""
    configuration = sheet.get("configuration")
    if not configuration:
        return {}
    processes = []
    for row in configuration.get("processes", ()):
        item = {k: row[k] for k in ("id", "name", "code", "unit", "perUnit", "inner", "parentItemId") if k in row}
        item["total"] = round(row["perUnit"] * sheet["units"], 6) if row.get("perUnit") is not None else None
        processes.append(item)
    snapshot = dict(configuration={k: configuration[k] for k in ("target", "revision")}, processes=processes)
    installed = {r["id"] for r in sheet["rows"] if not r["depth"]}
    parents = {k: v for k, v in configuration.get("parentItemIds", {}).items()
               if k in configuration.get("options", {}) and k in installed and v in installed}
    if parents:
        snapshot["optionParents"] = parents
    return snapshot


def lock_groups(sheet):
    def group(rows):
        return [r for r in rows_for_display(dict(rows=rows), set()) if sales_door_lock.is_lock_part(r)]
    return dict(default=group(sheet["baseline"]), actual=group(sheet["rows"]))


def door_lock_groups(db, company, fields):
    """Return live, unpriced groups. Only the caller may supply a trusted frozen sale."""
    return lock_groups(Assembly(db, company, fields).check([]))


def fitting_rectangles(spec, fit):
    """Reuse the placed copies from material_fittings.bind, excluding datum-only positions."""
    if not fit or fit.get("datum"):
        return
    width = (spec["width"]-10)/2 if spec["model"] == "AE-202" else spec["width"]-5
    for instance in fit["instances"]:
        right = instance["face"] == "right"
        x, y, w, h, _ = material_fittings.pose(fit["template"], fit["size"], instance, right, width,
                                               spec["height"]-6, fit.get("upright", False))
        yield right, instance["side"], x-w/2, y-h/2, x+w/2, y+h/2


def option_conflicts(rows, *, inner_rule=None, lifting_rule=None, rectangles=None):
    """Index known exclusions from the current matching pass, without fitting every pair."""
    result = {row["id"]: set() for row in rows}
    by_id = {r["id"]: r for r in rows}
    kinds, groups, occupied = {}, {}, {}

    def exclude(a, b):
        if b in result and b != a:
            result[a].add(b)
            result[b].add(a)

    for row in rows:
        key = row["id"]
        kind = ae_fixings.kind(row)
        kinds.setdefault(kind, []).append(key)
        if group := row.get("group"):
            for other in groups.setdefault(group, []):
                if row.get("exclusive") or other.get("exclusive"):
                    exclude(key, other["id"])
            groups[group].append(row)
        edition = row.get("mountEdition", {})
        for link in (edition.get("profile") or {}).get("links", ()):
            target = by_id.get(link["id"])
            if link["mode"] == "exclude" and target and target.get("modelVersion") == link["version"]:
                exclude(key, link["id"])
        if kind == "weld":
            for target in (edition.get("parameters") or {}).get("excludes", ()):
                exclude(key, target)
        for face, side, x, y, right, top in (rectangles or {}).get(key, ()):
            plane = occupied.setdefault((face, side), [])
            for other, x0, y0, x1, y1 in plane:
                if min(right, x1) > max(x, x0)+.001 and min(top, y1) > max(y, y0)+.001:
                    exclude(key, other)
            plane.append((key, x, y, right, top))

    roofs = kinds.get("weld", []) + kinds.get("slope", [])
    for variants in (roofs, kinds.get("wall", []), kinds.get("ring", [])):
        for index, key in enumerate(variants):
            for other in variants[:index]:
                exclude(key, other)
    for eye in kinds.get("ring", []):
        for row in rows:
            key = row["id"]
            separate = (key in kinds.get("weld", ()) and
                        row.get("mountEdition", {}).get("placement", {}).get("kind") == "panel")
            if row["code"] in (lifting_rule or {}).get("exclude", ()) or key in roofs and not separate:
                exclude(eye, key)
    if (inner_rule or {}).get("excludeStay"):
        for inner in kinds.get("innerDoor", ()):
            for row in rows:
                if row.get("assemblyRole") == "stay":
                    exclude(inner, row["id"])
    return {key: sorted(ids) for key, ids in result.items() if ids}


class Assembly:
    """One request, one database snapshot, no persisted technical document."""

    def __init__(self, db, company, fields, *, frozen=None, stay_position=None, retained=None):
        self.db, self.company = db, company
        self.fields = fields
        # This is supplied only by callers rechecking a stored confirmation, never from posted fields.
        self.configuration_revision = frozen.get("configuration", {}) if frozen is not None else None
        self.door_lock = sales_door_lock.choice(fields)
        self.inner = inner_choice(fields["innerEquipment"]) if "innerEquipment" in fields else None
        dims, self.units = dimensions(fields)
        info = material_catalog.catalog(db, company)
        self.spec = material_standards.parameters(info, dims)
        self.scope = mount_editions.scope_of(self.spec)
        self.material_choice = ""
        if "cabinetMaterial" in fields:
            self.material_choice = "柜体选用" + sales_mount.cabinet_label(fields)
        elif fields.get("mountMaterial"):
            self.material_choice = "安装板选用" + sales_mount.label(fields)
        self.sheet_stock = fields.get("sheetStock") if "mountMaterial" in fields or "cabinetMaterial" in fields else None
        self.book = ae_sales.catalogue(db, company)
        if self.book:
            # Retain the original placement independently of the commercial revision.
            # Switching another fitting or the lock still uses the current rulebook.
            position = stay_position or ae_sales.saved_stay(fields if retained is None else retained, self.scope)
            if position:
                self.book = dict(self.book, stayPosition=position)
        self.base = self.compose([])
        self.configuration = self.base.get("configuration")
        self.standard = {r["id"]: r for r in self.base["rows"]}
        self.options = {}
        self.following = set()
        if not self.book or self.base["warnings"]:
            return
        items = material_standards.inventory(db, company)
        self.inventory = items
        _, lift, _, _ = ae_sales.prepare_hardware(db, company, items, self.spec)
        # The same scope, version and live match as the technical picker.
        # A whole-part review is separate and cannot grant or replace this match.
        ae_sales.selection(items, db, company, self.spec, self.book, lift)
        included = {r["code"] for r in self.standard.values()}
        if "mountMaterial" in fields:
            included.add(material_fittings.AE_PROFILE["mountPlateRule"]["code"])
        # An installed engineering approval policy can veto even a geometrically matched model.
        unapproved_lock = getattr(material_standards, "unapproved_lock", None)
        configured = self.configuration is not None
        allowed = set(self.configuration["optionIds"]) if configured else set()
        for key, item in items.items():
            if (not item.get("selectable") or not item.get("aePick") or item["code"] in included
                    or sales_door_lock.is_lock_part(item)
                    or (item.get("fitting") or {}).get("trialLock")
                    or (unapproved_lock and unapproved_lock(item))
                    or configured and key not in allowed
                    or not material_bom.compatible(item, self.spec, info, configured=configured)):
                continue
            if configured:
                self.options[key] = item
                continue
            rules = material_standards.rules_for(item, self.spec["model"], info)
            if rules and all(r["qty"]["type"] == "follow" for r in rules):
                # Automatic children are already installed by their parent. An optional
                # follower can be requested only with its parent and derived quantity.
                if not any(r["mode"] == "optional" for r in rules):
                    continue
                self.following.add(key)
            self.options[key] = item

    def require_sale(self, pick, prior=None):
        """An old selection may remain on its own cabinet, never seed a new sale."""
        key = pick["id"]
        item = self.options.get(key)
        need(item and item["version"] == pick.get("version"), NO_MATCH)
        if not material_fittings.locate_only(item["code"], item["version"]):
            return
        if (prior and self.units <= (quote_bom.numeric(prior.get("quantity")) or 0)
                and same_configuration(dict(self.fields, quantity=prior["quantity"]), prior)):
            for saved in parts(prior.get("catalogParts", {})):
                if (saved["id"] == key and saved.get("version") == pick["version"]
                        and saved["revision"] == pick["revision"] and pick["perUnit"] <= saved["perUnit"]):
                    return
        raise Problem(409, LOCATE_ONLY)

    def compose(self, steps, *, lock_value=None, **engineering):
        data = dict(spec=self.spec, units=self.units, steps=steps)
        value = self.door_lock if lock_value is None else lock_value
        # Match probes and removal checks may intentionally omit the parent.
        inner = self.inner if not engineering and any(
            self.options[step["id"]]["code"] == ae_inner_door.CODES["leaf"] for step in steps) else None
        sheet = material_bom.compose(self.db, self.company, "sales", "preview", 0, data, None, False,
                                     sales_trial=not engineering, sales_assembly=True, assembly_book=self.book,
                                     sheet_stock=self.sheet_stock, sales_lock=sales_door_lock.setting(value),
                                     configuration_revision=self.configuration_revision,
                                     sales_inner=inner,
                                     **engineering)
        if value != "stock" and "configuration" in sheet:
            need(sheet["configuration"]["replaceable"], "当前标准配置不允许换锁，请恢复随规格。", 409)
        sales_door_lock.validate(sheet, value, self.book)
        return sheet

    def lock_record(self, sheet, *, freeze=False):
        lock = dict(value=self.door_lock, current=sales_door_lock.current(sheet))
        if self.door_lock == "stock":
            return lock
        lock.update(lock_groups(sheet))
        return sales_lock_prices.freeze(self.db, self.company, lock) if freeze else lock

    def lock_options(self, sheet, selected):
        """Offer only choices that can actually be assembled with the current add-ons."""
        options = []
        initial = sales_door_lock.installed(sheet["baseline"])
        available = (len(initial) == 1 and sales_door_lock.approved(initial[0], self.spec, self.book)
                     and sheet.get("configuration", {}).get("replaceable", True))
        for value, label in sales_door_lock.LABELS.items():
            if value == "MS813" and self.spec["model"] != "AE-101":
                continue
            if value not in ("stock", self.door_lock):
                if not available:
                    continue
                try:
                    self.check(selected, lock_value=value)
                except Problem:
                    continue
            options.append(dict(value=value, label=label))
        return options

    def lock_preview(self, sheet, selected, frozen, *, options=None):
        if options is None:
            options = self.lock_options(sheet, selected)
        result = dict(value=self.door_lock, current=sales_door_lock.current(sheet), options=options)
        if self.door_lock != "stock":
            if frozen.get("value") != self.door_lock or frozen.get("deltaCents") is None:
                frozen = self.lock_record(sheet, freeze=True)
            result["deltaCents"] = frozen.get("deltaCents")
        if len(options) == 1:
            result["reason"] = "当前规格暂无可更换的已适配门锁。"
        return result

    def approved(self, key, version):
        item = self.options.get(key)
        return item and item.get("assemblyRole") and item["version"] == version

    def snapshot(self, sheet, selected, at, *, previous_lock=None):
        source = self.scope + " · " + material_standards.AE["version"]
        snapshot = configuration_snapshot(sheet)
        if position := ae_sales.stay_position(sheet.get("structurePlan", {}).get("config")):
            snapshot["stayPosition"] = position
        snapshot.update(inner_snapshot(self.db, self.company, sheet, priced=True))
        if config := snapshot.get("configuration"):
            label = "V" + str(config["revision"]) if config["revision"] else "默认"
            source = f'{self.scope} · 标准配置库 {config["target"]} {label}'
        revision = self.book["revision"] if self.book else ""
        if revision:
            source += " · 装配目录 " + revision[:10]
        lock = self.lock_record(sheet)
        if at and self.door_lock != "stock":
            # Updating an unrelated accessory must not reprice an unchanged lock.
            if (previous_lock and previous_lock.get("value") == self.door_lock
                    and type(previous_lock.get("deltaCents")) is int):
                need(all(_identity(lock[key]) == _identity(previous_lock[key]) for key in ("default", "actual")),
                     "标配门锁或锁杆（MS821）已变化，请重新核对门锁。", 409)
                lock = previous_lock
            else:
                lock = sales_lock_prices.freeze(self.db, self.company, lock)
        return dict(scope=self.scope, source=source, confirmedAt=at, catalogRevision=revision,
                    doorLock=lock, **snapshot,
                    standard=rows_for_display(sheet, {p["id"] for p in selected}))

    def check(self, selected, *, lock_value=None, rectangles=None, **engineering):
        """Test the entire installation, including implicit companions and exclusive groups."""
        if self.material_choice and ((not self.configuration and not self.base["rows"]) or self.base["warnings"]):
            details = " ".join(self.base["warnings"][:2])
            raise Problem(422, f"{self.material_choice}，暂未匹配到完整标配。{details}"
                               "请先点「保存选型」保留草稿，再联系技术核对。")
        need(not self.base["warnings"], " ".join(self.base["warnings"][:3]))
        if not selected and not engineering and lock_value is None:
            return self.base
        steps = []
        for pick in selected:
            key = pick["id"]
            need(key not in self.standard, "标配已包含在柜体中，不能作为选配重复计价。")
            item = self.options.get(key)
            need(item, NO_MATCH)
            need(item["version"] == pick.get("version") and item["revision"] == pick["revision"],
                 "附件版本已更新，请重新选用。", 409)
            steps.append(dict(type="add", id=key, qty=pick["perUnit"]))
        sheet = self.compose(steps, lock_value=lock_value, **engineering)
        need(not sheet["warnings"], " ".join(sheet["warnings"][:3]))
        if any(self.options[pick["id"]]["code"] == ae_inner_door.CODES["leaf"] for pick in selected):
            self.check_inner(sheet)
        roots = {r["id"]: r for r in sheet["rows"] if not r["depth"]}
        if not self.configuration:
            need(all(key in roots and roots[key]["perUnit"] >= row["perUnit"]
                     for key, row in self.standard.items() if not row["depth"] and
                     (lock_value is None or not sales_door_lock.is_lock_part(row))), "选配与标配冲突，请重新选择。")
        for pick in selected:
            row = roots.get(pick["id"])
            if self.configuration:
                expected = sheet["configuration"]["options"].get(pick["id"])
                need(expected is not None and row and row["perUnit"] == expected,
                     "选配条件或用量不符合装配库，请核对上级配件和规格。", 409)
            need(row and not row["standard"] and row.get("modelVersion") == pick["version"]
                 and (pick["perUnit"] is None or row["perUnit"] == pick["perUnit"]),
                 "附件装配数量或版本不匹配，请重新核对。")
            need(not (row.get("companions") or row.get("railLinked") or row.get("lockFollower")
                      or row.get("innerFollower") or row.get("rule") and row["rule"]["mode"] != "optional"),
                 "联动配件已随主件带入，不能重复计价。")
            if row["id"] in self.following:
                amounts = {key: r["perUnit"] for key, r in roots.items()}
                need(row.get("rule") and row["perUnit"] == material_standards.quantity(
                    row["rule"]["qty"], self.spec, amounts), "请核对该附件的配套主件和联动用量。")
            need(row.get("assemblyRole") or row.get("mountEdition", {}).get("placement")
                 or mount_reviews.has_rule(row, self.scope, self.spec), NO_MATCH)
        # Re-use the fitting engine for dimensions, number of copies and overlap of door-mounted parts.
        mounted = [dict(id=r["id"], name=r["name"], code=r["code"], version=r["modelVersion"],
                        asset=r["modelAsset"], perUnit=r["perUnit"], mountRevision=r["fitting"]["revision"])
                   for r in roots.values() if (r.get("fitting") or {}).get("size") and not r.get("assemblyRole")
                   and not r.get("mountEdition", {}).get("placement")]
        if mounted:
            material_fittings.bind(self.db, self.company, dict(model=self.spec["model"], doorHinge=self.spec["hinge"]),
                                   self.spec, mounted)
            for part in mounted:
                need(part.get("state") == "placeable", part.get("note") or NO_MATCH)
                if rectangles is not None:
                    rectangles[part["id"]] = tuple(fitting_rectangles(self.spec, part.get("trialFit")))
        return sheet

    def check_inner(self, sheet):
        if not (sheet.get("configuration") or {}).get("innerOptions"):
            return
        door = (sheet.get("fixingPlan") or {}).get("innerDoor") or {}
        need(door.get("complete") and door.get("fits") and not door.get("issues"),
             " ".join(door.get("issues", ())[:2]) or "内门板未完整装配，请核对规格和立柱。")
        for part in sales_inner_cost.installed(sheet):
            if part["kind"] in ("lock", "upper", "lower"):
                need(any(item.get("code") == part["code"] and item.get("modelCode") == part["modelCode"]
                         and sales_door_lock.approved(dict(part, id=key), self.spec, self.book)
                         for key, item in self.inventory.items()),
                     part["name"] + "未完成当前材质或开向的装配适配，请联系技术核对。", 409)

    def check_addition(self, selected, item, independent, *, rectangles=None):
        # Test a single installation, even for a separately quoted piece. An
        # existing standalone line must remain compatible with this addition.
        proposed = [*selected, dict(item, perUnit=self.options[item["id"]].get("assemblyCount"))]
        sheet = self.check(proposed, rectangles=rectangles)
        if independent:
            check_independent(self, proposed, independent, sheet=sheet)
        return sheet

    def describe_choice(self, option):
        item = self.options[option["id"]]
        show = quote_bom.prices_visible(self.db)
        details = {k: item[k] for k in ("code", "name", "kind", "unit", "measure", "specification", "revision", "version")}
        return dict(option, **details, hasSalesPrice=price_library.sales_price(item) is not None,
                    hasBusinessPrice=item["price"] is not None and item["basis"] == "业务价",
                    price=item["price"] if show else None, basis=item["basis"] if show else "")

    def choices(self, selected, independent=(), *, sheet=None):
        chosen = {p["id"]: p for p in selected}
        separate = {p["id"] for p in independent}
        sheet = sheet or self.check(selected)
        configuration = sheet.get("configuration", {})
        options, rows, rectangles = [], [], {}
        available = configuration.get("options")
        for key, item in self.options.items():
            if available is not None and available.get(key) is None:
                continue
            if key in separate or material_fittings.locate_only(item["code"], item["version"]):
                continue
            if key not in chosen:
                try:
                    candidate = self.check_addition(selected, item, independent, rectangles=rectangles)
                except Problem:
                    continue
            else:
                candidate = sheet
            root = next(r for r in candidate["rows"] if r["id"] == key and not r["depth"])
            rows.append(root)
            count = root["perUnit"]
            fields = dict(id=key)
            if fitted := canopy_spec(candidate, key):
                fields["fittedSpec"] = fitted
            if parent := configuration.get("parentItemIds", {}).get(key):
                fields["parentItemId"] = parent
            fields.update(perUnit=count, fixed=bool(self.configuration or item.get("assemblyCount") or key in self.following),
                          standalone=key not in self.following and not parent)
            options.append(fields)
        conflicts = option_conflicts(rows, inner_rule=sheet.get("innerPostRule"),
                                     lifting_rule=sheet.get("liftingRule"), rectangles=rectangles)
        for option in options:
            if option["id"] in conflicts:
                option["conflicts"] = conflicts[option["id"]]
            yield option


def independent_parts(db, qid, cabinet_id):
    """Only server-bound sales lines reserve a part on their own source cabinet."""
    rows = db.execute("SELECT fields FROM lines WHERE quote_id=? AND json_extract(fields,'$.accessorySource')=?",
                      (qid, cabinet_id))
    return [part for row in rows for part in parts(json.loads(row["fields"])["catalogParts"])]


def check_distinct(mounted, independent):
    seen = set()
    for part in independent:
        key = part["id"]
        need(key not in seen, "该附件已独立报价，请在已有附件行调整数量。", 409)
        need(key not in mounted, "该附件已随柜带入，不能重复计价。请核对标配、选配或独立附件。", 409)
        seen.add(key)


def check_independent(assembly, attached, independent, *, sheet=None):
    """Check actual fitting quantities. A separately sold piece is never installed in the cabinet BOM."""
    mounted = sheet if sheet is not None else assembly.check(attached)
    check_distinct({row["id"] for row in mounted["rows"]}, independent)
    # A saved standalone line keeps its sales snapshot when only the catalogue
    # price or freight weight changes. Revalidate its actual model and specification.
    for part in installation_picks(assembly, independent):
        key = part["id"]
        item = assembly.options.get(key)
        need(item and key not in assembly.following and
             key not in mounted.get("configuration", {}).get("parentItemIds", {}), NO_MATCH)
        # The sales line holds the order quantity. The technical fit is tested at the
        # same per-cabinet quantity as in Assembly.choices, including dedicated hardware.
        assembly.check([*attached, dict(part, perUnit=item.get("assemblyCount"))])


def independent_picks(db, company, qid, cabinet, raws):
    """Price separate lines, then verify their combined technical fit on the source cabinet."""
    fields = cabinet["fields"]
    assembly = Assembly(db, company, fields)
    groups, entries = [], []
    for raw in raws:
        picks = price_library.quote_picks(db, company, raw, {}, assembly_option=assembly.approved)
        rows = parts(picks)
        need(len(rows) == 1 and rows[0]["perUnit"] == 1, "请选择一个当前柜体已适配的独立附件。")
        assembly.require_sale(rows[0])
        groups.append(picks)
        entries.append(rows[0])
    need(entries, "请选择独立附件。")
    existing = independent_parts(db, qid, cabinet["key"])
    attached = installation_picks(assembly, parts(fields.get("catalogParts", {})))
    mounted = assembly.check(attached)
    config = mounted.get("configuration", {})
    check_distinct({row["id"] for row in mounted["rows"]}, [*existing, *entries])
    proposed = list(attached)
    for part in entries:
        key = part["id"]
        need(key not in assembly.following and key not in config.get("parentItemIds", {})
             and ("options" not in config or config["options"].get(key) is not None), NO_MATCH)
        proposed.append(dict(part, perUnit=assembly.options[key].get("assemblyCount")))
    # Sales quantities are per order. Only this temporary simulation uses engineering quantities.
    fitted = assembly.check(proposed)
    if existing:
        check_independent(assembly, proposed, existing, sheet=fitted)
    return groups


def independent_pick(db, company, qid, cabinet, raw):
    return independent_picks(db, company, qid, cabinet, [raw])[0]


def recheck_independent(assembly, independent):
    """Increasing a loose line must still fit its cabinet and the active option branch."""
    for part in independent:
        assembly.require_sale(part)
    attached = installation_picks(assembly, parts(assembly.fields.get("catalogParts", {})))
    check_independent(assembly, attached, independent)


def guard_independent(db, company, qid, line, fields, picks):
    separate = independent_parts(db, qid, line["key"])
    if not separate:
        return
    need(fields.get("model") in ("AE_SINGLE", "AE_DOUBLE"), "请先移除该柜体的独立附件，再更换产品系列。", 409)
    prior, attached = line["fields"], parts(picks)
    if same_configuration(fields, prior) and attached == parts(prior.get("catalogParts", {})):
        # Both sides come from storage. Preserve the original assembly on a
        # reprice, but never let a retained row be billed twice.
        if bound(prior):
            mounted = attached + prior["salesAssembly"]["standard"]
        else:
            mounted = Assembly(db, company, fields, retained=prior).check(attached)["rows"]
        check_distinct({p["id"] for p in mounted}, separate)
        return
    assembly = Assembly(db, company, fields, retained=_retained_stay(prior, attached))
    check_independent(assembly, _retained_for_fit(assembly, attached, prior.get("catalogParts", {})), separate)
    for part in separate:
        assembly.require_sale(part)


def bound(fields):
    """A confirmed, matched sales selection. A legacy sales line has no such snapshot."""
    return bool(fields.get("salesAssembly") and fields.get("model") in ("AE_SINGLE", "AE_DOUBLE")
                and not fields.get("materialBom"))


def _identity(rows):
    return sorted((r["id"], r.get("code"), r.get("modelVersion"), r["perUnit"], r["total"],
                   r.get("linked", False), r.get("ruleVersion"), r.get("unit")) for r in rows)


def installation_picks(assembly, selected):
    """A price revision alone does not invalidate a frozen, unchanged model.

    Only server-owned picks reach this check. Use the current revision solely
    to validate installation, never to update the price in a quotation.
    """
    result = []
    for pick in selected:
        item = assembly.options.get(pick["id"])
        need(item and item.get("version") == pick.get("version"), NO_MATCH, 409)
        if item["revision"] != pick["revision"]:
            # The engineering directory may use a display alias, e.g. wall mounts.
            # Compare the two commercial records, never a display label.
            meta = json.loads(price_library.find(assembly.db, assembly.company, pick["id"])["metadata"])
            need(all(meta.get(k) == pick.get(k) for k in
                     ("code", "name", "unit", "measure", "version", "specification")),
                 "已确认的附件或适配发生变化，请销售重新核对选型。", 409)
        result.append(dict(pick, revision=item["revision"]))
    return result


def _retained_for_fit(assembly, selected, saved):
    # Permit only the exact persisted pick. Increased quantities and newly
    # selected parts must still use the current catalogue revision.
    original = {p["id"]: p for p in parts(saved)}
    retained = installation_picks(assembly, [p for p in selected if p == original.get(p["id"])])
    current = {p["id"]: p for p in retained}
    return [current.get(p["id"], p) for p in selected]


def verified_selection(assembly, fields):
    selected = installation_picks(assembly, quote_bom.selected(fields))
    sheet = assembly.check(selected)
    prior = fields["salesAssembly"]
    current = assembly.snapshot(sheet, selected, None)
    if "innerHardware" in prior or "innerEquipment" in fields:
        def installed(snapshot):
            return [(p["kind"], p["code"], p["perUnit"], p.get("lengthMm"))
                    for p in snapshot.get("innerHardware", ())]
        need(installed(prior) == installed(current), "内门配件或用量已变化，请重新核对选型。", 409)
    need(prior["scope"] == current["scope"] and _identity(prior["standard"]) == _identity(current["standard"])
         and prior.get("configuration") == current.get("configuration")
         and prior.get("processes", []) == current.get("processes", [])
         and prior.get("doorLock", {}).get("value", "stock") == assembly.door_lock,
         "标配或联动件已变化，请销售重新核对选型后再交接。", 409)
    return sheet


def handoff(db, company, fields):
    """Only hand off a server-resolved assembly matching the confirmed sale."""
    assembly = Assembly(db, company, fields, frozen=fields["salesAssembly"])
    return quote_bom.for_technical(verified_selection(assembly, fields))


def sales_model(fields, model, side):
    """Keep the original quotation identity separate from the technical model."""
    double = model == "AE-202"
    need(double or (model == "AE-101" and side in ("left", "right")), "请确认单开门的铰链方向。")
    fields.update(model="AE_DOUBLE" if double else "AE_SINGLE", doorHinge="",
                  frontDoor="DOUBLE" if double else "LEFT_SINGLE" if side == "left" else "RIGHT_SINGLE")


def sync_parts(db, company, parts, prior, depth, *, previous=(), fixing=None):
    """A removed plinth owns its covers. Do not disturb unrelated manually selected parts."""
    base, cover = (ae_sales.ae_outfit.CODES[k] for k in ("base", "cover"))
    had_base = any(r.get("code") == base for r in (*prior["rows"], *previous))
    if had_base and not any(p.get("code") == base for p in parts):
        parts = [p for p in parts if p.get("code") != cover]
        ae_sales.clear_base(fixing)
    leaf = ae_sales.ae_inner_door.CODES["leaf"]
    if fixing and not any(p.get("code") == leaf for p in parts) and any(
            r.get("code") == leaf and not r.get("standard") for r in (*prior["rows"], *previous)):
        fixing.pop("innerDoor", None)
    return ae_sales.ae_lifting.sync_parts(db, company, parts, depth) if depth else parts


def engineering_revision(db, company, configuration, previous, prior, loose, *, fixing, hinges, locks,
                         policy, confirmed_at=None, order_model=False):
    """Replay a sales selection with engineering positions, never a second priced BOM.

    Only a change proposal receives a new commercial snapshot. Neither the
    unsaved preview nor the CAD job writes the source line or any history.
    """
    fields = quote_bom.engineering_fields(configuration, previous)
    sales_model(fields, configuration["model"], configuration["doorHinge"])
    chosen = sales_door_lock.apply_choice(fields, previous, fixing)
    # Check the old specification *before* applying deliberate changes. A new
    # catalogue rule must not enter an existing handoff via a hole-only edit.
    unchanged = (dimensions(previous) == dimensions(fields) and previous.get("doorLock", "stock") == chosen
                 and (chosen == "stock" or previous.get("cabinetMaterial") == fields.get("cabinetMaterial")))
    original_assembly = Assembly(db, company, previous, frozen=previous["salesAssembly"])
    original = verified_selection(original_assembly, previous)
    leaf = ae_sales.ae_inner_door.CODES["leaf"]
    if not any(p.get("code") == leaf for p in loose) and not any(
            r.get("standard") and r.get("code") == leaf for r in original["rows"]):
        fields.pop("innerEquipment", None)
    assembly = original_assembly if unchanged else Assembly(db, company, fields)
    existing = {p["id"]: p for p in quote_bom.selected(previous)}
    requested = {p["id"]: p["perUnit"] for p in loose}
    if order_model:
        position = ae_sales.stay_position((fixing or {}).get("structure"))
        if position and position != ae_sales.stay_position(prior.get("structurePlan", {}).get("config")):
            assembly = Assembly(db, company, fields, frozen=previous["salesAssembly"] if unchanged else None,
                                stay_position=position)
    controlled = ae_sales.engineering_roles(prior, fixing, assembly.options, order_model=order_model)
    need(not requested.keys() & controlled.keys(), "门板结构件不能重复添加。")
    requested.update(controlled)
    versions = {p["id"]: p["version"] for p in loose}
    versions.update({k: assembly.options[k]["version"] for k in controlled if k in assembly.options})
    versions.update({r["id"]: r.get("modelVersion") for r in prior["rows"] if r["id"] in controlled})
    picks = {k: [] for k in price_library.MODEL_KINDS}
    for key, qty in requested.items():
        item = assembly.options.get(key)
        need(item and item.get("version") == versions[key], NO_MATCH, 409)
        old = existing.get(key)
        revision = old["revision"] if old and old["version"] == versions[key] else item["revision"]
        picks[item["kind"]].append(dict(id=key, revision=revision, perUnit=qty))
    groups = price_library.quote_picks(db, company, picks, previous.get("catalogParts", {}),
                                      assembly_option=assembly.approved)
    selected = installation_picks(assembly, parts(groups))
    same = unchanged and requested == {k: p["perUnit"] for k, p in existing.items()}
    default = original if same else assembly.check(selected)
    settings = ae_sales.engineering_settings(default, prior, fixing, assembly.options, assembly.spec)
    inner = (default.get("fixingPlan") or {}).get("innerDoor")
    allowed = set((default.get("configuration") or {}).get("innerOptions", ()))
    if not inner:
        settings.pop("innerDoor", None)
        fields.pop("innerEquipment", None)
    elif allowed:
        # A position-only edit must retain the quoted hardware. Older dossiers
        # can contain settings for a leaf which has since been removed.
        current_door = (prior.get("fixingPlan") or {}).get("innerDoor")
        if not current_door and not (fixing or {}).get("innerDoor"):
            settings.pop("innerDoor", None)
        choice = settings.get("innerDoor", {}).get("equipment")
        if choice is None and previous.get("innerEquipment"):
            door = settings.setdefault("innerDoor", dict(inner["config"]))
            door["equipment"] = dict(previous["innerEquipment"])
    if not hinges and "hingePlan" in default:
        plan = default["hingePlan"]
        hinges = dict(hingeTop=plan["top"], hingeBottom=plan["bottom"], sides=plan["sides"])
    sheet = assembly.check(selected, project_parts=loose, fixing_settings=settings,
                           lock_rules=locks, hinge_settings=hinges, mount_policy=policy)
    if inner and allowed:
        # Only the equipment on the resolved leaf is a sale. Foam is a process;
        # pivots, recesses and custom cuts remain solely in the engineering plan.
        actual = sheet["fixingPlan"]["innerDoor"]["config"].get("equipment", {})
        raw = {k: actual[k] for k in ("hinges", "lock", "brace", "strip", "lift") if k in actual}
        panel = sheet["innerPostRule"]["panel"]
        defaults = dict(hinges=panel["defaultHinges"], lock=panel["lock"], brace=False, strip=False, lift=False)
        changed = {k: v for k, v in raw.items() if v != defaults[k]}
        if "strip" in allowed and changed.get("strip"):
            allowed.add("brace")
        need(allowed.issuperset(changed), "内门五金未在当前标准配置中开放，请重新核对。", 409)
        if {**defaults, **raw} != {**defaults, **previous.get("innerEquipment", {})}:
            if raw:
                fields["innerEquipment"] = inner_choice({k: v for k, v in raw.items() if k in allowed})
            else:
                fields.pop("innerEquipment", None)
    same = same and fields.get("innerEquipment") == previous.get("innerEquipment")
    # The price library is not an input to the CAD payload. Keep the original
    # quote picks and charge an added option once, never a follower or stock part.
    if confirmed_at or order_model:
        fields["catalogParts"] = {k: [dict(p, assemblyScope=assembly.scope) for p in group]
                                  for k, group in groups.items()}
    current = assembly.snapshot(sheet, selected, confirmed_at,
                                previous_lock=previous["salesAssembly"].get("doorLock") if unchanged else None)
    if same:
        need(_identity(current["standard"]) == _identity(previous["salesAssembly"]["standard"]),
             "技术装配与已确认标配不一致，请重新核对。", 409)
        previous_snapshot = previous["salesAssembly"]
        current = (dict(previous_snapshot, stayPosition=current["stayPosition"])
                   if order_model and current.get("stayPosition") else previous_snapshot)
    fields["salesAssembly"] = current
    return sheet, fields


def _retained_stay(prior, requested):
    """A posted ID can retain a server-owned seat, never define a seat or its quantity."""
    ids = {row["id"] for row in requested if isinstance(row, dict) and isinstance(row.get("id"), str)}
    return prior if any(row.get("code") == ae_sales.controls.STAY["code"] and row["id"] in ids
                        for row in parts(prior.get("catalogParts", {}))) else {}


def resolve(db, company, fields, raw, saved, *, prior):
    """Only the technical catalogue can offer a dedicated assembly part outside the generic picker."""
    assembly = None

    def assembly_option(key, version):
        nonlocal assembly
        if assembly is None:
            assembly = Assembly(db, company, fields, retained=_retained_stay(prior, parts(raw)))
        return assembly.approved(key, version)

    if raw is not None:
        raw = _current_groups(db, company, raw, saved)
    picks = price_library.quote_picks(db, company, raw, saved, assembly_option=assembly_option)
    return picks, assembly


def quote_picks(db, company, fields, raw, prior, *, confirm=False, copying=False, freeze_at=None, confirmed=False):
    """Bind only server-resolved picks and, on sales confirmation, the included items."""
    saved = prior.get("catalogParts", {})
    if fields.get("kind") != "cabinet" or quote_bom.ae(fields):
        return price_library.quote_picks(db, company, raw, saved, cabinet=fields, confirm=confirm)
    if fields.get("extras"):
        previous = list(prior.get("extras", [])) if not copying and prior.get("kind") == "cabinet" else []
        for extra in fields["extras"]:
            need(extra in previous, "请从已适配的随柜附件中选配，不能手填新增。")
            previous.remove(extra)
    picks, assembly = resolve(db, company, fields, raw, saved, prior=prior)
    selected = parts(picks)
    if "innerEquipment" in fields:
        need(any(p.get("code") == ae_inner_door.CODES["leaf"] for p in selected),
             "请先添加内门板，再选择内门配件。")
    # Old quick-price requests omitted installation fields. Only an unchanged, saved
    # selection may use that projection. A new add-on always needs the current full spec.
    manual_lock = sales_door_lock.choice(fields) != "stock"
    unchanged = not copying and same_configuration(fields, prior)
    if unchanged:
        original = {p["id"]: p for p in parts(saved)}
        matches = all(p == original.get(p["id"]) for p in selected)
        pending = not confirmed and any(p.get("pending") for p in prior.get("salesAssembly", {}).get("innerHardware", ()))
        if matches and not pending and len(selected) == len(original) and (
                prior.get("salesAssembly") or confirmed and "mountMaterial" not in fields and not manual_lock):
            # No backfilling of historical confirmations and no change to a frozen calculation.
            if prior.get("salesAssembly") and freeze_at:
                frozen = prior["salesAssembly"]
                lock = frozen.get("doorLock", {})
                if manual_lock and lock.get("deltaCents") is None and "default" in lock and "actual" in lock:
                    frozen = dict(frozen, doorLock=sales_lock_prices.freeze(db, company, lock))
                fields["salesAssembly"] = frozen
            return picks
        if selected and matches and "mountMaterial" not in fields and not manual_lock and not any(p.get("assemblyScope") for p in selected):
            # Existing, pre-matching drafts can still be edited or have old picks removed.
            return picks
    if not selected and not manual_lock and (not freeze_at or fields.get("model") not in ("AE_SINGLE", "AE_DOUBLE")):
        return picks
    try:
        assembly = assembly or Assembly(db, company, fields, retained=_retained_stay(prior, selected))
        sheet = assembly.check(selected if copying else _retained_for_fit(assembly, selected, saved))
        for pick in selected:
            assembly.require_sale(pick, None if copying else prior)
    except Problem:
        if selected or manual_lock or "mountMaterial" in fields:
            raise
        # A price-only cabinet can still be quoted, but incomplete rules never certify a standard.
        return picks
    if freeze_at:
        previous_lock = prior.get("salesAssembly", {}).get("doorLock") if unchanged else None
        fields["salesAssembly"] = assembly.snapshot(sheet, selected, freeze_at, previous_lock=previous_lock)
    # A working draft has no confirmed salesAssembly yet. Record its server-resolved
    # endpoints on the pick as well, including an explicit bottom-only placement.
    position = ae_sales.stay_position(sheet.get("structurePlan", {}).get("config"))

    def scoped(pick):
        row = dict(pick, assemblyScope=assembly.scope)
        if position and assembly.options[pick["id"]].get("assemblyRole") == "stay":
            row["stayPosition"] = position
        return row

    return {k: [scoped(p) for p in group] for k, group in picks.items()}


def recover_selection(selected, sheet, installation, following):
    """After a failed whole-group fit, install available parents before dependent picks."""
    valid, invalid, pending = [], [], list(selected)
    while pending:
        available = sheet.get("configuration", {}).get("options")
        # The next level is not visible until its parent is installed. Catalogue
        # groups can put a manufactured child ahead of its purchased parent.
        index = next((i for i, pick in enumerate(pending)
                      if (pick["id"] in available if available is not None else pick["id"] not in following)), 0)
        pick = pending.pop(index)
        try:
            sheet = installation([*valid, pick])
            valid.append(pick)
        except Problem as error:
            invalid.append(dict(id=pick["id"], reason=error.message))
    return sheet, valid, invalid


def preview(db, company, fields, raw, prior, *, independent=(), option_cache=None):
    saved = prior.get("catalogParts", {})
    requested = _current_groups(db, company, {} if raw is None else raw, saved)
    entries = parts(requested)
    need(all(isinstance(p, dict) and isinstance(p.get("id"), str) for p in entries)
         and len({p["id"] for p in entries}) == len(entries), "选料标识无效或重复。")
    try:
        assembly = Assembly(db, company, fields, retained=_retained_stay(prior, entries))
        sheet = assembly.check([])
    except Problem as error:
        return dict(ready=False, message=error.message, standard=[], options=[],
                    doorLock=dict(value=fields.get("doorLock", "stock"), current="待核对", reason=error.message,
                                  options=[dict(value="stock", label=sales_door_lock.LABELS["stock"])]),
                    invalid=[dict(id=p["id"], reason=error.message) for p in entries])
    # An uncommitted pick may have lost its model or scoped match. Still show the new standards.
    invalid, selected = [], []
    for kind, rows in requested.items():
        for row in rows:
            key = row["id"]
            if key not in assembly.options:
                reason = "当前已列为标配，请移除重复选配。" if key in assembly.standard else NO_MATCH
                invalid.append(dict(id=key, reason=reason))
                continue
            try:
                group = price_library.quote_picks(db, company, {kind: [row]}, {kind: saved.get(kind, [])},
                                                  assembly_option=assembly.approved)
                assembly.require_sale(group[kind][0], prior)
                selected.extend(_retained_for_fit(assembly, group[kind], saved))
            except Problem as error:
                invalid.append(dict(id=key, reason=error.message))
    def installation(chosen):
        fitted = assembly.check(chosen)
        if chosen and independent:
            check_independent(assembly, chosen, independent, sheet=fitted)
        return fitted

    valid = selected
    try:
        sheet = installation(selected)
    except Problem:
        sheet, valid, rejected = recover_selection(selected, sheet, installation, assembly.following)
        invalid.extend(rejected)
    def match():
        choices = assembly.choices(valid, independent, sheet=sheet)
        shape = ("id", "fixed", "standalone", "perUnit", "parentItemId", "conflicts")
        return dict(options=[{k: p[k] for k in shape if k in p} for p in choices],
                    locks=assembly.lock_options(sheet, valid))

    # Invalid drafts are never saved as successful matches. A cache hit skips
    # speculative trial assemblies, never the actual installation check above.
    matched = (option_cache.resolve(assembly, sheet, valid, independent, match)
               if option_cache and not invalid else match())
    options = [assembly.describe_choice(p) for p in matched["options"]]
    # The optional marker is display-only and never part of the saved BOM or its match key.
    if quote_bom.prices_visible(db) and any(p["kind"] == "accessory" for p in options):
        import sales_material_parts as costs
        import sales_supplies
        formulas = costs.cost_book(db, company)
        catalog = sales_supplies.current_catalog(db, company)
        for option in options:
            if option["kind"] == "accessory":
                method = costs.option_method(catalog.get(option["id"]), formulas, sheet["spec"])
                if method == "待补公式":
                    option["formulaPending"] = True
    snapshot = configuration_snapshot(sheet)
    snapshot.update(inner_snapshot(db, company, sheet))
    if "innerEquipment" in fields and not invalid and "innerEquipment" not in snapshot:
        need(False, "请先添加内门板，再选择内门配件。")
    previous = prior.get("salesAssembly", {})
    frozen = (previous.get("doorLock", {}) if same_configuration(fields, prior) and
              previous.get("configuration") == snapshot.get("configuration") else {})
    return dict(ready=True, message="" if options else "当前配置暂无已适配的选配件",
                doorLock=assembly.lock_preview(sheet, valid, frozen, options=matched["locks"]), **snapshot,
                unitScope=unit_scope(sheet),
                standard=rows_for_display(sheet, {p["id"] for p in valid}), options=options, invalid=invalid)
