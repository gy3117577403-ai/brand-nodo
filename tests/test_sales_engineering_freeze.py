"""Sales billing and engineering handoff use the same selection with different visibility."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import BOX, UNMATCHED, seed_assembly
import engineering_changes as changes
import engineering_handoff as handoff
import engineering_projects as projects
import quick_quote
import sales_assembly
import sales_mount
from workspace_common import Problem


COMPANY = wb.COMPANY
LINE = KEYS[0]
COMMERCIAL = wb.material_bom.PRIVATE | {"salesPrice", "unitPrice", "unitPriceCents", "reviewUnitPriceCents",
                                       "facePrices", "costRule", "costRuleVersion", "priceAudit"}


def standards(fields):
    return fields["salesAssembly"]["standard"]


class SalesEngineeringFreezeTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "selection.db"
        wb.init(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        with self.db:
            seed_assembly(self.db, COMPANY, stainless=True)
            header, files = fixture()
            header["lines"] = header["lines"][:1]
            wb.register(self.db, header, {"p": files["p"]})
            # Exercise the sales resolver directly, independently of the two workbench HTTP adapters.
            fields = dict(kind="cabinet", series="AE", model="AE_DOUBLE", frontDoor="DOUBLE", doorHinge="",
                          width="1000", height="800", depth="300", thickness="1.5", quantity="2", unit="台",
                          material="SECC", mountMaterial="galvanized", finish="平光")
            sales_mount.apply(fields)
            pick = dict(id=BOX, revision=1, perUnit=2, price="999", version=7)
            fields["catalogParts"] = sales_assembly.quote_picks(
                self.db, COMPANY, fields, {"accessory": [pick]}, {}, confirm=True, freeze_at=wb.now())
            self.db.execute("UPDATE lines SET fields=?,status='confirmed',revision=revision+1 WHERE quote_id=? AND id=?",
                            (wb.encoded(fields), QUOTE, LINE))
        self.original = self.line()["fields"]

    def line(self):
        return wb.documents(self.db, QUOTE)["lines"][0]

    def send(self):
        doc = wb.documents(self.db, QUOTE)
        line = doc["lines"][0]
        with self.db:
            handoff.send(self.db, COMPANY, doc, line, dict(revision=line["revision"], note="核对装配",
                         fileId=line["files"][0]["id"]), standards(line["fields"]))
        return handoff.latest(self.db, QUOTE, LINE)

    def assert_no_commercial_data(self, value):
        if isinstance(value, dict):
            exposed = COMMERCIAL.intersection(value)
            self.assertFalse(exposed, exposed)
            for child in value.values():
                self.assert_no_commercial_data(child)
        elif isinstance(value, list):
            for child in value:
                self.assert_no_commercial_data(child)

    def change_catalog_price(self):
        with self.db:
            self.db.execute("UPDATE price_catalog SET price='37.50',revision=revision+1 WHERE company=? AND id=?",
                            (COMPANY, BOX))

    def make_standard(self, item):
        rule = dict(target="AE-202", mode="conditional", variant="steel",
                    groups=[[dict(field="thickness", op=">=", value=1.5)]], qty=dict(type="fixed", value=1))
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            wb.material_standards.save(self.db, COMPANY, dict(id=item, revision=0, managementVersion=1,
                                       priceVersion=1, rules=[rule]), "test", wb.now())

    def price(self):
        line = self.line()
        return quick_quote.calculate_sales(self.db, COMPANY, [(line, dict(fields=line["fields"], factor=1))])

    def test_only_explicit_options_are_billed_and_existing_sales_prices_stay_frozen(self):
        fields = self.original
        self.assertCountEqual([(r["perUnit"], r["total"]) for r in standards(fields)], [(6, 12), (2, 4), (2, 4)])
        self.assertNotIn(BOX, {r["id"] for r in standards(fields)})
        box, = fields["catalogParts"]["accessory"]
        self.assertEqual((box["id"], box["version"], box["price"], box["perUnit"]), (BOX, 1, "12.50", 2))
        wb.quote_bom.guard_price(fields)
        quote = self.price()
        self.assertEqual(len(quote["accessories"]), 1)
        self.assertAlmostEqual(quote["total"] - quote["discounted"][0]["amount"], 50)
        self.change_catalog_price()
        updated = dict(fields)
        updated.pop("salesAssembly")
        updated["catalogParts"] = sales_assembly.quote_picks(
            self.db, COMPANY, updated, None, fields, confirm=True, freeze_at="later")
        self.assertEqual(updated, fields)
        self.assertEqual(self.price(), quote)

    def test_changed_standards_before_first_handoff_require_sales_review(self):
        self.make_standard(UNMATCHED)
        with self.assertRaises(Problem) as raised:
            self.send()
        self.assertEqual(raised.exception.status, 409)
        self.assertIsNone(handoff.latest(self.db, QUOTE, LINE))
        self.assertEqual(self.line()["fields"], self.original)

    def test_handoff_has_one_verified_bill_without_commercial_fields(self):
        task = self.send()
        view = handoff.view(self.db, task)
        self.assert_no_commercial_data(view)
        self.assertIs(view.get("salesAssembly"), True)
        sheet = view["materialBom"]
        self.assertEqual((sheet["spec"]["model"], sheet["units"]), ("AE-202", 2))
        self.assertEqual(view["specs"]["mountMaterial"], "galvanized")
        self.assertCountEqual(
            [(r["id"], r["perUnit"], r["quantity"], r["modelVersion"], r["linked"]) for r in view["parts"]["standard"]],
            [(r["id"], r["perUnit"], r["total"], r["modelVersion"], r["linked"]) for r in standards(self.original)],
        )
        expected = {r["id"]: (r["perUnit"], r["total"]) for r in standards(self.original)}
        expected[BOX] = (2, 4)
        self.assertCountEqual([(r["id"], (r["perUnit"], r["quantity"])) for r in sheet["rows"]],
                              expected.items())
        self.assertEqual(self.line()["fields"], self.original)
        self.change_catalog_price()
        self.assertEqual(handoff.configuration_packet(self.send()), handoff.configuration_packet(task))
        self.assertEqual(self.line()["fields"], self.original)

    def initialize(self):
        task = self.send()
        with self.db:
            handoff.act(self.db, task, "claim", "zhou", {"version": task["version"]})
        task = handoff.latest(self.db, QUOTE, LINE)
        with patch.object(changes.cabinet, "queue_preview", return_value=1) as queue:
            changes.initialize(self.db, task, None)
            return task, queue.call_args.args[2]

    def test_later_standard_rule_cannot_replace_the_frozen_option_in_cad(self):
        self.send()
        # The current catalog now installs one box per cabinet, but this handoff selected two.
        self.make_standard(BOX)
        current = sales_assembly.Assembly(self.db, COMPANY, self.original).check([])
        self.assertEqual([row["quantity"] for row in current["rows"] if row["id"] == BOX], [2])
        task, initial = self.initialize()
        self.assertIn("materialBom", initial)
        frozen = initial["materialBom"]
        self.assertEqual([(r["perUnit"], r["quantity"]) for r in frozen["rows"] if r["id"] == BOX], [(2, 4)])
        self.assertEqual(frozen["rows"], handoff.configuration_packet(task)["materialBom"]["rows"])
        self.assertEqual(self.line()["fields"], self.original)

    def test_saved_draft_and_technical_preview_exclude_price_versions(self):
        task, _ = self.initialize()
        with self.db:
            row, task = projects.find(self.db, COMPANY, "zhou", task["id"], create_sales=True)
            draft = projects.initial_draft(changes.cabinet.cabinet_specs(task))
            draft["parts"] = projects.assembly.public_parts(projects.assembly.source_parts(self.db, task))
            saved = projects.save_draft(self.db, row, task,
                                        dict(version=0, base=projects.basis(task, None), value=draft))
        row, task = projects.find(self.db, COMPANY, "zhou", task["id"])
        preview = projects.preview_assembly(self.db, COMPANY, "zhou", task["id"], draft)
        self.assert_no_commercial_data(preview)
        with patch.object(changes.cabinet, "queue_model") as queue:
            projects.generate(self.db, row, task, saved["version"], None, wb.standard_parts)
        payload = queue.call_args.args[2]
        summary = changes.cabinet.preview_summary(dict(revision=1, created=wb.now(), payload=wb.encoded(payload),
                                                       state="ready", task_id=row["id"], message=""))
        self.assertTrue(summary["standardParts"])
        self.assertCountEqual([(p["id"], p["perUnit"]) for p in summary["standardParts"]],
                              [(p["id"], p["perUnit"]) for p in standards(self.original)])
        self.assert_no_commercial_data(summary)
        self.assert_no_commercial_data(payload)
        self.assertEqual(self.line()["fields"], self.original)

    def propose(self, task, initial, reason, **edits):
        # Only the external CAD worker is simulated. Keep proposal, decision and refresh transactional.
        self.assertEqual(initial["quantity"], 1)
        self.assert_no_commercial_data(initial)
        archived = dict(task_id=task["id"], revision=1, state="ready", payload=wb.encoded(initial))
        request = dict(version=task["version"], baseRevision=1, reason=reason, **edits)
        with self.db, patch.object(changes.cabinet, "previews", return_value=[archived]):
            changes.submit(self.db, task, "zhou", request, standards)
        change = handoff.latest_change(self.db, task["id"])
        proposal = json.loads(change["proposal"])
        self.assertNotIn("materialBom", proposal["fields"])
        self.assert_no_commercial_data(proposal["preview"])
        self.assertEqual(self.line()["fields"], self.original)
        return archived, change, proposal

    def approve(self, task, archived, change, proposal):
        with self.db, patch.object(changes.cabinet, "queue_preview", return_value=2):
            changes.decide(self.db, task, change["id"], self.db.owner, {"action": "approve"}, None)
        self.assertEqual(self.line()["fields"], self.original)
        candidate = dict(task_id=task["id"], revision=2, state="ready", payload=wb.encoded(proposal["preview"]))
        with patch.object(changes.cabinet, "previews", return_value=[candidate, archived]), \
             patch.object(changes.cabinet, "synchronize"), patch.object(changes.cabinet, "worker_state"):
            active = changes.refresh(self.db, task, None, standards)
        fields = self.line()["fields"]
        self.assertEqual(fields, proposal["fields"])
        self.assertEqual(fields["catalogParts"], self.original["catalogParts"])
        self.assertFalse(fields.get("bomEnabled"))
        self.assertIn("salesAssembly", fields)
        wb.quote_bom.guard_price(fields)
        self.assertEqual(self.db.execute("SELECT count(*) FROM material_bom_versions").fetchone()[0], 0)
        packet = handoff.configuration_packet(active)
        self.assert_no_commercial_data(packet)
        self.assertIs(packet.get("salesAssembly"), True)
        self.assertEqual(packet["materialBom"], proposal["preview"]["materialBom"])
        return fields, packet

    def propose_hole(self, task, initial):
        return self.propose(task, initial, "只添加安装板圆孔",
                            holes=[dict(id="H1", face="mount", type="circle", u=80, v=90, diameter=10)])

    def test_changed_standard_cannot_join_an_unrelated_hole_request(self):
        task, initial = self.initialize()
        self.make_standard(UNMATCHED)
        with self.assertRaises(Problem) as raised:
            self.propose_hole(task, initial)
        self.assertEqual(raised.exception.status, 409)
        self.assertIsNone(handoff.latest_change(self.db, task["id"]))
        self.assertEqual(self.line()["fields"], self.original)
        self.assertEqual(handoff.configuration_packet(handoff.latest(self.db, QUOTE, LINE)),
                         handoff.configuration_packet(task))

    def test_sales_discount_saved_after_proposal_survives_cad_activation(self):
        task, initial = self.initialize()
        archived, change, proposal = self.propose_hole(task, initial)
        # Sales pricing has its own output revision while the task remains open.
        with self.db:
            self.db.execute("UPDATE lines SET fields=json_set(fields, '$.reviewUnitPriceCents', 88213) "
                            "WHERE quote_id=? AND id=?", (QUOTE, LINE))
        self.approve(task, archived, change, proposal)
        self.assertEqual(self.line()["unitPriceCents"], 88213)

    def test_price_only_revision_allows_manual_hole_and_preserves_quoted_price(self):
        task, initial = self.initialize()
        self.change_catalog_price()
        archived, change, proposal = self.propose_hole(task, initial)
        self.assertIn("H1", [hole["id"] for hole in proposal["preview"]["parameters"]["holes"]])
        self.assertEqual(proposal["fields"]["catalogParts"], self.original["catalogParts"])
        fields, packet = self.approve(task, archived, change, proposal)
        box, = fields["catalogParts"]["accessory"]
        self.assertEqual((box["revision"], box["version"], box["price"], box["perUnit"]), (1, 1, "12.50", 2))
        self.assertEqual([(r["modelVersion"], r["quantity"]) for r in packet["materialBom"]["rows"]
                          if r["id"] == BOX], [(1, 4)])
        self.assertEqual(fields["salesAssembly"], self.original["salesAssembly"])

    def test_ready_approval_keeps_the_sales_snapshot_and_quoted_price(self):
        task, initial = self.initialize()
        archived, change, proposal = self.propose(task, initial, "调整高度",
                                                 dimensions=dict(width=1000, height=850, depth=300))
        differences = {entry["label"]: entry for entry in json.loads(change["differences"])}
        self.assert_no_commercial_data(differences)
        self.assertIn("装配 · MS813 小方锁", differences)
        self.assertIn("装配 · MS821 大锁", differences)
        old = differences["装配 · MS813 小方锁"]
        new = differences["装配 · MS821 大锁"]
        self.assertRegex(old["before"], r"\b2(?:\.0+)?\s*件")
        self.assertRegex(new["after"], r"\b1(?:\.0+)?\s*件")
        for entry in (old, new):
            self.assertNotEqual(entry["before"], entry["after"])
            self.assertNotRegex(entry["before"] + entry["after"], r"元|[¥￥]|单价|成本|面价")
        self.change_catalog_price()
        fields, packet = self.approve(task, archived, change, proposal)
        self.assertEqual((fields["model"], fields["height"], fields["quantity"]), ("AE_DOUBLE", "850", "2"))
        self.assertEqual(packet["materialBom"]["spec"]["height"], 850)
