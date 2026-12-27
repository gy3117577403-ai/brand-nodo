"""The sales picker and the append endpoint share the current cabinet's technical approval."""
import uuid

from selection_fixture import KEYS, QUOTE, wb
from test_sales_assembly import BOX, UNMATCHED, SalesSelectionFixture
from workspace_common import Problem


class IndependentAssemblyTests(SalesSelectionFixture):
    stainless = True

    def setUp(self):
        super().setUp()
        self.fields.update(cabinetMaterial="cold_rolled", material="冷轧板")

    def request(self, key=BOX, *, cabinet=None, draft=None, kind="accessory", part=None):
        source = cabinet or self.line()
        binding = dict(key=source["key"], revision=source["revision"])
        if draft is not None:
            binding.update(fields=draft)
        row = dict(kind="accessory", model="普钢配置", accessoryFacePrice="123456")
        if key:
            row["catalogParts"] = {kind: [part or dict(id=key, revision=1, perUnit=1)]}
        return dict(key=str(uuid.uuid4()), quantity="3", unit="件", name="试装资料盒",
                    selectionFields=row, cabinetSource=binding)

    def add(self, data):
        with self.db:
            return wb.append_product(self.db, QUOTE, data)["lines"]

    def actions(self, action, key):
        current = wb.documents(self.db, QUOTE)["lines"]
        with self.db:
            return wb.change_product(self.db, QUOTE, dict(
                action=action, key=key, lines=[dict(key=r["key"], revision=r["revision"]) for r in current]))

    def test_reject_unmatched_manual_standard_and_forged_rows_without_losing_draft(self):
        with self.db:
            cabinet = self.save(self.fields, "draft")
        standard = self.preview(self.fields)["standard"][0]
        for request in (self.request(None), self.request(UNMATCHED),
                        self.request(standard["id"], kind=standard["kind"]),
                        self.request(part=dict(self.pick, perUnit=2)),
                        self.request(part=dict(self.pick, revision=422)),
                        self.request(draft=dict(self.fields, model="AE_SINGLE", frontDoor="LEFT_SINGLE"))):
            with self.subTest(request=request), self.assertRaises(Problem):
                self.add(request)
            self.assertEqual(wb.documents(self.db, QUOTE)["lines"], [cabinet])
        row = self.request()
        row["cabinetSource"]["revision"] -= 1
        with self.assertRaises(Problem):
            self.add(row)

    def test_both_orders_and_copies_are_protected_including_recalculation(self):
        with self.assertRaises(Problem):
            self.add(self.request(draft=dict(self.fields, catalogParts=self.configured["catalogParts"])))
        self.assertEqual(self.line()["revision"], 0)
        payload = self.request(draft=self.fields)
        cabinet, separate = self.add(payload)
        self.assertEqual(self.add(payload), [cabinet, separate])
        self.assertEqual(cabinet["fields"]["cabinetMaterial"], "cold_rolled")
        selected = dict(self.fields, catalogParts=self.configured["catalogParts"])
        with self.assertRaises(Problem):
            self.save(selected)
        check = self.preview(selected)
        self.assertEqual(check["independent"], [BOX])
        self.assertEqual(check["invalid"][0]["id"], BOX)
        self.assertFalse(check["options"])
        with self.assertRaisesRegex(Problem, "已独立报价"):
            self.add(self.request())
        for action, line in (("copy", separate), ("delete", cabinet)):
            with self.assertRaises(Problem):
                self.actions(action, line["key"])
        for method, key in ((wb.calculate_sales_price, "fields"), (wb.confirm_sales_calculation, "configuration")):
            with self.subTest(method=method.__name__), self.assertRaisesRegex(Problem, "重复计价"):
                method(self.db, QUOTE, dict(lines=[
                    dict(key=cabinet["key"], revision=cabinet["revision"], factor=1, **{key: selected}),
                    dict(key=separate["key"], revision=separate["revision"], factor=1, **{key: separate["fields"]}),
                ]))
        self.actions("delete", separate["key"])
        self.assertIn(BOX, [p["id"] for p in self.preview(self.fields)["options"]])
        self.save(selected)

    def test_source_scoping_and_locked_specification(self):
        self.save(self.fields, "draft")
        copy = self.actions("copy", KEYS[0])["lines"][1]
        separate = self.add(self.request())[-1]
        self.assertEqual(self.add(self.request(cabinet=copy))[-1]["fields"]["accessorySource"], copy["key"])
        altered = dict(separate["fields"], accessorySource=copy["key"], accessoryFacePrice="1", quantity="4")
        for groups in ({"accessory": []}, {"accessory": [dict(self.pick, id=UNMATCHED)]}):
            with self.assertRaises(Problem), self.db:
                wb.save_line(self.db, QUOTE, separate["key"], dict(
                    fields=dict(altered, catalogParts=groups), revision=0, status="draft"))
        with self.db:
            lines = wb.save_line(self.db, QUOTE, separate["key"], dict(
                fields=altered, revision=0, status="draft"))["lines"]
        saved = lines[2]["fields"]
        self.assertEqual((saved["accessorySource"], saved["quantity"], saved["accessoryFacePrice"]), (KEYS[0], "4", ""))
        self.assertEqual(wb.quick_quote.standalone_accessory_price(self.db, wb.COMPANY, saved), 12.5)

    def test_missing_sales_price_does_not_promote_a_reference_price(self):
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_remove(metadata,'$.salesPrice') WHERE id=?", (BOX,))
        item = self.preview(self.fields)["options"][0]
        self.assertFalse(item["hasSalesPrice"])
        self.assertTrue(item["hasBusinessPrice"])
        added = self.add(self.request(draft=self.fields))[-1]["fields"]
        self.assertFalse(added["accessoryCatalogPriced"])
        with self.assertRaisesRegex(Problem, "缺少销售价"):
            wb.quick_quote.standalone_accessory_price(self.db, wb.COMPANY, added)
