"""Validate sales add-ons against the current technical assembly without creating a BOM job."""
import ae_sales
import material_bom
import material_catalog
import material_fittings
import material_standards
import mount_editions
import mount_reviews
import price_library
import quote_bom
import sales_mount
from workspace_common import Problem, need, string


CONFIGURATION = ("kind", "series", "model", "frontDoor", "doorHinge", "width", "height", "depth",
                 "baseHeight", "material", "mountMaterial", "thickness", "quantity", "unit")
NO_MATCH = "该附件未适配当前柜型、开向或规格，或应随主件联动。"
NOT_SUPPORTED = "该系列暂无已确认的随柜附件适配。"


def dimensions(fields):
    """Only the private technical query uses engineering model names."""
    model, door = fields.get("model"), fields.get("frontDoor")
    target = sales_mount.model(fields)
    need(target and model in ("AE_SINGLE", "AE_DOUBLE"), NOT_SUPPORTED)
    if "mountMaterial" in fields:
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


def rows_for_display(sheet, selected):
    result = []
    for row in sheet["rows"]:
        if row["id"] in selected and not row["depth"]:
            continue
        identity = {k: row.get(k) for k in ("id", "code", "name", "kind", "unit", "specification", "perUnit",
                                            "modelVersion", "ruleVersion", "priceVersion")}
        result.append(dict(identity, total=row["quantity"],
                           linked=bool(row["depth"] or row["source"] == "关联" or row.get("railLinked"))))
    return result


class Assembly:
    """One request, one database snapshot, no persisted technical document."""

    def __init__(self, db, company, fields):
        self.db, self.company = db, company
        dims, self.units = dimensions(fields)
        info = material_catalog.catalog(db, company)
        self.spec = material_standards.parameters(info, dims)
        self.scope = mount_editions.scope_of(self.spec)
        self.plate = sales_mount.label(fields)
        self.sheet_stock = fields.get("sheetStock") if "mountMaterial" in fields else None
        self.book = ae_sales.catalogue(db, company)
        self.base = self.compose([])
        self.standard = {r["id"]: r for r in self.base["rows"]}
        self.options = {}
        self.following = set()
        if not self.book or self.base["warnings"]:
            return
        items = material_standards.inventory(db, company)
        _, lift, _, _ = ae_sales.prepare_hardware(db, company, items, self.spec)
        ae_sales.selection(items, db, company, self.spec, self.book, lift)
        included = {r["code"] for r in self.standard.values()}
        if "mountMaterial" in fields:
            included.add(material_fittings.AE_PROFILE["mountPlateRule"]["code"])
        # An installed engineering approval policy can veto even a geometrically matched model.
        unapproved_lock = getattr(material_standards, "unapproved_lock", None)
        for key, item in items.items():
            if (not item.get("selectable") or not item.get("aePick") or item["code"] in included
                    or (item.get("fitting") or {}).get("trialLock")
                    or (unapproved_lock and unapproved_lock(item))
                    or not material_bom.compatible(item, self.spec, info)):
                continue
            rules = material_standards.rules_for(item, self.spec["model"], info)
            if rules and all(r["qty"]["type"] == "follow" for r in rules):
                # Automatic children are already installed by their parent. An optional
                # follower can be requested only with its parent and derived quantity.
                if not any(r["mode"] == "optional" for r in rules):
                    continue
                self.following.add(key)
            self.options[key] = item

    def compose(self, steps):
        data = dict(spec=self.spec, units=self.units, steps=steps)
        return material_bom.compose(self.db, self.company, "sales", "preview", 0, data, None, False,
                                    sales_trial=True, sales_assembly=True, assembly_book=self.book,
                                    sheet_stock=self.sheet_stock)

    def approved(self, key, version):
        item = self.options.get(key)
        return item and item.get("assemblyRole") and item["version"] == version

    def snapshot(self, sheet, selected, at):
        source = self.scope + " · " + material_standards.AE["version"]
        revision = self.book["revision"] if self.book else ""
        if revision:
            source += " · 装配目录 " + revision[:10]
        return dict(scope=self.scope, source=source, confirmedAt=at, catalogRevision=revision,
                    standard=rows_for_display(sheet, {p["id"] for p in selected}))

    def check(self, selected):
        """Test the entire installation, including implicit companions and exclusive groups."""
        if self.plate and (not self.base["rows"] or self.base["warnings"]):
            details = " ".join(self.base["warnings"][:2])
            raise Problem(422, f"安装板选用{self.plate}，暂未匹配到完整标配。{details}"
                               "请先点「保存选型」保留草稿，再联系技术核对。")
        need(not self.base["warnings"], " ".join(self.base["warnings"][:3]))
        if not selected:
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
        sheet = self.compose(steps)
        need(not sheet["warnings"], " ".join(sheet["warnings"][:3]))
        roots = {r["id"]: r for r in sheet["rows"] if not r["depth"]}
        need(all(key in roots and roots[key]["perUnit"] >= row["perUnit"]
                 for key, row in self.standard.items() if not row["depth"]), "选配与标配冲突，请重新选择。")
        for pick in selected:
            row = roots.get(pick["id"])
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
            need(all(r.get("state") == "placeable" for r in mounted), NO_MATCH)
        return sheet

    def choices(self, selected):
        show = quote_bom.prices_visible(self.db)
        chosen = {p["id"]: p for p in selected}
        for key, item in self.options.items():
            count = item.get("assemblyCount")
            if key not in chosen:
                try:
                    sheet = self.check(selected + [dict(item, perUnit=count)])
                except Problem:
                    continue
                count = next(r["perUnit"] for r in sheet["rows"] if r["id"] == key and not r["depth"])
            else:
                count = chosen[key]["perUnit"]
            fields = {k: item[k] for k in ("id", "code", "name", "kind", "unit", "measure",
                                            "specification", "revision", "version")}
            yield dict(fields, perUnit=count, fixed=bool(item.get("assemblyCount") or key in self.following),
                       price=item["price"] if show else None, basis=item["basis"] if show else "")


def resolve(db, company, fields, raw, saved):
    """Only the technical catalogue can promote a placement-only model to a sales option."""
    assembly = None

    def assembly_option(key, version):
        nonlocal assembly
        if assembly is None:
            assembly = Assembly(db, company, fields)
        return assembly.approved(key, version)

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
    picks, assembly = resolve(db, company, fields, raw, saved)
    selected = parts(picks)
    # Old quick-price requests omitted installation fields. Only an unchanged, saved
    # selection may use that projection. A new add-on always needs the current full spec.
    if not copying and all((fields.get(k, prior.get(k)) or "") == (prior.get(k) or "") for k in CONFIGURATION):
        original = {p["id"]: p for p in parts(saved)}
        matches = all(p == original.get(p["id"]) for p in selected)
        if matches and len(selected) == len(original) and (
                prior.get("salesAssembly") or confirmed and "mountMaterial" not in fields):
            # No backfilling of historical confirmations and no change to a frozen calculation.
            if prior.get("salesAssembly") and freeze_at:
                fields["salesAssembly"] = prior["salesAssembly"]
            return picks
        if selected and matches and "mountMaterial" not in fields and not any(p.get("assemblyScope") for p in selected):
            # Existing, pre-matching drafts can still be edited or have old picks removed.
            return picks
    if not selected and (not freeze_at or fields.get("model") not in ("AE_SINGLE", "AE_DOUBLE")):
        return picks
    try:
        assembly = assembly or Assembly(db, company, fields)
        sheet = assembly.check(selected)
    except Problem:
        if selected or "mountMaterial" in fields:
            raise
        # A price-only cabinet can still be quoted, but incomplete rules never certify a standard.
        return picks
    if freeze_at:
        fields["salesAssembly"] = assembly.snapshot(sheet, selected, freeze_at)
    return {k: [dict(p, assemblyScope=assembly.scope) for p in group] for k, group in picks.items()}


def preview(db, company, fields, raw, prior):
    saved = prior.get("catalogParts", {})
    requested = price_library.quote_groups({} if raw is None else raw, saved)
    entries = parts(requested)
    need(all(isinstance(p, dict) and isinstance(p.get("id"), str) for p in entries)
         and len({p["id"] for p in entries}) == len(entries), "选料标识无效或重复。")
    try:
        assembly = Assembly(db, company, fields)
        sheet = assembly.check([])
    except Problem as error:
        return dict(ready=False, message=error.message, standard=[], options=[],
                    invalid=[dict(id=p["id"], reason=error.message) for p in entries])
    # An uncommitted pick may have lost its model or scoped approval. Still show the new standards.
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
                selected.extend(group[kind])
            except Problem as error:
                invalid.append(dict(id=key, reason=error.message))
    valid = selected
    try:
        sheet = assembly.check(selected)
    except Problem:
        # Only break down the selection when it no longer fits. Preserve unaffected picks.
        valid = []
        for pick in selected:
            try:
                sheet = assembly.check(valid + [pick])
                valid.append(pick)
            except Problem as error:
                invalid.append(dict(id=pick["id"], reason=error.message))
    options = list(assembly.choices(valid))
    return dict(ready=True, message="" if options else "当前规格没有可增配的附件，已列出的标配无需另加。",
                standard=rows_for_display(sheet, {p["id"] for p in valid}), options=options, invalid=invalid)
