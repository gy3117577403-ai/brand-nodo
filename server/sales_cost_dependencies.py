"""Read-only, company-scoped inputs to the sales cost ledgers. Never load a CAD payload."""
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json

import engineering_stock
import price_library
import sales_coating
import sales_estimate_cache
import sales_freight
import sales_mount
import sheet_rates
import standard_library


def _stamp(value):
    raw = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return sha256(raw.encode()).hexdigest()


# Installation records are immutable revisions or carry an incrementing version.
# A missing match table has a distinct meaning (legacy assembly).
_TECHNICAL = {
    "material_ae_admissions": "item",
    "material_ae_matches": "item,binding,revision",
    "material_ae_defaults": "item,scope,binding,choice,revision",
    "material_standard_versions": "item,revision",
    "material_fitting_rules": "item,version,revision",
    "material_mount_reviews": "item,scope,revision,fingerprint",
    "material_mount_trials": "item,family,revision,fingerprint",
    "material_mount_structure": "family,revision,fingerprint",
    "mount_review_directory": "data",
}
_TARGETS = {
    "AE-101": {"*", "AE", "AE-101", "AE_SINGLE", "JA", "JE", "JA_SINGLE", "JE_SINGLE"},
    "AE-202": {"*", "AE", "AE-202", "AE_DOUBLE", "JA", "JE", "JA_DOUBLE", "JE_DOUBLE"},
}
_DIRECTORY = {
    "material_cabinets": "code,parent",
    "material_filters": "series",
    "material_directory_entries": "key,json_extract(entry,'$.status'),json_extract(entry,'$.parent'),"
                                  "json_extract(entry,'$.strict')",
}


def _engineering(db, tables, company, qid):
    if "engineering_tasks" not in tables:
        return {}
    # The same input may be promoted to a new ready model without a sales edit.
    # Tokens and revision numbers identify the archived model, never its mesh.
    tasks = {}
    for key, task, rev, state, pinned in db.execute(
        """SELECT line_id,id,input_revision,state,
           json_extract(coalesce(nullif(effective_packet,''),packet),'$.cabinetRevision')
           FROM engineering_tasks WHERE company=? AND quote_id=? ORDER BY input_revision DESC""",
        (company, qid),
    ):
        tasks.setdefault(key, None if state == "superseded" else (task, rev, pinned, []))
    active = {row[0]: row for row in tasks.values() if row}
    if active and "engineering_cabinet_previews" in tables:
        ids = (json.dumps(list(active)),)
        excluded, promoted = set(), {}
        if "engineering_configuration_changes" in tables:
            for task, rev, base, state in db.execute(
                    """SELECT task_id,candidate_revision,base_input_revision,state
                       FROM engineering_configuration_changes WHERE task_id IN (SELECT value FROM json_each(?))
                       AND candidate_revision IS NOT NULL""", ids):
                if state != "applied":
                    excluded.add((task, rev))
                else:
                    promoted[task, rev] = base
        for task, rev, token in db.execute(
                """SELECT task_id,revision,token FROM engineering_cabinet_previews
                   WHERE task_id IN (SELECT value FROM json_each(?)) AND state='ready' ORDER BY revision""", ids):
            _, _, pinned, versions = active[task]
            if (task, rev) not in excluded and pinned in (None, rev):
                versions.append((rev, token, promoted.get((task, rev))))
    return tasks


def _delivery_stamps(db, tables, company, qid, engineering):
    # Closing an engineering drawing job can supply confirmed accessory masses
    # without changing the cabinet or issuing a new sales revision.
    if not engineering or "engineering_drawing_jobs" not in tables:
        return {}
    ready = {(task, revision): token for task, revision, token in db.execute(
        """SELECT t.id,j.revision,j.token FROM engineering_tasks t
           JOIN engineering_drawing_jobs j ON j.task_id=t.id AND j.workspace=0 AND j.state='ready'
           WHERE t.company=? AND t.quote_id=?""", (company, qid))}
    return {key: [ready[(task[0], rev)] for rev, *_ in task[3] if (task[0], rev) in ready]
            for key, task in engineering.items() if task}


class _Catalogue:
    def __init__(self, db, company):
        self.tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        # The same model-over-series publication order as the assembly. A
        # newer draft in the library must not invalidate active quotations.
        self.configurations = {model: standard_library.version(db, company, model)
                               for model in _TARGETS} if "cabinet_configurations" in self.tables else {}
        tech = {}
        for table, columns in _TECHNICAL.items():
            if table in self.tables:
                tech[table] = [tuple(r) for r in db.execute(
                    f"SELECT {columns} FROM {table} WHERE company=? ORDER BY {columns}", (company,))]
        relevant = set.union(*_TARGETS.values())
        for table, columns in _DIRECTORY.items():
            if table in self.tables:
                tech[table] = [tuple(r) for r in db.execute(
                    f"SELECT {columns} FROM {table} WHERE company=? ORDER BY 1", (company,)) if r[0] in relevant]
        self.technical = _stamp(tech)
        assignments = {}
        if "material_assignments" in self.tables:
            for item, category, targets, version in db.execute(
                    "SELECT item,category,targets,version FROM material_assignments WHERE company=?", (company,)):
                assignments[item] = (category, json.loads(targets), version)
        self.parts, self.sheets, self.coating, self.formulas = {}, [], {}, {}
        self.freight = None
        self.candidates = {model: {} for model in _TARGETS}
        if "price_catalog" in self.tables:
            self.freight = price_library.freight_rate(db, company)
            today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
            self.sheets = sheet_rates.load(db, company)
            self.coating = sales_coating._rates(db, company)
            for item, kind, raw, price, basis, rev in db.execute(
                    """SELECT id,kind,metadata,price,basis,revision FROM price_catalog WHERE company=?
                       AND archived=0 AND kind IN ('accessory','auxiliary') ORDER BY id""", (company,)):
                meta = json.loads(raw)
                effective = (meta.pop("effectiveFrom", "") or "") <= today
                for field in ("salesPrice", "thumbnail", "modelNote"):
                    meta.pop(field, None)
                asset = sales_freight.asset_stamp(db, dict(meta, kind=kind))
                freight = (meta.pop("freightMode", None), meta.pop("freightUnitKg", None), asset)
                assignment = assignments.get(item)
                # Price revisions never invalidate solid weights or sheet developments.
                identity = _stamp([kind, meta, assignment])
                supply = meta.get("supplySource")
                rate_only = supply and not (meta.get("selectable") or meta.get("modelCode"))
                self.parts[item] = (None if rate_only else identity, (identity, price, basis, rev, effective, freight))
                if assignment and assignment[1] and not supply:
                    for model, targets in _TARGETS.items():
                        if targets.isdisjoint(assignment[1]):
                            self.candidates[model][item] = dict(meta, id=item)
        if "material_cost_library" in self.tables:
            row = db.execute("SELECT payload FROM material_cost_library WHERE company=?", (company,)).fetchone()
            if row:
                try:
                    self.formulas = json.loads(row[0]) or {}
                except ValueError:
                    # An unreadable cost library is treated as unbound by both costing paths.
                    self.formulas = {}

    def for_model(self, model, extra):
        # Include automatic companions and newly matchable hardware. Their IDs
        # need not appear in the sales snapshot. Preserve explicitly attached
        # IDs even after an item has been moved to another catalogue family.
        technical, prices = {}, {}
        for item, (identity, rate) in self.parts.items():
            if model and item not in extra and item in self.candidates[model]:
                continue
            if identity is not None:
                technical[item] = identity
            prices[item] = rate
        return _stamp([self.technical, technical]), self.price_stamp(prices)

    def price_stamp(self, prices):
        try:
            formulas = self._formulas(prices)
        except (TypeError, AttributeError):
            # Malformed bindings still need a distinct stamp while the user repairs them.
            formulas = self.formulas
        return _stamp([prices, formulas, self.freight])

    def kit_stamp(self, model, probes):
        # Sales matches automatic installation kits across the entire active catalogue.
        # Recheck only the real selectors, including missing and ambiguous matches.
        import sales_supplies
        others = self.candidates[model]
        matches = {p["id"] for kit in probes for p in sales_supplies._match(kit, others)}
        return self.price_stamp({key: self.parts[key][1] for key in matches}) if matches else ""

    def _formulas(self, prices):
        bindings = {k: v for k, v in self.formulas.get("bindings", {}).items() if k in prices}
        choices = [b.get("selection", {}) for b in bindings.values()]
        numbers = {choice.get("rule") for choice in choices}
        grades = {choice.get("material") for choice in choices}
        rules = [r for r in self.formulas.get("rules", []) if r.get("id") in numbers]
        materials = [m for m in self.formulas.get("materials", []) if m.get("code") in grades]
        # Self-made items can use a different sheet grade from the cabinet.
        wanted = {sheet_rates.grade(g) for g in grades}
        rates = []
        for row in self.sheets:
            family, code, _ = sheet_rates.identity(row[0])
            if (code or family) in wanted:
                rates.append(row)
        return bindings, rules, materials, rates

    def broad(self):
        return _stamp([self.for_model("", ()), self.configurations, self.sheets, self.coating])


def match_stamps(db, company, model, independent):
    """A match depends on the installed model, never a price or a costing formula."""
    book = _Catalogue(db, company)
    excluded = book.candidates.get(model, {})
    parts = [(k, identity) for k, (identity, _) in book.parts.items() if identity and k not in excluded]
    # A change to the default physical seats must also expire browser match versions.
    inputs = [book.technical, book.configurations.get(model), parts]
    if model in ("AE-101", "AE-202"):
        inputs.append("stay-top-v1")
    fitting = _stamp(inputs)
    # Prices and independent reservations can change while the panel stays open.
    # Do not return either to an unprivileged client in the version check.
    rates = [(k, price[1:5]) for k, (_, price) in book.parts.items() if k not in excluded]
    return fitting, _stamp([fitting, rates, sorted((p["id"], p.get("version")) for p in independent)])


def broad_stamp(db, company):
    """An uncommitted editor can select any material or finish, independently of saved drafts."""
    return _Catalogue(db, company).broad()


def dependencies_with_broad(db, company, qid, doc):
    """Use the same read of the catalogue for saved selections and volatile form edits."""
    catalog = _Catalogue(db, company)
    values, _ = _dependencies(db, company, qid, doc, catalog)
    return values, catalog.broad()


def dependencies(db, company, qid, doc):
    return _dependencies(db, company, qid, doc, _Catalogue(db, company))[0]


def for_line(db, company, qid, doc, key):
    values, kits = _dependencies(db, company, qid, doc, _Catalogue(db, company), key)
    return values[key], kits.get(key)


def _dependencies(db, company, qid, doc, catalog, only_key=None):
    lines = doc.get("lines", ())
    if not lines:
        return {}, {}
    engineering = _engineering(db, catalog.tables, company, qid)
    deliveries = _delivery_stamps(db, catalog.tables, company, qid, engineering)
    loose = defaultdict(list)
    for line in lines:
        fields = line["fields"]
        if fields.get("accessorySource"):
            loose[fields["accessorySource"]].extend(
                p["id"] for group in (fields.get("catalogParts") or {}).values() for p in group)
    scopes, result, kits = {}, {}, {}
    path = getattr(db, "estimate_path", None)
    for line in lines:
        key, fields = line["key"], line["fields"]
        if only_key is not None and key != only_key:
            continue
        model = sales_mount.model(fields)
        independent = sorted(loose[key])
        ids = {p["id"] for group in (fields.get("catalogParts") or {}).values() for p in group}
        if fields.get("kind") == "accessory" and fields.get("accessorySource"):
            # Only the linked material ID, its live category, rate and any bound
            # manufacturing formula can affect an independent item's unit cost.
            prices = {item: catalog.parts[item][1] for item in ids if item in catalog.parts}
            result[key] = dict(structure="", sheets="", coating="", supplies=catalog.price_stamp(prices))
            continue
        ids.update(p["id"] for p in (fields.get("salesAssembly") or {}).get("standard", ()))
        scope = (model, frozenset(ids.union(independent)))
        if scope not in scopes:
            scopes[scope] = catalog.for_model(*scope)
        assembly, supplies = scopes[scope]
        # Frozen handoffs already carry their own configuration in the
        # immutable selection. Only an open selection tracks a new release.
        if model and not fields.get("salesAssembly") and not fields.get("materialBom"):
            assembly = _stamp([assembly, catalog.configurations.get(model)])
        if deliveries.get(key):
            supplies = _stamp([supplies, deliveries[key]])
        categories = {fields.get("cabinetMaterial"), fields.get("mountMaterial") or "galvanized"}
        categories.update(s.get("category") for s in (fields.get("sheetStock") or {}).values())
        families = {engineering_stock.CATEGORIES.get(c) for c in categories}
        sheets = [r for r in catalog.sheets if sheet_rates.identity(r[0])[0] in families]
        finish = (fields.get("finish") or "").strip()
        textures = {"橘纹" if finish == "桔纹" else finish, (line.get("coatingSetting") or {}).get("mode")}
        textures.update((fields.get("surfaceRates") or {}).values())
        result[key] = dict(structure=_stamp([assembly, engineering.get(key), independent]),
                           sheets=_stamp(sheets), supplies=supplies,
                           coating=_stamp({k: v for k, v in catalog.coating.items() if k in textures}))
        if path and model:
            kits[key] = sales_estimate_cache.KitCheck(catalog, model, company, qid, key, fields, result[key])
    if kits:
        saved = sales_estimate_cache.Store(path, None).read(check.key for check in kits.values())
        for key, check in kits.items():
            result[key]["supplies"] = check.stamp(saved.get(check.key))
    return result, kits
