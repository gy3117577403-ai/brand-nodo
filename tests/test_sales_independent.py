"""The sales picker and the append endpoint share the current cabinet's technical match."""
import json
import uuid

from selection_fixture import KEYS, QUOTE, wb
from test_sales_assembly import BOX, UNMATCHED, SalesSelectionFixture
from sales_engineering_fixture import match_part, review_part
from workspace_common import Problem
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

    def batch(self, *codes):
        requests = [self.request(code) for code in codes]
        source = dict(requests[0]["cabinetSource"], fields=self.fields)
        for row in requests:
            del row["cabinetSource"]
        return dict(cabinetSource=source, products=requests)

    def actions(self, action, key):
        current = wb.documents(self.db, QUOTE)["lines"]
        with self.db:
            return wb.change_product(self.db, QUOTE, dict(
                action=action, key=key, lines=[dict(key=r["key"], revision=r["revision"]) for r in current]))


class IndependentAssemblyTests(IndependentAssemblyFixture):
    def test_batch_rejects_duplicate_unmatched_mixed_and_oversized_without_touching_source(self):
        before = self.line()
        mixed = self.batch(BOX)
        mixed["products"][0]["cabinetSource"] = dict(key=str(uuid.uuid4()), revision=0)
        too_many = self.batch(BOX)
        too_many["products"][0]["quantity"] = "10001"
        duplicate = self.batch(BOX)
        duplicate["products"] *= 2
        oversized = self.batch(BOX)
        oversized["products"] *= 1000
        for data in (mixed, duplicate, oversized, too_many, self.batch(BOX, BOX), self.batch(BOX, UNMATCHED)):
            with self.db:
                with self.assertRaises(Problem):
                    wb.append_product(self.db, QUOTE, data)
                self.assertEqual(wb.documents(self.db, QUOTE)["lines"], [before])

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

    def test_bound_standalone_keeps_sale_price_across_real_library_move_only(self):
        saved = self.add(self.request(draft=self.fields))[-1]["fields"]
        def sale():
            return wb.quick_quote.standalone_accessory_price(self.db, wb.COMPANY, saved)
        self.assertEqual(sale(), 12.5)
        with self.db:
            self.db.execute("BEGIN")
            move = dict(action="move", ids=[BOX], kind="auxiliary")
            plan = wb.material_catalog.plan(self.db, wb.COMPANY, move, True)
            wb.material_catalog.apply(self.db, wb.COMPANY, dict(move, check=plan["check"]), True, "test", wb.now())
        self.assertEqual(sale(), 12.5)
        with self.assertRaises(Problem):
            wb.quick_quote.standalone_accessory_price(self.db, wb.COMPANY, dict(saved, accessorySource=""))
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.version',9) WHERE id=?", (BOX,))
        with self.assertRaises(Problem):
            sale()

    def test_missing_sales_price_does_not_promote_a_reference_price(self):
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_remove(metadata,'$.salesPrice') WHERE id=?", (BOX,))
        item = self.preview(self.fields)["options"][0]
        self.assertFalse(item["hasSalesPrice"])
        self.assertTrue(item["hasBusinessPrice"])
        added = self.add(self.request(draft=self.fields))[-1]["fields"]
        self.assertFalse(added["accessoryCatalogPriced"])
        self.assertIsNone(wb.quick_quote.standalone_accessory_price(self.db, wb.COMPANY, added))
        row, = wb.quick_quote.price_details(self.db, wb.COMPANY, added)
        self.assertEqual((row["source"], row["unitCents"], row["amountCents"]), ("pending", None, None))
        priced = dict(added, temporaryPrices={BOX: 0})
        free, = wb.quick_quote.price_details(self.db, wb.COMPANY, priced)
        self.assertEqual((free["source"], free["amountCents"], free["perUnit"]), ("temporary", 0, 1))

    def test_refresh_catalogue_without_mutating_pending_or_temporary_snapshot(self):
        self.db.execute("UPDATE price_catalog SET metadata=json_remove(metadata,'$.salesPrice') WHERE id=?", (BOX,))
        added = self.add(self.request(draft=self.fields))[-1]["fields"]
        frozen = wb.quick_quote.refresh_sales_prices(self.db, wb.COMPANY, added)
        self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.salesPrice','105.5') WHERE id=?", (BOX,))
        def detail(fields, refresh=False):
            row, = wb.quick_quote.price_details(self.db, wb.COMPANY, fields, refresh=refresh)
            return row["source"], row["unitCents"]
        self.assertEqual(detail(frozen), ("pending", None))
        self.assertEqual(detail(frozen, True), ("catalog", 10550))
        updated = wb.quick_quote.refresh_sales_prices(self.db, wb.COMPANY, dict(frozen, temporaryPrices={BOX: 1234}))
        self.assertEqual(detail(updated), ("temporary", 1234))
        updated.pop("temporaryPrices")
        self.assertEqual(detail(updated), ("catalog", 10550))
        self.assertEqual(detail(frozen), ("pending", None))


class TechnicalMatchTests(IndependentAssemblyFixture):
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

    def match(self, matched, scope="AE-202"):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            match_part(self.db, wb.COMPANY, scope=scope, matched=matched)

    def test_match_is_sufficient_without_whole_part_review(self):
        original = self.preview(self.fields)
        self.assertTrue(original["ready"])
        self.assertEqual(len(original["standard"]), 3)
        self.assertEqual([r["id"] for r in original["options"]], [BOX])
        self.assertEqual(mount_reviews.index(self.db, wb.COMPANY)[BOX]["AE-202"]["history"], [])
        self.assertEqual(self.price(self.configured)["total"] - self.price(self.fields)["total"], 25)
        self.change("draft")
        self.assertEqual([r["id"] for r in self.preview(self.fields)["options"]], [BOX])
        self.assertEqual(len(self.add(self.request(draft=self.fields))), 2)

    def test_invalid_technical_fit_is_not_restored_by_a_saved_match(self):
        for state in ("pending", "issue", "missing"):
            with self.subTest(state=state):
                self.change(state)
                self.assert_blocked()
                self.change("confirmed")
                self.assertEqual([r["id"] for r in self.preview(self.fields)["options"]], [BOX])

    def test_review_cannot_override_a_cancelled_match(self):
        self.change("confirmed")
        self.match(False)
        self.assert_blocked()
        self.match(True)
        self.assertEqual([r["id"] for r in self.preview(self.fields)["options"]], [BOX])
        self.assertEqual(len(self.add(self.request(draft=self.fields))), 2)

    def test_left_right_and_double_doors_have_independent_matches(self):
        self.match(False)
        with self.db:
            self.db.execute("UPDATE material_assignments SET targets=? WHERE item=?", ('["AE"]', BOX))
        self.match(True, "AE-101:left")
        self.change("confirmed", "AE-101:right")
        self.assert_blocked()
        for door, expected in (("LEFT_SINGLE", [BOX]), ("RIGHT_SINGLE", [])):
            fields = dict(self.fields, model="AE_SINGLE", frontDoor=door)
            self.assertEqual([r["id"] for r in self.preview(fields)["options"]], expected)

    def second_box(self, left=False):
        key = "accessory-rate-9110"
        with self.db:
            self.db.execute("""INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision)
                SELECT company,?,kind,json_set(metadata,'$.code','JN-ATT-010','$.modelCode','JN-ATT-010',
                       '$.asset','fixture-a3'),price,basis,note,revision
                FROM price_catalog WHERE company=? AND id=?""", (key, wb.COMPANY, BOX))
            self.db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)", (wb.COMPANY, key, '["AE-202"]'))
            if left:
                meta = self.db.execute("SELECT metadata FROM price_catalog WHERE id=?", (key,)).fetchone()[0]
                fit = wb.material_catalog.fittings.defaults(json.loads(meta))
                fit["rules"]["AE-202"]["face"] = "left"
                fit["revision"] = 1
                self.db.execute("INSERT INTO material_fitting_rules VALUES(?,?,?,?,?,?,?)",
                                (wb.COMPANY, key, 1, 1, "test", wb.now(), wb.encoded(fit)))
            review_part(self.db, wb.COMPANY, key)
            match_part(self.db, wb.COMPANY, key)
        self.assertEqual({p["id"] for p in self.preview(self.fields)["options"]}, {BOX, key})
        return key

    def test_batch_both_doors_commits_once_and_replays_only_identical_request(self):
        key = self.second_box(left=True)
        data = self.batch(BOX, key)
        second = data["products"][1]
        second["quantity"] = "4"
        before = self.line()
        second["unit"] = "米"
        with self.db:
            with self.assertRaises(Problem):
                wb.append_product(self.db, QUOTE, data)
            self.assertEqual(wb.documents(self.db, QUOTE)["lines"], [before])
        second["unit"] = "件"
        rows = self.add(data)
        self.assertEqual(rows[0]["revision"], before["revision"] + 1)
        self.assertEqual([row["fields"]["quantity"] for row in rows[1:]], ["3", "4"])
        self.assertEqual([row["fields"]["accessorySource"] for row in rows[1:]], [KEYS[0]] * 2)
        self.assertEqual([row["key"] for row in rows[1:]], [row["key"] for row in data["products"]])
        self.assertEqual(self.add(data), rows)
        with self.assertRaises(Problem):
            self.add(dict(data, products=[second]))
        second["quantity"] = "6"
        with self.assertRaises(Problem):
            self.add(data)
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"], rows)

    def test_standalone_fit_also_limits_the_next_cabinet_and_standalone_pick(self):
        # These matched boxes fit the same door separately but intersect on that door together.
        key = self.second_box()
        before = self.line()
        with self.assertRaises(Problem):
            self.add(self.batch(BOX, key))
        self.assertEqual(self.line(), before)
        rows = self.add(self.request(draft=self.fields))
        self.assertFalse(self.preview(self.fields)["options"])
        conflict = dict(self.fields, catalogParts={"accessory": [dict(self.pick, id=key)]})
        self.assertEqual([p["id"] for p in self.preview(conflict)["invalid"]], [key])
        with self.assertRaises(Problem), self.db:
            self.save(conflict)
        with self.assertRaises(Problem):
            self.add(self.request(key))
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"], rows)
        self.actions("delete", rows[-1]["key"])
        self.assertIn(key, {p["id"] for p in self.preview(self.fields)["options"]})

    def test_incomplete_model_cannot_be_added_from_either_picker(self):
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_remove(metadata,'$.mesh') WHERE id=?", (BOX,))
        self.assert_blocked()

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

    def test_unmatching_keeps_original_bill_but_blocks_increasing_attached_count(self):
        self.change("confirmed")
        with self.db:
            self.confirm(self.configured)
        original = self.line()
        fields = original["fields"]
        total = self.price(fields)["total"]
        self.match(False)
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
        for state in ("unmatched", "pending"):
            with self.subTest(state=state):
                if state == "unmatched":
                    self.match(False)
                else:
                    self.match(True)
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
        self.match(False)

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
        self.match(True)
        self.assertEqual(update(reduced, "3")["fields"]["quantity"], "3")
