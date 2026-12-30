"""Derived, per-selection ledgers. No commercial/document writes, and no cross-quote lookups."""
from contextlib import closing
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
from threading import Lock
import time

import sales_measure_cache


# Bump the relevant version when the corresponding calculation changes.
VERSIONS = dict(blanks=1, plates=3, parts=6, coating=1, solids=1, labor=1)
LIMIT = 8192


def _encode(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def digest(value):
    return sha256(_encode(value)).hexdigest()


def _unit_fields(fields):
    # Order quantities and presentation fields cannot change one cabinet's CAD or assembly.
    data = {k: v for k, v in fields.items() if k not in (
        "quantity", "finish", "color", "surfaceRates", "drawingCheck", "panelChoices", "requirements", "drawingNo", "evidence", "quoteRemark", "quoteRemarkManual",
        "temporaryPrices", "temporaryPriceHistory", "salesPriceSnapshot")}
    if data.get("salesAssembly"):
        assembly = dict(data["salesAssembly"])
        assembly.pop("confirmedAt", None)
        if "innerHardware" in assembly:
            assembly["innerHardware"] = [
                {k: v for k, v in part.items() if k not in ("saleCents", "saleSource", "pending")}
                for part in assembly["innerHardware"]]
        for key in ("standard", "processes"):
            if key in assembly:
                assembly[key] = [{k: v for k, v in part.items() if k != "total"} for part in assembly[key]]
        if assembly.get("doorLock"):
            lock = dict(assembly["doorLock"])
            lock.pop("deltaCents", None)
            lock.pop("pricingVersion", None)
            for group in ("default", "actual"):
                if group in lock:
                    lock[group] = [{k: v for k, v in part.items() if k != "total"} for part in lock[group]]
            assembly["doorLock"] = lock
        data["salesAssembly"] = assembly
    return data


class KitCheck:
    """The tiny lookup predicates can be checked without reading a BOM or a geometry result."""
    def __init__(self, catalog, model, company, qid, key, fields, deps):
        self.catalog, self.model, self.base = catalog, model, deps["supplies"]
        self.key = digest(["kit-match", VERSIONS["parts"], company, qid, key, _unit_fields(fields), deps["structure"]])

    def stamp(self, selectors):
        # Absent or damaged selectors must not hit an old calculation.
        extra = None if selectors is None else self.catalog.kit_stamp(self.model, selectors)
        return digest([self.base, extra])


class Store:
    """Small immutable snapshots in a disposable sibling of the office database."""
    def __init__(self, path, root):
        self.path = path
        self.engine = sales_measure_cache.engine_stamp(root)
        self.file = Path(str(path) + ".sales-estimates").absolute() if path else None

    def read(self, keys):
        if not self.file or not self.file.exists():
            return {}
        try:
            with closing(sqlite3.connect(self.file.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
                found = {}
                for key, data, check in db.execute(
                        "SELECT k, data, checksum FROM estimates WHERE k IN (SELECT value FROM json_each(?))",
                        (json.dumps(list(keys)),)):
                    if sha256(data).hexdigest() == check:
                        found[key] = json.loads(data)
                return found
        except (sqlite3.Error, OSError, ValueError, TypeError):
            # Missing, corrupt or locked derived data is never authoritative.
            return {}

    def write(self, records):
        if not self.file or not records:
            return
        try:
            with closing(sqlite3.connect(self.file, timeout=3)) as db, db:
                db.execute("CREATE TABLE IF NOT EXISTS estimates (k TEXT PRIMARY KEY, saved INTEGER, data BLOB, checksum TEXT)")
                db.execute("CREATE INDEX IF NOT EXISTS estimates_age ON estimates(saved)")
                for key, value in records.items():
                    data = _encode(value)
                    db.execute("INSERT OR REPLACE INTO estimates VALUES(?,?,?,?)",
                               (key, time.time_ns(), data, sha256(data).hexdigest()))
                db.execute("DELETE FROM estimates WHERE rowid IN "
                           "(SELECT rowid FROM estimates ORDER BY saved DESC LIMIT -1 OFFSET ?)", (LIMIT,))
        except (sqlite3.Error, OSError):
            # Failure of a rebuildable cache must not damage the real quote or block a preview.
            return


_match_locks = tuple(Lock() for _ in range(32))


class AssemblyMatches:
    """Keep only fitted IDs, constraints and quantities in the per-office derived store.

    Each preview still validates the actual installation and reads current commercial
    records. No order quantity, model URL, access grant or quoted price is reused.
    """
    def __init__(self, path, company, quote, line, fitting):
        self.store = Store(path, None)
        self.scope = ["assembly-options", 2, company, quote, line, fitting]

    def resolve(self, assembly, sheet, selected, independent, compute):
        def items(rows):
            return sorted((p["id"], p.get("version"), p.get("perUnit")) for p in rows)

        stock = {k: {v: part.get(v) for v in ("category", "grade", "thickness")}
                 for k, part in (assembly.sheet_stock or {}).items() if isinstance(part, dict)}
        installed = [(p["id"], p["perUnit"], p.get("ruleVersion"), p.get("modelVersion"))
                     for p in sheet["rows"]]
        # Equal quantities can have different physical seats and collision checks.
        seats = sorted((key, item.get("assemblyChoice"), item.get("assemblyCount"))
                       for key, item in assembly.options.items() if item.get("assemblyRole") == "stay")
        key = digest([self.scope, assembly.spec, assembly.door_lock, assembly.fields.get("innerEquipment"),
                      stock, installed, items(selected),
                      items(independent), sorted(assembly.options), seats])
        # Coalesce a reload racing the original request, including a client which
        # went away while the server was still matching its last few candidates.
        with _match_locks[int(key[:2], 16) % len(_match_locks)]:
            record = self.store.read([key]).get(key)
            if (isinstance(record, dict) and isinstance(record.get("options"), list) and
                    isinstance(record.get("locks"), list) and all(
                        isinstance(p, dict) and p.get("id") in assembly.options and "perUnit" in p
                        for p in record["options"])):
                return record
            result = compute()
            self.store.write({key: result})
            return result


class Book:
    def __init__(self, store, company, qid, line, fields, deps, grade, *, method=None, discount=1, kits=None,
                 source=None):
        self.store = store
        self.kits = kits
        self.mode = line.get("coatingSetting", {})
        self.fields = fields
        self.data = {}
        self.writes = {}
        if fields.get("kind") == "accessory":
            # Independent add-ons have their own order quantity. A reclassification to
            # in-house production can introduce formulas that depend on the parent dimensions.
            dims = [source.get(k) for k in ("model", "width", "height", "depth", "baseHeight")]
            key = digest(["independent", VERSIONS["parts"], company, qid, line["key"], fields["accessorySource"],
                          fields["catalogParts"], fields["unit"], dims, deps["supplies"]])
            self.keys = {"parts": key}
            self.stamps = {"material": key, "labor": ""}
            return
        # When only the number of cabinets changed, validate the actual original binding,
        # never a freshly generated configuration under the original assembly's key.
        self.assembly_fields = (line["fields"] if fields.get("salesAssembly") else fields)
        self.grade = grade or "SUS304"
        # The technical revision is independently checked; a quantity-only edit may change line.revision.
        handoff = line.get("engineering")
        revision = line["revision"] if handoff and handoff["state"] != "superseded" else None
        base = digest([company, qid, line["key"], revision, _unit_fields(fields), deps["structure"], store.engine])
        blanks = [base, VERSIONS["blanks"]]
        solids = [base, VERSIONS["solids"]]
        self.parts_scope = ["parts", base, VERSIONS["parts"]]
        # Pre-tree handoffs now use the BOM's chargeable installation paths.
        # Retain current estimates, fitting results and all CAD measurements.
        if fields.get("salesAssembly") and not fields["salesAssembly"].get("configuration"):
            self.parts_scope.append("legacy-bom-paths-v1")
        coating_key = ["coating", blanks, VERSIONS["coating"], fields.get("finish"),
                       self.mode.get("mode", "off"), deps["coating"]]
        if fields.get("surfaceRates"):
            coating_key.append(fields["surfaceRates"])
        self.keys = {
            "geometry": digest(["geometry", blanks]),
            "blanks": digest(["blanks", blanks]),
            "parts": digest([*self.parts_scope, deps["supplies"]]),
            "plates": digest(["plates", blanks, VERSIONS["plates"], self.grade, deps["sheets"]]),
            "coating": digest(coating_key),
            "solids": digest(["solids", solids]),
            "labor": digest(["labor", solids, VERSIONS["labor"], self.grade, method, str(Decimal(str(discount)).normalize()),
                             fields.get("quantity")]),
        }
        self.stamps = {
            "material": digest([self.keys[k] for k in ("parts", "plates", "coating")]),
            "labor": self.keys["labor"] if method else self.keys["solids"],
        }

    def load(self, values=None):
        source = self.store.read(self.keys.values()) if values is None else values
        self.data = {k: source[key] for k, key in self.keys.items() if key in source}
        return self

    def put(self, name, value):
        self.data[name] = value
        self.writes[self.keys[name]] = value
        return value

    def put_parts(self, components, sheet):
        if self.kits:
            import sales_supplies
            fields = ("name", "code", "specification", "unit", "measure", "inner", "modelCode",
                      "modelVersion", "modelAsset", "lengthMm")
            probes = [{k: kit.get(k) for k in fields} for kit in sales_supplies._kits(sheet)] if sheet else []
            self.writes[self.kits.key] = probes
            self.keys["parts"] = digest([*self.parts_scope, self.kits.stamp(probes)])
            self.stamps["material"] = digest([self.keys[k] for k in ("parts", "plates", "coating")])
        self.put("parts", components)

    def commit(self):
        self.store.write(self.writes)

    def ready(self, kind):
        if self.fields.get("kind") == "accessory":
            return kind == "material" and "parts" in self.data
        if kind == "material":
            return all(name in self.data for name in ("parts", "plates", "coating", "blanks"))
        return ("solids" if self.stamps["labor"] == self.keys["solids"] else "labor") in self.data


def bound_fields(line, fields):
    if fields is not line["fields"]:
        # Unsaved previews omit server-only bindings. Reuse them for the key only when all
        # per-cabinet inputs match. Never accept a client-supplied assembly as an authority.
        prior = line["fields"]
        if "salesAssembly" in prior and "salesAssembly" not in fields:
            bound = dict(fields, salesAssembly=prior["salesAssembly"])
            if _unit_fields(bound) == _unit_fields(prior):
                fields = bound
    return fields


def for_line(db, company, qid, doc, line, fields, root, grade, **options):
    import sales_cost_dependencies
    path = getattr(db, "estimate_path", None)
    if not path:
        return None
    fields = bound_fields(line, fields)
    if fields is not line["fields"]:
        doc = dict(doc, lines=[dict(entry, fields=fields) if entry["key"] == line["key"] else entry
                               for entry in doc["lines"]])
    deps, kits = sales_cost_dependencies.for_line(db, company, qid, doc, line["key"])
    return Book(Store(path, root), company, qid, line, fields, deps, grade, kits=kits, **options).load()


def for_quantity(data, qty):
    # All ledger rows use the internal number of pieces per cabinet.
    subtotal = data.get("subtotal")
    total = float(Decimal(str(subtotal)) * qty) if subtotal is not None and data["complete"] else None
    return dict(data, quantity=qty, total=total)
