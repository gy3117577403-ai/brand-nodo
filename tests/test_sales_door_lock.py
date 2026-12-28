"""Isolated sales and engineering checks for approved AE door locks."""
import json

from test_sales_assembly import KEYS, SalesSelectionFixture, wb
import ae_fixings
import mount_directory
import mount_reviews
import sales_assembly
import sales_door_lock
from workspace_common import Problem


def seed_locks(db, company):
    """Add the approved catalogue models to a synthetic seed_assembly(..., stainless=True)."""
    keys = []
    for row in db.execute("SELECT id,metadata FROM price_catalog WHERE company=? AND kind='auxiliary'", (company,)):
        meta = json.loads(row["metadata"])
        pair = wb.material_standards.APPROVED_LOCKS.get(meta["code"])
        rod = meta["code"] in wb.material_standards.AE_RODS
        if pair or rod:
            model = "AE-PUR-" + meta["code"] if rod else pair[int(meta["specification"] == "不锈钢配置")]
            price = "2.00" if rod else "30.00" if "MS821" in model else "10.00"
            meta.update(modelCode=model, mesh=True, salesPrice=price,
                        asset="lock-test-" + row["id"], version=1)
            db.execute("UPDATE price_catalog SET metadata=?,price=?,basis='参考价' WHERE company=? AND id=?",
                       (json.dumps(meta), price, company, row["id"]))
            keys.append(row["id"])
    cases = mount_reviews.index(db, company)
    for key in keys:
        for scope, case in cases[key].items():
            db.execute("INSERT INTO material_mount_reviews VALUES(?,?,?,?,?,?,?,?)",
                       (company, key, scope, 1, case["stamp"], "test", wb.now(), json.dumps({"state": "confirmed"})))
    for key in keys:
        book = mount_directory.directory(db, company)
        entry = book["adaptations"][key]
        mount_directory.update(db, company, dict(task="match", kind="material", id=key,
                               revision=book["revision"], matchToken=entry["matchToken"]), "test", wb.now())
    return keys


def values(preview):
    return [item["value"] for item in preview["doorLock"]["options"]]


class MissingLockModelsTests(SalesSelectionFixture):
    def test_plain_catalogue_has_no_manual_lock_or_unverified_removal(self):
        preview = self.preview(self.fields)
        self.assertTrue(preview["ready"])
        self.assertEqual(values(preview), ["stock"])
        self.assertTrue(preview["doorLock"]["reason"])
        for value in ("MS821", "MS813-pair", "none"):
            with self.assertRaises(Problem):
                self.save(dict(self.fields, doorLock=value), "draft")


class SalesDoorLockTests(SalesSelectionFixture):
    stainless = True

    def setUp(self):
        super().setUp()
        with self.db:
            seed_locks(self.db, wb.COMPANY)
        self.fields.update(cabinetMaterial="cold_rolled", material="冷轧板", mountMaterial="galvanized",
                           catalogParts={})

    def test_actual_steel_and_stainless_models_and_companions(self):
        for category, first in (("cold_rolled", 9202), ("galvanized", 9202), ("stainless", 9302)):
            with self.subTest(category=category):
                fields = dict(self.fields, cabinetMaterial=category, doorLock="MS821")
                preview = self.preview(fields)
                self.assertEqual(values(preview), ["stock", "MS813-pair", "MS821", "none"])
                self.assertEqual(preview["doorLock"]["current"], "MS821 大锁")
                self.assertEqual(preview["doorLock"]["deltaCents"], 1400)
                self.assertFalse(any(sales_door_lock.is_lock_part(row) for row in preview["options"]))
                saved = self.save(fields)["fields"]
                frozen = saved["salesAssembly"]["doorLock"]
                self.assertEqual(frozen["value"], "MS821")
                self.assertEqual(frozen["deltaCents"], 1400)
                self.assertEqual([(p["id"], p["perUnit"], p["total"]) for p in frozen["default"]],
                                 [(f"auxiliary-rate-{first}", 2, 4)])
                self.assertEqual({p["id"]: (p["perUnit"], p["total"]) for p in frozen["actual"]},
                                 {f"auxiliary-rate-{i}": (1, 2) for i in (first + 1, 9204, 9205)})
                self.assertFalse(any(k in p for p in frozen["actual"] for k in ("price", "basis", "unitCost")))
                self.assertEqual(saved["salesAssembly"]["standard"], preview["standard"])
                self.assertEqual(sum(p["linked"] for p in frozen["actual"]), 2)

    def test_height_selects_the_default_but_does_not_override_a_safe_manual_choice(self):
        single = dict(self.fields, model="AE_SINGLE", frontDoor="LEFT_SINGLE")
        for height, expected in ((605, "MS813 小方锁"), (606, "MS813 双锁"), (806, "MS813 双锁"), (807, "MS821 大锁")):
            preview = self.preview(dict(single, height=str(height)))
            self.assertEqual(preview["doorLock"]["current"], expected)
            self.assertIn("MS813", values(preview))
        short = dict(single, height="400", frontDoor="RIGHT_SINGLE")
        self.assertNotIn("MS821", values(self.preview(short)))
        with self.assertRaises(Problem):
            self.save(dict(short, doorLock="MS821"))
        manual = self.save(dict(single, height="1000", doorLock="MS813"))["fields"]["salesAssembly"]
        self.assertEqual(manual["scope"], "AE-101:left")
        self.assertEqual(manual["doorLock"]["deltaCents"], -2400)
        self.assertEqual([p["code"] for p in manual["doorLock"]["actual"]], ["30102000002"])

    def test_no_trial_or_single_lock_on_double_door_and_no_separate_kit_charges(self):
        for invalid in (None, [], 1, {}, "MS813", "MS705-1", "MS713-3A", "MS830", "MS821-pair"):
            with self.subTest(value=invalid), self.assertRaises(Problem):
                self.save(dict(self.fields, doorLock=invalid))
        with self.assertRaises(Problem):
            self.save(dict(self.fields, model="JA_DOUBLE", series="JA", doorLock="MS821"))
        for index in (9202, 9203, 9204, 9205, 9303):
            part = dict(id=f"auxiliary-rate-{index}", revision=1, perUnit=1)
            repeated = dict(self.fields, doorLock="none", catalogParts={"auxiliary": [part]})
            with self.assertRaises(Problem):
                self.save(repeated)
            with self.assertRaises(Problem):
                self.price(repeated)

    def test_matching_is_specific_to_the_cabinet_and_the_material_version(self):
        key = "auxiliary-rate-9203"
        book = mount_directory.directory(self.db, wb.COMPANY)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            mount_directory.update(self.db, wb.COMPANY, dict(task="unmatch", kind="material", id=key, scope="AE-202",
                                   revision=book["revision"], matchToken=book["adaptations"][key]["matchToken"]),
                                   "test", wb.now())
        self.assertNotIn("MS821", values(self.preview(self.fields)))
        with self.assertRaises(Problem):
            self.save(dict(self.fields, doorLock="MS821"))
        self.assertIn("MS821", values(self.preview(dict(self.fields, cabinetMaterial="stainless"))))
        self.assertIn("MS821", values(self.preview(dict(self.fields, model="AE_SINGLE", frontDoor="RIGHT_SINGLE"))))
        self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='auxiliary-rate-9205'")
        with self.assertRaises(Problem):
            self.save(dict(self.fields, doorLock="MS821", cabinetMaterial="stainless"))

    def test_none_removes_the_complete_kit_and_explicit_stock_restores_the_original_price(self):
        fields = dict(self.fields, height="1000")
        base = self.price(fields)["total"]
        omitted = dict(fields, doorLock="none")
        first = self.confirm(omitted)["result"]
        self.assertAlmostEqual(first["total"], base - 68)
        self.assertFalse(first["accessories"])
        lock = self.line()["fields"]["salesAssembly"]["doorLock"]
        self.assertEqual((lock["value"], lock["actual"], lock["deltaCents"]), ("none", [], -3400))
        self.assertEqual(len(lock["default"]), 3)
        selected = self.confirm(dict(fields, doorLock="MS813-pair"))["result"]
        self.assertAlmostEqual(selected["total"], base - 28)
        restored = self.confirm(dict(fields, doorLock="stock"))["result"]
        self.assertAlmostEqual(restored["total"], base)
        current = self.line()["fields"]
        self.assertNotIn("doorLock", current)
        self.assertEqual(current["salesAssembly"]["doorLock"], {"value": "stock", "current": "MS821 大锁"})

    def test_missing_price_can_be_filled_but_frozen_price_survives_unrelated_changes(self):
        fields = dict(self.fields, doorLock="MS821", salesAssembly={"doorLock": {"value": "MS821", "deltaCents": 1}})
        def price(value):
            self.db.execute("UPDATE price_catalog SET price=?,metadata=json_set(metadata,'$.salesPrice',?),"
                            "revision=revision+1 WHERE id='auxiliary-rate-9203'", (value, value))
        price(None)
        saved = self.save(fields)["fields"]
        self.assertIsNone(saved["salesAssembly"]["doorLock"]["deltaCents"])
        audit = self.price(fields)["priceAudit"][KEYS[0]]
        self.assertTrue(audit["pending"])
        details = audit["priceDetails"]
        self.assertEqual([p["amountCents"] for p in details if p["source"] == "pending"], [None])
        # A missing lock price must not drop or duplicate the two priced rods.
        self.assertCountEqual([(p["code"], p["amountCents"]) for p in details
                               if p["code"] in wb.material_standards.AE_RODS],
                              [("30199000155", 200), ("30199000156", 200)])
        price("35.00")
        self.assertEqual(self.save(fields)["fields"]["salesAssembly"]["doorLock"]["deltaCents"], 1900)
        price("40.00")
        changed = dict(fields, catalogParts={"accessory": [self.pick]})
        self.assertEqual(self.preview(changed)["doorLock"]["deltaCents"], 1900)
        self.assertEqual(self.price(changed)["priceAudit"][KEYS[0]]["doorLockDeltaCents"], 1900)
        self.assertEqual(self.save(changed)["fields"]["salesAssembly"]["doorLock"]["deltaCents"], 1900)
        resized = dict(changed, width="1100")
        self.assertEqual(self.save(resized)["fields"]["salesAssembly"]["doorLock"]["deltaCents"], 2400)

    def test_old_stock_snapshot_is_not_backfilled(self):
        old = self.save(self.fields)["fields"]
        del old["salesAssembly"]["doorLock"]
        with self.db:
            self.db.execute("UPDATE lines SET fields=? WHERE id=?", (wb.encoded(old), KEYS[0]))
        self.assertEqual(self.save(old)["fields"]["salesAssembly"], old["salesAssembly"])
        self.assertFalse(sales_assembly.handoff(self.db, wb.COMPANY, old)["warnings"])

    def test_technical_handoff_adjustment_and_restore_preserve_the_approved_sales_selection(self):
        previous = self.save(dict(self.fields, doorLock="MS821"))["fields"]
        prior = sales_assembly.handoff(self.db, wb.COMPANY, previous)
        panel = prior["linkage"]["settings"]["fixing"]["structure"]["panels"]["lock"]
        self.assertEqual((panel["kind"], panel["followAssembly"], panel["cut"]), ("MS821", True, False))
        self.assertNotIn("deltaCents", json.dumps(prior))
        spec = dict(model="AE-202", dimensions=dict(width=1000, depth=300, height=800), doorHinge="",
                    sheetStock=previous["sheetStock"], material=previous["material"], cabinetMaterial="cold_rolled",
                    mountMaterial="galvanized", doorLock="MS821")
        for value, cents in (("MS821", 1400), ("none", -2000), ("MS813-pair", 0), ("stock", None)):
            selected = sales_door_lock.setting(value) or dict(kind="stock", count=1)
            fixing = sales_door_lock.panel_settings(ae_fixings.trial_settings(), selected)
            _, revision = sales_assembly.engineering_revision(
                self.db, wb.COMPANY, spec, previous, prior, [], fixing=fixing, hinges={}, locks={},
                policy=prior.get("mountPolicy"), confirmed_at=wb.now())
            self.assertEqual(revision.get("doorLock", "stock"), value)
            self.assertEqual(revision["salesAssembly"]["doorLock"].get("deltaCents"), cents)
        self.assertEqual(previous["doorLock"], "MS821")
        self.assertEqual(previous["salesAssembly"]["doorLock"]["deltaCents"], 1400)
