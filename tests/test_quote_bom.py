"""AE on synthetic records. Only a successful reviewed engineering change switches the effective BOM."""
from contextlib import closing
import json
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
import unittest
import uuid
from unittest.mock import patch

from engineering_handoff_fixture import QUOTE, KEYS, quotation, wb
from test_material_catalog import A, B, D, seed, prices
from workspace_common import Problem

COMPANY = wb.COMPANY
LID = KEYS[0]
engine = wb.engineering


def library(path):
    seed(path)
    parts = [dict(id="auxiliary-rate-" + str(i), kind="auxiliary", name=p["name"], code=p["code"],
                  price=str(i + 1), measure="piece", unit="件", selectable=True, basis="参考价",
                  specification="普钢配置" if p["code"] in prices.standards.GROUPS else "通用")
             for i, p in enumerate(wb.AE_POLICY["parts"], 10)]
    manifest = path.parent / "demo-parts.json"
    manifest.write_text(json.dumps(dict(company=COMPANY, items=parts)), encoding="utf-8")
    with closing(wb.connect(path)) as db:
        prices.import_snapshot(db, COMPANY, manifest)
        with db:
            db.execute("INSERT INTO material_assignments SELECT company,id,NULL,?,1 FROM price_catalog", ('["AE"]',))


class QuoteBomTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.exchange = root / "cad"
        self.exchange.mkdir()
        (self.exchange / "worker.json").write_text(json.dumps({"time": time.time()}), encoding="utf-8")
        self.path = root / "test.db"
        library(self.path)
        self.db = wb.connect(self.path)
        self.addCleanup(self.db.close)
        with self.db:
            quotation(self.db)
        self.fields = dict(self.line()["fields"], quantity="10", material="SECC", bomEnabled=True)
        self.rev = self.line()["revision"]

    def line(self):
        return wb.documents(self.db, QUOTE)["lines"][0]

    def preview(self, steps=None, **extra):
        request = dict(revision=self.rev, fields=self.fields, plan=dict(steps=steps or []), options=True)
        return wb.preview_bom(self.db, QUOTE, LID, {**request, **extra})["sheet"]

    def save(self, steps=None):
        if steps is not None:
            self.fields["bomPlan"] = dict(steps=steps, check=self.preview(steps)["check"])
        with self.db:
            line = wb.save_line(self.db, QUOTE, LID, dict(revision=self.rev, fields=self.fields,
                                                          status="confirmed", reason=""))["lines"][0]
        self.fields, self.rev = line["fields"], line["revision"]
        return self.fields["materialBom"]

    def cost(self):
        with self.db:
            wb.submit(self.db, QUOTE, dict(lines=[dict(key=LID, revision=self.rev)]))
        return json.loads(self.db.execute("SELECT snapshot FROM costing").fetchone()[0])

    def task(self):
        return engine.latest(self.db, QUOTE, LID)

    def assign(self):
        doc = wb.documents(self.db, QUOTE)
        with self.db:
            engine.send(self.db, COMPANY, doc, self.line(), dict(revision=self.rev,
                        fileId=self.line()["files"][-1]["id"], note="核对"), wb.standard_parts(self.fields))
            engine.act(self.db, self.task(), "claim", "zhou", {"version": self.task()["version"]})

    def cancel(self):
        key = next(r["id"] for r in self.preview()["rows"] if r["group"] == "门锁")
        return dict(type="group", id=key, reason="不配门锁")

    def trial_lock(self):
        from test_ae_lockcuts import enable_models
        with self.db:
            enable_models(self.db)
            item = prices.find(self.db, COMPANY, D)
            code = "JN-MS705-1-STEEL"
            meta = dict(json.loads(item["metadata"]), code=code, modelCode=code, version=1, mesh=True,
                        asset="test-lock", name="MS705-1")
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), D))
        return dict(id=D, revision=item["revision"], perUnit=1)

    def test_only_original_line_can_read_its_trial_lock_outside_picker(self):
        self.trial_lock()

        def read(role="engineering", scoped=False, **options):
            page = prices.directory(self.db, COMPANY, "auxiliary", role, None, None,
                                    QUOTE if scoped else None, LID if scoped else None, **options)
            return {item["id"]: item for item in page["items"]}

        managed = read()
        self.assertIn(D, managed)
        self.assertEqual(set(read(assembly=True)), set(managed) - {D})
        self.assertNotIn(D, read(picking={"model": "AE-101"}))
        self.assertEqual(set(read(assembly_items=[D])), {D})
        with self.assertRaises(Problem):
            read("sales", assembly_items=[D])
        with self.assertRaises(Problem):
            read(assembly=True, assembly_items=[D])
        with self.assertRaisesRegex(Problem, "本条报价"):
            read("sales", scoped=True, assembly_items=[D])
        for saved in (dict(catalogParts={"auxiliary": [dict(id=D, code="JN-MS705-1-STEEL")]}),
                      dict(materialBom={"rows": [dict(id=D, code="JN-MS705-1-STEEL")]})):
            with self.db:
                self.db.execute("UPDATE lines SET fields=? WHERE quote_id=? AND id=?",
                                (json.dumps(dict(self.fields, **saved)), QUOTE, LID))
            self.assertEqual(set(read("sales", scoped=True, assembly_items=[D])), {D})
            hidden = read("sales", scoped=True, office=True, assembly_items=[D])[D]
            self.assertTrue(hidden["priceHidden"])
            self.assertIsNone(hidden["price"])
            self.assertNotIn(D, read("sales", scoped=True, picking={"model": "AE-101"}))
            with self.assertRaisesRegex(Problem, "本条报价"):
                read("sales", scoped=True, assembly_items=[D, "auxiliary-rate-12"])

    def test_only_approved_locks_in_quote_options_and_new_edits(self):
        from test_ae_panels import choose
        pick = self.trial_lock()
        response = wb.preview_bom(self.db, QUOTE, LID, dict(revision=self.rev, fields=self.fields, options=True))
        locks = {p["code"]: p["id"] for p in response["items"] if p["code"] in prices.standards.DOOR_LOCKS}
        self.assertEqual(set(locks), {"30102000002", "30104000002"})
        for steps in ([dict(type="add", id=D, qty=1)],
                      [dict(type="replace", id=locks["30102000002"], target=D, qty=1)],
                      [dict(type="add", id=A, qty=1), dict(type="assembly", id=A, mode="children",
                                                          parts=[dict(id=D, qty=1)], fee="0")],
                      [choose("MS713-C")]):
            with self.subTest(steps=steps), self.assertRaisesRegex(Problem, "门锁尚未确认"):
                self.preview(steps)
        for cabinet in (self.fields, {}, {"series": "AE"}, {"model": "AE_SINGLE"}):
            with self.subTest(cabinet=cabinet), self.assertRaisesRegex(Problem, "门锁尚未确认"):
                prices.quote_picks(self.db, COMPANY, dict(auxiliary=[pick]), {}, cabinet=cabinet)
        original = dict(auxiliary=[dict(pick, code="JN-MS705-1-STEEL", version=1, name="MS705-1", measure="piece")])
        self.assertEqual(prices.quote_picks(self.db, COMPANY, dict(auxiliary=[pick]), original,
                                            cabinet=self.fields)["auxiliary"], original["auxiliary"])
        with self.assertRaisesRegex(Problem, "门锁尚未确认"):
            prices.quote_picks(self.db, COMPANY, dict(auxiliary=[dict(pick, perUnit=2)]), original, cabinet=self.fields)
        line = self.line()
        line["fields"] = dict(self.fields, bomEnabled=False, catalogParts=original)
        with self.assertRaisesRegex(Problem, "门锁尚未确认"):
            wb.selection_fields(self.db, QUOTE, line, dict(line["fields"], quantity="11"))
        sheet = self.save([dict(type="add", id=locks["30104000002"], qty=1)])
        self.assertTrue({"30104000002", "30199000155", "30199000156"} <= {r["code"] for r in sheet["rows"]})

    def test_trial_lock_can_stay_on_its_frozen_line_but_not_transfer_from_template(self):
        self.trial_lock()
        spec, units = wb.quote_bom.dimensions(self.fields)
        cmd = dict(document=str(uuid.uuid4()), revision=0, units=units,
                   spec=spec, steps=[dict(type="add", id=D, qty=1)])
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            cmd["check"] = wb.material_bom.configure(self.db, COMPANY, self.db.owner, "销售", cmd, True, "t")["check"]
            old = wb.material_bom.configure(self.db, COMPANY, self.db.owner, "销售", cmd, True, "t", True)
        with self.assertRaisesRegex(Problem, "门锁尚未确认"):
            self.preview(plan=dict(template=dict(document=cmd["document"], revision=1)))
        line = self.line()
        line["fields"] = dict(self.fields)
        wb.quote_bom.project(line["fields"], old)
        with self.assertRaisesRegex(Problem, "门锁尚未确认"):
            wb.copy_product(self.db, QUOTE, line, {})
        with self.assertRaisesRegex(Problem, "门锁尚未确认"):
            wb.quote_bom.require_handoff(line["fields"])
        result = wb.quote_bom.preview(self.db, COMPANY, QUOTE, line, self.fields, dict(options=True))
        self.assertTrue(any(r["id"] == D for r in result["sheet"]["rows"]))
        self.assertFalse(any(r["id"] == D for r in result["items"]))
        increase = dict(steps=[dict(type="quantity", id=D, qty=2)])
        with self.assertRaisesRegex(Problem, "门锁尚未确认"):
            wb.quote_bom.compute(self.db, COMPANY, QUOTE, line, self.fields, increase)
        with self.assertRaisesRegex(Problem, "门锁尚未确认"):
            wb.quote_bom.compute(self.db, COMPANY, QUOTE, line, dict(self.fields, quantity="11"), {})
        restored = wb.quote_bom.compute(self.db, COMPANY, QUOTE, line, self.fields, dict(steps=[dict(type="reset")]))
        self.assertFalse(any(r["id"] == D for r in restored["rows"]))
        wb.quote_bom.project(line["fields"], restored)
        wb.quote_bom.require_handoff(line["fields"])

    def test_missing_and_reference_allowed_only_on_bom(self):
        sheet = self.save([self.cancel(), dict(type="add", id=D, qty=2)])
        self.assertEqual(sheet["missing"], 1)
        self.assertTrue(sheet["reference"])
        self.assertIsNone(sheet["total"])
        self.assertFalse(any(r["code"] in prices.standards.AE_RODS or r["group"] == "门锁" for r in sheet["rows"]))
        receipt = self.cost()
        self.assertEqual(receipt["line"]["fields"]["materialBom"], sheet)
        self.assertEqual(receipt["standardParts"], wb.quote_bom.standard(sheet))
        self.assertEqual(receipt["line"]["fields"]["catalogParts"]["auxiliary"][0]["perUnit"], 2)
        self.assertEqual(next(r for r in sheet["rows"] if r["id"] == D)["quantity"], 20)
        self.assertEqual(self.cost()["receipt"], receipt["receipt"])
        with self.assertRaises(Problem):
            self.save()

    def test_saved_prices_frozen_and_explicit_refresh_with_old_revision(self):
        self.save([dict(type="add", id=A, qty=1)])
        first = self.preview(history=1)
        with self.db:
            self.db.execute("UPDATE price_catalog SET price='34',revision=revision+1 WHERE id=?", (A,))
        self.fields["materialBom"]["rows"][0]["price"] = "0"
        self.assertEqual(self.save(), first)
        self.fields["height"] = "700"
        with self.assertRaises(Problem):
            self.save()
        updated = self.save([])
        self.assertEqual(updated["revision"], 2)
        self.assertNotEqual(first["total"], updated["total"])
        self.assertEqual(self.preview(history=1), first)
        self.assertTrue(updated["comparison"])
        with self.assertRaises(Problem):
            self.preview(history=3)

    def test_template_owner_and_sales_price_visibility(self):
        cmd = dict(document=str(uuid.uuid4()), revision=0, units=1,
                   spec=self.preview()["spec"], steps=[dict(type="add", id=A, qty=2)])
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            cmd["check"] = wb.material_bom.configure(self.db, COMPANY, self.db.owner, "销售", cmd, True, "t")["check"]
            wb.material_bom.configure(self.db, COMPANY, self.db.owner, "销售", cmd, True, "t", True)
        plan = dict(template=dict(document=cmd["document"], revision=1))
        self.db.principal = SimpleNamespace(name="销售", role="sales")
        result = self.preview(plan=plan)
        self.assertNotIn("total", result)
        self.assertEqual(next(p["quantity"] for p in result["rows"] if p["id"] == A), 20)
        self.db.principal = None
        self.fields["bomPlan"] = dict(plan, check=self.preview(plan=plan)["check"])
        self.save()
        safe = wb.sales_response(dict(line=self.line()))
        self.assertNotIn("price", safe["line"]["fields"]["materialBom"]["rows"][0])
        with self.assertRaises(Problem):
            wb.quote_bom.read_version(self.db, COMPANY, "other", cmd["document"], 1)

    def test_detach_and_reattach_does_not_replace_old_bom(self):
        first = self.save([self.cancel()])
        changed = dict(self.fields, model="JA", catalogParts={}, bomEnabled=False)
        with self.assertRaises(Problem):
            wb.save_line(self.db, QUOTE, LID, dict(revision=self.rev, fields=changed, status="draft"))
        with self.db:
            doc = wb.save_line(self.db, QUOTE, LID, dict(revision=self.rev, fields=dict(changed, detachBom=True),
                                                       status="draft"))
        self.rev = doc["lines"][0]["revision"]
        self.assertNotIn("materialBom", doc["lines"][0]["fields"])
        self.fields.update(model="AE-101", doorHinge="right", height="800")
        second = self.save([])
        self.assertEqual(second["revision"], 2)
        self.assertEqual(second["spec"]["hinge"], "right")
        self.assertEqual(self.line()["fields"]["frontDoor"], "SINGLE")
        self.assertEqual(self.preview(history=1), first)
        self.assertTrue(any(r["group"] == "门锁" for r in second["rows"]))

    def test_direct_ae_selection_draft_and_untrusted_plan(self):
        with self.db:
            result = wb.save_line(self.db, QUOTE, LID, dict(revision=self.rev, fields=self.fields, status="draft"))
        pending = result["lines"][0]
        self.assertTrue(pending["fields"]["bomEnabled"])
        self.assertNotIn("materialBom", pending["fields"])
        with self.assertRaises(Problem):
            wb.quote_bom.require_handoff(pending["fields"])
        self.rev = pending["revision"]
        self.fields["bomPlan"] = {"steps": [], "check": self.preview()["check"]}
        with self.db:
            self.db.execute("UPDATE price_catalog SET price='99',revision=revision+1 WHERE kind='auxiliary'")
        with self.assertRaises(Problem):
            self.save()
        updated = self.save([])
        self.assertEqual(updated["revision"], 1)
        self.assertEqual(updated["units"], 10)

    def test_duplicated_product_has_independent_bom_and_preserves_original_prices(self):
        saved = self.save([self.cancel()])
        doc = wb.documents(self.db, QUOTE)
        revisions = [dict(key=line["key"], revision=line["revision"]) for line in doc["lines"]]
        with self.db:
            self.db.execute("UPDATE price_catalog SET price='99', revision=revision+1 WHERE kind='auxiliary'")
            result = wb.change_product(self.db, QUOTE, dict(lines=revisions, action="copy", key=LID))
        source, copied = result["lines"][:2]
        self.assertEqual(source["fields"]["materialBom"], saved)
        fork = copied["fields"]["materialBom"]
        self.assertNotEqual(fork["document"], saved["document"])
        self.assertEqual((fork["document"], fork["revision"]), (copied["key"], 1))
        self.assertEqual(fork["rows"], saved["rows"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM material_bom_versions WHERE document=?",
                                        (copied["key"],)).fetchone()[0], 1)
        with self.assertRaises(Problem):
            wb.quote_bom.guard_price(copied["fields"])

    def test_tamper_stale_version_and_review_gates(self):
        self.fields.update(bomPlan=dict(check=self.preview()["check"], steps=[dict(type="add", id=B, qty=2)]))
        with self.assertRaises(Problem):
            self.save()
        with self.assertRaises(Problem):
            self.preview(revision=0)
        self.save([])
        with self.assertRaises(Problem):
            wb.check_sales_review_fields(self.db, dict(self.fields, series="JA"))
        data = dict(coefficients={}, lines=[dict(key=l["key"], revision=l["revision"], factor=1,
                                                  fields=l["fields"]) for l in wb.documents(self.db, QUOTE)["lines"]])
        with patch.object(wb.quote_calculation, "calculate") as external:
            with self.assertRaises(Problem):
                wb.calculate_quote(self.db, QUOTE, data)
            external.assert_not_called()
        with self.assertRaises(Problem):
            wb.calculate_sales_price(self.db, QUOTE, data)
        with self.assertRaisesRegex(Problem, "暂不计算报价"):
            wb.mark_quote_generated(self.db, QUOTE, dict(lines=data["lines"], signature="AE", outputRevision=0))
        with self.assertRaisesRegex(Problem, "暂不计算报价"):
            wb.save_quote_output(self.db, QUOTE, dict(orderNature="INTERNAL", revision=0, edits=[
                dict(key=LID, revision=self.rev, unitPriceCents=1)]))
        for part in [dict(name="参考", basis="参考价", price="1"), dict(name="缺", basis="业务价", price=None)]:
            with self.assertRaises(Problem):
                wb.quote_bom.require_business([part])

    def test_technical_packet_and_costing_share_unchanged_version(self):
        sheet = self.save([dict(type="add", id=A, qty=2), dict(type="assembly", id=A, mode="children",
                           fee="3", parts=[dict(id=B, qty=2)])])
        self.assign()
        packet = engine.configuration_packet(self.task())
        self.assertEqual(packet["materialBom"], wb.quote_bom.for_technical(sheet))
        self.assertEqual(packet["parts"]["accessory"][0]["id"], A)
        self.assertEqual(next(p["quantity"] for p in packet["materialBom"]["rows"] if p["id"] == B), 40)
        for key in wb.material_bom.PRIVATE:
            self.assertNotIn('"' + key + '":', json.dumps(packet))
        with self.assertRaises(Problem):
            self.cost()
        with self.db:
            engine.act(self.db, self.task(), "complete", "zhou", dict(version=self.task()["version"], note="完成"))
        self.assertEqual(self.cost()["line"]["fields"]["materialBom"], sheet)

    def test_engineering_standard_change_requires_approval_and_cad(self):
        from test_engineering_projects import ModelProjectTest
        first = self.save()
        row = next(r for r in first["rows"] if r["group"] == "门锁")
        opts = dict(actions=[dict(id=row["id"], type="remove", lock=True)], foam=False)
        self.assign()
        change = wb.engineering_changes
        task = self.task()
        with self.db:
            change.submit(self.db, task, "zhou", dict(version=task["version"], baseRevision=None,
                          assemblyOptions=opts, reason="本规格去掉标配锁和发泡条"), wb.standard_parts)
        proposal = engine.latest_change(self.db, task["id"])
        self.assertEqual(self.line()["fields"]["materialBom"], first)
        with self.db:
            change.decide(self.db, task, proposal["id"], self.db.owner, dict(action="approve"), self.exchange)
        self.assertEqual(self.line()["fields"]["materialBom"], first)
        change.refresh(self.db, task, self.exchange, wb.standard_parts)
        ModelProjectTest.finish_cad(self, task["id"], 1, workspace=False)
        active = change.refresh(self.db, task, self.exchange, wb.standard_parts)
        second = self.line()["fields"]["materialBom"]
        self.assertFalse(second["linkage"]["settings"]["foam"])
        self.assertFalse(any(r["group"] == "门锁" for r in second["rows"]))
        technical = engine.configuration_packet(active)["materialBom"]
        self.assertFalse(any("price" in r for r in technical["rows"]))
        slot = next(e["slot"] for e in technical["assemblyChanges"] if e["id"] == row["id"])
        fields = self.line()["fields"]
        restored = wb.quote_bom.engineering_revision(self.db, COMPANY, LID, fields, fields, [], "zhou", None,
                                                     assembly_options=dict(restore=[slot], foam=True))
        self.assertTrue(any(r["id"] == row["id"] for r in restored["rows"]))
        self.assertTrue(restored["linkage"]["settings"]["foam"])
        self.assertEqual(self.line()["fields"]["materialBom"], second)

    def test_approved_resize_only_applies_after_ready_and_keeps_group_exception(self):
        from test_engineering_projects import ModelProjectTest
        first = self.save([self.cancel()])
        self.assign()
        change = wb.engineering_changes
        task = self.task()
        with self.db:
            change.submit(self.db, task, "zhou", dict(version=task["version"], baseRevision=None,
                          dimensions=dict(width=1000, depth=300, height=720), reason="改高"), wb.standard_parts)
        proposal = engine.latest_change(self.db, task["id"])
        self.assertEqual(self.line()["fields"]["materialBom"], first)
        with self.db:
            change.decide(self.db, task, proposal["id"], self.db.owner, dict(action="approve"), self.exchange)
        self.assertEqual(self.line()["fields"]["materialBom"], first)
        change.refresh(self.db, task, self.exchange, wb.standard_parts)
        ModelProjectTest.finish_cad(self, task["id"], 1, workspace=False)
        active = change.refresh(self.db, task, self.exchange, wb.standard_parts)
        second = self.line()["fields"]["materialBom"]
        self.assertEqual(second["revision"], 2)
        self.assertEqual(second["spec"]["height"], 720)
        self.assertFalse(any(r["group"] == "门锁" for r in second["rows"]))
        self.assertEqual(engine.configuration_packet(active)["materialBom"], wb.quote_bom.for_technical(second))
        self.rev = self.line()["revision"]
        self.assertEqual(self.preview(history=1), first)
