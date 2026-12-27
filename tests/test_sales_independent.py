"""The sales picker and the append endpoint share the current cabinet's technical approval."""
import uuid

from selection_fixture import KEYS, QUOTE, wb
from test_sales_assembly import BOX, UNMATCHED, SalesSelectionFixture
from sales_engineering_fixture import match_part, review_part
from workspace_common import Problem
import mount_adaptations
import mount_directory
import mount_reviews


class IndependentAssemblyFixture(SalesSelectionFixture):
    stainless = True

    def setUp(self):
        super().setUp()
        self.fields.update(cabinetMaterial="cold_rolled", material="冷轧板")

    def request(self, key=BOX, *, cabinet=None, draft=None, kind="accessory", part=None):
        source = cabinet or self.line()
        binding = dict(key=source["key"], revision=source["revision"])
        if draft is not None:
            binding.update(fields=draft)
        row = dict(kind="accessory", model="通用" if self.pending_review else "普钢配置", accessoryFacePrice="123456")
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


class IndependentAssemblyTests(IndependentAssemblyFixture):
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


class TechnicalVerdictTests(IndependentAssemblyFixture):
    pending_review = True

    def setUp(self):
        super().setUp()
        self.configured = dict(self.fields, catalogParts={"accessory": [self.pick]})

    def change(self, state, scope="AE-202"):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return review_part(self.db, wb.COMPANY, state=state, scope=scope)

    def assert_blocked(self):
        before = self.line()
        current = self.preview(self.configured)
        self.assertEqual(current["options"], [])
        self.assertEqual([r["id"] for r in current["invalid"]], [BOX])
        for action in (self.price, self.save, self.confirm):
            with self.subTest(action=action.__name__), self.assertRaises(Problem), self.db:
                action(self.configured)
        with self.assertRaises(Problem):
            self.add(self.request(draft=self.fields))
        self.assertEqual(self.line(), before)

    def test_matching_alone_does_not_allow_new_sales_even_with_prices(self):
        original = self.preview(self.fields)
        self.assertTrue(original["pendingReview"])
        self.assertTrue(original["ready"])
        self.assertEqual(len(original["standard"]), 3)
        self.assertEqual(mount_directory.directory(self.db, wb.COMPANY)["adaptations"][BOX]["scopes"], ["AE-202"])
        self.assert_blocked()
        self.change("confirmed")
        now = self.preview(self.fields)
        self.assertEqual([r["id"] for r in now["options"]], [BOX])
        self.assertEqual(original["standard"], now["standard"])
        self.assertFalse(now["invalid"])
        self.assertEqual(self.price(self.configured)["total"] - self.price(self.fields)["total"], 25)
        for state in ("draft", "pending", "issue", "missing"):
            with self.subTest(state=state):
                self.change(state)
                self.assert_blocked()
                self.change("confirmed")
                self.assertEqual([r["id"] for r in self.preview(self.fields)["options"]], [BOX])
        self.assertEqual(len(self.add(self.request(draft=self.fields))), 2)

    def test_left_right_and_double_doors_have_independent_approval(self):
        with self.db:
            self.db.execute("UPDATE material_assignments SET targets=? WHERE item=?", ('["AE"]', BOX))
            for scope in ("AE-101:left", "AE-101:right"):
                match_part(self.db, wb.COMPANY, scope=scope)
        self.change("confirmed", "AE-101:left")
        self.assert_blocked()
        for door, expected in (("LEFT_SINGLE", [BOX]), ("RIGHT_SINGLE", [])):
            fields = dict(self.fields, model="AE_SINGLE", frontDoor=door)
            self.assertEqual([r["id"] for r in self.preview(fields)["options"]], expected)

    def test_only_current_whole_part_evidence_can_authorize_a_sale(self):
        self.change("confirmed")
        case = mount_reviews.index(self.db, wb.COMPANY)[BOX]["AE-202"]
        head = case["history"][0]
        part = {"code": "JN-ATT-011", "version": case["version"]}
        self.assertTrue(mount_adaptations.confirmed_for_sale(part, case))
        for change in (dict(selected=["x"]), dict(matches=False), dict(created=""), dict(actor=" "),
                       dict(confirmedRelease=7)):
            with self.subTest(change=change):
                current = dict(case, history=[dict(head, **change), head])
                self.assertFalse(mount_adaptations.confirmed_for_sale(part, current))
        edition = {"number": 2, "version": case["version"]}
        active = dict(case, active=edition, history=[dict(head, confirmedRelease=7),
                                                    dict(head, revision=7, state="pending", edition=edition)])
        self.assertTrue(mount_adaptations.confirmed_for_sale(part, active))
        active["history"][0]["confirmedRelease"] = 6
        self.assertFalse(mount_adaptations.confirmed_for_sale(part, active))

    def test_drawing_box_v2_remains_locate_only_after_position_review(self):
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.version',2,"
                            "'$.code','FJ.A4','$.modelCode','FJ.A4','$.asset','box-v2') WHERE id=?", (BOX,))
            review_part(self.db, wb.COMPANY)
            match_part(self.db, wb.COMPANY)
        case = mount_reviews.index(self.db, wb.COMPANY)[BOX]["AE-202"]
        self.assertEqual((case["version"], case["history"][0]["state"]), (2, "confirmed"))
        self.assertEqual(mount_directory.directory(self.db, wb.COMPANY)["adaptations"][BOX]["scopes"], ["AE-202"])
        self.assert_blocked()

    def test_frozen_attached_history_survives_a_return_to_pending(self):
        self.change("confirmed")
        with self.db:
            self.confirm(self.configured)
        historical = self.line()
        fields = historical["fields"]
        prior = self.price(fields)
        self.change("pending")
        self.assertEqual(self.line(), historical)
        self.assertEqual(self.price(fields), prior)
        self.assertEqual(self.line(), historical)
        with self.assertRaises(Problem):
            self.save(dict(fields, quantity="3"))
        with self.assertRaises(Problem):
            self.actions("copy", historical["key"])

    def test_new_draft_keeps_original_bill_but_blocks_increasing_attached_count(self):
        self.change("confirmed")
        with self.db:
            self.confirm(self.configured)
        original = self.line()
        fields = original["fields"]
        total = self.price(fields)["total"]
        self.change("draft")
        self.assertEqual(self.price(fields)["total"], total)
        self.assertNotIn(BOX, [r["id"] for r in self.preview(fields)["options"]])
        altered = dict(fields, catalogParts={"accessory": [dict(self.pick, perUnit=2)]})
        for increased in (altered, dict(fields, quantity="3")):
            for fn in (self.price, self.confirm, self.save):
                with self.subTest(fn=fn.__name__), self.assertRaises(Problem), self.db:
                    fn(increased)
        self.assertEqual(self.line(), original)

    def test_confirmed_independent_history_can_be_repriced_after_revocation(self):
        self.change("confirmed")
        cabinet, separate = self.add(self.request(draft=self.fields))

        def packet(rows, field):
            return dict(lines=[dict(key=r["key"], revision=r["revision"], factor=1, **{field: r["fields"]})
                               for r in rows])

        with self.db:
            wb.confirm_sales_calculation(self.db, QUOTE, packet([cabinet, separate], "configuration"))
        history = wb.documents(self.db, QUOTE)["lines"]
        original = wb.calculate_sales_price(self.db, QUOTE, packet(history, "fields"))
        for state in ("draft", "pending"):
            with self.subTest(state=state):
                self.change(state)
                self.assertEqual(wb.calculate_sales_price(self.db, QUOTE, packet(history, "fields")), original)
                increased = [history[0], dict(history[1], fields=dict(history[1]["fields"], quantity="4"))]
                for action, field in ((wb.calculate_sales_price, "fields"),
                                      (wb.confirm_sales_calculation, "configuration")):
                    with self.assertRaises(Problem), self.db:
                        action(self.db, QUOTE, packet(increased, field))
                self.assertEqual(wb.documents(self.db, QUOTE)["lines"], history)

    def test_revoked_separate_item_can_be_retained_or_reduced_but_not_increased(self):
        self.change("confirmed")
        cabinet, saved = self.add(self.request(draft=self.fields))
        self.change("pending")

        def update(row, units):
            with self.db:
                return wb.save_line(self.db, QUOTE, row["key"], dict(status="draft", revision=row["revision"],
                                    fields=dict(row["fields"], quantity=units)))["lines"][1]

        self.assertEqual(wb.documents(self.db, QUOTE)["lines"], [cabinet, saved])
        with self.assertRaises(Problem):
            update(saved, "4")
        retained = update(saved, "3")
        reduced = update(retained, "2")
        self.assertEqual(reduced["fields"]["quantity"], "2")
        self.assertEqual(reduced["fields"]["catalogParts"], saved["fields"]["catalogParts"])
        with self.assertRaises(Problem):
            update(reduced, "3")
        self.change("confirmed")
        self.assertEqual(update(reduced, "3")["fields"]["quantity"], "3")
