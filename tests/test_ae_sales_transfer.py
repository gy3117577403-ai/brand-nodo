"""A technical change to TS015 updates one sales option only after approval."""
from copy import deepcopy
from decimal import Decimal
import json
import unittest
from unittest.mock import Mock, patch

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import seed_assembly, seed_lift_verdict
import ae_controls
import engineering_changes as changes
import engineering_handoff as handoff
import engineering_openings as openings
import engineering_projects as projects
import mount_directory
import mount_stud_rule
import quick_quote
import sales_assembly
import sales_mount
from workspace_common import Problem


COMPANY = wb.COMPANY
LINE = KEYS[0]
LIFT = "auxiliary-model-9110"
MANUAL = dict(id="H15", type="circle", face="back", u=200, v=250, diameter=6)


def standards(fields):
    return fields["salesAssembly"]["standard"]


def seed_lift(db):
    rule = mount_stud_rule.AE_PROFILE["liftRule"]
    item = dict(name=rule["name"], code=rule["code"], modelCode=rule["code"], version=rule["modelVersion"],
                mesh=True, asset="ae-ts015-v2", unit="件", measure="piece", category="柜内安装",
                selectable=False, specification="通用", salesPrice="18.25")
    db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
               "VALUES(?,?,'auxiliary',?,?,'业务价','',1)", (COMPANY, LIFT, json.dumps(item), item["salesPrice"]))
    db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)", (COMPANY, LIFT, '["AE-202"]'))
    mount_stud_rule.register_door_lift(db, COMPANY, "test", wb.now())
    seed_lift_verdict(db, COMPANY, LIFT)
    book = mount_directory.directory(db, COMPANY)
    mount_directory.update(db, COMPANY, dict(task="match", kind="material", id=LIFT, scope="AE-202",
                           revision=book["revision"], matchToken=book["adaptations"][LIFT]["matchToken"]),
                           "test", wb.now())


class SalesTransferTests(unittest.TestCase):
    def setUp(self):
        self.db = db = wb.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("PRAGMA temp_store=MEMORY")
        # Keep the schema initializer's connection open without creating a database file.
        with patch.object(wb, "connect", return_value=db), patch.object(type(db), "close"):
            wb.init(Mock())
        with db:
            seed_assembly(db, COMPANY, stainless=True)
            seed_lift(db)
            header, files = fixture()
            header["lines"] = header["lines"][:1]
            wb.register(db, header, {"p": files["p"]})
            fields = dict(kind="cabinet", series="AE", model="AE_DOUBLE", frontDoor="DOUBLE", doorHinge="",
                          width="1000", height="800", depth="300", thickness="1.5", quantity="2", unit="台",
                          material="SECC", mountMaterial="galvanized", finish="平光")
            sales_mount.apply(fields)
            fields["catalogParts"] = sales_assembly.quote_picks(db, COMPANY, fields, {}, {}, confirm=True,
                                                               freeze_at=wb.now())
            db.execute("UPDATE lines SET fields=?,status='confirmed',revision=revision+1 WHERE quote_id=? AND id=?",
                       (wb.encoded(fields), QUOTE, LINE))
            doc = wb.documents(db, QUOTE)
            line = doc["lines"][0]
            handoff.send(db, COMPANY, doc, line, dict(revision=line["revision"], note="核对门提升器",
                         fileId=line["files"][0]["id"]), standards(fields))
            task = handoff.latest(db, QUOTE, LINE)
            handoff.act(db, task, "claim", "zhou", {"version": task["version"]})
        self.task = handoff.latest(db, QUOTE, LINE)
        self.archives = []
        previews = patch.object(changes.cabinet, "previews", return_value=self.archives)
        previews.start()
        self.addCleanup(previews.stop)
        with patch.object(changes.cabinet, "queue_preview", return_value=1) as queue:
            changes.initialize(db, self.task, None)
        self.archive(queue.call_args.args[2])

    def archive(self, payload):
        self.archives.insert(0, dict(task_id=self.task["id"], revision=len(self.archives) + 1,
                                     state="ready", payload=wb.encoded(payload)))

    def line(self):
        return wb.documents(self.db, QUOTE)["lines"][0]

    def request(self, count, height=800):
        data = projects.initial_draft(changes.cabinet.cabinet_specs(self.task))
        prior = json.loads(self.archives[0]["payload"])
        holes = openings.with_sources(prior) if len(self.archives) > 1 else [dict(MANUAL)]
        data.update(version=self.task["version"], baseRevision=self.archives[0]["revision"],
                    reason="调整门提升器", holes=holes)
        data["dimensions"]["height"] = str(height)
        config = deepcopy(handoff.configuration_packet(self.task)["materialBom"]["structurePlan"]["config"])
        data["fixingSettings"]["structure"] = config
        leaves = [dict(ae_controls.PROFILE["leaf"]) for _ in range(2)]
        config["controls"] = dict(mark=True, leaves=leaves, light=dict(ae_controls.PROFILE["light"]))
        for leaf in leaves[:count]:
            leaf.update(lift=True, liftR1=True, compact=False, liftX=ae_controls.LIFT["edge"],
                        rise=ae_controls.LIFT["bottom"], gap=0)
        return data

    def preview(self, data):
        return projects.preview_assembly(self.db, COMPANY, "zhou", self.task["id"], data)

    def assert_sheet(self, sheet, selected):
        rows = [r for r in sheet["rows"] if r["id"] == LIFT or r.get("assemblyRole") == "lift"]
        kits = sheet["structurePlan"]["controls"]["kits"]
        self.assertEqual([(r["id"], r["perUnit"], r["quantity"], r["assemblyRole"], r["assemblyKit"])
                          for r in rows], [(LIFT, 2, 4, "lift", ae_controls.LIFT["name"])] if selected else [])
        hardware = ae_controls.LIFT["hardware"]
        expected = [(ae_controls.LIFT["name"], 2)] + [(hardware[k], 4) for k in ("stud", "nut", "sleeve")]
        self.assertCountEqual([(k["name"], k["perUnit"]) for k in kits], expected if selected else [])

    def assert_price(self, selected):
        line = self.line()
        fields = line["fields"]
        self.assertNotIn("materialBom", fields)
        self.assertNotIn(LIFT, {r["id"] for r in standards(fields)})
        picks = sales_assembly.parts(fields["catalogParts"])
        self.assertEqual([(p["id"], p["perUnit"], p["price"], p["assemblyScope"]) for p in picks],
                         [(LIFT, 2, "18.25", "AE-202")] if selected else [])
        expected = 73 if selected else 0
        amount = sum(Decimal(p["price"]) * p["perUnit"] * int(fields["quantity"]) for p in picks)
        self.assertEqual(amount, expected)
        quote = quick_quote.calculate_sales(self.db, COMPANY, [(line, dict(fields=fields, factor=1))])
        self.assertAlmostEqual(quote["total"] - quote["discounted"][0]["amount"], expected)

    def revise(self, count, height=800):
        data = self.request(count, height)
        before = self.line()["fields"]
        self.assert_sheet(self.preview(data), bool(count))
        with self.db:
            changes.submit(self.db, self.task, "zhou", data, standards, from_draft=True)
        change = handoff.latest_change(self.db, self.task["id"])
        proposal = json.loads(change["proposal"])
        candidate = proposal["preview"]
        self.assert_sheet(candidate["materialBom"], bool(count))
        self.assertNotIn(LIFT, {r["id"] for r in candidate["assembly"]})
        # TS015 is welded. It must not cut through the door or discard the unrelated back hole.
        self.assertEqual(candidate["parameters"]["holes"], openings.with_sources(candidate))
        self.assertEqual([{k: h[k] for k in MANUAL} for h in openings.with_sources(candidate)], [MANUAL])
        self.assertEqual(self.line()["fields"], before)
        with self.db, patch.object(changes.cabinet, "queue_preview", return_value=len(self.archives) + 1):
            changes.decide(self.db, self.task, change["id"], self.db.owner, {"action": "approve"}, None)
        self.assertEqual(self.line()["fields"], before)
        self.archive(candidate)
        with patch.object(changes.cabinet, "synchronize"), patch.object(changes.cabinet, "worker_state"):
            self.task = changes.refresh(self.db, self.task, None, standards)
        self.assertEqual(self.line()["fields"], proposal["fields"])
        self.assert_sheet(handoff.configuration_packet(self.task)["materialBom"], bool(count))
        self.assert_price(bool(count))

    def test_technical_add_retain_and_remove_on_both_doors(self):
        self.assert_price(False)
        self.revise(2)
        self.revise(2, height=850)
        self.revise(0, height=850)

    def assert_quantity_conflict(self, message):
        before = self.line()["fields"]
        data = self.request(1)
        with self.assertRaisesRegex(Problem, message) as raised:
            self.preview(data)
        self.assertEqual(raised.exception.status, 409)
        with self.assertRaisesRegex(Problem, message) as raised, self.db:
            changes.submit(self.db, self.task, "zhou", data, standards, from_draft=True)
        self.assertEqual(raised.exception.status, 409)
        self.assertEqual(self.line()["fields"], before)
        self.assertIsNone(changes.open_change(self.db, self.task))

    def test_one_lift_cannot_match_the_double_door_pair(self):
        self.assert_quantity_conflict("门提升器.*1.*匹配")
        self.assert_price(False)

    def test_partial_removal_cannot_silently_change_the_approved_quantity(self):
        self.revise(2)
        self.assert_quantity_conflict("原选 2.*当前安装 1")
        self.assert_price(True)
