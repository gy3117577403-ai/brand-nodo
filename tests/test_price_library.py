import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import engineering_models
import price_library as prices
import workbench
from workspace_common import Problem


class PriceCatalogTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript(prices.SCHEMA)
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.addCleanup(self.db.close)
        self.root = Path(workspace.name)
        (self.root / "meshes").mkdir()
        (self.root / "meshes/a-v1.json").write_text("{}", encoding="utf-8")
        self.path = self.root / "catalog.json"
        self.path.write_text(json.dumps({"company": "nodo", "items": [
            dict(id="accessory-rate-1", kind="accessory", name="资料盒", code="A", unit="件", measure="piece",
                 price="12.0200", basis="参考价", version=1, selectable=True, asset="a-v1", mesh=True),
            dict(id="auxiliary-rate-1", kind="auxiliary", name="密封条", code="B", unit="米", measure="metre",
                 price=None, basis="参考价", selectable=True),
            dict(id="auxiliary-model-3", kind="auxiliary", name="待核对型材", code="C", unit="件", measure="piece",
                 price=None, basis="参考价", selectable=False),
        ]}), encoding="utf-8")
        prices.import_snapshot(self.db, "nodo", self.path)

    def set_price(self, revision=1):
        prices.update_price(self.db, "nodo", "accessory-rate-1", {
            "revision": revision, "price": "19.875", "basis": "业务价", "note": "价档依据",
        })

    def selected(self, revision=1, qty=2):
        return {"accessory": [dict(id="accessory-rate-1", revision=revision, perUnit=qty, price="0.01")]}

    def test_sales_price_is_independent_of_cost_and_hidden_in_picking(self):
        for kind in ("auxiliary", "accessory"):
            key = kind + "-rate-1"
            row = prices.find(self.db, "nodo", key)
            spec = json.loads(row["metadata"])["specification"]
            def read(role="admin", **kwargs):
                data = prices.directory(self.db, "nodo", kind, role, self.root, None, office=True, **kwargs)
                return next(record for record in data["items"] if record["id"] == key)
            self.assertIsNone(read().get("salesPrice"))
            change = dict(price=row["price"], revision=row["revision"], basis=row["basis"], note="测试来源",
                          details=dict(specification=spec, salesPrice="46.78"))
            saved = prices.update_price(self.db, "nodo", key, change)
            self.assertEqual(read()["salesPrice"], "46.7800")
            self.assertEqual(saved["price"], row["price"])
            self.assertNotIn("salesPrice", read("engineering"))
            self.assertNotIn("salesPrice", read(picking={"series": "AE"}))
            change["revision"] = saved["revision"]
            change["details"]["salesPrice"] = "-1"
            with self.assertRaises(Problem):
                prices.update_price(self.db, "nodo", key, change)
            change["details"]["salesPrice"] = ""
            prices.update_price(self.db, "nodo", key, change)
            self.assertIsNone(read().get("salesPrice"))

    def test_cost_rule_requires_exact_identity_and_visible_costs(self):
        def catalog(kind="accessory", role="admin", **kwargs):
            return prices.directory(self.db, "nodo", kind, role, self.root, None, office=True, **kwargs)

        item = catalog()["items"][0]
        identity = [item.get(k) for k in ("code", "name", "specification", "unit", "material")]
        binding = dict(identity=identity, selection=dict(rule=1))
        payload = dict(bindings={item["id"]: binding}, rules=[dict(id=1)])
        self.db.execute("INSERT INTO material_cost_library VALUES(?,?)", ("nodo", json.dumps(payload)))
        result = catalog()
        self.assertEqual(result["items"][0]["costRule"], binding["selection"])
        self.assertNotIn("bindings", result["costLibrary"])
        for restricted in (catalog("auxiliary"), catalog(role="engineering"),
                           catalog(picking={"series": "AE"}), catalog(quote="Q", line="L")):
            self.assertNotIn("costLibrary", restricted)
            self.assertFalse(any("costRule" in row for row in restricted["items"]))
        identity[2] = "不同规格"
        self.db.execute("UPDATE material_cost_library SET payload=?", (json.dumps(payload),))
        self.assertNotIn("costRule", catalog()["items"][0])

    def test_first_category_is_scoped_and_preserves_price(self):
        for kind in ("accessory", "auxiliary"):
            key = kind + "-rate-1"
            original = dict(prices.find(self.db, "nodo", key))
            meta = json.loads(original["metadata"])
            identity = [meta.get(field) for field in ("code", "name", "specification", "unit", "material")]
            self.db.execute("INSERT INTO material_first_categories VALUES(?,?,?,?)",
                            ("nodo", key, json.dumps(identity), "测试分类"))

            def get(role, **options):
                result = prices.directory(self.db, "nodo", kind, role, self.root, None, office=True, **options)
                return next(item for item in result["items"] if item["id"] == key)

            item = get("admin")
            self.assertEqual(item["firstCategory"], "测试分类")
            self.assertEqual(get("engineering")["firstCategory"], "测试分类")
            self.assertNotIn("firstCategory", get("admin", picking={"series": "AE"}))
            self.assertEqual(item["price"], original["price"])
            self.assertEqual(item["basis"], original["basis"])
            self.assertEqual(dict(prices.find(self.db, "nodo", key)), original)
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.unit','新单位') WHERE id=?", (key,))
            self.assertNotIn("firstCategory", get("admin"))

    def test_model_category_labels_do_not_rewrite_price_records(self):
        for kind, old, current in (("accessory", "附件", "自制件"), ("accessory", "其他附件", "其他自制件"),
                                   ("auxiliary", "辅料", "采购件"), ("auxiliary", "外购件", "采购件"),
                                   ("auxiliary", "锁具与门控", "锁具与门控")):
            with self.subTest(category=old):
                key = kind + "-rate-1"
                self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata, '$.category', ?) WHERE id=?",
                                (old, key))
                original = dict(prices.find(self.db, "nodo", key))
                catalog = prices.directory(self.db, "nodo", kind, "admin", self.root, None)
                item = next(row for row in catalog["items"] if row["id"] == key)
                self.assertEqual(item["category"], current)
                for field in ("kind", "price", "revision", "basis"):
                    self.assertEqual(item[field], original[field])
                self.assertEqual(dict(prices.find(self.db, "nodo", key)), original)

    def test_scope_and_mesh_are_independent_of_edit_rights(self):
        directory = lambda role, **scope: prices.directory(
            self.db, "nodo", "accessory", role, self.root, None, **scope
        )["items"][0]
        self.assertTrue(directory("admin")["meshUrl"].endswith("/mesh"))
        self.assertIsNone(directory("costing")["meshUrl"])
        self.assertTrue(directory("costing")["editable"])
        self.assertFalse(directory("engineering")["editable"])
        with self.assertRaises(Problem) as failure:
            directory("sales")
        self.assertEqual(failure.exception.status, 403)
        scoped = directory("sales", quote="the-quote", line="the-line")
        self.assertIn("/mesh?quote=the-quote&line=the-line", scoped["meshUrl"])
        self.assertFalse(scoped["editable"])
        sales = directory("sales", office=True)
        self.assertTrue(sales["editable"])
        self.assertEqual(sales["price"], "12.0200")
        picker = directory("sales", office=True, quote="the-quote", line="the-line")
        self.assertFalse(picker["editable"])
        self.assertIsNone(picker["price"])
        self.assertEqual(picker["meshUrl"], scoped["meshUrl"])
        self.assertIsNone(prices.asset_path(self.root, "../a-v1", "mesh"))

    def test_catalog_is_company_scoped_and_seed_does_not_replace_edits(self):
        with self.assertRaises(Problem):
            prices.import_snapshot(self.db, "other", self.path)
        self.assertEqual(prices.directory(self.db, "other", "accessory", "admin", self.root, None)["items"], [])
        self.set_price()
        prices.import_snapshot(self.db, "nodo", self.path)
        row = prices.find(self.db, "nodo", "accessory-rate-1")
        self.assertEqual((row["price"], row["revision"]), ("19.8750", 2))
        with self.assertRaises(Problem) as error:
            self.set_price()
        self.assertEqual(error.exception.status, 409)

    def test_explicit_import_validates_assets_before_inserting(self):
        snapshot = json.loads(self.path.read_text(encoding="utf-8"))
        snapshot["items"].extend((
            dict(id="packaging-6", kind="packaging", name="纸护角", unit="件", price="3.25", basis="业务价"),
            dict(id="accessory-model-5", kind="accessory", name="盖板", unit="件", price=None,
                 basis="参考价", version=2, asset="cover-v2", thumbnail=True),
        ))
        self.path.write_text(json.dumps(snapshot), encoding="utf-8")
        with self.assertRaisesRegex(Problem, "缺少封面"):
            prices.import_snapshot(self.db, "nodo", self.path, assets=self.root)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM price_catalog").fetchone()[0], 3)
        (self.root / "thumbnails").mkdir()
        (self.root / "thumbnails/cover-v2.png").write_bytes(b"preview")
        self.set_price()
        report = prices.import_snapshot(self.db, "nodo", self.path, assets=self.root)
        self.assertEqual(report, {"records": 5, "inserted": 2, "retained": 3})
        self.assertEqual(prices.find(self.db, "nodo", "accessory-rate-1")["price"], "19.8750")
        report = prices.import_snapshot(self.db, "nodo", self.path, assets=self.root)
        self.assertEqual(report, {"records": 5, "inserted": 0, "retained": 5})

    def test_quote_price_is_server_resolved_and_preserved_on_quantity_edit(self):
        saved = prices.quote_picks(self.db, "nodo", self.selected(), {})
        self.assertEqual(saved["accessory"][0]["price"], "12.0200")
        self.set_price()
        previous = prices.quote_picks(self.db, "nodo", self.selected(qty=3), saved)
        self.assertEqual((previous["accessory"][0]["price"], previous["accessory"][0]["perUnit"]), ("12.0200", 3))
        current = prices.quote_picks(self.db, "nodo", self.selected(revision=2), saved)
        self.assertEqual(current["accessory"][0]["price"], "19.8750")
        with self.assertRaises(Problem) as error:
            prices.quote_picks(self.db, "nodo", self.selected(), {})
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(prices.quote_picks(self.db, "nodo", None, saved), saved)

    def test_material_groups_qty_and_unset_price(self):
        picked = {"auxiliary": [dict(id="auxiliary-rate-1", revision=1, perUnit=1.125)]}
        result = prices.quote_picks(self.db, "nodo", picked, {})
        self.assertEqual(result["auxiliary"][0]["perUnit"], 1.125)
        self.assertIsNone(result["auxiliary"][0]["price"])
        with self.assertRaises(Problem):
            prices.quote_picks(self.db, "nodo", self.selected(qty=1.25), {})
        with self.assertRaises(Problem):
            prices.quote_picks(self.db, "nodo", {"accessory": picked["auxiliary"]}, {})
        picked["auxiliary"][0]["id"] = "auxiliary-model-3"
        with self.assertRaises(Problem):
            prices.quote_picks(self.db, "nodo", picked, {})

    def test_rate_maintenance_keeps_precision_and_validates_class_specific_fields(self):
        base = dict(price="0.0137", basis="业务价", note="供应价档")
        packing = dict(kind="packaging", **base, details=dict(
            name="护角", specification="纸质", unit="套", effectiveFrom="2026-12-04",
        ))
        row = prices.create_price(self.db, "nodo", packing)
        self.assertEqual(row["price"], "0.0137")
        self.assertEqual(prices.metadata_for(row)["unit"], "套")
        row = prices.update_price(self.db, "nodo", row["id"], {**packing, "revision": 1,
                                  "details": {**packing["details"], "unit": "件"}})
        self.assertEqual((row["revision"], prices.metadata_for(row)["unit"]), (2, "件"))
        with self.assertRaises(Problem) as old:
            prices.archive_price(self.db, "nodo", row["id"], {"revision": 1})
        self.assertEqual(old.exception.status, 409)
        self.assertTrue(prices.directory(self.db, "nodo", "packaging", "costing", None, None)["canMaintain"])
        self.assertFalse(prices.directory(self.db, "nodo", "packaging", "engineering", None, None)["canMaintain"])
        with self.assertRaises(Problem):
            prices.create_price(self.db, "nodo", {**packing, "details": {**packing["details"], "effectiveFrom": "2026-11-31"}})
        prices.archive_price(self.db, "nodo", row["id"], {"revision": 2})
        self.assertEqual(prices.directory(self.db, "nodo", "packaging", "admin", None, None)["items"], [])

    def test_old_sheet_snapshot_can_be_edited_and_archived_without_resurrection(self):
        catalog = json.loads(self.path.read_text(encoding="utf-8"))
        catalog["items"].append(dict(id="sheet-1", kind="sheet", name="SPCC", code="SPCC",
                                     category="冷轧板", specification="退火 · 1.25 mm", unit="kg",
                                     price="5.002", basis="业务价"))
        self.path.write_text(json.dumps(catalog), encoding="utf-8")
        prices.import_snapshot(self.db, "nodo", self.path)
        row = prices.find(self.db, "nodo", "sheet-1")
        self.assertEqual((prices.metadata_for(row)["supplyCondition"], prices.metadata_for(row)["thicknessMm"]),
                         ("退火", "1.25"))
        request = dict(kind="sheet", price="5.0009", basis="业务价", note="近期到货价", details=dict(
            category="冷轧板", code="spcc", supplyCondition="退火", thicknessMm="1.250",
        ))
        with self.assertRaises(Problem) as duplicate:
            prices.create_price(self.db, "nodo", request)
        self.assertEqual(duplicate.exception.status, 409)
        changed = prices.update_price(self.db, "nodo", "sheet-1", {**request, "revision": 1})
        self.assertEqual((changed["price"], prices.metadata_for(changed)["specification"]), ("5.0009", "退火"))
        prices.archive_price(self.db, "nodo", "sheet-1", {"revision": 2})
        prices.import_snapshot(self.db, "nodo", self.path)
        self.assertEqual(prices.directory(self.db, "nodo", "sheet", "admin", None, None)["items"], [])
        self.assertEqual(self.db.execute("SELECT archived FROM price_catalog WHERE id='sheet-1'").fetchone()[0], 1)

    def test_legacy_gauges_share_one_rate_and_cannot_reappear_after_maintenance(self):
        catalog = json.loads(self.path.read_text(encoding="utf-8"))
        for n, gauge, basis in [(1, "1.5", "业务价"), (2, "2", "试算参考价")]:
            catalog["items"].append(dict(id=f"sheet-{n}", kind="sheet", name="冷轧板", code="", category="冷轧板",
                                         specification=gauge + " mm", unit="kg", price="5", basis=basis))
        self.path.write_text(json.dumps(catalog), encoding="utf-8")
        prices.import_snapshot(self.db, "nodo", self.path)
        def sheets():
            return prices.directory(self.db, "nodo", "sheet", "admin", None, None)["items"]
        changes = self.db.total_changes
        item, = sheets()
        self.assertEqual(self.db.total_changes, changes)
        self.assertEqual((item["basis"], item["specification"], item["density"]), ("业务价", "", 7.85))
        self.assertNotIn("thicknessMm", item)
        data = dict(kind="sheet", basis="业务价", price="6.25", note="统一单价",
                    details=dict(category="冷轧板", code="", density=7.86))
        with self.assertRaises(Problem) as duplicate:
            prices.create_price(self.db, "nodo", data)
        self.assertEqual(duplicate.exception.status, 409)
        row = prices.update_price(self.db, "nodo", item["id"], dict(data, revision=item["revision"]))
        rate, issue = prices.sheet_rates.resolve(prices.sheet_rates.load(self.db, "nodo"), "", category="冷轧板")
        self.assertEqual((rate["unitPrice"], rate["density"], issue), (6.25, 7.86, ""))
        prices.archive_price(self.db, "nodo", row["id"], {"revision": row["revision"]})
        prices.import_snapshot(self.db, "nodo", self.path)
        self.assertEqual(sheets(), [])
        self.assertEqual(prices.sheet_rates.load(self.db, "nodo"), [])

    def test_sus316_density_cannot_be_overridden_with_an_alias(self):
        for code in ("SUS316", "AISI 316", "316"):
            with self.assertRaisesRegex(Problem, "7.98"):
                prices.rate_details("sheet", dict(category="不锈钢板", code=code, density=7.93))

    def test_existing_sqlite_schema_accepts_archive_migration(self):
        self.db.execute("ALTER TABLE price_catalog DROP COLUMN archived")
        prices.ensure_schema(self.db)
        prices.ensure_schema(self.db)
        self.assertEqual(prices.find(self.db, "nodo", "accessory-rate-1")["price"], "12.0200")

    def test_recent_views_keep_latest_open_per_member_and_matching_version(self):
        catalog = json.loads(self.path.read_text(encoding="utf-8"))
        catalog["items"].append({
            **catalog["items"][0], "id": "accessory-rate-2", "name": "安装盒", "version": 2,
        })
        self.path.write_text(json.dumps(catalog), encoding="utf-8")
        prices.import_snapshot(self.db, "nodo", self.path)
        views = [
            ("accessory-rate-1", 1), ("auxiliary-rate-1", None),
            ("accessory-rate-2", 2), ("auxiliary-model-3", None), ("accessory-rate-1", 1),
        ]
        for key, version in views:
            prices.record_view(self.db, "nodo", "zhou", key, {"version": version}, "2026-12-07T08:00:00Z")
        prices.record_view(self.db, "nodo", "xu", "auxiliary-rate-1", {"version": None}, "2026-12-07T08:01:00Z")
        self.assertEqual([row["id"] for row in prices.recent_views(self.db, "nodo", "zhou")],
                         ["accessory-rate-1", "auxiliary-model-3", "accessory-rate-2"])
        self.assertEqual([row["id"] for row in prices.recent_views(self.db, "nodo", "xu")], ["auxiliary-rate-1"])
        self.assertEqual(prices.recent_views(self.db, "other", "zhou"), [])
        with self.assertRaises(Problem) as conflict:
            prices.record_view(self.db, "nodo", "zhou", "accessory-rate-1", {"version": 2}, "2026-12-07T08:02:00Z")
        self.assertEqual(conflict.exception.status, 409)
        self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.version',3) WHERE id='accessory-rate-1'")
        self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='auxiliary-model-3'")
        self.assertEqual([row["id"] for row in prices.recent_views(self.db, "nodo", "zhou")],
                         ["accessory-rate-2", "auxiliary-rate-1"])

    def test_model_links_use_handed_off_identity_version_and_company(self):
        self.db.executescript(workbench.SCHEMA + workbench.engineering.SCHEMA)
        model_id = "accessory-rate-1"

        def handoff(code, day, *, revision=1, version=1, snapshot_id=None, company="nodo"):
            current = {"id": model_id, "version": version, "perUnit": 3, "unit": "件", "price": "555.00"}
            snapshot = {**current, "version": 1, "perUnit": 2}
            if snapshot_id:
                snapshot["id"] = snapshot_id
            else:
                snapshot.pop("id")
            packet = json.dumps({"original": {"revisionLabel": "A1"}, "parts": {"accessory": [snapshot]}})
            fields = json.dumps({"catalogParts": {"accessory": [current]}})
            at = f"2026-12-0{day}T12:30:00+00:00"
            self.db.execute("INSERT INTO quotes VALUES(?,?,?,?,?)", (code, company, "lin", code, "{}"))
            self.db.execute("INSERT INTO lines VALUES(?,?,?,?,?,?,?,?,?)",
                            (code, "line", 2, "{}", fields, "confirmed", revision, "", "2026-12-07"))
            self.db.execute(
                """INSERT INTO engineering_tasks(id,company,quote_id,line_id,input_revision,state,packet,updated)
                   VALUES(?, 'nodo', ?, 'line', 1, ?, ?, ?)""",
                (code, code, "pending" if revision == 1 else "superseded", packet, "2026-12-07"),
            )
            self.db.execute("INSERT INTO engineering_events VALUES(?,1,'销售交接','lin','',?)", (code, at))

        handoff("S00050", 5, revision=2, version=2, snapshot_id=model_id)
        handoff("S00051", 4)
        handoff("S00052", 6, revision=2)
        handoff("S00053", 6, company="other")
        handoff("S00054", 6, version=2)
        prices.record_view(self.db, "nodo", "zhou", model_id, {"version": 1}, "2026-12-05T15:00:00+00:00")

        items = engineering_models.directory(self.db, "nodo", "xu")["items"]
        option = next(item for item in items if item["id"] == model_id)
        self.assertEqual(option["relatedQuotes"], ["S00050", "S00051"])
        self.assertIsNone(option["openedAt"])
        detail = engineering_models.detail(self.db, "nodo", "zhou", model_id, "1", root=self.root, covers=None)
        self.assertEqual(detail["openedAt"], "2026-12-05T15:00:00+00:00")
        self.assertEqual([(row["quoteCode"], row["lineNumber"], row["state"]) for row in detail["documents"]],
                         [("S00050", 2, "superseded"), ("S00051", 2, "pending")])
        self.assertEqual([(row["perUnit"], row["at"]) for row in detail["uses"]],
                         [(2, "2026-12-05T12:30:00+00:00"), (3, "2026-12-04T12:30:00+00:00")])
        self.assertNotIn("price", detail["uses"][0])
        with self.assertRaises(Problem) as stale:
            engineering_models.detail(self.db, "nodo", "zhou", model_id, "2", root=self.root, covers=None)
        self.assertEqual(stale.exception.status, 409)
        unversioned = engineering_models.detail(
            self.db, "nodo", "zhou", "auxiliary-rate-1", "", root=self.root, covers=None,
        )
        self.assertEqual(unversioned["documents"], [])

    def test_recent_quote_uses_are_scoped_and_read_saved_snapshot(self):
        self.db.executescript(workbench.SCHEMA)
        saved = prices.quote_picks(self.db, "nodo", self.selected(), {})
        raw = json.dumps({"catalogParts": saved})
        for ix, (company, owner, state) in enumerate((
            ("other", "lin", "draft"), ("nodo", "other", "draft"), ("nodo", "lin", "draft"),
            ("nodo", "lin", "submitted"),
        )):
            qid = f"q{ix}"
            self.db.execute("INSERT INTO quotes VALUES(?,?,?,?,?)", (qid, company, owner, f"S{ix}", "{}"))
            self.db.execute("INSERT INTO lines VALUES(?,?,?,?,?,?,?,?,?)",
                            (qid, "line", 0, "{}", raw, state, 1, "", f"2026-12-0{ix+1}T12:00:00Z"))
            if state == "submitted":
                snapshot = json.dumps({"line": {"fields": {"catalogParts": saved}}})
                self.db.execute("INSERT INTO costing VALUES(?,?,?,?,?,?)", ("receipt", qid, "line", 1, snapshot,
                                                                           "2026-12-04T13:05:00Z"))
        prices.update_price(self.db, "nodo", "accessory-rate-1", {
            "revision": 1, "price": "19.321", "basis": "业务价", "note": "新价档", "details": {"specification": "新规格"},
        })

        def recent(role):
            return prices.quote_history(self.db, "nodo", "lin", "accessory-rate-1", role)["items"]

        admin = recent("admin")
        self.assertEqual([row["code"] for row in admin], ["S3", "S2"])
        self.assertEqual((admin[0]["price"], admin[0]["perUnit"]), ("12.0200", 2))
        costing = recent("costing")
        self.assertEqual((len(costing), costing[0]["code"], costing[0]["quoteId"]), (1, "S3", None))
        with self.assertRaises(Problem) as denied:
            recent("engineering")
        self.assertEqual(denied.exception.status, 403)
